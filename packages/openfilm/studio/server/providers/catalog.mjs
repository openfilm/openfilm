// @ts-check
/**
 * The models a person picks from: one entry per model, whoever runs it, with the ways it can be run (Settings → Services,
 * the model tag on every place that makes media, and `openfilm media get` alike).
 *
 * A model is named by its key, `<maker>/<its id at the maker>`: `elevenlabs/eleven_v4`, `fal/fal-ai/flux-2-pro`,
 * `local/whisper-small`. OpenFilm's service names the models it runs the same way (`openrouter/bytedance/seedance-2.0`),
 * so a model OpenFilm runs and the same model at its maker are one entry with two ways. A service that names no models
 * (a search) is one entry keyed by its own id.
 *
 * A way is who runs it and who pays: the person's own key at the maker (`key`), the person's OpenFilm credits
 * (`credits`), or nobody (`free`: on this computer, or a service that needs no key). The ways are tried in that order:
 * the person's own key first, then credits, while each is ready (connected, and for this computer installed and on).
 *
 * What each kind of media is made with (`defaultOf`): the model the person chose (Settings, or "Set as default"), run
 * the first ready way unless they chose the way too (`pin`); else OpenFilm's recommended model for it (the first its
 * service lists), else the first model that can run. A chosen model that cannot run now stays chosen: it is shown as
 * such, never swapped for another model. So is a service that no longer makes the kind.
 *
 *   catalogOf(providers, settings, 'video')   → [{ key, name, maker, ways: [{ via, model, pays, ready }], recommended? }]
 *   defaultOf(providers, settings, 'video')   → { key, via, model, chosen } | { off: true } | null (via null: it cannot run now)
 *   wayOf(entry, via?)                         → the way that runs it now (`via`: only that one), or null
 *
 * Pure: reads the providers and the settings it is given.
 */
import { kindOf, modelFor, providerKey } from '../keys.mjs';

/**
 * @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb
 * @typedef {import('../keys.mjs').ProviderSettings} ProviderSettings
 * @typedef {'key' | 'credits' | 'free'} Pays
 * @typedef {{ share: number, until: string }} Offer below its maker's price for a time: how much of it is paid, until when
 * @typedef {{ via: string, model: string, pays: Pays, ready: boolean, spec?: import('./contract.mjs').ModelSpec, offer?: Offer | null }} Way
 * @typedef {{ key: string, name: string, maker: string, ways: Way[], recommended?: true, clones?: 'also' | 'only', dialogue?: true }} CatalogModel
 * @typedef {{ key: string, via: string | null, model: string, chosen: boolean }} Choice
 */

/** OpenFilm's own service: models run with the person's credits. */
export const CREDITS = 'openfilm';
/** Who pays, in the order a model's ways are tried. */
const PAYS_ORDER = /** @type {Pays[]} */ (['key', 'free', 'credits']);

/** A model's key from who runs it and its id there. */
export const keyOf = (/** @type {string} */ via, /** @type {string} */ model) => (!model ? via : via === CREDITS ? model : `${via}/${model}`);
/** Who makes a model, from its key. */
export const makerOf = (/** @type {string} */ key) => (key.includes('/') ? key.slice(0, key.indexOf('/')) : key);

/** A model's name without its maker's in front ("ElevenLabs Eleven v4" is "Eleven v4" of ElevenLabs), as a menu shows the maker beside it. */
function plainName(/** @type {string} */ name, /** @type {Provider | undefined} */ maker) {
  const lead = maker ? `${maker.name} ` : '';
  return lead && name.toLowerCase().startsWith(lead.toLowerCase()) && name.length > lead.length ? name.slice(lead.length) : name;
}

/** Whether a service takes no key at all: it runs on this computer, or is open to everyone (its key would go to no host). */
export const takesNoKey = (/** @type {Provider} */ provider) => Boolean(provider.ready || (provider.keyless && !provider.key?.hosts.length));

/** How `provider` is paid now: the person's credits, nobody (this computer, or no key needed), or their own key. */
function paysOf(/** @type {Provider} */ provider, /** @type {ProviderSettings} */ settings) {
  if (provider.id === CREDITS) return 'credits';
  if (provider.ready) return 'free';
  const key = providerKey(provider, settings);
  return provider.keyless && (!key || key.key === '') ? 'free' : 'key';
}

/**
 * Every model of a kind of media, one entry each, OpenFilm's first (its recommended one leading), then the others' in
 * the providers' order.
 * @param {readonly Provider[]} providers @param {ProviderSettings} settings @param {string} verb
 * @returns {CatalogModel[]}
 */
