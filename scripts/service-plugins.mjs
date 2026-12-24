#!/usr/bin/env node
// @ts-check
/**
 * `node scripts/service-plugins.mjs [--write]`: OpenFilm's own services' plugins, `plugins/<id>/plugin.json`, each
 * declaring what its code says (`plugins/<id>/<id>.mjs`, which its server.mjs gives the plugin host as its `service`):
 * what it makes and with which models (and what each makes), how its key is used, its own pages, and what else Studio
 * needs of it before its code runs (packages/openfilm/src/service-manifest.mjs). What people read of it is the manifest's own: its name and
 * what it is in each language, its website, the service it is shown with and whether it comes with OpenFilm (first
 * taken from Studio's words, then kept and written there).
 *
 * Without --write it says which manifests differ from their code and exits 1 (e2e's service-plugins test holds them
 * together); --write writes them, keeping what each has of its own.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGINS = join(ROOT, 'plugins');
const WORDS = join(ROOT, 'packages', 'openfilm', 'studio', 'ui', 'src', 'i18n');

/** OpenFilm's own services, in the order Settings lists them (after them, the kernel's two: OpenFilm, Local services). */
export const OFFICIAL_SERVICES = Object.freeze(['elevenlabs', 'inworld', 'cartesia', 'openai', 'google', 'fal', 'openrouter', 'volcengine', 'pexels',
  'pixabay', 'brave', 'tavily', 'groq', 'azure', 'doubao', 'dashscope', 'mimo', 'keenable', 'fishaudio', 'firecrawl', 'wikimedia-commons', 'nasa', 'internet-archive']);
const LANGUAGES = /** @type {const} */ (['en', 'zh-CN', 'ja', 'ko', 'es']);
const TABLES = /** @type {const} */ ({ en: ['en.ts', 'en'], 'zh-CN': ['zh-CN.ts', 'zhCN'], ja: ['ja.ts', 'ja'], ko: ['ko.ts', 'ko'], es: ['es.ts', 'es'] });

/* what a manifest first says of its own, before it says it itself (Studio's tables had it) */
const SITES = /** @type {Record<string, string>} */ ({
  openai: 'openai.com', google: 'ai.google.dev', azure: 'azure.microsoft.com', elevenlabs: 'elevenlabs.io', inworld: 'inworld.ai', cartesia: 'cartesia.ai',
  openrouter: 'openrouter.ai', fal: 'fal.ai', groq: 'groq.com', mimo: 'platform.xiaomimimo.com', dashscope: 'alibabacloud.com', doubao: 'volcengine.com',
  volcengine: 'volcengine.com', pexels: 'pexels.com', pixabay: 'pixabay.com', brave: 'brave.com/search/api', tavily: 'tavily.com', keenable: 'keenable.ai',
  fishaudio: 'fish.audio', firecrawl: 'firecrawl.dev', 'wikimedia-commons': 'commons.wikimedia.org', nasa: 'images.nasa.gov', 'internet-archive': 'archive.org',
});
const GROUPS = /** @type {Record<string, string>} */ ({ doubao: 'volcengine' });
const COMES_WITH = new Set(['openai', 'google', 'elevenlabs']);

/** Each language's words, as Studio has them. */
async function studioWords() {
  /** @type {Record<string, any>} */
  const out = {};
  for (const lang of LANGUAGES) {
    const [file, name] = TABLES[lang];
    out[lang] = (await import(pathToFileURL(join(WORDS, file)).href))[name];
  }
  return out;
}

/**
 * What a service's code says of it, as its manifest's `service` declares it.
 * @param {any} p its Provider (packages/openfilm/studio/server/providers/contract.mjs)
 */
