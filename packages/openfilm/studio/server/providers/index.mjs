// @ts-check
/**
 * Which provider serves each verb of `openfilm media get`, and the API of Studio's Settings → Services.
 *
 * A person's own key for ElevenLabs, Inworld, Cartesia, Fish Audio, OpenAI, Google (the Gemini API), fal.ai, OpenRouter, Groq, Microsoft Azure (Azure AI Speech), Pexels,
 * Pixabay, Brave Search, Tavily or OpenFilm pays that service directly for what it can do. Each makes a kind of media with the model the person chose for
 * it (the provider's first unless they did). Keenable also works with no key: connected with one click, a key lifts its limits.
 * Who serves a verb: `--via <provider>` on the command, else what the kind of media is made with now (catalog.mjs
 * `defaultOf`): the model the person chose, run with their own key when they have one for its maker, else with their
 * OpenFilm credits; with no choice, OpenFilm's recommended model. A choice the person made is never changed.
 * Listing voices is part of voice-over: the provider that speaks finds the voices, so they never differ. Reading a web
 * page is part of web search the same way.
 */
import { HttpError, json, readJson } from '../http.mjs';
import { canKeepAccountView, changeSettings, cleanKey, envKey, keepAccountView, kindOf, modelFor, providerKey, readSettings, translateWithOf } from '../keys.mjs';
import { shownService, withService } from '../custom-services.mjs';
import { queueDeviceLogout } from '../logout-retries.mjs';
import { cancelSignIn, signInState, signOut, startSignIn } from '../sign-in.mjs';
import { desktopAccount, forgetAccountConnection, lastAccountConnection } from '../account.mjs';
import { accountProfile, forgetAccountProfile, lastAccountProfile } from '../account-profile.mjs';
import { accountId, forgetAccount, signedIn, signedInAccounts, useAccount } from '../accounts.mjs';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PLUGINS, pluginsDir } from '../../../src/plugins.mjs';
import { appIconIn } from '../../../src/skills.mjs';
import openfilm, { modelsStatus, runsAt, voiceService } from './openfilm.mjs';
import local, { voiceModels } from './local.mjs';
import comfyui, { comfyuiRoute } from './comfyui.mjs';
import { addedProblems, addedProviders } from './added.mjs';
import { catalogOf, defaultOf, takesNoKey, wayOf } from './catalog.mjs';
import { hostedProvider, programServices } from '../service-programs.mjs';

/**
 * @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb
 * @typedef {import('../keys.mjs').ProviderSettings} ProviderSettings
 * @typedef {ReturnType<typeof import('../logout-retries.mjs').createLogoutRetries>} LogoutRetries
 * @typedef {import('../http.mjs').Req} Req @typedef {import('../http.mjs').Res} Res
 */

/**
 * The kernel's own three: the OpenFilm account (its credits), and two that take no key and run on the person's own
 * computer: Local services, and their ComfyUI with the workflows they brought (comfyui.mjs).
 */
const KERNEL = [openfilm, local, comfyui];
/**
 * The plugins that bring a service (src/plugins.mjs `service`), by id: what their manifests say (its name by
 * language, what it is, its website, the service it is shown with, whether it comes with OpenFilm) before any code runs.
 */
const DECLARED = new Map(PLUGINS.flatMap((p) => (p.service ? [[p.id, p]] : [])));
/** The plugins whose service cannot be run, and why (said in Settings › Services' state). */
export const serviceProblems = /** @type {Map<string, string>} */ (new Map());
/**
 * OpenFilm's own services, from their plugins, in the plugins' order: each as its manifest declares it, its code (its
 * server.mjs's `service`) run in the plugin host as anyone's (service-programs.mjs), never loaded here.
 */
const SHIPPED = [...DECLARED.values()].flatMap((p) => {
  if (!p.program) { serviceProblems.set(p.id, 'its plugin has no server.mjs to run its service'); return []; }
  return [hostedProvider({ id: p.id, plugin: { uid: `openfilm/${p.id}`, source: 'shipped', folder: join(pluginsDir(), p.id) },
    decl: /** @type {import('../../../src/service-manifest.mjs').ServiceDecl} */ (p.service) })];
});
/** The services: OpenFilm's own from their plugins, then the kernel's three. @type {Provider[]} */
const BASE = [...SHIPPED, ...KERNEL];
/**
 * Those, then the ones the person added (added.mjs) and those the person's plugins bring (each run by its plugin's
 * code in the plugin host, service-programs.mjs), as last read (changed in place).
 */
const OWN = /** @type {Provider[]} */ ([...BASE]);
/** The services the person's plugins bring that are left out, and why, by the plugin's uid (service-programs.mjs). */
const programProblems = /** @type {Map<string, string>} */ (new Map());
/* what OpenFilm's service runs of theirs is made as their manifests say */
runsAt(SHIPPED);

