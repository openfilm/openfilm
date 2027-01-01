/**
 * The models a person picks from, as Studio's server lists them (studio/server/providers/catalog.mjs): one entry per
 * model whoever runs it, each with its ways (the person's own key, their OpenFilm credits, or free: this computer, or a
 * service that needs no key), and what each kind of media is made with now (`defaults`).
 *
 * Every place that makes media shows the same model tag and menu (components/models/ModelMenu): the model, and how it
 * is paid. A pick is who runs it and its id there (`via`, `model`, as `openfilm media get` names them); a place that names
 * none follows what the kind is made with now.
 */
import { providerOrder, type OwnProvider, type ProviderVerb, type ProvidersState } from './providers.ts';

export type Pays = 'key' | 'credits' | 'free';
/** One way a model can be run: who runs it (`via`), its id there, who pays, whether it can run now. */
export interface Way { via: string; model: string; pays: Pays; ready: boolean; spec?: import('./make').ModelSpec; /** below its maker's price for a time; null: it is not; undefined: the service does not say */ offer?: import('./home-cards').Offer | null }
/** A model, one per model whoever runs it: `key` is `<maker>/<its id there>`; its ways, the person's own key first. */
export interface CatalogModel { key: string; name: string; maker: string; ways: Way[]; recommended?: true; clones?: 'also' | 'only'; dialogue?: true }
/** What a kind of media is made with now: a model and the way it runs (`via` null: it cannot run now), turned off, or nothing. */
export type MadeWith = { key: string; via: string | null; model: string; chosen: boolean } | { off: true } | null;
/** What a place picked: who runs it and its id there. */
export interface Pick { via: string; model?: string }

/** OpenFilm's own service: models run with the person's credits. */
export const CREDITS = 'openfilm';

/** A model's key from who runs it and its id there (catalog.mjs `keyOf`). */
export const keyOf = (via: string, model?: string | null) => (!model ? via : via === CREDITS ? model : `${via}/${model}`);

/** A catalog key starts with the service, which may run many brands. Match the model family across services
 * and versions, including the same key paid for with credits. A service listed on its own keeps its mark. */
