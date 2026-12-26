// @ts-check
/**
 * What there is to keep of a web page: the video it is of, or its pictures. The one reading of a page, wherever one is
 * looked at: a link pasted into the Library (studio/server/web-finds.mjs has only its HTML; the app opens the page out
 * of sight and lets it draw itself), the app's own Browser, a browser's extension.
 *
 *   pageAsSeen()     what the page has, as it has it. Runs inside the page, and is handed there as text: it uses nothing
 *                    from outside itself
 *   findsOf(seen)    what of that there is to keep: whole addresses, each picture once, as large as its site has it
 *
 * Nothing is fetched here.
 */

/**
 * A picture of a page. `at`: the address it is shown from; `set`: the others it says it has (`srcset`); `w` and `h`: its
 * own size, where that is known; `box`: how large it is shown; `link`: where a press on it leads.
 * @typedef {{ at: string, set?: string, w?: number, h?: number, box?: number, name?: string, link?: string }} SeenPicture
 * @typedef {{ at?: string, poster?: string, length?: number, box?: number }} SeenVideo
 * @typedef {{ url: string, base?: string, title: string, meta: Record<string, string>, data: string[], pictures: SeenPicture[], videos: SeenVideo[] }} PageSeen
 *   `meta`: what it says of itself, by name; `data`: its schema.org blocks, as written
 *
 * A picture there is to keep. `url`: the largest its site has of it, as far as its address tells; `or`: the largest the
 * page itself names, for when there is nothing at the other; `thumb`: the one it shows.
 * @typedef {{ url: string, or?: string, thumb: string, w?: number, h?: number, name?: string }} FoundPicture
 * @typedef {{ title: string, cover?: string, orCover?: string, length?: number, by?: string }} FoundVideo  `length` in ms
 * @typedef {{ url: string, title: string, site: string, by?: string, video?: FoundVideo, pictures: FoundPicture[] }} Finds
 */

/** @returns {PageSeen} */
export function pageAsSeen() {
  const MOST = 3000;
  const LAZY = ['data-original', 'data-src', 'data-lazy-src', 'data-actualsrc', 'data-original-src', 'data-lazy', 'data-echo', 'data-full', 'data-large-file', 'data-zoom-image'];
  const short = (/** @type {unknown} */ text, most = 300) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
  const whole = (/** @type {string | null | undefined} */ at) => { try { return at ? new URL(at, document.baseURI).href : ''; } catch { return ''; } };
  /** @type {Record<string, string>} */
  const meta = {};
  for (const one of document.querySelectorAll('meta[content]')) {
    const name = (one.getAttribute('property') || one.getAttribute('name') || one.getAttribute('itemprop') || '').toLowerCase();
    if (/^(?:og:|twitter:|video:|article:author$|author$|name$|image$|thumbnailurl$|duration$)/.test(name)) meta[name] ??= short(one.getAttribute('content'), 2000);
  }
  const data = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 12).map((one) => (one.textContent ?? '').slice(0, 200_000));
  /** @type {SeenPicture[]} */
  const pictures = [];
  /** @type {SeenVideo[]} */
  const videos = [];
  /** @param {Document | ShadowRoot} root */
  const look = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (pictures.length >= MOST) return;
      if (el.shadowRoot) look(el.shadowRoot);
      if (el instanceof HTMLImageElement) {
        const drawn = el.currentSrc || el.src;
        const later = LAZY.map((name) => el.getAttribute(name) ?? '').find((at) => /^(?:https?:)?\/|\.(?:jpe?g|png|webp|avif|gif)\b/i.test(at));
        /* what stands in for it until one comes to it is no picture of its */
        const at = later && (!/^https?:/.test(drawn) || el.naturalWidth < 8) ? whole(later) : drawn;
        if (!at) continue;
        const beside = el.parentElement?.localName === 'picture' ? [...el.parentElement.querySelectorAll('source')].map((one) => one.srcset || one.getAttribute('data-srcset') || '') : [];
        const set = [el.srcset || el.getAttribute('data-srcset') || '', ...beside].filter(Boolean).join(', ').slice(0, 8000);
        const name = short(el.alt || el.title || el.closest('figure')?.querySelector('figcaption')?.textContent, 160);
        const link = el.closest('a')?.href;
        pictures.push({ at, ...(set ? { set } : {}), ...(el.naturalWidth > 7 ? { w: el.naturalWidth, h: el.naturalHeight } : {}), box: Math.round(el.getBoundingClientRect().width), ...(name ? { name } : {}), ...(link ? { link } : {}) });
      } else if (el instanceof HTMLVideoElement) {
        const at = whole(el.currentSrc || el.src || el.querySelector('source')?.src);
        videos.push({ ...(at ? { at } : {}), ...(el.poster ? { poster: el.poster } : {}), ...(Number.isFinite(el.duration) && el.duration > 0 ? { length: Math.round(el.duration * 1000) } : {}), box: Math.round(el.getBoundingClientRect().width) });
      } else {
        const behind = /url\(["']?(https?:[^"')]+)/.exec(getComputedStyle(el).backgroundImage)?.[1];
        if (!behind) continue;
        const { width, height } = el.getBoundingClientRect();
        if (width >= 120 && height >= 90) pictures.push({ at: behind, box: Math.round(width), ...(short(el.getAttribute('aria-label') || el.getAttribute('title'), 160) ? { name: short(el.getAttribute('aria-label') || el.getAttribute('title'), 160) } : {}) });
      }
    }
  };
  look(document);
  return { url: location.href, base: document.baseURI, title: short(document.title), meta, data, pictures, videos };
}