/**
 * The services are ready: OpenFilm's own are what their manifests declare, read with the plugins, so nothing is left
 * to load (their code runs in the plugin host when first asked). What lists or runs the services still waits for it.
 */
export const servicesReady = () => Promise.resolve();

/**
 * The address of a service's own icon, its plugin's (icon.svg, .png or .webp in its folder: src/skills.mjs appIconIn),
 * by the version of its file, so a new one is not hidden by a copy kept; null without one. OpenFilm's own are served by
 * their plugin's id, one a plugin of the person's brings by that plugin's uid.
 * @param {Provider & { plugin?: string, appIcon?: string }} p
 */
function iconOf(p) {
  if (p.plugin) return p.appIcon ? `/api/skills/${encodeURIComponent(p.plugin)}/icon?v=${encodeURIComponent(p.appIcon)}` : null;
  if (!DECLARED.has(p.id)) return null;
  const folder = join(pluginsDir(), p.id), file = appIconIn(folder);
  if (!file) return null;
  try {
    const drawn = statSync(join(folder, file));
    return `/api/plugin-icon/${p.id}?v=${encodeURIComponent(`${file}-${drawn.size.toString(36)}-${Math.round(drawn.mtimeMs).toString(36)}`)}`;
  } catch { return null; }
}

/** The kinds of media the person chooses a provider and model for (Settings → Services). */
const USE_VERBS = /** @type {Verb[]} */ (['tts', 'sts', 'music', 'sfx', 'asr', 'cutout', 'image', 'image-search', 'video-search', 'video', 'translate', 'web-search']);
/** Voice-over, voice changing, music and sound effects: turned off by `provider: null` too (before every kind could be). */
export const isAudioGeneration = (/** @type {string} */ verb) => verb === 'tts' || verb === 'sts' || verb === 'music' || verb === 'sfx';

export const listProviders = () => OWN;

/** A service's name in each language, as its plugin says it. @param {Provider} p @returns {Record<string, string> | undefined} */
export const titleOf = (p) => DECLARED.get(p.id)?.title ?? /** @type {{ title?: Record<string, string> }} */ (p).title;

/**
 * The providers brought up to date: the ones the person added read again, and the models of those whose service says
 * what it offers (`refresh`; `here`: nobody is asked for them, only which services there are is wanted).
 */
export async function freshProviders(/** @type {{ force?: boolean, here?: boolean, preview?: boolean }} */ { here = false, preview = false, ...options } = {}) {
  await servicesReady();
  const added = await addedProviders(new Set(BASE.map((p) => p.id)));
  programProblems.clear();
  const programs = programServices(new Set([...BASE, ...added].map((p) => p.id)), programProblems);
  OWN.splice(BASE.length, OWN.length - BASE.length, ...added, ...programs);
  if (!here) await Promise.all(OWN.map((p) => {
    const pending = p.refresh?.(options);
    /* Settings can show other services while the first catalog loads. A generation still waits for it. */
    return preview && p === openfilm && modelsStatus() === 'loading'
      ? Promise.race([pending, delay(1500, undefined, { ref: false })]) : pending;
  }));
  return OWN;
}

/**
 * The provider `id` when it can serve `verb` now. `strict` (asked for by name on the command): a sentence saying why
 * not, instead of null.
 * @param {string} id @param {Verb} verb @param {ProviderSettings} settings @param {boolean} strict
 */
async function named(id, verb, settings, strict) {
  const provider = OWN.find((p) => p.id === id);
  const fail = (/** @type {string} */ why) => { if (strict) throw new Error(why); return null; };
  if (!provider) return fail(`There is no provider "${id}": use ${OWN.map((p) => p.id).join(', ')}.`);
  if (provider === comfyui && (!provider.verbs.includes(verb) || !providerKey(provider, settings))) {
    return fail(`No ComfyUI workflow makes ${verb === 'video' ? 'clips' : verb === 'image' ? 'pictures' : verb}: the person adds one in Studio (the OpenFilm logo at the top left opens Settings → Services → ComfyUI), as ComfyUI exports it (Workflow → Export (API)).`);
  }
  if (provider.ready && !provider.verbs.includes(verb)) {
    return fail(`No local model for ${verb} is installed and on: the person installs one in Studio (the OpenFilm logo at the top left opens Settings → Services → Local services).`);
  }
  if (!provider.verbs.includes(verb)) return fail(`${provider.name} does not do ${verb}.`);
  if (!providerKey(provider, settings)) {
    return fail(provider.keyless
      ? `${provider.name} is not connected: connect it in Studio (the OpenFilm logo at the top left opens Settings → Services), no key needed${takesNoKey(provider) ? '' : `, or set ${provider.env}`}.`
      : `There is no ${provider.name} key: add one in Studio (the OpenFilm logo at the top left opens Settings → Services) or set ${provider.env}.`);
  }
  return provider;
}