export function modelBrand(key: string): string | null {
  const [service = '', ...parts] = key.replace(/^openfilm\//, '').split('/');
  const model = parts.at(-1);
  if (!model) return service;
  if (/^(?:doubao-)?(?:seedance|seedream|seed-audio|omnihuman)\b/.test(model)) return 'bytedance';
  if (/^(?:happy-?)?wan\b/.test(model)) return 'wan';
  if (/^(?:hailuo|minimax-h3)\b/.test(model)) return 'hailuo';
  if (/^gemini-nano-banana\b/.test(model)) return 'nanobanana';
  if (/^(?:gpt-image|whisper)\b/.test(model)) return 'openai';
  if (/^lyria\d*\b/.test(model)) return 'google';
  if (parts.some(id => id.startsWith('stable-audio-'))) return 'stability';
  const family = model.split('-')[0]!;
  if (['kling', 'muse', 'heygen', 'grok', 'flux', 'gemini', 'luma', 'sync', 'qwen'].includes(family)) return family;
  // These services publish their own models under the same brand.
  return ['cartesia', 'doubao', 'elevenlabs', 'fishaudio', 'inworld', 'mimo', 'openai'].includes(service) ? service : null;
}

/** The way that runs `entry` now: the first ready one, or (`via`) only that one when it is ready. */
export const wayOf = (entry: CatalogModel, via?: string | null) => entry.ways.find((w) => w.ready && (!via || w.via === via)) ?? null;

/** The models of a kind of media, OpenFilm's recommended first. */
export const modelsOf = (state: ProvidersState | null, verb: string): CatalogModel[] => state?.catalog?.[verb] ?? [];

/** What a kind of media is made with now. */
export const madeWithOf = (state: ProvidersState | null, verb: string): MadeWith => state?.defaults?.[verb] ?? null;

/**
 * What a place makes with: its own pick (run that way while it can, else another way of the same model: a board from
 * someone with their own key, opened by someone with credits), or (`following`) what the kind is made with now.
 * null: neither names a model here.
 */
export function resolvePick(state: ProvidersState | null, verb: string, pick?: Pick | null): { entry: CatalogModel; way: Way | null; following: boolean } | null {
  const models = modelsOf(state, verb);
  if (pick?.via) {
    const entry = models.find((e) => e.key === keyOf(pick.via, pick.model));
    if (entry) return { entry, way: wayOf(entry, pick.via) ?? wayOf(entry), following: false };
  }
  const now = madeWithOf(state, verb);
  if (!now || 'off' in now) return null;
  const entry = models.find((e) => e.key === now.key);
  return entry ? { entry, way: (now.via && entry.ways.find((w) => w.via === now.via && w.ready)) || null, following: true } : null;
}

/** The pick that runs `entry` a way (its first ready one unless one is given), as a place keeps it. */
export const pickOf = (entry: CatalogModel, way?: Way | null): Pick => {
  const w = way ?? wayOf(entry) ?? entry.ways[0]!;
  return w.model ? { via: w.via, model: w.model } : { via: w.via };
};

/** The other ready way of a model (credits when it runs with the person's key, and the other way around), if any. */
export const otherWayOf = (entry: CatalogModel, way: Way | null) => (way ? entry.ways.find((w) => w.ready && w.via !== way.via && w.pays !== way.pays) ?? null : null);

/** A model as a menu lists it under its service: its id there ('' for a service that names none: itself), its name, what it makes. */
export interface MenuModel { id: string; name: string; spec?: import('./make').ModelSpec }

/**
 * The services that come with OpenFilm: its own two (OpenFilm's account, this computer's models) and the third-party
 * ones listed first (OpenAI, Google, ElevenLabs). Every other service is listed too, after them.
 */
export const BUILT_IN_SERVICES = ['openfilm', 'local'] as const;
export const COMES_WITH = ['openfilm', 'openai', 'google', 'elevenlabs'] as const;

const kindOf = (verb: string) => (verb === 'voice' ? 'tts' : verb === 'web-fetch' ? 'web-search' : verb) as ProviderVerb;

/**
 * A kind's models by service, as a model menu lists them: the connected services (OpenFilm's own first), each with its
 * models; then those not connected (the recommended first: lib/providers providerOrder), whose models connecting would
 * bring. A model a newer one took the place of is not listed; what already makes with it shows it (shownPickOf).
 * `filter`: only the models a place can use.
 */
export function menuGroupsOf(state: ProvidersState | null, verb: string, filter?: (model: MenuModel) => boolean) {
  const kind = kindOf(verb);
  const order = providerOrder((state?.providers ?? []).filter((p) => p.verbs.includes(kind)));
  const group = (p: OwnProvider) => {
    const named = (p.models[kind] ?? []).filter((m) => !m.legacy).map((m) => ({ id: m.id, name: m.name, ...(m.spec ? { spec: m.spec } : {}) }));
    const models: MenuModel[] = named.length ? named : [{ id: '', name: p.name }];
    return { id: p.id, name: p.name, models: filter ? models.filter(filter) : models };
  };
  return {
    connected: order.connected.map(group).filter((g) => g.models.length),
    /* not connected: every other service, each opening its card to connect it */
    waiting: [...order.recommended, ...order.more].map(group).filter((g) => g.models.length),
  };
}

/**
 * What a place shows it makes with: its own pick (the service and its model there, the service's first when it names
 * none), else what the kind is made with now while that can run. null: nothing.
 */
export function shownPickOf(state: ProvidersState | null, verb: string, pick?: Pick | null): { via: string; model: string; name: string; service: string } | null {
  const kind = kindOf(verb);
  let via: string;
  let model: string;
  if (pick?.via) { via = pick.via; model = pick.model ?? ''; }
  else {
    const now = madeWithOf(state, kind);
    if (!now || 'off' in now || !now.via) return null;
    via = now.via;
    model = now.model;
  }
  const provider = state?.providers.find((p) => p.id === via);
  if (!provider) return null;
  const models = provider.models[kind] ?? [];
  const m = model ? models.find((x) => x.id === model) : models[0];
  return { via, model: m?.id ?? model, name: m?.name ?? provider.name, service: provider.name };
}

/** A maker's name: the service's own when Studio has it, else its id, capitalized. */
export function makerName(state: ProvidersState | null, maker: string): string {
  return state?.providers.find((p) => p.id === maker)?.name ?? (maker ? maker[0]!.toUpperCase() + maker.slice(1) : maker);
}

/**
 * Where a model that cannot run now is connected, the simplest first: the OpenFilm account (credits) when it runs
 * the model; else its maker's own service (a key), when Studio has it; else nowhere here.
 */
export function connectOf(state: ProvidersState | null, entry: CatalogModel): { provider: string } | null {
  if (entry.ways.some((w) => w.pays === 'credits')) return { provider: CREDITS };
  const own = entry.ways.find((w) => w.pays === 'key' || (w.pays === 'free' && w.via !== CREDITS));
  return own && state?.providers.some((p) => p.id === own.via) ? { provider: own.via } : null;
}
