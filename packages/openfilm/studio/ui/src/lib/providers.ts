/**
 * The person's own keys for media services and who makes each kind of media, with which model ("fal.ai · Seedance 2.0"), as Settings → Services shows them.
 *
 * Studio's server keeps the keys (studio/server/keys.mjs): this page sends a key once, when it is added, and only ever
 * gets back where a key comes from and its last four characters.
 */
import React from 'react';
import { studioHost } from './host.ts';
import { currentLanguage, lookup, useLanguage, type Language } from '../i18n/index.ts';
import { accountOf } from './account.ts';

export type ProviderVerb = 'voice' | 'tts' | 'sts' | 'sfx' | 'music' | 'asr' | 'cutout' | 'image-search' | 'video-search' | 'image' | 'video' | 'translate' | 'web-search' | 'web-fetch';


export interface OwnProvider {
  id: string;
  name: string;
  verbs: ProviderVerb[];
  /** the models it can make each kind of media with, its default first, each with the name people know it by; `legacy`: a
      newer one took its place, so no menu lists it */
  models: Partial<Record<ProviderVerb, { id: string; name: string; spec?: import('./make').ModelSpec; legacy?: boolean }[]>>;
  /** the provider's page for making a key */
  keysUrl: string;
  /** the provider's own pricing page */
  pricingUrl: string;
  /** the environment variable a key is (or would be) read from */
  env: string;
  /** it works without a key: connected with one click, a key added for higher limits (then it has `last4`) */
  keyless?: boolean;
  /** it takes no key at all (a local service): connected and disconnected with one click, never asked for a key */
  noKey?: boolean;
  /** one the person (or their agent) added on this computer, not built in */
  added?: boolean;
  /**
   * what its plugin says of it (src/service-manifest.mjs; none for the kernel's two, OpenFilm and Local services): its
   * name and what it is in each language, its website, and the service it is shown as part of (its plugin id)
   */
  title?: Record<string, string>;
  summary?: Record<string, string>;
  site?: string;
  group?: string;
  /** its plugin's own icon (its address at Studio), drawn where Studio has no mark of its own for it */
  icon?: string;
  /** where its key comes from: kept by Studio, the environment, or none (not connected) */
  source: 'file' | 'env' | null;
  /** the environment has a key for it, connected or not: connecting can use that one */
  envKey: boolean;
  last4: string | null;
  /** connected by signing in on its website instead of pasting a key (OpenFilm) */
  signIn: boolean;
  /** signed in: the account's email */
  account: string | null;
  /** signed in to OpenFilm: the account's name and picture as its website shows them (studio/server/account-profile.mjs) */
  profile?: { name: string | null; avatar: string | null };
  /** OpenFilm: the other accounts signed in on this computer, the last used first, switched to at once (studio/server/accounts.mjs) */
  others?: OtherAccount[];
  /** The saved account credential was rejected by OpenFilm; reconnect in either Agents or Services. */
  connectionError?: string;
}

/** Another account signed in here: `id` names it for switching to or signing out of it; `account`, its email. */
export interface OtherAccount {
  id: string;
  account: string | null;
  profile?: { name: string | null; avatar: string | null };
}

/**
 * One of the person's custom services (studio/server/custom-services.mjs): any service at an address, reached by their
 * agent with `openfilm media get call`. `auth`: the header its key goes in when the agent does not place it ({key}).
 */
export interface OwnService {
  id: string;
  name: string;
  url: string;
  auth: string;
  note: string;
  last4: string | null;
}

/** What Settings sends for a service: no `key` keeps the one it has, '' takes it away; no `auth` keeps where it goes. */
export type OwnServiceFields = { name: string; url: string; auth?: string; note: string; key?: string };

