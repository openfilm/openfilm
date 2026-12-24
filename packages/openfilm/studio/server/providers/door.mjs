// @ts-check
/**
 * The door: the one module that holds a service's key. A service's code (a Provider, contract.mjs; a service plugin's
 * program) never has it: it says where and how it goes, and the door puts it there as a request leaves.
 *
 * A service writes `{key}` where its key goes, in a header (`authorization: 'Bearer {key}'`, `'x-api-key': '{key}'`)
 * or in the address (`?key={key}`, which URLSearchParams writes as `%7Bkey%7D`), and sends the request through its
 * door (`ctx.door.fetch`, or `call` in common.mjs, which uses it). The door fills it in, and only for an address of
 * the service's own: one of the hosts it declares (`key.hosts`), or the address the person set in one of its
 * OPENFILM_<NAME>_URL variables (a test server, a proxy). Anywhere else the request is refused before it leaves.
 * What a service reads back may carry its key (a service echoing it in an error): `hide` blanks it out.
 *
 * What the person pastes may be more than the key: Azure's `<region>:<key>`, Alibaba Cloud's `<host>:<key>`. The
 * service declares its shape (`key.shape`, a pattern whose group `key` is the secret); the other groups are not
 * secret, and are given to the service as `door.account` (a region, a host, a plan), to choose its address by. A value
 * the shape does not match is all key. `key.valid` is a pattern the secret itself must match (`key.invalid` says why
 * not), checked where it is pasted, and before it is sent too when `key.strict` says so.
 *
 * A service that signs its requests with its key (an HMAC of the request, signers.mjs) declares it (`key.sign`): the
 * door signs each request to its hosts, so the secret never leaves it either.
 *
 * `service(definition)` makes a module's Provider: the code it runs is given a context with the door and without the
 * key. A caller that still hands a key (`ctx.key`: OpenFilm's cloud running these modules with its own keys, the
 * tests) gets a door made from it, so they need not change.
 */
import { signRequest } from './signers.mjs';

/**
 * How a service's key is used, as the service declares it (a Provider's `key`, a service plugin's manifest
 * `service.key`). `env`: the variable it is read from where the environment has it (also the Provider's `env`).
 * @typedef {{
 *   env?: string,
 *   hosts: string[],
 *   urls?: string[],
 *   shape?: string,
 *   flags?: string,
 *   valid?: string,
 *   invalid?: string,
 *   strict?: boolean,
 *   sign?: import('./signers.mjs').Sign,
 * }} KeySpec
 */

/**
 * What a service's code is given for its key: `fetch` through the door; `hide` blanks the key out of a text, and
 * `hideStream` out of a text as it streams (an answer passed on to a plugin's program, service-programs.mjs);
 * `keyless`: connected without a key (a service that also works without one, contract.mjs `keyless`); `account`:
 * the parts of what was pasted that are not secret (a region, a host, a plan), by the names its shape gives them.
 * @typedef {{
 *   fetch: (url: string | URL, init?: RequestInit) => Promise<Response>,
 *   hide: (text: string) => string,
 *   hideStream: () => TransformStream<Uint8Array, Uint8Array>,
 *   keyless: boolean,
 *   account: Readonly<Record<string, string>>,
 * }} Door
 */

/** Where a key goes, written in a header or the address. */
const PLACE = '{key}';
/** `{key}` in an address, as written or as URLSearchParams and URL write it. */
const PLACED_IN_URL = /\{key\}|%7Bkey%7D/gi;
/** How a refusal reads when a service's key would go somewhere not its own. */
const NOT_OURS = 'answered with an address that is not its own; your key was not sent there.';

/**
 * The secret and the parts that are not, from what was pasted: by the service's shape when it matches, else all of
 * it is the secret.
 * @param {KeySpec | undefined} spec @param {string} value
 * @returns {{ secret: string, account: Record<string, string> }}
 */
export function parseKey(spec, value) {
  const raw = typeof value === 'string' ? value : '';
  if (!raw || !spec?.shape) return { secret: raw, account: {} };
  const found = new RegExp(spec.shape, spec.flags ?? '').exec(raw);
  if (!found?.groups || typeof found.groups.key !== 'string') return { secret: raw, account: {} };
  /** @type {Record<string, string>} */
  const account = {};
  for (const [name, part] of Object.entries(found.groups)) if (name !== 'key' && typeof part === 'string' && part) account[name] = part;
  return { secret: found.groups.key, account };
}

