/**
 * Where else a film can be watched: the same film as its maker posted it on other platforms, each its address there
 * (library/FilmElsewhereField gives them, library/FilmPage shows them). An address is taken as a platform's app copies
 * it, with the words its share puts around it, and kept as short as it still opens: what a share adds goes, what the
 * video needs stays (YouTube's `v`, 小红书's `xsec_token`, without which its page does not open in a browser). A page of
 * someone's, or a platform's own, is no film.
 */
import { CirclePlay, Clapperboard, Facebook } from 'lucide-react';
import { linksIn, platformById, type SocialPlatform } from './social-links.ts';

/** At most this many, each at most this long: as the Community takes them (plugins/film/server/community-film.mjs). */
export const ELSEWHERE_MOST = 8;
export const ELSEWHERE_LENGTH = 500;

export interface Elsewhere { href: string; platform: SocialPlatform }

interface Place {
  platform: SocialPlatform;
  host: RegExp;
  /** what of the address after `?` the video needs (`all`: any of it may be) */
  keep?: readonly string[] | 'all';
  /** the path of someone's page there, or of the platform's own: asked of an address with nothing kept after `?` */
  page?: RegExp;
  /** a film shown over another page, by its own address */
  own?: (url: URL) => string | null;
}

/* a platform people post films on and have no profile of here (lib/social-links) */
const only = (id: string, zh: string, en: string, mark: SocialPlatform['mark']): SocialPlatform => ({ id, name: { zh, en }, mark, host: /$^/, page: (name) => name });
const named = (id: string, place: Omit<Place, 'platform' | 'host'> & { host?: RegExp }): Place => {
  const platform = platformById(id);
  return { host: platform.host, ...place, platform };
};
/** one part alone: a name there */
const ONE = /^\/[^/]+$/;

const PLACES: readonly Place[] = [
  named('bilibili', { keep: ['p'], page: /^\/(space\/)?\d+$/ }),
  named('xiaohongshu', { keep: ['xsec_token', 'xsec_source'], page: /^\/(user\/profile\/.+|explore|notification|search_result)$/ }),
  named('douyin', {
    page: /^\/((share\/)?user\/.+|jingxuan|discover|follow|friend|hot)$/,
    own: (url) => { const id = url.searchParams.get('modal_id'); return id && /^\d+$/.test(id) ? `https://www.douyin.com/video/${id}` : null; },
  }),
  named('wechat', { host: /^mp\.weixin\.qq\.com$/, keep: ['__biz', 'mid', 'idx', 'sn'], page: /^\/s$/ }),
  named('channels', { host: /^(channels\.)?weixin\.qq\.com$/, keep: 'all' }),
  { platform: only('kuaishou', '快手', 'Kuaishou', CirclePlay), host: /(^|\.)kuaishou\.com$/, page: /^\/profile\/.+$/ },
  { platform: only('weibo', '微博', 'Weibo', CirclePlay), host: /(^|\.)weibo\.(com|cn)$/, keep: ['fid'], page: /^\/((u|n)\/)?[^/]+$/ },
  named('youtube', { keep: ['v'], page: /^\/(@[^/]+.*|(channel|c|user)\/.+|watch|playlist|feed.*|results)$/ }),
  named('tiktok', { page: /^\/(@[^/]+|foryou|following|explore)$/ }),
  named('x', { page: /^\/([^/]+|i\/user\/\d+)$/ }),
  named('instagram', { page: ONE }),
  { platform: only('facebook', 'Facebook', 'Facebook', Facebook), host: /^(fb\.watch|(.+\.)?facebook\.com)$/, keep: ['v', 'story_fbid', 'id'] },
  { platform: only('vimeo', 'Vimeo', 'Vimeo', Clapperboard), host: /(^|\.)vimeo\.com$/, keep: ['h'], page: /^\/(?!\d+$)[^/]+$/ },
  named('linkedin', { page: /^\/((in|company|school)\/[^/]+|feed)$/ }),
  named('reddit', { page: /^\/(user|u|r)\/[^/]+$/ }),
  named('pinterest', { page: /^\/(?!pin$)[^/]+$/ }),
];
/* a short address (youtu.be/…, pin.it/…, fb.watch/…) is one part alone, and a film's all the same */
const SHORT = /^(youtu\.be|pin\.it|fb\.watch|redd\.it|b23\.tv|xhslink\.com|(v|vm|vt)\..+)$/;

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^(www|m)\./, '');

/** An address made a film's on its platform; `unknown`: on none of these; `page`: someone's page there, or the platform's own. */
export function elsewhereOf(address: string): Elsewhere | 'unknown' | 'page' {
  let url: URL;
  try { url = new URL(address.trim().replace(/^http:\/\//i, 'https://')); } catch { return 'unknown'; }
  const host = hostOf(url);
  const place = url.protocol === 'https:' && !url.username && !url.port ? PLACES.find((one) => one.host.test(host)) : undefined;
  if (!place) return 'unknown';
  const own = place.own?.(url);
  if (own) return { href: own, platform: place.platform };
  const path = url.pathname.replace(/\/+$/, '');
  if (place.keep !== 'all') for (const name of [...url.searchParams.keys()]) if (!place.keep?.includes(name)) url.searchParams.delete(name);
  url.hash = '';
  if (!url.search && !SHORT.test(host) && place.page?.test(path)) return 'page';
  if (!path && !url.search) return 'page';
  /* Bilibili's space.bilibili.com is someone's whatever follows */
  if (host === 'space.bilibili.com') return 'page';
  url.pathname = path || '/';
  const href = url.toString();
  return href.length <= ELSEWHERE_LENGTH ? { href, platform: place.platform } : 'unknown';
}

/** The addresses in what was typed or pasted: each in a share's words, or one written without its https://. */
export function addressesIn(text: string): string[] {
  const found = linksIn(text);
  if (found.length) return found;
  const bare = text.trim();
  return /^[^\s/@]+\.[a-z]{2,}\/\S+$/i.test(bare) ? [`https://${bare}`] : [];
}

/** A film's addresses elsewhere as they are shown: those on a platform known here, each once, in the order given. */
export function elsewhereShown(list: unknown): Elsewhere[] {
  const out: Elsewhere[] = [];
  for (const href of Array.isArray(list) ? list.slice(0, ELSEWHERE_MOST) : []) {
    const one = typeof href === 'string' ? elsewhereOf(href) : 'unknown';
    if (typeof one !== 'string' && !out.some((other) => other.href === one.href)) out.push(one);
  }
  return out;
}

/** What was typed or pasted, added to `list`: the list with it, and why something of it was left out (null: nothing was). */
export function withElsewhere(list: readonly string[], text: string): { list: string[]; why: 'unknown' | 'page' | null } {
  const next = [...list];
  const addresses = addressesIn(text);
  let why: 'unknown' | 'page' | null = addresses.length ? null : 'unknown';
  for (const address of addresses) {
    const one = elsewhereOf(address);
    if (typeof one === 'string') { why ??= one; continue; }
    if (next.length < ELSEWHERE_MOST && !next.includes(one.href)) next.push(one.href);
  }
  return { list: next, why };
}