export function catalogOf(providers, settings, verb) {
  const kind = /** @type {Verb} */ (kindOf(verb));
  const credits = providers.find((p) => p.id === CREDITS);
  const order = credits ? [credits, ...providers.filter((p) => p !== credits)] : [...providers];
  /** @type {Map<string, CatalogModel>} */
  const byKey = new Map();
  for (const provider of order) {
    /* this computer's lists only the models installed and on (local.mjs) */
    if (!/** @type {readonly string[]} */ (provider.verbs).includes(kind)) continue;
    const ready = Boolean(providerKey(provider, settings));
    const pays = paysOf(provider, settings);
    const models = provider.models?.[kind] ?? [];
    /* a service that names no models is one entry, itself */
    const list = models.length ? models : [{ id: '', name: provider.name }];
    list.forEach((m, at) => {
      const key = keyOf(provider.id, m.id);
      let entry = byKey.get(key);
      const maker = provider.id === CREDITS ? makerOf(m.id) : provider.id;
      if (!entry) {
        entry = { key, name: plainName(m.name, providers.find((p) => p.id === maker)), maker, ways: [] };
        if (provider === credits && at === 0) entry.recommended = true;
        const more = /** @type {{ clones?: 'also' | 'only', dialogue?: boolean }} */ (m);
        if (more.clones) entry.clones = more.clones;
        if (more.dialogue) entry.dialogue = true;
        byKey.set(key, entry);
      }
      /* the maker's own name for its model, when the maker is here too */
      else if (provider.id === maker && m.id) entry.name = m.name;
      const { spec, offer } = /** @type {{ spec?: import('./contract.mjs').ModelSpec, offer?: Offer | null }} */ (m);
      entry.ways.push({ via: provider.id, model: m.id, pays, ready, ...(spec ? { spec } : {}), ...(offer !== undefined ? { offer } : {}) });
    });
  }
  const entries = [...byKey.values()];
  for (const e of entries) e.ways.sort((a, b) => PAYS_ORDER.indexOf(a.pays) - PAYS_ORDER.indexOf(b.pays));
  /* the recommended one first; the rest as they came */
  return [...entries.filter((e) => e.recommended), ...entries.filter((e) => !e.recommended)];
}

/**
 * The way that runs `entry` now: the first ready one, or (`via`) only that one when it is ready.
 * @param {CatalogModel} entry @param {string | null} [via]
 */
export function wayOf(entry, via = null) {
  return entry.ways.find((w) => w.ready && (!via || w.via === via)) ?? null;
}

/**
 * What a kind of media is made with now (see the top). `{ off: true }`: the person turned it off (None, any kind). null: nothing can make it.
 * @param {readonly Provider[]} providers @param {ProviderSettings} settings @param {string} verb
 * @param {CatalogModel[]} [catalog] the kind's catalog, when the caller has it
 * @returns {Choice | { off: true } | null}
 */
export function defaultOf(providers, settings, verb, catalog = catalogOf(providers, settings, verb)) {
  const kind = kindOf(verb);
  if (settings.use[kind] === '') return { off: true };
  const chosenVia = settings.use[kind];
  const provider = chosenVia ? providers.find((p) => p.id === chosenVia) : undefined;
  if (provider) {
    const key = keyOf(provider.id, modelFor(settings, provider, kind) ?? '');
    const entry = catalog.find((e) => e.key === key);
    if (entry) {
      const pinned = (settings.pin ?? []).includes(kind);
      const way = wayOf(entry, pinned ? provider.id : null);
      return { key, via: way?.via ?? null, model: way?.model ?? (pinned ? entry.ways.find((w) => w.via === provider.id)?.model : entry.ways[0]?.model) ?? '', chosen: true };
    }
    /* the service makes this kind no more, or has nothing on for it now: still the person's choice, not another's credits */
    return { key, via: null, model: '', chosen: true };
  }
  const pick = catalog.find((e) => e.recommended && wayOf(e)) ?? catalog.find((e) => wayOf(e));
  const way = pick && wayOf(pick);
  if (pick && way) return { key: pick.key, via: way.via, model: way.model, chosen: false };
  /* nothing can run it now: the recommended one (else the first), shown with what it needs */
  const shown = catalog.find((e) => e.recommended) ?? catalog[0];
  return shown ? { key: shown.key, via: null, model: shown.ways[0]?.model ?? '', chosen: false } : null;
}

/**
 * Who runs the model a run names by its key (`--model elevenlabs/eleven_v4` with no `--via`): its first ready way, or
 * null when `model` is no model's key here or none of its ways is ready.
 * @param {readonly Provider[]} providers @param {ProviderSettings} settings @param {string} verb @param {string} model
 */
export function wayForKey(providers, settings, verb, model) {
  const entry = catalogOf(providers, settings, verb).find((e) => e.key === model);
  return entry ? { entry, way: wayOf(entry) } : null;
}