export function declaredOf(p) {
  const models = Object.fromEntries(Object.entries(p.models ?? {}).map(([verb, list]) => [verb,
    (/** @type {any[]} */ (list ?? [])).map((m) => {
      /* what it makes where its files can be linked (OpenFilm's service runs it): its code's modelSpec, where that differs */
      const linked = p.modelSpec?.(verb, m.id);
      return { id: m.id, name: m.name, ...(m.spec ? { spec: structuredClone(m.spec) } : {}),
        ...(linked && !isDeepStrictEqual(linked, m.spec) ? { linkedSpec: structuredClone(linked) } : {}),
        ...(m.dialogue ? { dialogue: true } : {}), ...(m.clones === 'also' || m.clones === 'only' ? { clones: m.clones } : {}),
        ...(m.legacy ? { legacy: true } : {}) };
    })]));
  const { hosts = [], ...rest } = p.key ?? {};
  return {
    name: p.name,
    verbs: [...p.verbs],
    models,
    key: { ...(p.env ? { env: p.env } : {}), hosts: [...hosts], ...rest },
    ...(p.keyless ? { keyless: true } : {}),
    ...(p.takes && Object.keys(p.takes).length ? { takes: structuredClone(p.takes) } : {}),
    links: { ...(p.keysUrl ? { keys: p.keysUrl } : {}), ...(p.billingUrl ? { billing: p.billingUrl } : {}), ...(p.pricingUrl ? { pricing: p.pricingUrl } : {}) },
    /* what Studio needs of it before its code runs (src/service-manifest.mjs), its code then run in the plugin host */
    ...(p.speechFormat ? { speechFormat: p.speechFormat } : {}),
    ...(p.clones ? { clones: true } : {}),
    ...(typeof p.checkAccount === 'function' ? { checksAccount: true } : {}),
    ...(typeof p.look === 'function' ? { looks: true } : {}),
    ...(Array.isArray(p.libraryVoices) && p.libraryVoices.length ? { libraryVoices: structuredClone(p.libraryVoices) } : {}),
    ...(Array.isArray(p.samples) && p.samples.length ? { samples: [...p.samples] } : {}),
  };
}

/** The part of a manifest's `service` its code says: the rest is the manifest's own. */
export const codePart = (/** @type {any} */ service) => {
  const { site: _site, group: _group, comesWith: _comes, ...code } = service ?? {};
  return code;
};

/**
 * The plugin.json of an official service: what its code says, and what the manifest has of its own (or, the first
 * time, what Studio's words said).
 * @param {any} p @param {number} order @param {any} has @param {Record<string, any>} words
 */
export function manifestOf(p, order, has, words) {
  const own = has?.extensions?.['dev.openfilm'] ?? {};
  const title = own.title ?? Object.fromEntries(LANGUAGES.map((lang) => [lang, words[lang]?.providerNames?.[p.id] ?? p.name]));
  const summary = own.summary ?? Object.fromEntries(LANGUAGES.map((lang) => [lang, words[lang]?.settings?.providers?.about?.[p.id] ?? words.en.settings.providers.about[p.id]]));
  const was = own.service ?? {};
  const site = 'site' in was ? was.site : SITES[p.id];
  const group = 'group' in was ? was.group : GROUPS[p.id];
  const comesWith = 'comesWith' in was ? was.comesWith : COMES_WITH.has(p.id) || undefined;
  return {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    name: p.id,
    description: has?.description ?? summary.en,
    author: { name: 'OpenFilm', url: 'https://openfilm.dev' },
    homepage: 'https://openfilm.dev',
    repository: `https://github.com/openfilm/openfilm/tree/main/plugins/${p.id}`,
    license: 'MIT',
    extensions: {
      'dev.openfilm': {
        order,
        title,
        summary,
        about: own.about ?? `${p.name}, with the person's own key`,
        on: false,
        service: { ...declaredOf(p), ...(site ? { site } : {}), ...(group ? { group } : {}), ...(comesWith ? { comesWith: true } : {}) },
      },
    },
  };
}

/** Each official service: its plugin.json as its code and its own words say it, and as its folder has it. */
export async function servicePlugins(dir = PLUGINS) {
  const words = await studioWords();
  return Promise.all(OFFICIAL_SERVICES.map(async (id, i) => {
    const provider = (await import(pathToFileURL(join(dir, id, `${id}.mjs`)).href)).default;
    const file = join(dir, id, 'plugin.json');
    const has = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    return { id, file, provider, want: manifestOf(provider, 100 + i + 1, has, words), has };
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const write = process.argv.includes('--write');
  const differ = (await servicePlugins()).filter((p) => !isDeepStrictEqual(p.want, p.has));
  for (const p of differ) {
    if (write) writeFileSync(p.file, `${JSON.stringify(p.want, null, 2)}\n`);
    console.log(`${write ? 'wrote' : 'differs from its code'}: plugins/${p.id}/plugin.json`);
  }
  if (!write && differ.length) { console.log('Write them with: node scripts/service-plugins.mjs --write'); process.exit(1); }
}
