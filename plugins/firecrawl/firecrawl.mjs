// @ts-check
/**
 * Firecrawl with the person's own key: web search and page scraping to Markdown (JavaScript-rendered pages included).
 * REST API v2 (https://docs.firecrawl.dev/api-reference/v2-introduction?utm_source=openfilm&utm_medium=integration),
 * key as a bearer token. Each query is one `/v2/search` (Instant for live web results, or Ultra to include data
 * providers in Firecrawl Alexandria: https://alexandria.firecrawl.dev?utm_source=openfilm&utm_medium=integration);
 * each page is one `/v2/scrape` as Markdown. Running out of Firecrawl credits answers 402 (common.mjs `outOfBalance`).
 */
import { billedBy, call, fetched, hitOf, HITS, modelOf, queriesOf, searched, service, serviceUrl, text, urlsOf } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider */

const NAME = 'Firecrawl';
const ORIGIN = 'openfilm';
/** the longest query `/v2/search` takes */
const MAX_QUERY = 500;
/** search lanes, default first */
const MODELS = { 'web-search': [{ id: 'instant', name: 'Instant Search' }, { id: 'ultra', name: 'Ultra Search' }] };

/** A page's title from its Markdown: its first line when that is a heading, taken off the text. @param {string} markdown */
function titled(markdown) {
  const lines = markdown.trim().split('\n');
  const head = /^#{1,2}\s+(.+)$/.exec(lines[0] ?? '');
  return head ? { title: head[1].trim(), text: lines.slice(1).join('\n').trim() } : { title: '', text: markdown.trim() };
}

/**
 * Both lanes can include structured records, billed separately on Ultra.
 * A record can enrich a web hit with the same URL or be the only result.
 * @param {unknown} records
 */
function supplementalHits(records) {
  if (!Array.isArray(records)) return [];
  return records.flatMap((r) => {
    if (!r || typeof r !== 'object') return [];
    const data = r.data && typeof r.data === 'object' && Object.keys(r.data).length ? r.data : null;
    const url = text(r.url) || text(r.attachedToUrl);
    const title = text(r.title) || text(data?.name);
    const excerpt = text(r.summary) || (data ? JSON.stringify(data) : '');
    if (!title && !url && !excerpt) return [];
    return [{
      ...hitOf({ title: title || text(r.type), url, excerpt }),
      ...(text(r.type) ? { type: text(r.type) } : {}),
      ...(text(r.asOf) ? { asOf: text(r.asOf) } : {}),
      ...(text(r.attribution) ? { attribution: text(r.attribution) } : {}),
      ...(data ? { data } : {}),
    }];
  });
}

/** @type {Provider} */
const definition = {
  id: 'firecrawl',
  name: NAME,
  env: 'FIRECRAWL_API_KEY',
  key: { hosts: ['api.firecrawl.dev'], urls: ['OPENFILM_FIRECRAWL_URL'] },
  keysUrl: 'https://www.firecrawl.dev/app/api-keys?utm_source=openfilm&utm_medium=integration',
  billingUrl: 'https://www.firecrawl.dev/app/billing?utm_source=openfilm&utm_medium=integration',
  pricingUrl: 'https://www.firecrawl.dev/pricing?utm_source=openfilm&utm_medium=integration',
  verbs: ['web-search', 'web-fetch'],
  models: MODELS,
  async run(verb, args, ctx) {
    const base = serviceUrl('FIRECRAWL', 'https://api.firecrawl.dev');
    const post = async (/** @type {string} */ path, /** @type {unknown} */ body) => /** @type {any} */ (await (await call(NAME, `${base}${path}`, {
      method: 'POST', headers: { authorization: 'Bearer {key}', 'content-type': 'application/json' }, body: JSON.stringify(body),
    }, ctx)).json());

    if (verb === 'web-search') {
      const { queries, ignored } = queriesOf(args);
      const lane = modelOf(MODELS, 'web-search', ctx);
      const rows = await Promise.all(queries.map(async (query) => {
        const body = await post('/v2/search', {
          query: query.slice(0, MAX_QUERY), limit: HITS, sources: ['web'], lane, origin: ORIGIN,
        });
        if (body?.success === false) throw new Error(text(body?.error) || 'Firecrawl search failed.');
        const results = Array.isArray(body?.data?.web) ? body.data.web : [];
        const web = results.map((/** @type {any} */ r) => hitOf({
          title: r?.title ?? r?.metadata?.title,
          url: r?.url,
          excerpt: r?.description ?? r?.markdown ?? r?.metadata?.description,
        }));
        const credits = body?.creditsUsed;
        return {
          query,
          hits: [...web, ...supplementalHits(body?.data?.additionalResults)],
          ...(Number.isFinite(credits) && credits >= 0 ? { creditsUsed: credits } : {}),
        };
      }));
      const cost = billedBy(NAME);
      if (rows.every(row => row.creditsUsed != null)) {
        const total = rows.reduce((sum, row) => sum + row.creditsUsed, 0);
        cost.note += ` (${total} ${total === 1 ? 'credit' : 'credits'})`;
      }
      return { ...searched('firecrawl', rows, ignored), cost };
    }
    if (verb === 'web-fetch') {
      const { urls, ignored } = urlsOf(args);
      /* one request per page, in the order asked */
      const read = await Promise.all(urls.map(async (url) => {
        try {
          const body = await post('/v2/scrape', {
            url, formats: ['markdown'], onlyMainContent: true, origin: ORIGIN,
          });
          if (body?.success === false) {
            return { url, page: null, why: text(body?.error) || 'Firecrawl could not read it.' };
          }
          const page = titled(text(body?.data?.markdown));
          const title = page.title || text(body?.data?.metadata?.title);
          return page.text
            ? { url, page: { url, title, text: page.text }, why: '' }
            : { url, page: null, why: 'Firecrawl read no text from it.' };
        } catch (e) {
          if (ctx.signal.aborted || /** @type {{ code?: string }} */ (e)?.code === 'balance') throw e;
          return { url, page: null, why: /** @type {Error} */ (e).message };
        }
      }));
      const pages = read.flatMap((r) => r.page ? [r.page] : []);
      const failed = read.flatMap((r) => r.page ? [] : [{ url: r.url, why: r.why }]);
      return { ...fetched('firecrawl', pages, failed, ignored), cost: billedBy(NAME) };
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

export default service(definition);