/** The saved choices. */
export const providerSettings = () => readSettings();

/**
 * After a Local model came, went or was turned on or off: a kind chosen to be made on this computer that it can no
 * longer make is chosen no more (what it is made with is the header's rule again). Written only when that changes
 * something.
 */
export async function localModelsChanged(enable = false) {
  await local.refresh?.();
  const settings = await readSettings();
  const before = JSON.stringify(settings.use);
  const next = structuredClone(settings);
  // Older versions could disconnect the entire service. Reconnect only on an explicit install or enable.
  const reconnect = enable && next.off.includes(local.id);
  if (reconnect) next.off = next.off.filter((id) => id !== local.id);
  for (const [verb, id] of Object.entries(next.use)) {
    if (id === local.id && (!providerKey(local, next) || !local.verbs.includes(/** @type {Verb} */ (verb)))) delete next.use[verb];
  }
  if (reconnect || JSON.stringify(next.use) !== before) await changeSettings((s) => {
    if (reconnect) s.off = s.off.filter((id) => id !== local.id);
    for (const [verb, id] of Object.entries(s.use)) {
      if (id === local.id && settings.use[verb] === local.id && !next.use[verb]) delete s.use[verb];
    }
  });
  return { off: next.off.includes(local.id) };
}

/**
 * Who serves `verb`: `via` (a provider id from `--via`), else the person's choice while it can. null:
 * nothing is chosen, or what is chosen cannot serve now.
 * @param {Verb} verb @param {{ via?: string | null, settings?: ProviderSettings, recoverOnly?: boolean }} [options]
 * @returns {Promise<Provider | null>}
 */
export async function chooseProvider(verb, { via, settings, recoverOnly = false } = {}) {
  await servicesReady();
  const saved = settings ?? await providerSettings();
  /* every provider that speaks also lists its voices; one that searches the web reads its pages */
  const kind = /** @type {Verb} */ (kindOf(verb));
  /* turned off by the person (None in Settings → Services): nothing serves it, `--via` neither */
  if (saved.use[kind] === '' && !recoverOnly) return null;
  /* what the one it would be offers now */
  await OWN.find((p) => p.id === (via || saved.use[kind]))?.refresh?.();
  if (via) return named(via, kind, saved, true);
  const now = defaultOf(OWN, saved, kind);
  if (!now || 'off' in now || !now.via) return null;
  return named(now.via, kind, saved, false);
}

/**
 * The model `provider` makes `verb` with for a run that names none: what the kind is made with now when `provider` is
 * the way it runs (its id there), else the provider's model the person chose, else its first.
 * @param {ProviderSettings} settings @param {Provider} provider @param {string} verb
 */
export function chosenModel(settings, provider, verb) {
  const now = defaultOf(OWN, settings, kindOf(verb));
  return now && !('off' in now) && now.via === provider.id && now.model ? now.model : modelFor(settings, provider, verb);
}

/** What a kind of media is made with now (catalog.mjs `defaultOf`). @param {string} verb @param {ProviderSettings} settings */
export const madeNowWith = (verb, settings) => defaultOf(OWN, settings, kindOf(verb));

/**
 * The way a model named by its key runs now (`--model elevenlabs/eleven_v4` with no `--via`): who runs it and its id
 * there. null: `model` is no model's key for this kind of media; `{ via: null }`: it is, but none of its ways is ready.
 * @param {string} verb @param {string} model @param {ProviderSettings} settings
 */
export function runOfKey(verb, model, settings) {
  const entry = catalogOf(OWN, settings, kindOf(verb)).find((e) => e.key === model);
  if (!entry) return null;
  const way = wayOf(entry);
  return way ? { via: way.via, model: way.model, entry } : { via: null, model: '', entry };
}

/**
 * What each kind of media is made with now, as Settings → Services and every model tag show it (catalog.mjs): `catalog`,
 * its models, one entry each with its ways; `defaults`, what it is made with (`{ off: true }`: turned off; null:
 * nothing can make it); and, as before, `use` and `model`, who runs it now and its id there (null while it cannot run).
 * @param {ProviderSettings} settings
 */
export function shownChoices(settings) {
  const catalog = Object.fromEntries(USE_VERBS.map((v) => [v, catalogOf(OWN, settings, v)]));
  const defaults = Object.fromEntries(USE_VERBS.map((v) => [v, defaultOf(OWN, settings, v, catalog[v])]));
  const running = (/** @type {string} */ v) => { const d = defaults[v]; return d && !('off' in d) && d.via ? d : null; };
  return {
    catalog,
    defaults,
    use: Object.fromEntries(USE_VERBS.map((v) => [v, running(v)?.via ?? null])),
    model: Object.fromEntries(USE_VERBS.map((v) => [v, running(v)?.model || null])),
  };
}

const INVALID_ACCOUNT = 'This OpenFilm connection is no longer valid. Connect again.';

