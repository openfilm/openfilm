// @ts-check
/**
 * The services that plugins someone made bring: a plugin whose manifest declares a `service` (src/service-manifest.mjs)
 * and whose program (its package.json's `scripts.start`, plugin-programs.mjs) makes what it is asked. Such a service is
 * a Provider (providers/contract.mjs) like OpenFilm's own: Settings lists it among the connections, the person adds its
 * key there, and `openfilm get --via <it>` and the canvas use it. Its code never has the key.
 *
 *   a run     `POST <its program>/run` with `{ verb, args, model }` (args as `openfilm get` was given them: a project
 *             file is named by its path in the project, OPENFILM_PROJECT), answered with what it made:
 *             `{ files: [{ path, base64 } | { path, url }], index, receipt, said? }`, each file under `assets/`
 *             (`url`: an address with no key, which Studio fetches). Refused: any other status, with
 *             `{ error, code? }` (`code: "balance"` when the service's account has nothing left).
 *   the door  `$OPENFILM_DOOR/https/<host>/<path>`: a request to the service through Studio, which puts the person's
 *             key where the request writes `{key}` (a header, the address), signs it when the service declares a
 *             signature, sends it only to the service's own hosts (`key.hosts`, or an OPENFILM_<NAME>_URL it names),
 *             and blanks the key out of a text answer. A redirect is answered as it is, for the program to follow
 *             through the door again. Any other host is refused (403): the door is no proxy to anywhere.
 *
 * A program runs for the project the run is in, once the person lets it run (403 until they do), as a workbench's.
 */
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { checkPasted, mayCarry, openDoor } from './providers/door.mjs';
import { keeps, listSkills, revocationOf, skillsOff } from '../../src/skills.mjs';
import { HttpError } from './http.mjs';

/**
 * @typedef {import('./providers/contract.mjs').Provider} Provider
 * @typedef {import('../../src/skills.mjs').Skill & { service: import('../../src/service-manifest.mjs').ServiceDecl, program: string }} ServicePluginSkill
 * @typedef {{ ensure: (plugin: { uid: string, source: string, folder: string, program: string }, project: { id: string, path: string }) => Promise<string>,
 *   projectOf: (root: string) => Promise<{ id: string, path: string } | null> }} Programs
 */

/** How a run reaches plugins' programs: Studio's (server.mjs useServicePrograms), none outside it. */
let programs = /** @type {Programs | null} */ (null);
/** Studio's programs of plugins, for the services they bring. @param {Programs | null} next */
export const useServicePrograms = (next) => { programs = next; };

/** The longest a program's answer may be, and the most a file it sends may be fetched to. */
const MAX_ANSWER = 512 << 20;

/**
 * A plugin's service as a Provider: its declaration, and a `run` that asks its program.
 * @param {ServicePluginSkill} skill @returns {Provider & { plugin: string, title: Record<string, string>, summary: Record<string, string> }}
 */
export function programProvider(skill) {
  const decl = skill.service;
  const name = decl.name;
  /** @type {Provider & { plugin: string, title: Record<string, string>, summary: Record<string, string> }} */
  const provider = {
    id: skill.name,
    name,
    env: decl.key.env ?? '',
    key: decl.key,
    keysUrl: decl.links.keys ?? '',
    billingUrl: decl.links.billing ?? decl.links.keys ?? '',
    ...(decl.links.pricing ? { pricingUrl: decl.links.pricing } : {}),
    verbs: /** @type {import('./providers/contract.mjs').Verb[]} */ (decl.verbs),
    models: decl.models,
    ...(decl.keyless ? { keyless: true } : {}),
    plugin: skill.uid,
    ...(skill.appIcon ? { appIcon: skill.appIcon } : {}),
    title: skill.shown?.title ?? { en: name },
    summary: skill.shown?.summary ?? {},
    checkKey: (/** @type {string} */ value) => checkPasted({ key: decl.key }, value),
    async run(verb, args, ctx) {
      if (!programs) throw new Error(`${name} is a plugin's service: it runs in Studio.`);
      const project = await programs.projectOf(ctx.root) ?? { id: `folder-${createHash('sha256').update(ctx.root).digest('hex').slice(0, 16)}`, path: ctx.root };
      let base;
      try { base = await programs.ensure({ uid: skill.uid, source: skill.source, folder: skill.folder, program: skill.program }, project); } catch (e) {
        throw Object.assign(new Error(`${name}: ${e instanceof Error ? e.message : String(e)}`), { rejected: true });
      }
      const res = await fetch(new URL('run', base), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ verb, args, model: ctx.model ?? null }), signal: ctx.signal, redirect: 'manual' });
      const said = Number(res.headers.get('content-length') ?? 0);
      if (said > MAX_ANSWER) throw new Error(`${name}'s program answered with more than ${MAX_ANSWER >> 20} MB.`);
      /** @type {any} */
      let body;
      try { body = await res.json(); } catch { throw Object.assign(new Error(`${name}'s program answered ${res.status} without JSON.`), { status: res.status }); }
      if (!res.ok) {
        const why = typeof body?.error === 'string' && body.error.trim() ? body.error.trim().slice(0, 500) : `its program answered ${res.status}`;
        throw Object.assign(new Error(`${name}: ${why}`), { status: res.status, answered: true, rejected: true, ...(body?.code === 'balance' ? { code: 'balance' } : {}) });
      }
      for (const line of Array.isArray(body?.said) ? body.said : []) if (typeof line === 'string' && line.trim()) ctx.say(line.trim().slice(0, 500));
      const files = [];
      for (const file of Array.isArray(body?.files) ? body.files : []) {
        if (typeof file?.path !== 'string') continue;
        if (typeof file.base64 === 'string') { files.push({ path: file.path, bytes: new Uint8Array(Buffer.from(file.base64, 'base64')) }); continue; }
        if (typeof file.url !== 'string' || !/^https?:\/\//.test(file.url)) continue;
        /* an address of what it made, with no key in it (the door is for the service's own requests) */
        const got = await fetch(file.url, { signal: ctx.signal });
        if (!got.ok) throw new Error(`${name} made ${file.path}, but it could not be fetched (${got.status}).`);
        files.push({ path: file.path, bytes: new Uint8Array(await got.arrayBuffer()) });
      }
      return { files, index: Array.isArray(body?.index) ? body.index : [], receipt: body?.receipt && typeof body.receipt === 'object' ? body.receipt : {} };
    },
  };
  return provider;
}