/* ── addresses ── */

/** What is put behind an address to count who came from where, and who passed it on: no part of where it is. */
const COUNTED = /^(?:utm_\w+|fbclid|gclid|mc_[ce]id|_hs(?:enc|mi)|igsh(?:id)?|spm|spm_id_from|vd_source|ref_(?:src|url)|share_\w+|xhsshare|appuid|apptime)$/i;
const YOUTUBE = /(?:^|\.)(?:youtube\.com|youtu\.be)$/;

/** @param {string} address */
export function plainAddress(address) {
  try {
    const url = new URL(address);
    const extra = [...url.searchParams.keys()].filter((name) => COUNTED.test(name) || (YOUTUBE.test(url.hostname) && /^(?:si|pp|feature|ab_channel)$/.test(name)));
    for (const name of extra) url.searchParams.delete(name);
    /* a page that is told apart by what stands behind its # keeps it */
    if (!/^#[!/]/.test(url.hash)) url.hash = '';
    return url.href;
  } catch { return address; }
}

/** Sites and the paths their videos are at. A page there is of that video, whatever else is on it. */
const VIDEOS = /** @type {readonly (readonly [host: RegExp, path: RegExp])[]} */ ([
  [/(?:^|\.)youtube\.com$/, /^\/(?:watch$|(?:shorts|live|embed)\/)/], [/^youtu\.be$/, /^\/[\w-]{6}/],
  [/(?:^|\.)bilibili\.com$/, /^\/(?:video|bangumi\/play)\//], [/^b23\.tv$/, /^\/\w/],
  [/(?:^|\.)(?:ies)?douyin\.com$/, /^\/(?:share\/)?video\//], [/(?:^|\.)tiktok\.com$/, /^\/@[^/]+\/video\//], [/^v[mt]\.tiktok\.com$/, /^\/\w/],
  [/(?:^|\.)instagram\.com$/, /^\/(?:[\w.]+\/)?(?:reels?|tv)\//], [/(?:^|\.)vimeo\.com$/, /^\/(?:video\/|channels\/[^/]+\/)?\d+/],
  [/(?:^|\.)(?:kuaishou|gifshow)\.com$/, /^\/(?:short-video|f|fw\/photo)\//], [/(?:^|\.)ixigua\.com$/, /^\/\d+/],
  [/(?:^|\.)facebook\.com$/, /^\/(?:watch|reel|[^/]+\/videos)\b/], [/^fb\.watch$/, /^\/\w/], [/^v\.qq\.com$/, /^\/x\//], [/(?:^|\.)youku\.com$/, /^\/v_show\//],
  [/(?:^|\.)iqiyi\.com$/, /^\/v_/], [/(?:^|\.)dailymotion\.com$/, /^\/video\//], [/(?:^|\.)nicovideo\.jp$/, /^\/watch\//], [/(?:^|\.)weibo\.com$/, /^\/tv\/show\//], [/(?:^|\.)twitch\.tv$/, /\/(?:videos|clip)\//],
]);
/** Whether there is a video at an address, as far as the address tells. @param {string} address */
export function videoAddress(address) {
  try {
    const { hostname, pathname, searchParams } = new URL(address);
    if (/(?:^|\.)douyin\.com$/.test(hostname) && /^\d+$/.test(searchParams.get('modal_id') ?? '')) return true;
    return VIDEOS.some(([host, path]) => host.test(hostname) && path.test(pathname));
  } catch { return false; }
}

/** @param {URL} url @param {readonly string[]} names */
const without = (url, names) => { const next = new URL(url); for (const name of names) next.searchParams.delete(name); return next.href; };
/** @param {URL} url @param {Record<string, string>} said */
const saying = (url, said) => { const next = new URL(url); for (const [name, value] of Object.entries(said)) next.searchParams.set(name, value); return next.href; };
const SIZED = ['w', 'h', 'width', 'height', 'fit', 'crop', 'dpr', 'q', 'quality', 'resize', 'rect', 'ixlib', 'ixid'];

/**
 * Where sites that draw a picture at many sizes have the large one, by how the small one's address is written. What is
 * answered is asked for first, and the page's own address when nothing is there (`or`): a site may have changed its ways.
 * @type {readonly (readonly [host: RegExp, to: (url: URL) => string])[]}
 */
const LARGER = [
  [/^pbs\.twimg\.com$/, (url) => (url.pathname.startsWith('/media/') ? saying(url, { name: 'orig' }) : url.href)],
  [/^i\.pinimg\.com$/, (url) => url.href.replace(/(pinimg\.com)\/(?:\d+x\d*(?:_RS)?)\//, '$1/originals/')],
  [/^images\.unsplash\.com$/, (url) => saying(new URL(without(url, SIZED)), { w: '3840', q: '90', fm: 'jpg' })],
  [/^images\.pexels\.com$/, (url) => saying(new URL(without(url, SIZED)), { auto: 'compress', cs: 'tinysrgb', w: '3840' })],
  [/^(?:mir-s3-cdn-cf|mir-cdn)\.behance\.net$/, (url) => url.href.replace(/\/project_modules\/[^/]+\//, '/project_modules/source/')],
  [/^cdn\.dribbble\.com$/, (url) => without(url, ['resize', 'format', 'vertical', 'compress'])],
  [/(?:^|\.)artstation\.com$/, (url) => url.href.replace(/\/(?:small|smaller_square|medium|small_square|micro_square)\/(?=[^/]+$)/, '/large/')],
  [/(?:^|\.)sinaimg\.cn$/, (url) => url.href.replace(/(sinaimg\.cn)\/[^/]+\/(?=[^/]+$)/, '$1/large/')],
  [/(?:^|\.)zhimg\.com$/, (url) => url.href.replace(/\/(?:\d+\/)?(v2-[0-9a-f]{32})(?:_\w+)?(\.\w+).*$/, '/$1_r$2')],
  [/(?:^|\.)hdslb\.com$/, (url) => url.href.replace(/@[^/]*$/, '')],
  [/(?:^|\.)huaban\.com$/, (url) => url.href.replace(/_(?:fw|sq|fh)\d+[^/]*$/, '')],
  [/^img\.zcool\.cn$/, (url) => url.href.replace(/@[^/]*$/, '')],
  [/^mmbiz\.q(?:pic|logo)\.cn$/, (url) => url.href.replace(/\/\d+(?=\?|$)/, '/0')],
  [/^miro\.medium\.com$/, (url) => url.href.replace(/\/v2\/(?:resize:[^/]+\/|format:[^/]+\/)+/, '/v2/')],
  [/(?:^|\.)googleusercontent\.com$/, (url) => url.href.replace(/=(?:[swh]\d+)[^/]*$/, '=s0')],
  [/^i\d?\.ytimg\.com$/, (url) => url.href.replace(/\/(?:hq|mq|sd)?default\.jpg.*$/, '/maxresdefault.jpg')],
  [/^live\.staticflickr\.com$/, (url) => url.href.replace(/(?:_[a-z])?\.jpg$/, '_b.jpg')],
  [/^upload\.wikimedia\.org$/, (url) => url.href.replace(/\/thumb(\/.+)\/[^/]+$/, '$1')],
  [/(?:^|\.)doubanio\.com$/, (url) => url.href.replace(/\/view\/(\w+)\/[^/]+\/(?:public\/)?(?=p\d)/, '/view/$1/l/public/')],
  [/(?:^|\.)alicdn\.com$/, (url) => url.href.replace(/(\.(?:jpe?g|png|webp))_[^/]*$/i, '$1')],
  [/(?:^|\.)shopify\.com$/, (url) => without(new URL(url.href.replace(/_\d*x\d*(?:_crop_\w+)?(\.\w+)(?=\?|$)/, '$1')), ['width', 'height', 'crop'])],
  [/(?:^|\.)imgix\.net$/, (url) => without(url, SIZED)],
  [/^res\.cloudinary\.com$/, (url) => url.href.replace(/\/upload\/(?:[a-z]{1,3}_[^/]+\/)+/, '/upload/')],
];
/** Ways of writing a size that are the same on many sites. @type {readonly ((url: URL) => string)[]} */
const ANYWHERE = [
  /* a page's own server making the size: the picture it is made from is named in it */
  (url) => (/\/_next\/image$/.test(url.pathname) && url.searchParams.get('url') ? new URL(/** @type {string} */ (url.searchParams.get('url')), url).href : url.href),
  (url) => (/\/wp-content\/uploads\//.test(url.pathname) ? url.href.replace(/-\d{2,4}x\d{2,4}(\.\w+)(?=\?|$)/, '$1') : url.href),
  (url) => (url.searchParams.has('x-oss-process') ? without(url, ['x-oss-process']) : url.href),
  (url) => url.href.replace(/\?image(?:Mogr2|View2)\b.*$/, ''),
];
/** The same picture as large as its site has it. @param {string} address */
export function largerOf(address) {
  try {
    let url = new URL(address);
    for (const to of ANYWHERE) url = new URL(to(url));
    return LARGER.find(([host]) => host.test(url.hostname))?.[1](url) ?? url.href;
  } catch { return address; }
}

/* ── its pictures ── */

const PICTURE_FILE = /\.(?:jpe?g|png|webp|avif|gif|bmp)$/i;
/** Not what a page is about: whose it is, what is pressed, what counts who comes. */
const ASIDE = /(?:^|[/_.-])(?:avatars?|icons?|logos?|sprites?|emojis?|emoticons?|badges?|favicon|placeholder|spacer|blank|loading|pixel|captcha|qr-?codes?|profile_images|gravatar)(?:[/_.-]|\d|$)/i;
/** No smaller side under this (px): a face, a mark, a button. */
const LEAST = 120;
/** The most a page's pictures are listed. */
const MOST_PICTURES = 400;

/** Each address a `srcset` names, with the size said behind it ('' for none), read once from its start to its end: an
 * address may have commas in it, and ends at the space before its size, or at a comma with a space behind it. @param {string} set */
function* sourcesOf(set) {
  let at = '';
  for (const word of set.split(/\s+/)) {
    let from = 0, to = word.length;
    if (at) {
      const comma = word.indexOf(',');
      yield { at, size: comma < 0 ? word : word.slice(0, comma) };
      at = '';
      from = comma < 0 ? to : comma;
    }
    while (from < to && word[from] === ',') from += 1;
    while (to > from && word[to - 1] === ',') to -= 1;
    if (from === to) continue;
    if (to < word.length) yield { at: word.slice(from, to), size: '' };
    else at = word.slice(from);
  }
  if (at) yield { at, size: '' };
}

/** The largest of those a `srcset` names. @param {string | undefined} set @returns {{ at: string, w?: number } | undefined} */
export function largestOf(set) {
  /** @type {{ at: string, w?: number, times: number } | undefined} */
  let best;
  for (const { at, size: said } of sourcesOf(set ?? '')) {
    const unit = /^[\d.]+[wx]$/.test(said) ? said.at(-1) : '', size = unit ? Number(said.slice(0, -1)) || 0 : 0;
    const one = { at, ...(unit === 'w' ? { w: size } : {}), times: unit === 'w' ? size : size || 1 };
    if (!best || one.times > best.times) best = one;
  }
  return best && { at: best.at, ...(best.w ? { w: best.w } : {}) };
}
/** The size an address says its picture has (`_1080x720`, `/1200x800/`, `?w=1200`): where nothing else does. @param {URL} url @returns {{ w?: number, h?: number }} */
function sizeSaid(url) {
  const both = /(?:^|[/_-])(\d{2,5})x(\d{2,5})(?=[/_.-]|$)/.exec(url.pathname);
  if (both) return { w: Number(both[1]), h: Number(both[2]) };
  const w = Number(url.searchParams.get('w') || url.searchParams.get('width'));
  return w > 7 ? { w } : {};
}

/** What makes two addresses the same picture: all but the size asked for. @param {string} address */
export const sameAs = (address) => { try { const url = new URL(address); return without(url, [...SIZED, 'format', 'auto', 'fm', 'cs', 'name']).replace(/^https?:/, '').replace(/[?&]$/, ''); } catch { return address; } };

/** A name a person would give it: not a file's, nor the word for any picture. @param {string | undefined} said */
function nameOf(said) {
  const name = (said ?? '').trim();
  if (name.length < 2 || PICTURE_FILE.test(name) || /^(?:image|img|photo|picture|pic|untitled|no alt|图片|图像|照片|画像|写真|이미지|사진|imagen|foto)[\s\d.()_-]*$/i.test(name) || /^[\w-]{16,}$/.test(name)) return '';
  return name.slice(0, 80);
}

/** Its pictures, or the ones of it given alone (one dragged out of it). @param {Pick<PageSeen, 'url' | 'base' | 'pictures'>} seen @returns {FoundPicture[]} */
export function picturesOf(seen) {
  /** @type {Map<string, FoundPicture>} */
  const found = new Map();
  for (const one of seen.pictures) {
    /** @type {URL} */ let shown;
    /** @type {string} */ let from = one.at;
    let { w, h } = one;
    try {
      const largest = largestOf(one.set);
      shown = new URL(one.at, seen.base ?? seen.url);
      if (largest && (largest.w ?? 0) >= (w ?? 0)) { from = new URL(largest.at, seen.base ?? seen.url).href; if (largest.w && largest.w > (w ?? 0)) { h = w && h ? Math.round(h * largest.w / w) : undefined; w = largest.w; } }
      else from = shown.href;
      /* one that leads to a picture is the small one of it */
      const to = one.link ? new URL(one.link, seen.base ?? seen.url) : null;
      if (to && PICTURE_FILE.test(to.pathname) && to.href !== from) { from = to.href; w = h = undefined; }
    } catch { continue; }
    if (!/^https?:/.test(from) || !/^https?:/.test(shown.href)) continue;
    const at = new URL(from);
    if (/\.svg$/i.test(at.pathname)) continue;
    const known = w ? { w, h } : sizeSaid(at);
    if (known.w && Math.min(known.w, known.h || known.w) < LEAST) continue;
    if (!known.w && one.box && one.box < LEAST / 2) continue;
    /* large, it is there to be looked at, whatever its address says */
    if (!(known.w && known.w >= 480) && ASIDE.test(at.pathname)) continue;
    const url = largerOf(from);
    const key = sameAs(url);
    const name = nameOf(one.name);
    const had = found.get(key);
    if (had && (had.w ?? 0) >= (known.w ?? 0)) { if (name) had.name ??= name; continue; }
    const now = { url, ...(url !== from ? { or: from } : {}), thumb: shown.href, ...(known.w && known.h ? { w: known.w, h: known.h } : known.w ? { w: known.w } : {}), ...(name || had?.name ? { name: name || had?.name } : {}) };
    /* one seen again larger stays where it was first */
    if (had) Object.assign(had, now); else if (found.size < MOST_PICTURES) found.set(key, now);
  }
  return [...found.values()];
}

/* ── what it is of ── */

/** `PT3M25S` as ms. @param {unknown} said */
export function lasting(said) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/i.exec(String(said ?? '').trim());
  const ms = m ? ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)) * 1000 : 0;
  return ms > 0 ? Math.round(ms) : undefined;
}

/** What a page's schema.org blocks say there is: a video of its, and whether the page is something to read. @param {readonly string[]} blocks */
function saidIn(blocks) {
  /** @type {any[]} */
  const queue = blocks.flatMap((block) => { try { return [JSON.parse(block)]; } catch { return []; } });
  /** @type {any} */ let video;
  let article = false;
  for (let i = 0; i < queue.length && i < 400; i += 1) {
    const one = queue[i];
    if (!one || typeof one !== 'object') continue;
    if (Array.isArray(one)) { queue.push(...one.slice(0, 50)); continue; }
    const types = [one['@type']].flat().join(' ');
    if (/VideoObject/.test(types)) video ??= one;
    if (/Article|BlogPosting|Recipe|Product/.test(types)) article = true;
    for (const key of ['@graph', 'mainEntity', 'video']) if (one[key]) queue.push(one[key]);
  }
  return { video, article };
}
const wordsOf = (/** @type {unknown} */ said, most = 200) => (typeof said === 'string' ? said.replace(/\s+/g, ' ').trim().slice(0, most) : '');
/** @param {unknown} said */
const addressOf = (said) => { const one = Array.isArray(said) ? said[0] : said; return typeof one === 'string' ? one : typeof one === 'object' && one ? wordsOf(/** @type {any} */ (one).url ?? /** @type {any} */ (one).contentUrl, 2000) : ''; };

/** Names of sites that stand behind a page's own in its title, where they are not what its address is called. */
const SITE_NAMES = /** @type {readonly (readonly [RegExp, RegExp])[]} */ ([
  [/(?:^|\.)bilibili\.com$/, /^(?:哔哩哔哩|bilibili|哔哩哔哩bilibili)$/i], [/(?:^|\.)douyin\.com$/, /^抖音/], [/(?:^|\.)xiaohongshu\.com$/, /^小红书/], [/(?:^|\.)zhihu\.com$/, /^知乎/], [/(?:^|\.)weibo\.com$/, /微博$/],
  [/(?:^|\.)kuaishou\.com$/, /^快手/], [/(?:^|\.)huaban\.com$/, /^花瓣/], [/(?:^|\.)zcool\.com\.cn$/, /^站酷/], [/^v\.qq\.com$/, /^腾讯视频/],
]);
const plain = (/** @type {string} */ text) => text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
/** A page's own title: what the site adds behind it, its name and the tags of a post, left out. @param {string} title @param {string} site @param {string} host */
export function titleOf(title, site, host) {
  let line = title.replace(/\s+/g, ' ').trim();
  const name = plain(site);
  const address = plain(host);
  for (let i = 0; i < 3; i += 1) {
    /* the last mark there is parts them, when what is behind it is short enough for a name */
    const at = Math.max(...['|', '｜', '_', ' - ', ' – ', ' — ', ' · ', ' • ', ' / '].map((mark) => line.lastIndexOf(mark)));
    const behind = line.slice(at + (line[at] === ' ' ? 3 : 1)).trim();
    if (at <= 0 || !behind || behind.length > 40) break;
    const tail = line.slice(at).replace(/^[\s|｜_–—·•/-]+/, '').trim();
    const said = plain(tail);
    if (!said || !(said === name || (said.length > 2 && address.includes(said)) || SITE_NAMES.some(([of, is]) => of.test(host) && is.test(tail)))) break;
    line = line.slice(0, at).trim();
  }
  /* the tags at its end, one after the other */
  let untagged = line;
  for (let at = untagged.lastIndexOf('#'); at >= 0 && /^#\S+$/.test(untagged.slice(at)); at = untagged.lastIndexOf('#')) untagged = untagged.slice(0, at).trimEnd();
  return (untagged || line).slice(0, 160);
}

/** @param {PageSeen} seen @returns {Finds} */
export function findsOf(seen) {
  const at = new URL(seen.url);
  const { meta } = seen;
  const said = saidIn(seen.data);
  const host = at.hostname.replace(/^www\./, '');
  const site = wordsOf(meta['og:site_name'], 40) || host;
  /* the address the page itself has for good, when it is on the same site: what one was sent is often a way there */
  const lasts = (() => { try { const own = new URL(meta['og:url'] ?? '', at); return own.hostname === at.hostname && own.pathname.length > 1 && videoAddress(own.href) === videoAddress(at.href) ? own.href : at.href; } catch { return at.href; } })();
  const url = plainAddress(YOUTUBE.test(at.hostname) || !videoAddress(at.href) ? at.href : lasts);
  const shown = seen.videos.filter((video) => (video.box ?? 0) >= 280);
  const isVideo = videoAddress(at.href) || /^video/.test(meta['og:type'] ?? '')
    || (Object.keys(meta).some((name) => /^og:video(?:$|:(?:url|secure_url)$)/.test(name)) && !/^article/.test(meta['og:type'] ?? ''))
    || (Boolean(said.video) && !said.article && (seen.videos.length > 0 || !seen.pictures.length));
  const title = titleOf(wordsOf(meta['og:title'], 300) || wordsOf(said.video?.name, 300) || wordsOf(meta['twitter:title'], 300) || seen.title, site, host) || host;
  const author = said.video?.author ?? said.video?.creator;
  const by = wordsOf(Array.isArray(author) ? author[0]?.name : author?.name ?? author, 80) || (/^https?:/.test(meta['article:author'] ?? '') ? '' : wordsOf(meta['article:author'], 80)) || wordsOf(meta.author, 80);
  const page = { url, title, site, ...(by && plain(by) !== plain(site) ? { by } : {}) };
  if (!isVideo) return { ...page, pictures: picturesOf(seen) };
  const whole = (/** @type {string} */ address) => { try { const one = new URL(address, seen.base ?? seen.url); return /^https?:$/.test(one.protocol) ? one.href : ''; } catch { return ''; } };
  const covers = [meta['og:image:secure_url'], meta['og:image'], meta['twitter:image'], meta['twitter:image:src'], addressOf(said.video?.thumbnailUrl ?? said.video?.thumbnail), meta.thumbnailurl, meta.image, ...shown.map((video) => video.poster)];
  const cover = covers.map((one) => (one ? whole(one) : '')).find(Boolean);
  const larger = cover && largerOf(cover);
  /* what the page says of its length comes before the player's, which may be playing something in front of it */
  const seconds = Number(meta['og:video:duration'] || meta['video:duration']);
  const length = lasting(said.video?.duration ?? meta.duration) ?? (seconds > 0 ? Math.round(seconds * 1000) : shown.find((video) => (video.length ?? 0) > 1000)?.length);
  return { ...page, video: { title, ...(larger ? { cover: larger, ...(larger !== cover ? { orCover: cover } : {}) } : {}), ...(length ? { length } : {}), ...(page.by ? { by: page.by } : {}) }, pictures: [] };
}

/** Several looks at one page, taken as one went down it, as one. @param {readonly PageSeen[]} looks @returns {PageSeen} */
export function togetherOf(looks) {
  const [first, ...more] = looks;
  if (!more.length) return first;
  const last = more[more.length - 1];
  return { ...last, pictures: looks.flatMap((one) => one.pictures), videos: last.videos.length ? last.videos : looks.flatMap((one) => one.videos) };
}