/**
 * The other accounts signed in to a provider here (accounts.mjs), as the editor page shows them: an id for switching
 * to or signing out of each, its email, and (OpenFilm's) its name and picture. `fresh`: the profiles asked of the
 * service (kept ten minutes); else only those already read.
 * @param {Provider} provider @param {ProviderSettings} settings @param {{ fresh?: boolean }} [options]
 */
async function otherAccounts(provider, settings, { fresh = false } = {}) {
  if (!provider.signIn) return [];
  const others = signedInAccounts(settings, provider.id).filter((a) => !a.current);
  return Promise.all(others.map(async (a) => {
    const profile = provider.id !== 'openfilm' ? null : fresh ? await accountProfile(a.key) : lastAccountProfile(a.key);
    return { id: a.id, account: a.email, ...(profile ? { profile } : {}) };
  }));
}

/** @param {number | undefined} status */
const accountRejected = status => status === 401 || status === 403;

/** An account card can render from the local credential and cached details while Services is still loading. */
async function localAccount() {
  const signingIn = signInState();
  const settings = await readSettings(undefined, { strict: true });
  const key = providerKey(openfilm, settings);
  const invalid = accountRejected(lastAccountConnection(key?.key)?.status);
  const profile = !invalid && key?.source === 'file' ? lastAccountProfile(key.key) : null;
  const others = await otherAccounts(openfilm, settings);
  return {
    account: {
      source: invalid ? null : key?.source ?? null, env: key?.env ?? openfilm.env,
      ...(!invalid && key?.source === 'file' ? { accountId: accountId(key.key) } : {}),
      account: key?.source === 'file' ? settings.accounts.openfilm ?? null : null,
      keysUrl: openfilm.keysUrl,
      ...(invalid ? { connectionError: INVALID_ACCOUNT } : {}),
      ...(profile ? { profile } : {}),
      ...(others.length ? { others } : {}),
    },
    signingIn,
  };
}

/** What Settings → Services shows. Never a key: where it comes from and its last four characters. */
async function state() {
  const signingIn = signInState();
  const settings = await readSettings(undefined, { strict: true });
  const signed = providerKey(openfilm, settings);
  const [account, profile, others] = await Promise.all([
    desktopAccount({ settings }),
    signed?.source === 'file' && !accountRejected(lastAccountConnection(signed.key)?.status) ? accountProfile(signed.key) : null,
    otherAccounts(openfilm, settings, { fresh: true }),
    freshProviders({ preview: true }),
  ]);
  return {
    providers: OWN.map((p) => {
      const key = providerKey(p, settings);
      const invalid = p.id === 'openfilm' && accountRejected(account.connection?.status);
      /* `envKey`: the environment has one (connected or not), so connecting can use it */
      const inEnv = envKey(p);
      /* what its plugin says of it: its name and what it is by language, its website, the service it is shown with;
         one a plugin of the person's brings (service-programs.mjs), its words and the plugin's uid */
      const plugin = DECLARED.get(p.id);
      const brought = /** @type {{ plugin?: string, title?: Record<string, string>, summary?: Record<string, string> }} */ (p);
      return {
        id: p.id, name: p.name, verbs: p.verbs, models: p.models ?? {}, keysUrl: p.keysUrl, pricingUrl: p.pricingUrl, env: key?.env ?? inEnv?.env ?? p.env, envKey: Boolean(inEnv),
        ...(p === openfilm ? { modelsStatus: modelsStatus() } : {}),
        ...(plugin ? { title: plugin.title, summary: plugin.summary, ...(plugin.service?.site ? { site: plugin.service.site } : {}), ...(plugin.service?.group ? { group: plugin.service.group } : {}) }
          : brought.plugin ? { plugin: brought.plugin, title: brought.title, summary: brought.summary } : {}),
        /* its plugin's own icon, which Studio draws where it has no mark of its own for it (lib/provider-marks) */
        ...((icon) => (icon ? { icon } : {}))(iconOf(p)),
        /* `keyless`: it connects without a key; connected so, it has no last four */
        ...(p.keyless ? { keyless: true } : {}),
        /* `noKey`: it takes no key at all (a local service, one open to everyone): connected and disconnected with one click */
        ...(takesNoKey(p) ? { noKey: true } : {}), source: invalid ? null : key?.source ?? null, last4: key?.key ? key.key.slice(-4) : null,
        ...(invalid ? { connectionError: INVALID_ACCOUNT } : {}),
        /* connected by signing in (sign-in.mjs), and as whom */
        signIn: Boolean(p.signIn), account: key?.source === 'file' ? settings.accounts[p.id] ?? null : null,
        ...(p.id === 'openfilm' && !invalid && key?.source === 'file' ? { accountId: accountId(key.key) } : {}),
        ...(p.id === 'openfilm' && !invalid && profile ? { profile } : {}),
        /* the other accounts signed in to it here, switched to at once (accounts.mjs) */
        ...(p.id === 'openfilm' && others.length ? { others } : {}),
        /* one the person added (added.mjs), not built in */
        ...(p.added ? { added: true } : {}),
      };
    }),
    /* the added services left out, and why */
    ...(addedProblems.size ? { addedProblems: [...addedProblems].map(([folder, problem]) => ({ folder, problem })) } : {}),
    /* the services whose plugin could not be run or is left out, and why (OpenFilm's by id, the person's by uid) */
    ...(serviceProblems.size + programProblems.size ? { serviceProblems: [...serviceProblems, ...programProblems].map(([id, problem]) => ({ id, problem })) } : {}),
    signingIn,
    ...shownChoices(settings),
    custom: settings.custom.map(shownService),
    /* the library searched by meaning at OpenFilm's service, or by its words alone */
    librarySearch: settings.libraryOff ? null : 'openfilm',
    /* the agent, model and thinking chosen to translate with; none: the agent the chat is on */
    translateWith: settings.translateWith ?? null,
    /* translating turned off (None): nothing translates subtitles, posts or comments */
    translateOff: settings.translateOff === true,
    /* what hears a person speak instead of typing: a model on this computer, or none chosen, OpenFilm's (`voiceService`) */
    voiceInput: settings.voiceInput ?? null,
    voiceService: voiceService(),
    voiceModels: voiceModels(settings),
  };
}