/**
 * The services plugins someone made bring, as Providers: each plugin of the person's (their Skills folder, and those
 * got from the Community) that is on, brings a `service` and a program, and is not withdrawn; one whose name is taken
 * (`taken`: the ids there are) is left out, and why is kept in `problems` (by its uid).
 * @param {ReadonlySet<string>} taken @param {Map<string, string>} problems
 */
export function programServices(taken, problems) {
  const off = new Set(skillsOff());
  /** @type {ReturnType<typeof programProvider>[]} */
  const found = [];
  for (const skill of listSkills()) {
    if (!skill.service || skill.source === 'project') continue;
    if (!skill.program) { problems.set(skill.uid, 'its service has no program to run it (package.json scripts.start)'); continue; }
    if (keeps(off, skill) || revocationOf(skill)) continue;
    if (taken.has(skill.name) || found.some((p) => p.id === skill.name)) { problems.set(skill.uid, `its name "${skill.name}" is another service's`); continue; }
    found.push(programProvider(/** @type {ServicePluginSkill} */ (skill)));
  }
  return found;
}

/** What a request to the service carries on from the program, and what its answer carries back: all but what is the connection's own. */
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'accept-encoding']);
const BACK = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length']);
/** An answer whose words may say the key back (a service echoing it in an error), blanked out as it passes. */
const TEXT = /^(?:text\/|application\/(?:[\w.+-]*\+)?(?:json|xml|x-ndjson|javascript|x-www-form-urlencoded)\b)/i;
/** The most a request the door must sign may carry (it is read whole to be signed). */
const MAX_SIGNED = 64 << 20;

/**
 * Studio's door for a plugin's program: `/door/<its run's token>/<scheme>/<host>/<path>` (plugin-programs.mjs
 * OPENFILM_DOOR). `rest` is the path after `/door/`, as it was sent.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} rest @param {string} search
 * @param {{ told: (token: unknown) => { uid: string, project: { id: string, path: string } } | null,
 *   provider: (uid: string) => Promise<Provider | null>, keyOf: (provider: Provider) => Promise<string> }} with_
 */
export async function doorRoute(req, res, rest, search, { told, provider: providerOf, keyOf }) {
  const [token, scheme, host, ...path] = rest.split('/');
  const run = told(token);
  if (!run) throw new HttpError(403, 'not a plugin program that runs');
  const provider = await providerOf(run.uid);
  if (!provider?.key) throw new HttpError(404, 'this plugin brings no service');
  if ((scheme !== 'https' && scheme !== 'http') || !host) throw new HttpError(400, 'the door is $OPENFILM_DOOR/https/<host>/<path>');
  const target = `${scheme}://${host}/${path.join('/')}${search}`;
  if (!mayCarry(provider.key, target)) throw new HttpError(403, `${provider.name}'s door leads to its own hosts only (${provider.key.hosts.join(', ') || 'none'})`);
  const door = openDoor({ name: provider.name, spec: provider.key, value: await keyOf(provider), redirect: 'manual' });
  /** @type {Record<string, string>} */
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) if (!HOP.has(name) && typeof value === 'string') headers[name] = value;
  const method = (req.method ?? 'GET').toUpperCase();
  /** @type {RequestInit & { duplex?: 'half' }} */
  const init = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    if (provider.key.sign) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > MAX_SIGNED) throw new HttpError(413, `a signed request carries at most ${MAX_SIGNED >> 20} MB`); chunks.push(chunk); }
      init.body = Buffer.concat(chunks);
    } else {
      init.body = /** @type {any} */ (Readable.toWeb(req));
      init.duplex = 'half';
    }
  }
  let answer;
  try { answer = await door.fetch(target, init); } catch (e) {
    throw new HttpError(502, `${provider.name} could not be reached through the door: ${door.hide(e instanceof Error ? e.message : String(e))}`);
  }
  /** @type {Record<string, string>} */
  const back = {};
  answer.headers.forEach((value, name) => { if (!BACK.has(name)) back[name] = name === 'location' || name === 'set-cookie' ? value : door.hide(value); });
  res.writeHead(answer.status, back);
  if (!answer.body || method === 'HEAD') return res.end();
  const body = TEXT.test(answer.headers.get('content-type') ?? '') ? answer.body.pipeThrough(door.hideStream()) : answer.body;
  for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (body))) res.write(chunk);
  res.end();
}