export interface ProvidersState {
  providers: OwnProvider[];
  /** the person's own services */
  custom: OwnService[];
  /** the models of each kind of media, one entry per model with its ways (lib/models) */
  catalog: Record<string, import('./models').CatalogModel[]>;
  /** what each kind of media is made with now (lib/models) */
  defaults: Record<string, import('./models').MadeWith>;
  /** who runs each kind of media now: a provider id, or null (it cannot run now) */
  use: Record<string, string | null>;
  /** the model each kind of media is made with, its id where it runs */
  model: Record<string, string | null>;
  /** a sign-in waiting for the person's browser (`provider`; `adding`: another account, the one in use kept), and why the last one failed */
  signingIn: { provider: string | null; adding?: boolean; error: string | null; errorFor: string | null };
  /** who searches the library by meaning: OpenFilm's service ('openfilm', the default), or none (its words alone) */
  librarySearch: string | null;
  /** the agent, model and thinking that translate (subtitles, posts, comments); none: the agent the chat is on (a Studio of before says nothing) */
  translateWith?: { agent: string; options: Record<string, string | number | boolean> } | null;
  /** translating turned off (None): nothing translates subtitles, posts or comments */
  translateOff?: boolean;
}

/**
 * Services that are one to the person, as their plugins say (a service's `group`: Volcengine's Ark, with Seedance and
 * Seedream, and its Doubao Speech are made, keyed and billed in the one Volcengine console, though each takes its own
 * key): one chip and one card (a part for each key), named by the first. Read from what Studio says (`publish`).
 */
export let PROVIDER_GROUPS: Readonly<Record<string, readonly string[]>> = {};
/** The groups the services are in, by what each says it is shown with: each group's first, then the others in order. */
export function groupsOf(providers: readonly Pick<OwnProvider, 'id' | 'group'>[]): Record<string, readonly string[]> {
  const out: Record<string, string[]> = {};
  for (const p of providers) {
    if (!p.group || p.group === p.id || !providers.some((x) => x.id === p.group)) continue;
    (out[p.group] ??= [p.group]).push(p.id);
  }
  return out;
}
/** The service a provider is shown as: its group's first, else itself (among `providers`, else as Studio last said). */
export const groupLead = (id: string, providers?: readonly Pick<OwnProvider, 'id' | 'group'>[]): string =>
  Object.entries(providers ? groupsOf(providers) : PROVIDER_GROUPS).find(([, ids]) => ids.includes(id))?.[0] ?? id;
/** A shown service's providers: its group's, else itself alone. */
export function membersOf<P extends Pick<OwnProvider, 'id' | 'group'>>(id: string, providers: readonly P[]): P[] {
  const ids = groupsOf(providers)[id] ?? [id];
  return ids.map((x) => providers.find((p) => p.id === x)).filter((p): p is P => Boolean(p));
}
/**
 * The providers as the person sees them: each group one, its first standing for all (connected when any is, making
 * what any makes).
 */
export function foldGroups(providers: readonly OwnProvider[]): OwnProvider[] {
  const groups = groupsOf(providers);
  return providers.flatMap((p) => {
    const lead = groupLead(p.id, providers);
    if (lead === p.id && !groups[p.id]) return [p];
    if (lead !== p.id) return providers.some((x) => x.id === lead) ? [] : [p];
    const members = membersOf(p.id, providers);
    return [{ ...p, source: members.find((m) => m.source)?.source ?? null, verbs: [...new Set(members.flatMap((m) => m.verbs))],
      models: Object.assign({}, ...members.map((m) => m.models)) as OwnProvider['models'] }];
  });
}

/**
 * The services Settings › Services shows first, in this order: OpenFilm's own, then the third-party ones that come with
 * OpenFilm (lib/models COMES_WITH, their plugins' `comesWith`). Every other waits behind "N more" there.
 */
export const RECOMMENDED_PROVIDERS = ['openfilm', 'openai', 'google', 'elevenlabs'];

/**
 * The providers in the order Services lists them: the connected ones first, then the others; within each, the
 * recommended ones in RECOMMENDED_PROVIDERS' order, then the rest by name. `more`: the others not recommended, which
 * wait behind "N more".
 */
export function providerOrder<P extends Pick<OwnProvider, 'id' | 'name' | 'source'>>(providers: readonly P[]) {
  const rank = (p: P) => { const at = RECOMMENDED_PROVIDERS.indexOf(p.id); return at === -1 ? RECOMMENDED_PROVIDERS.length : at; };
  const sorted = [...providers].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const connected = sorted.filter((p) => p.source);
  const others = sorted.filter((p) => !p.source);
  return {
    connected,
    recommended: others.filter((p) => RECOMMENDED_PROVIDERS.includes(p.id)),
    more: others.filter((p) => !RECOMMENDED_PROVIDERS.includes(p.id)),
  };
}