/**
 * Whether a key may go to `url`: an https address of one of `spec.hosts` (`api.example.com`, `*.example.com` for any
 * of its subdomains, or an origin `https://host:port`), or one at the origin an OPENFILM_<NAME>_URL of `spec.urls` is
 * set to now.
 * @param {KeySpec | undefined} spec @param {string | URL} url @param {NodeJS.ProcessEnv} [env]
 */
export function mayCarry(spec, url, env = process.env) {
  let at;
  try { at = new URL(String(url)); } catch { return false; }
  if (at.username || at.password) return false;
  for (const name of spec?.urls ?? []) {
    const set = env[name]?.trim();
    if (!set) continue;
    try { if (new URL(set).origin === at.origin) return true; } catch { /* not an address */ }
  }
  if (at.protocol !== 'https:') return false;
  return (spec?.hosts ?? []).some((host) => {
    if (/^https:\/\//i.test(host)) { try { return new URL(host).origin === at.origin; } catch { return false; } }
    if (at.port) return false;
    const name = host.toLowerCase();
    return name.startsWith('*.') ? at.hostname.endsWith(name.slice(1)) && at.hostname.length > name.length - 1 : at.hostname === name;
  });
}

/** The request's headers as a plain object, lower-cased names (what a Headers object, a list or an object gives). */
function headersOf(/** @type {HeadersInit | undefined} */ headers) {
  /** @type {Record<string, string>} */
  const out = {};
  new Headers(headers ?? {}).forEach((value, name) => { out[name] = value; });
  return out;
}

/** Whether a request names its key (in its address or a header). */
const names = (/** @type {string} */ url, /** @type {Record<string, string>} */ headers) =>
  new RegExp(PLACED_IN_URL.source, 'i').test(url) || Object.values(headers).some((v) => v.includes(PLACE));

/**
 * A door for one service's key. `name`: the service, as its errors say it. `value`: what the person gave (the
 * environment's or the one kept in Settings; '' when there is none). `fetch`: what sends (the global fetch; a test's).
 * `redirect`: 'manual' keeps every redirect for the caller (a plugin's program, which comes back through the door to
 * follow one); otherwise the request's own.
 * @param {{ name: string, spec?: KeySpec, value?: string, fetch?: typeof fetch, redirect?: 'manual', env?: NodeJS.ProcessEnv }} o
 * @returns {Door}
 */
export function openDoor({ name, spec, value = '', fetch: send, redirect, env = process.env }) {
  const { secret, account } = parseKey(spec, value);
  const valid = spec?.valid ? new RegExp(spec.valid, spec.flags ?? '') : null;
  const encoded = secret ? encodeURIComponent(secret) : '';
  /** @param {string} text */
  const hide = (text) => {
    if (!secret || typeof text !== 'string') return text;
    let out = text.split(secret).join('•••');
    if (encoded !== secret) out = out.split(encoded).join('•••');
    return out;
  };
  /** The key as written and as an address writes it: what is blanked out. */
  const forms = [secret, encoded].filter((f, i, all) => f && all.indexOf(f) === i);
  return Object.freeze({
    keyless: !secret,
    account: Object.freeze({ ...account }),
    hide,
    hideStream() {
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      /* the end of what came, held back while it may be the start of the key */
      let held = '';
      return new TransformStream({
        transform(chunk, controller) {
          let text = held + decoder.decode(chunk, { stream: true });
          for (const form of forms) text = text.split(form).join('•••');
          let keep = 0;
          for (const form of forms) for (let n = Math.min(form.length - 1, text.length); n > keep; n -= 1) if (form.startsWith(text.slice(-n))) { keep = n; break; }
          held = keep ? text.slice(-keep) : '';
          const out = keep ? text.slice(0, -keep) : text;
          if (out) controller.enqueue(encoder.encode(out));
        },
        flush(controller) {
          const text = hide(held + decoder.decode());
          if (text) controller.enqueue(encoder.encode(text));
        },
      });
    },
    /** @param {string | URL} url @param {RequestInit} [init] */
    async fetch(url, init = {}) {
      const address = url instanceof URL ? url.href : String(url);
      const headers = headersOf(init.headers);
      const named = names(address, headers);
      const signs = Boolean(spec?.sign) && mayCarry(spec, address, env);
      const go = send ?? globalThis.fetch;
      if (!named && !signs) return go(address, redirect ? { ...init, redirect } : init);
      if (!secret) throw new Error(`${name} has no key here: add one in Studio (the OpenFilm logo at the top left opens Settings → Services).`);
      if (valid && spec?.strict && !valid.test(secret)) throw new Error(spec.invalid ?? `${name}'s key does not look like one.`);
      if (!spec?.hosts?.length && !spec?.urls?.length) throw new Error(`${name} does not say where its key goes (key.hosts in its provider), so the key was not sent.`);
      if (!mayCarry(spec, address, env)) throw new Error(`${name} ${NOT_OURS}`);
      const filled = address.replace(PLACED_IN_URL, encoded);
      /** @type {Record<string, string>} */
      const sent = {};
      for (const [header, v] of Object.entries(headers)) sent[header] = v.split(PLACE).join(secret);
      const request = { ...init, headers: sent, ...(redirect ? { redirect } : {}) };
      if (signs && spec?.sign) await signRequest(spec.sign, { url: filled, init: request, secret, account });
      try {
        return await go(filled, request);
      } catch (e) {
        /* an error naming the address it was sent to must not name the key in it */
        if (e instanceof Error) e.message = hide(e.message);
        throw e;
      }
    },
  });
}

/**
 * A key as pasted in Settings checked against what its service declares, before it is kept: the parts that are not
 * secret by the service's own rule (`checkAccount`), then the secret by its pattern. Throws a sentence the page shows.
 * @param {{ key?: KeySpec, checkAccount?: (account: Record<string, string>) => void }} definition @param {string} value
 */
export function checkPasted(definition, value) {
  const { secret, account } = parseKey(definition.key, value);
  definition.checkAccount?.(account);
  const spec = definition.key;
  if (spec?.valid && !new RegExp(spec.valid, spec.flags ?? '').test(secret)) throw new Error(spec.invalid ?? 'That does not look like this service\'s key.');
}

/** A context with no key in it, for code that must never read one: reading `key` throws. */
const KEYLESS = 'A service never reads its key: write {key} where it goes, and send the request through ctx.door (contract.mjs).';

/**
 * The context a service's own code runs with: `door` (the caller's, or one made from the key it handed), and a `key`
 * that throws when read. Nothing of the caller's context is read but `door`, and `key` only when there is no door.
 * @template {{ door?: Door }} C
 * @param {C} ctx @param {{ name: string, key?: KeySpec }} definition @returns {C & { door: Door }}
 */
export function withDoor(ctx, definition) {
  const descriptors = Object.getOwnPropertyDescriptors(ctx ?? {});
  const door = descriptors.door?.value ?? openDoor({ name: definition.name, spec: definition.key, value: typeof descriptors.key?.value === 'string' ? descriptors.key.value : '' });
  delete descriptors.key;
  delete descriptors.door;
  return /** @type {C & { door: Door }} */ (Object.defineProperties({}, {
    ...descriptors,
    door: { value: door, enumerable: true },
    key: { get() { throw new Error(KEYLESS); }, enumerable: false },
  }));
}

/**
 * A module's Provider (contract.mjs) from what it defines: its `run`, its voice `clones` and its `renewResult` run with
 * a door and without the key (withDoor); `checkKey` holds a pasted key to its declared shape and rules (checkPasted).
 * @template {{ name: string, key?: KeySpec, checkAccount?: (account: Record<string, string>) => void, run: Function, look?: Function, clones?: Record<string, Function> | true, renewResult?: Function }} D
 * @param {D} definition @returns {D & { checkKey: (value: string) => void }}
 */
export function service(definition) {
  /** @param {Function} fn @param {number} at where its context is among its arguments */
  const opened = (fn, at) => /** @type {any} */ (
    /** @this {unknown} @param {any[]} args */
    function (...args) {
      args[at] = withDoor(args[at], definition);
      return fn.apply(this, args);
    });
  const clones = definition.clones && definition.clones !== true && Object.fromEntries(Object.entries(definition.clones).map(([k, fn]) => [k, opened(fn, 0)]));
  return /** @type {D & { checkKey: (value: string) => void }} */ ({
    ...definition,
    run: opened(definition.run, 2),
    ...(definition.look ? { look: opened(definition.look, 2) } : {}),
    ...(clones ? { clones } : {}),
    ...(definition.renewResult ? { renewResult: opened(definition.renewResult, 1) } : {}),
    checkKey: (/** @type {string} */ value) => checkPasted(definition, value),
  });
}

/**
 * The door the kernel opens for a Provider and the key it has for it (keys.mjs providerKey): the one a run, Studio's
 * voices or a translation is given.
 * @param {{ name: string, key?: KeySpec }} provider @param {string | null | undefined} value
 */
export const doorFor = (provider, value) => openDoor({ name: provider.name, spec: provider.key, value: value ?? '' });
