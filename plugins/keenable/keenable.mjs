// @ts-check
/**
 * Keenable: web search, and web pages read by Keenable, with no key or with the person's own. REST API
 * (https://docs.keenable.ai/api-reference). With no key it answers on its public endpoints (`/public`), 1,000 requests
 * an hour from each address; a key, in `X-API-Key`, lifts that. Either way the app names itself in `X-Keenable-Title`.
 * Each query is one `/v1/search`, with the agent's `objective` (what the search is for) when it gave one; each page one `/v1/fetch`, as Markdown. Running out of credits answers 402
 * (common.mjs `outOfBalance`).
 */
import { billedBy, call, fetched, hitOf, HITS, queriesOf, searched, service, serviceUrl, text, urlsOf } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider */

const NAME = 'Keenable';
const MODELS = { 'web-search': [{ id: 'web', name: 'Web Search' }] };

/** @type {Provider} */
const definition = {
  id: 'keenable',
  name: NAME,
  env: 'KEENABLE_API_KEY',
  key: { hosts: ['api.keenable.ai'], urls: ['OPENFILM_KEENABLE_URL'] },
  keysUrl: 'https://app.keenable.ai/console',
  billingUrl: 'https://app.keenable.ai/console',
  pricingUrl: 'https://keenable.ai/pricing',
  verbs: ['web-search', 'web-fetch'],
  models: MODELS,
  keyless: true,
  /* the optional `objective` of web-search (what the search is for) is shown to the agent while Keenable serves it */
  takes: { 'web-search': ['objective'] },
  async run(verb, args, ctx) {
    const base = serviceUrl('KEENABLE', 'https://api.keenable.ai');
    /* the keyed endpoint, or with no key its public one */
    const at = (/** @type {string} */ path) => `${base}${path}${ctx.door.keyless ? '/public' : ''}`;
    const headers = { 'x-keenable-title': 'OpenFilm', ...(ctx.door.keyless ? {} : { 'x-api-key': '{key}' }) };
    const cost = ctx.door.keyless ? {} : { cost: billedBy(NAME) };

    if (verb === 'web-search') {
      const { queries, ignored } = queriesOf(args);
      /* sent with each query when given, and not blank; else the request is as it was */
      const objective = typeof args.objective === 'string' ? text(args.objective) : '';
      const rows = await Promise.all(queries.map(async (query) => {
        const body = /** @type {any} */ (await (await call(NAME, at('/v1/search'), {
          method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ query, max_results: HITS, ...(objective ? { objective } : {}) }),
        }, ctx)).json());
        const results = Array.isArray(body?.results) ? body.results : [];
        /* the page's text is in `snippet`; Keenable leaves `description` empty */
        return { query, hits: results.map((/** @type {any} */ r) => hitOf({ title: r?.title, url: r?.url, excerpt: r?.snippet })) };
      }));
      return { ...searched('keenable', rows, ignored), ...cost };
    }
    if (verb === 'web-fetch') {
      const { urls, ignored } = urlsOf(args);
      /* one request a page, in the order asked */
      const read = await Promise.all(urls.map(async (url) => {
        try {
          const body = /** @type {any} */ (await (await call(NAME, `${at('/v1/fetch')}?${new URLSearchParams({ url })}`, { headers }, ctx)).json());
          const page = { url, title: text(body?.title), text: text(body?.content) };
          return page.text ? { url, page, why: '' } : { url, page: null, why: 'Keenable read no text from it.' };
        } catch (e) {
          if (ctx.signal.aborted || /** @type {{ code?: string }} */ (e)?.code === 'balance') throw e;
          return { url, page: null, why: /** @type {Error} */ (e).message };
        }
      }));
      const pages = read.flatMap((r) => r.page ? [r.page] : []);
      const failed = read.flatMap((r) => r.page ? [] : [{ url: r.url, why: r.why }]);
      return { ...fetched('keenable', pages, failed, ignored), ...cost };
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

export default service(definition);