/**
 * Microsoft Azure's services, each set up with its own key and its resource's region (they are not one key, as
 * Google's are): Azure AI Speech makes the voice-over. More go here as OpenFilm uses them.
 */
export const AZURE_SERVICES = [{ id: 'speech', name: 'Azure AI Speech', verbs: ['tts'] as ProviderVerb[] }];

/** An Azure service's key as the server takes it: `<region>:<key>`; null while the region is not one (eastus, …). */
export function azureKey(region: string, key: string): string | null {
  const place = region.trim().toLowerCase();
  return /^[a-z0-9]+$/.test(place) && key.trim() ? `${place}:${key.trim()}` : null;
}


/** Pair a native DashScope HTTPS host with its key without changing how Studio stores credentials. */
export function dashscopeKey(address: string, key: string): string | null {
  const token = key.trim();
  if (!token) return null;
  const base = address.trim();
  if (!base) return token;
  try {
    const url = new URL(base.includes('://') ? base : `https://${base}`);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash
        || !['', '/api/v1'].includes(url.pathname.replace(/\/+$/, ''))) return null;
    return `${url.hostname}:${token}`;
  } catch {
    return null;
  }
}

/** Whether any provider here, connected or not, can make `verb`. */
export const offered = (state: ProvidersState, verb: ProviderVerb) => state.providers.some((p) => p.verbs.includes(verb));

/** The kinds of media the person chooses a provider for, in the order they are listed. */
export const USE_VERBS: ProviderVerb[] = ['tts', 'sts', 'music', 'sfx', 'asr', 'image', 'image-search', 'video', 'video-search', 'translate', 'web-search'];
/**
 * Every kind Settings › Services lets the person choose what makes: media, and web search for an agent that has none
 * of its own. Translating subtitles is the agent's model's work.
 */
export const SERVICE_VERBS: ProviderVerb[] = ['tts', 'sts', 'music', 'sfx', 'asr', 'cutout', 'image', 'image-search', 'video', 'video-search', 'web-search'];

/** Each provider's website, as its card links it. */
/** OpenFilm's own website (its account's pages); every other service's is its plugin's (`site`, siteOf). */
export const PROVIDER_SITES: Readonly<Record<string, string>> = { openfilm: 'openfilm.dev' };