/**
 * Disconnect `provider`. One signed in to (`signIn`): signed out of the account `account` (accountId; null: the one in
 * use). Commit the local removal first. Revocation continues even if the window is closed.
 * @param {Provider} provider @param {string | null} account @param {LogoutRetries} [retries]
 */
async function signOutOf(provider, account, retries) {
  let receipt = /** @type {string | null} */ (null);
  let gone = /** @type {string | null} */ (null);
  await changeSettings((s) => {
    const inUse = account === null || (Boolean(s.keys[provider.id]) && accountId(s.keys[provider.id]) === account);
    if (provider.signIn) gone = forgetAccount(s, provider.id, account);
    else { delete s.keys[provider.id]; delete s.accounts[provider.id]; }
    if (account !== null && !gone) throw new HttpError(404, 'That account is not signed in here.');
    if (gone && retries && provider.id === 'openfilm' && provider.signIn) {
      receipt = queueDeviceLogout(s, gone, provider.signIn.revoke);
    }
    /* one not in use signed out of, or another account of it used now: it stays connected */
    if (!inUse || Object.hasOwn(s.keys, provider.id)) return;
    /* one connected without a kept key (the environment's, or none at all) stays off until connected again */
    if ((envKey(provider) || provider.ready) && !s.off.includes(provider.id)) s.off.push(provider.id);
    /* a model chosen with it stays chosen, run with OpenFilm's credits where they offer it (catalog.mjs): the way the
       person chose for it goes with it */
    if (!providerKey(provider, s)) s.pin = s.pin.filter((verb) => s.use[verb] !== provider.id);
  });
  if (!gone || !provider.signIn) return { revoked: Promise.resolve(true) };
  if (provider.id === 'openfilm') {
    forgetAccountProfile(gone);
    forgetAccountConnection(gone);
  }
  const revoked = signOut(/** @type {Provider & { signIn: NonNullable<Provider['signIn']> }} */ (provider), gone);
  if (receipt && retries) void revoked.then(retries.finish.bind(null, receipt));
  return { revoked, queued: Boolean(receipt) };
}

/**
 * Studio's `/api/providers/*` (the editor page, with the launch key like the rest of the API). Each answers the state:
 *   GET    /api/providers           → { providers: [{ id, name, verbs, models: { verb: [{ id, name }] }, keysUrl, pricingUrl, env,
 *                                       keyless?, noKey?, source: 'file' | 'env' | null, last4, account, profile? (OpenFilm: { name, avatar }),
 *                                       others? (OpenFilm: the other accounts signed in here, [{ id, account, profile? }]) }],
 *                                       catalog: { verb: [{ key, name, maker, ways: [{ via, model, pays, ready }], recommended? }] },
 *                                       defaults: { verb: { key, via, model, chosen } | { off: true } | null },
 *                                       use: { verb: provider id | null }  (who runs it now),
 *                                       model: { verb: model id | null }  (its id there),
 *                                       librarySearch: 'openfilm' | null }
 *   POST   /api/providers/openfilm/refresh   retry the missing media catalog without reconnecting the account
 *   PUT    /api/providers/:id/key   { key }               the key kept for that provider
 *   PUT    /api/providers/:id/key   { env: true }         the environment's key used for it again
 *   PUT    /api/providers/:id/key   { key: '' }           a keyless provider connected without a key
 *   DELETE /api/providers/:id/key                         disconnected: the kept key forgotten, the environment's
 *                                                         not used (until it is connected again)
 *   PUT    /api/providers/use       { verb, key, via? }  the model that kind of media is made with, by its key
 *                                       (catalog.mjs), run its first ready way; `via`: that way, chosen too
 *   PUT    /api/providers/use       { verb, provider, model? }  the same by who runs it (an id, or null: none),
 *                                       and with which of its models (its first when none is given)
 *   PUT    /api/providers/library-search { on }  the library searched by meaning at OpenFilm's service (on, the
 *                                       default) or by its words alone
 *   POST   /api/providers/:id/billing → {}, the provider's own page for its balance opened in the person's browser
 *   POST   /api/providers/:id/sign-in  { add? }  a provider with `signIn`: its website opened in the person's browser to
 *                                       sign in (sign-in.mjs); the state's `signingIn` says who is waiting, and why
 *                                       the last one failed; the key it gives is kept like a pasted one, with
 *                                       `account` (the email it is connected as), and is the account used from then
 *                                       on. `add`: the account signed in before stays signed in (`others`); else it
 *                                       is replaced, its key revoked (accounts.mjs)
 *   POST   /api/providers/:id/sign-in/cancel  the waiting sign-in dropped
 *   GET    /api/providers/:id/accounts → { accounts: [{ id, account, current, profile? }] }  the accounts signed in to
 *                                       it here, the one in use first, then the last used
 *   POST   /api/providers/:id/accounts/:account/use   that account used from now on (the one in use stays signed in)
 *   DELETE /api/providers/:id/accounts/:account       forget the account here and revoke its device key.
 *                                       OpenFilm local-first: headers confirm removal, body confirms revocation.
 *   (DELETE /api/providers/:id/key signs a signed-in provider out of the account in use, the same way)
 *   POST   /api/providers/custom   { name, url, key?, auth?, note? }   one of the person's own services added
 *                                       (custom-services.mjs); the state has `custom: [{ id, name, url, auth, note,
 *                                       last4 }]`
 *   PUT    /api/providers/custom/:id  the same fields, changed (no `key`: kept as it is; '': none)
 *   DELETE /api/providers/custom/:id  taken away
 * @param {Req} req @param {Res} res @param {string[]} parts the path after /api/providers
 * @param {{ openBrowser: (url: string) => void, logoutRetries?: LogoutRetries }} options
 */