async function call<T = ProvidersState>(path: string, init?: { method?: string; json?: unknown; signal?: AbortSignal }): Promise<T> {
  const res = await fetch(`/api/providers${path}`, {
    method: init?.method ?? 'GET',
    cache: 'no-store',
    signal: init?.signal,
    headers: init?.json === undefined ? undefined : { 'content-type': 'application/json' },
    body: init?.json === undefined ? undefined : JSON.stringify(init.json),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Studio answered ${res.status}`);
  return body as T;
}

/* Settings and the preloaded canvas live at the same time. They read one snapshot, even while a sign-in is waiting
   in the browser. Other tabs get an invalidation only; they read their own state from Studio. */
let snapshot: ProvidersState | null = null;
let revision = 0;
let reading: { revision: number; result: Promise<void> } | null = null;
let poll: number | undefined;
let channel: BroadcastChannel | undefined;
let stopAgents: (() => void) | undefined;
const subscribers = new Set<() => void>();
const current = () => snapshot;
const announce = () => channel?.postMessage('changed');
const refresh = () => { void readProviders().catch(() => {}); };
const invalidate = () => { revision++; refresh(); };
const refreshVisible = () => { if (document.visibilityState === 'visible') refreshNow(); };
/* back in the window (from the browser a sign-in opened): read again, and a sign-in waiting asked of at once */
const refreshNow = () => { refresh(); if (snapshot?.signingIn?.provider) void checkSignIn(); };

function followSignIn() {
  if (subscribers.size && snapshot?.signingIn?.provider) {
    poll ??= window.setInterval(() => void checkSignIn(), 1000);
  } else if (poll !== undefined) {
    window.clearInterval(poll);
    poll = undefined;
  }
}

/* A sign-in waiting in the browser, asked of Studio's own account every second: what Studio keeps, no network. The
   moment it ended, the account signed in shows, and everything is read again under it. The whole state reaches
   OpenFilm's service and others, seconds that read as the app not noticing the browser said yes; it is still read
   every few seconds meanwhile, as before. */
let checkingSignIn = false;
let signInChecks = 0;
async function checkSignIn() {
  if (checkingSignIn) return;
  checkingSignIn = true;
  try {
    const local = await call<LocalAccount>('/openfilm/account', { signal: AbortSignal.timeout(4000) });
    const was = snapshot;
    if (!was?.signingIn?.provider) return;
    if (!local.account || !local.signingIn || local.signingIn.provider) {
      if (++signInChecks % 3 === 0) refresh();
      return;
    }
    /* a read begun before it ended does not put the waiting back */
    revision++;
    publish(withAccount(was, local));
    refresh();
  } catch { refresh(); }
  finally { checkingSignIn = false; }
}

/** The state with OpenFilm's account as Studio keeps it now, and how its sign-in ended. */
function withAccount(state: ProvidersState, local: LocalAccount): ProvidersState {
  return {
    ...state,
    signingIn: local.signingIn,
    providers: state.providers.map((p) => {
      if (p.id !== 'openfilm') return p;
      const { profile: _profile, others: _others, connectionError: _error, ...rest } = p;
      return { ...rest, ...local.account };
    }),
  };
}

/**
 * The OpenFilm account in use as this page last heard it, told to whatever keeps things per account
 * (lib/community-profiles, as the window's `openfilm:account`): another account signed in, switched to or signed out.
 */
let toldAccount: string | null | undefined;
function tellAccount(own: Pick<OwnProvider, 'source' | 'account'> | undefined) {
  if (!own || typeof window === 'undefined') return;
  const account = accountOf(own);
  if (account === toldAccount) return;
  toldAccount = account;
  window.dispatchEvent(new CustomEvent<string | null>('openfilm:account', { detail: account }));
}

function publish(next: ProvidersState) {
  if (!Array.isArray(next.providers)) throw new Error('Studio did not return the services.');
  const finished = snapshot?.signingIn?.provider && !next.signingIn?.provider;
  snapshot = next;
  PROVIDER_GROUPS = groupsOf(next.providers);
  tellAccount(next.providers.find((p) => p.id === 'openfilm'));
  followSignIn();
  for (const notify of subscribers) notify();
  if (finished) announce();
}

function readProviders() {
  if (reading?.revision === revision) return reading.result;
  const started = revision;
  const result = call('').then((next) => {
    // A read started before a successful change must not put its older state back.
    if (started === revision) publish(next);
  }).finally(() => { if (reading?.result === result) reading = null; });
  reading = { revision: started, result };
  return result;
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  if (subscribers.size === 1) {
    window.addEventListener('focus', refreshNow);
    document.addEventListener('visibilitychange', refreshVisible);
    try {
      channel = new BroadcastChannel('openfilm.providers');
      channel.onmessage = invalidate;
    } catch { /* The current tab still shares its snapshot. */ }
    let lastAccount: string | undefined;
    stopAgents = studioHost?.agents?.onChange((agents) => {
      const agent = agents.find(({ id }) => id === 'openfilm');
      const account = JSON.stringify([agent?.status, agent?.account?.email]);
      if (account !== lastAccount) {
        lastAccount = account;
        invalidate();
      }
    });
    followSignIn();
  }
  return () => {
    subscribers.delete(notify);
    if (subscribers.size) return;
    followSignIn();
    window.removeEventListener('focus', refreshNow);
    document.removeEventListener('visibilitychange', refreshVisible);
    channel?.close();
    channel = undefined;
    stopAgents?.();
    stopAgents = undefined;
  };
}

export interface ProvidersHook {
  state: ProvidersState | null;
  problem: string | null;
  /** the provider or kind of media the last change that failed was for (null: loading failed) */
  problemFor: string | null;
  /** the provider or kind of media a change is being saved for */
  busy: string | null;
  /** keep a key; resolves whether it was kept */
  saveKey: (id: string, key: string) => Promise<boolean>;
  removeKey: (id: string) => Promise<void>;
  useEnvKey: (id: string) => Promise<boolean>;
  /**
   * a provider with `signIn`: its website opened in the person's browser to sign in (`add`: another account, the one
   * in use stays signed in); `cancelSignIn` drops it
   */
  signIn: (id: string, options?: { add?: boolean }) => Promise<void>;
  cancelSignIn: (id: string) => Promise<void>;
  /** another account signed in here (OtherAccount's id) used from now on; resolves whether it is */
  switchAccount: (id: string, account: string) => Promise<boolean>;
  /** sign out of another account and report whether it succeeded */
  signOutAccount: (id: string, account: string) => Promise<boolean>;
  /** who makes that kind of media: a provider id with its model, or '' (none chosen: what can run) */
  choose: (verb: ProviderVerb, provider: string, pick?: { model?: string }) => Promise<void>;
  /** that kind of media turned off (None): nothing makes it until a model is chosen again */
  turnOff: (verb: ProviderVerb) => Promise<void>;
  /** what that kind of media is made with: a model by its key (lib/models), run its first ready way, or (`via`) that way, chosen too */
  chooseModel: (verb: ProviderVerb, key: string, via?: string) => Promise<void>;
  /** the library searched by meaning at OpenFilm's service, or by its words alone */
  setLibrarySearch: (on: boolean) => Promise<void>;
  /** the agent, model and thinking that translate; null: the agent the chat is on */
  setTranslateWith: (model: { agent: string; options: Record<string, string | number | boolean> } | null) => Promise<void>;
  /** translating turned off (None): nothing translates until an agent's model is chosen again */
  turnTranslateOff: () => Promise<void>;
  /** the state asked again (what Local services makes changed) */
  reload: () => Promise<void>;
  /** one of the person's own services added (id null) or changed; resolves whether it was kept */
  saveService: (id: string | null, fields: OwnServiceFields) => Promise<boolean>;
  removeService: (id: string) => Promise<void>;
}

/** A provider's name as the language shown says it (Doubao is 豆包 in Chinese), else its own. */
export function providerName(p: Pick<OwnProvider, 'id' | 'name' | 'title'>, language?: Language): string {
  if (p.title) return p.title[language ?? currentLanguage()] ?? p.title.en ?? p.name;
  const path = `providerNames.${p.id}`;
  const said = lookup(path, language);
  return said === path ? p.name : said;
}

/** What a service is, in a language, as its plugin says (none for the kernel's two: Studio's words say theirs). */
export const providerAbout = (p: Pick<OwnProvider, 'summary'>, language: Language): string | null => p.summary?.[language] ?? p.summary?.en ?? null;
/** A service's own icon, its plugin's, as Studio last said (none before it has, or for one without). */
export const providerIcon = (id: string): string | undefined => snapshot?.providers.find((p) => p.id === id)?.icon;
/** A service's website as people know it: its plugin's, else Studio's own for OpenFilm. */
export const siteOf = (p: Pick<OwnProvider, 'id' | 'site'>): string | undefined => p.site ?? PROVIDER_SITES[p.id];

/** The shared providers, with errors and changes in progress local to the control using them. */
export function useProviders(): ProvidersHook {
  const shared = React.useSyncExternalStore(subscribe, current, current);
  const language = useLanguage();
  const state = React.useMemo(() => shared && { ...shared, providers: shared.providers.map((p) => ({ ...p, name: providerName(p, language) })) }, [shared, language]);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [problemFor, setProblemFor] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    let timer = 0;
    /* asked again a few times when it fails: Studio restarting, or busy for a moment, must not leave Settings empty */
    const load = (attempt: number) => {
      readProviders().then(
        () => { if (live) { setProblem(null); setProblemFor(null); } },
        (e: Error) => {
          if (!live) return;
          if (attempt < 4) timer = window.setTimeout(() => load(attempt + 1), 1000 * 2 ** attempt);
          else setProblem(e.message);
        },
      );
    };
    load(0);
    return () => { live = false; window.clearTimeout(timer); };
  }, []);

  const change = React.useCallback(async (what: string, path: string, init: { method: string; json?: unknown }) => {
    setBusy(what);
    setProblem(null);
    try {
      const next = await call(path, init);
      revision++;
      publish(next);
      announce();
      return true;
    }
    catch (e) { setProblem(e instanceof Error ? e.message : String(e)); setProblemFor(what); return false; }
    finally { setBusy(null); }
  }, []);

  return {
    state, problem, problemFor, busy,
    saveKey: (id, key) => change(id, `/${encodeURIComponent(id)}/key`, { method: 'PUT', json: { key } }),
    removeKey: async (id) => { await change(id, `/${encodeURIComponent(id)}/key`, { method: 'DELETE' }); },
    useEnvKey: (id) => change(id, `/${encodeURIComponent(id)}/key`, { method: 'PUT', json: { env: true } }),
    signIn: async (id, options) => { await change(id, `/${encodeURIComponent(id)}/sign-in`, { method: 'POST', ...(options?.add ? { json: { add: true } } : {}) }); },
    switchAccount: (id, account) => change(id, `/${encodeURIComponent(id)}/accounts/${encodeURIComponent(account)}/use`, { method: 'POST' }),
    signOutAccount: (id, account) => change(id, `/${encodeURIComponent(id)}/accounts/${encodeURIComponent(account)}`, { method: 'DELETE' }),
    cancelSignIn: async (id) => { await change(id, `/${encodeURIComponent(id)}/sign-in/cancel`, { method: 'POST' }); },
    choose: async (verb, provider, pick) => { await change(verb, '/use', { method: 'PUT', json: { verb, provider: provider || null, ...pick } }); },
    turnOff: async (verb) => { await change(verb, '/use', { method: 'PUT', json: { verb, off: true } }); },
    chooseModel: async (verb, key, via) => { await change(verb, '/use', { method: 'PUT', json: { verb, key, ...(via ? { via } : {}) } }); },
    setLibrarySearch: async (on) => { await change('library-search', '/library-search', { method: 'PUT', json: { on } }); },
    setTranslateWith: async (model) => { await change('translate-with', '/translate-with', { method: 'PUT', json: { model } }); },
    turnTranslateOff: async () => { await change('translate-with', '/translate-with', { method: 'PUT', json: { off: true } }); },
    saveService: (id, fields) => change(id ?? 'custom', id ? `/custom/${encodeURIComponent(id)}` : '/custom', { method: id ? 'PUT' : 'POST', json: fields }),
    removeService: async (id) => { await change(id, `/custom/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
    /* asked again: what Local services makes changed (a model came, went, or was turned on or off) */
    reload: async () => {
      revision++;
      await readProviders().then(announce, () => {});
    },
  };
}

type LocalAccount = {
  account: Pick<OwnProvider, 'source' | 'env' | 'account' | 'keysUrl' | 'profile' | 'connectionError' | 'others'>;
  signingIn: ProvidersState['signingIn'];
};

let readingAccount: Promise<LocalAccount> | null = null;
function readLocalAccount() {
  readingAccount ??= call<LocalAccount>('/openfilm/account', { signal: AbortSignal.timeout(4000) }).then((next) => {
    if (!next.account || !next.signingIn) throw new Error('Studio did not return the OpenFilm account.');
    /* the services' own read wins once it is there */
    if (!snapshot) tellAccount(next.account);
    return next;
  }).finally(() => { readingAccount = null; });
  return readingAccount;
}

/** The local account can be shown while the shared Services snapshot is still waiting for the cloud. */
export function useOpenFilmAccount() {
  const providers = useProviders();
  const own = providers.state?.providers.find((p) => p.id === 'openfilm');
  const loaded = Boolean(own);
  const [local, setLocal] = React.useState<LocalAccount | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (loaded) return;
    let live = true;
    let timer: number | undefined;
    setFailed(false);
    const load = (retry: boolean) => {
      void readLocalAccount().then((next) => { if (live) setLocal(next); }, () => {
        if (!live) return;
        if (retry) timer = window.setTimeout(() => load(false), 750);
        else setFailed(true);
      });
    };
    load(true);
    return () => { live = false; window.clearTimeout(timer); };
  }, [loaded, attempt]);

  return {
    ...providers,
    own: own ?? local?.account,
    signingIn: providers.state?.signingIn ?? local?.signingIn,
    accountLoadFailed: !loaded && failed,
    retryAccount: () => { setFailed(false); setAttempt((n) => n + 1); },
  };
}