export async function providersRoute(req, res, parts, { openBrowser, logoutRetries }) {
  await servicesReady();
  if (!parts.length && req.method === 'GET') return json(res, 200, await state());
  if (parts.length === 2 && parts[0] === 'openfilm' && parts[1] === 'refresh' && req.method === 'POST') {
    if (modelsStatus() === 'unavailable') void openfilm.refresh?.({ force: true });
    return json(res, 200, await state());
  }
  if (parts.length === 2 && parts[0] === 'openfilm' && parts[1] === 'pending-logout') {
    if (req.method === 'POST') await logoutRetries?.retry();
    else if (req.method === 'DELETE') await logoutRetries?.dismissReminder();
    else if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed');
    return json(res, 200, logoutRetries ? await logoutRetries.status() : { pending: false });
  }
  if (parts.length === 2 && parts[0] === 'openfilm' && parts[1] === 'account' && req.method === 'GET') return json(res, 200, await localAccount());
  /* the person's ComfyUI: where it is, and the workflows it runs (comfyui.mjs); one added connects it again */
  if (parts[0] === 'comfyui' && (parts.length === 1 || parts[1] === 'workflows')) {
    return comfyuiRoute(req, res, parts.slice(1), async () => {
      await changeSettings((s) => { s.off = s.off.filter((id) => id !== comfyui.id); });
      await freshProviders();
    });
  }
  if (parts[0] === 'custom' && parts.length <= 2) {
    const id = parts[1] ?? null;
    if (id === null ? req.method !== 'POST' : req.method !== 'PUT' && req.method !== 'DELETE') throw new HttpError(405, 'POST to add, PUT or DELETE one');
    const input = req.method === 'DELETE' ? {} : /** @type {Record<string, unknown>} */ (await readJson(req));
    try {
      await changeSettings((s) => {
        s.custom = req.method === 'DELETE' ? s.custom.filter((c) => c.id !== id) : withService(s.custom, id, input);
      });
    } catch (e) {
      const status = /** @type {{ status?: number }} */ (e)?.status;
      if (status) throw new HttpError(status, /** @type {Error} */ (e).message);
      throw e;
    }
    return json(res, 200, await state());
  }
  if (parts.length === 2 && parts[1] === 'billing' && req.method === 'POST') {
    const provider = OWN.find((p) => p.id === parts[0]);
    if (!provider) throw new HttpError(404, 'no such provider');
    openBrowser(provider.billingUrl);
    return json(res, 200, {});
  }
  if (parts[1] === 'sign-in' && req.method === 'POST' && parts.length <= 3) {
    const provider = OWN.find((p) => p.id === parts[0]);
    if (!provider?.signIn) throw new HttpError(404, 'no such provider to sign in to');
    if (parts[2] === 'cancel') cancelSignIn();
    else if (parts.length === 2) {
      const id = provider.id;
      const { add } = /** @type {{ add?: unknown }} */ (await readJson(req));
      const signing = /** @type {Provider & { signIn: NonNullable<Provider['signIn']> }} */ (provider);
      await startSignIn(signing, {
        openBrowser,
        add: add === true,
        desktop: canKeepAccountView(),
        done: async ({ key, email, accountToken }, current) => {
          let dropped = /** @type {string[]} */ ([]);
          await changeSettings((s) => {
            // Recheck at the start of the atomic write, after any queued settings changes.
            if (!current()) throw new Error('Sign-in cancelled.');
            dropped = signedIn(s, id, { key, email }, { add: add === true });
            if (id === 'openfilm' && accountToken) keepAccountView(s, accountToken);
            s.off = s.off.filter((x) => x !== id);
          }, undefined, current);
          /* kept: the sign-in ends now and the app shows the account at once; what the service offers is read again
             after, and a key replaced (the same account signed in again, or the one before when not adding), of no use
             now, revoked */
          void (async () => {
            await Promise.resolve(provider.refresh?.({ force: true })).catch(() => {});
            await Promise.all(dropped.map((old) => signOut(signing, old)));
          })();
        },
      });
    } else throw new HttpError(404, 'no such API');
    return json(res, 200, await state());
  }
  if (parts[1] === 'accounts' && parts.length <= 4) {
    const provider = OWN.find((p) => p.id === parts[0]);
    if (!provider?.signIn) throw new HttpError(404, 'no such provider to sign in to');
    if (parts.length === 2 && req.method === 'GET') {
      const settings = await readSettings(undefined, { strict: true });
      const others = await otherAccounts(provider, settings, { fresh: true });
      const current = signedInAccounts(settings, provider.id).find((a) => a.current);
      const profile = current && provider.id === 'openfilm' ? await accountProfile(current.key) : null;
      return json(res, 200, { accounts: [
        ...(current ? [{ id: current.id, account: current.email, current: true, ...(profile ? { profile } : {}) }] : []),
        ...others.map((a) => ({ ...a, current: false })),
      ] });
    }
    const account = parts[2] ?? '';
    if (parts.length === 4 && parts[3] === 'use' && req.method === 'POST') {
      let found = false;
      await changeSettings((s) => {
        found = useAccount(s, provider.id, account);
        if (found) s.off = s.off.filter((x) => x !== provider.id);
      });
      if (!found) throw new HttpError(404, 'That account is not signed in here.');
      return json(res, 200, await state());
    }
    if (parts.length === 3 && req.method === 'DELETE') {
      const { revoked, queued } = await signOutOf(provider, account, logoutRetries);
      if (provider.id === 'openfilm' && req.headers['x-openfilm-sign-out'] === 'local-first') {
        // Headers acknowledge the atomic write. The body reports only the remote outcome.
        res.writeHead(200, { 'x-openfilm-sign-out': 'local', 'content-type': 'application/json',
          'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
        res.flushHeaders();
        const confirmed = await revoked;
        res.end(JSON.stringify({ revoked: confirmed, ...(!confirmed && queued ? { pending: true } : {}) }));
        return;
      }
      await revoked;
      return json(res, 200, await state());
    }
    throw new HttpError(404, 'no such API');
  }
  if (parts.length === 2 && parts[1] === 'key') {
    const provider = OWN.find((p) => p.id === parts[0]);
    if (!provider) throw new HttpError(404, 'no such provider');
    if (req.method === 'PUT') {
      const body = /** @type {{ key?: unknown, env?: unknown }} */ (await readJson(req));
      const on = (/** @type {import('../keys.mjs').ProviderSettings} */ s) => { s.off = s.off.filter((id) => id !== provider.id); };
      if (body.env === true) {
        if (!envKey(provider)) throw new HttpError(400, `${provider.env} is not set here`);
        await provider.refresh?.();
        await changeSettings((s) => { on(s); });
        return json(res, 200, await state());
      }
      let key;
      try { key = (provider.keyless || provider.ready) && body.key === '' ? '' : cleanKey(body.key); if (key) await provider.checkKey?.(key); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
      await provider.refresh?.();
      /* one that takes no key at all (`ready`) is connected again by being on, with nothing kept */
      await changeSettings((s) => {
        if (!provider.ready) {
          // A pasted key has no verified link to the previously signed-in email.
          if (provider.id === 'openfilm' && s.keys[provider.id] !== key) delete s.accounts[provider.id];
          s.keys[provider.id] = key;
        }
        on(s);
      });
      return json(res, 200, await state());
    }
    if (req.method === 'DELETE') {
      const { revoked } = await signOutOf(provider, null, logoutRetries);
      await revoked;
      return json(res, 200, await state());
    }
  }
  /* the agent, model and thinking that translate (subtitles, posts, comments): { model: { agent, options } | null },
     or { off: true }: nothing translates */
  if (parts.length === 1 && parts[0] === 'translate-with' && req.method === 'PUT') {
    const { model, off } = /** @type {{ model?: unknown, off?: unknown }} */ (await readJson(req));
    if (off === true) {
      await changeSettings((s) => { s.translateOff = true; });
      return json(res, 200, await state());
    }
    const chosen = model == null ? null : translateWithOf(model);
    if (model != null && !chosen) throw new HttpError(400, 'model: { agent, options } as the agent\'s model picker says it, or null');
    await changeSettings((s) => { s.translateWith = chosen; s.translateOff = false; });
    return json(res, 200, await state());
  }
  /* what hears a person speak: { model }, one of Local services' that hear speech, or null (OpenFilm's service) */
  if (parts.length === 1 && parts[0] === 'voice-input' && req.method === 'PUT') {
    const { model } = /** @type {{ model?: unknown }} */ (await readJson(req));
    if (model !== null && !voiceModels(await readSettings()).some((m) => m.id === model)) throw new HttpError(400, 'model: a model that hears speech, installed on this computer and on, or null (OpenFilm\'s)');
    await changeSettings((s) => { s.voiceInput = /** @type {string | null} */ (model); });
    return json(res, 200, await state());
  }
  if (parts.length === 1 && parts[0] === 'library-search' && req.method === 'PUT') {
    const { on } = /** @type {{ on?: unknown }} */ (await readJson(req));
    if (typeof on !== 'boolean') throw new HttpError(400, 'on: true (OpenFilm searches it by meaning) or false (by its words)');
    await changeSettings((s) => { s.libraryOff = !on; });
    return json(res, 200, await state());
  }
  if (parts.length === 1 && parts[0] === 'use' && req.method === 'PUT') {
    await freshProviders();
    const body = /** @type {{ verb?: unknown, provider?: unknown, model?: unknown, key?: unknown, via?: unknown, off?: unknown }} */ (await readJson(req));
    const kind = USE_VERBS.find((v) => v === body.verb);
    if (!kind) throw new HttpError(400, `verb: one of ${USE_VERBS.join(', ')}`);
    /* a model by its key (catalog.mjs), run its first ready way; `via`: that way, chosen too (pinned) */
    if (typeof body.key === 'string') {
      const settings = await readSettings();
      const entry = catalogOf(OWN, settings, kind).find((e) => e.key === body.key);
      if (!entry) throw new HttpError(400, `no model ${body.key} for ${kind}`);
      const via = typeof body.via === 'string' && body.via ? body.via : null;
      const way = via ? entry.ways.find((w) => w.via === via) : wayOf(entry) ?? entry.ways[0];
      if (!way) throw new HttpError(400, `${body.key} is not run by ${String(via)}`);
      const first = OWN.find((p) => p.id === way.via)?.models?.[kind]?.[0]?.id;
      await changeSettings((s) => {
        s.use[kind] = way.via;
        if (way.model && way.model !== first) s.model[kind] = way.model; else delete s.model[kind];
        s.pin = s.pin.filter((v) => v !== kind);
        if (via) s.pin.push(kind);
      });
      return json(res, 200, await state());
    }
    /* None: nothing makes this kind, until the person chooses a model again (every kind can be turned off) */
    if (body.off === true) {
      await changeSettings((s) => { s.use[kind] = ''; delete s.model[kind]; s.pin = s.pin.filter((v) => v !== kind); });
      return json(res, 200, await state());
    }
    const { provider, model } = body;
    const id = provider == null || provider === '' ? null : String(provider);
    if (id !== null && !OWN.some((p) => p.id === id && p.verbs.includes(kind))) throw new HttpError(400, `${id} cannot do ${kind}`);
    /* the provider's model, by id; its first unless one is given */
    const models = OWN.find((p) => p.id === id)?.models?.[kind] ?? [];
    const named = model == null || model === '' ? null : models.find((m) => m.id === model);
    if (model != null && model !== '' && !named) throw new HttpError(400, `${id ?? 'no provider'} has no model ${String(model)} for ${kind}`);
    await changeSettings((s) => {
      if (id !== null || isAudioGeneration(kind)) s.use[kind] = id ?? ''; else delete s.use[kind];
      if (named && named !== models[0]) s.model[kind] = named.id; else delete s.model[kind];
      s.pin = s.pin.filter((v) => v !== kind);
    });
    return json(res, 200, await state());
  }
  throw new HttpError(404, 'no such API');
}
