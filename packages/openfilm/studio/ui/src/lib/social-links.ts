/**
 * The pages of one's own elsewhere a profile names, as people know them: each platform its name, its colour, its mark
 * (the brand's own, components/SocialLogo), which addresses are its, and its page's address from a name there.
 * Chinese speakers see China's first (微信, 哔哩哔哩, 小红书, 抖音, 视频号), everyone else the world's (GitHub, X,
 * YouTube, TikTok, Instagram, Reel, LinkedIn, Pinterest, Reddit). A link of no platform here is a website.
 *
 * WeChat and WeChat Channels (视频号) have no page to link to, only an id people add or search: kept as an OpenFilm
 * address (`https://openfilm.dev/wechat/<id>`, the Community keeps https links only), shown as the id and copied when
 * pressed (`contact`). A reel is a showreel anywhere: a Vimeo page, or any address chosen as the Reel (kept with
 * `#reel` after it, so it is told from a website).
 */
import { Clapperboard, Globe, type LucideIcon } from 'lucide-react';
import type { SocialPlatform as BrandMark } from '../components/SocialLogo';

export interface SocialPlatform {
  id: string;
  /** its name in Chinese and in every other language */
  name: { zh: string; en: string };
  /** its mark's tile, as its own app icon is (a colour, or Instagram's gradient) */
  color: string;
  /** its mark's colour on the tile (white when not said: YouTube's and Pinterest's are red on white) */
  ink?: string;
  /** TikTok's and Douyin's note: its cyan and red edges behind it */
  glitch?: true;
  /** what is written before the field (its page's address up to the name) and the rule a name there follows; a page
      of its own pasted whole is taken too (its host's: another site's is not) */
  input?: { prefix: string; name: RegExp; from: (url: URL) => string | null };
  /** its mark: the brand's (`logo`, components/SocialLogo), or a lucide icon */
  mark: { logo: BrandMark } | LucideIcon;
  /** the hosts of its addresses */
  host: RegExp;
  /** its page's address, from one's name there (no @) */
  page: (name: string) => string;
  /** whether one's page there is named by a number or a code people copy (not a name they choose) */
  copied?: true;
  /** not a page: an id people add or search, shown as it is and copied when pressed */
  contact?: true;
}

/** where a contact's id is kept (see above) */
const CONTACT = 'https://openfilm.dev/';
const P = (p: SocialPlatform) => p;
export const CHINA: readonly SocialPlatform[] = [
  P({ id: 'wechat', name: { zh: '微信', en: 'WeChat' }, color: '#07c160', mark: { logo: 'wechat' }, host: /$^/, page: (n) => `${CONTACT}wechat/${n}`, contact: true , input: { prefix: '', name: /^[A-Za-z][A-Za-z0-9_-]{5,19}$/, from: () => null }}),
  P({ id: 'bilibili', name: { zh: '哔哩哔哩', en: 'Bilibili' }, color: '#00aeec', mark: { logo: 'bilibili' }, host: /(^|\.)(bilibili\.com|b23\.tv)$/, page: (n) => `https://space.bilibili.com/${n}`, copied: true , input: { prefix: 'space.bilibili.com/', name: /^\d{1,16}$/, from: (u) => (u.hostname.startsWith('space.') ? u.pathname.split('/').filter(Boolean)[0] ?? null : null) }}),
  P({ id: 'xiaohongshu', name: { zh: '小红书', en: 'RED (Xiaohongshu)' }, color: '#ff2442', mark: { logo: 'rednote' }, host: /(^|\.)(xiaohongshu\.com|xhslink\.com)$/, page: (n) => `https://www.xiaohongshu.com/user/profile/${n}`, copied: true , input: { prefix: 'xiaohongshu.com/user/profile/', name: /^[0-9a-f]{24}$/i, from: (u) => /^\/user\/profile\/([0-9a-f]{24})/i.exec(u.pathname)?.[1] ?? null }}),
  P({ id: 'douyin', name: { zh: '抖音', en: 'Douyin' }, color: '#161823', mark: { logo: 'douyin' }, glitch: true, host: /(^|\.)(douyin\.com|iesdouyin\.com)$/, page: (n) => `https://www.douyin.com/user/${n}`, copied: true , input: { prefix: 'douyin.com/user/', name: /^[A-Za-z0-9_-]{20,100}$/, from: (u) => /^\/user\/([A-Za-z0-9_-]{20,100})/.exec(u.pathname)?.[1] ?? null }}),
  P({ id: 'channels', name: { zh: '视频号', en: 'WeChat Channels' }, color: '#fa9d3b', mark: { logo: 'channels' }, host: /$^/, page: (n) => `${CONTACT}channels/${n}`, contact: true , input: { prefix: '', name: /^[\w.\-一-鿿]{1,30}$/, from: () => null }}),
];
export const WORLD: readonly SocialPlatform[] = [
  P({ id: 'github', name: { zh: 'GitHub', en: 'GitHub' }, color: '#181717', mark: { logo: 'github' }, host: /(^|\.)github\.com$/, page: (n) => `https://github.com/${n}`, input: { prefix: 'github.com/', name: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, from: (u) => u.pathname.split('/').filter(Boolean)[0] ?? null }}),
  P({ id: 'x', name: { zh: 'X', en: 'X' }, color: '#000000', mark: { logo: 'x' }, host: /(^|\.)(x\.com|twitter\.com)$/, page: (n) => `https://x.com/${n}`, input: { prefix: 'x.com/', name: /^[A-Za-z0-9_]{1,15}$/, from: (u) => u.pathname.split('/').filter(Boolean)[0] ?? null }}),
  P({ id: 'youtube', name: { zh: 'YouTube', en: 'YouTube' }, color: '#ffffff', ink: '#ff0000', mark: { logo: 'youtube' }, host: /(^|\.)(youtube\.com|youtu\.be)$/, page: (n) => `https://www.youtube.com/@${n}`, input: { prefix: 'youtube.com/@', name: /^[A-Za-z0-9._-]{3,30}$/, from: (u) => /^\/@([A-Za-z0-9._-]{3,30})/.exec(u.pathname)?.[1] ?? null }}),
  P({ id: 'tiktok', name: { zh: 'TikTok', en: 'TikTok' }, color: '#000000', mark: { logo: 'tiktok' }, glitch: true, host: /(^|\.)tiktok\.com$/, page: (n) => `https://www.tiktok.com/@${n}`, input: { prefix: 'tiktok.com/@', name: /^[A-Za-z0-9_.]{2,24}$/, from: (u) => /^\/@([A-Za-z0-9_.]{2,24})/.exec(u.pathname)?.[1] ?? null }}),
  P({ id: 'instagram', name: { zh: 'Instagram', en: 'Instagram' }, color: 'radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285aeb 90%)', mark: { logo: 'instagram' }, host: /(^|\.)instagram\.com$/, page: (n) => `https://www.instagram.com/${n}`, input: { prefix: 'instagram.com/', name: /^[A-Za-z0-9_.]{1,30}$/, from: (u) => u.pathname.split('/').filter(Boolean)[0] ?? null }}),
  P({ id: 'reel', name: { zh: 'Reel 作品集', en: 'Reel' }, color: '#6d4aff', mark: Clapperboard, host: /(^|\.)vimeo\.com$/, page: (n) => `https://vimeo.com/${n}` }),
  P({ id: 'linkedin', name: { zh: 'LinkedIn', en: 'LinkedIn' }, color: '#0a66c2', mark: { logo: 'linkedin' }, host: /(^|\.)linkedin\.com$/, page: (n) => `https://www.linkedin.com/in/${n}`, input: { prefix: 'linkedin.com/in/', name: /^[A-Za-z0-9-]{3,100}$/, from: (u) => /^\/in\/([A-Za-z0-9-]{3,100})/.exec(u.pathname)?.[1] ?? null }}),
  P({ id: 'pinterest', name: { zh: 'Pinterest', en: 'Pinterest' }, color: '#ffffff', ink: '#e60023', mark: { logo: 'pinterest' }, host: /(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, page: (n) => `https://www.pinterest.com/${n}`, input: { prefix: 'pinterest.com/', name: /^[A-Za-z0-9_]{3,30}$/, from: (u) => u.pathname.split('/').filter(Boolean)[0] ?? null }}),
  P({ id: 'reddit', name: { zh: 'Reddit', en: 'Reddit' }, color: '#ff4500', mark: { logo: 'reddit' }, host: /(^|\.)(reddit\.com|redd\.it)$/, page: (n) => `https://www.reddit.com/user/${n}`, input: { prefix: 'reddit.com/user/', name: /^[A-Za-z0-9_-]{3,20}$/, from: (u) => /^\/(?:user|u)\/([A-Za-z0-9_-]{3,20})/.exec(u.pathname)?.[1] ?? null }}),
];
/** a page that is none of these: one's site */
export const WEBSITE: SocialPlatform = { id: 'website', name: { zh: '个人网站', en: 'Website' }, color: '#5b6472', mark: Globe, host: /$^/, page: (n) => n };

const chinese = (language: string) => language.toLowerCase().startsWith('zh');
/** every platform, those the person most likely has first */
export const platformsFor = (language: string): readonly SocialPlatform[] => (chinese(language) ? [...CHINA, ...WORLD] : [...WORLD, ...CHINA]);
export const platformName = (p: SocialPlatform, language: string) => (chinese(language) ? p.name.zh : p.name.en);

const ALL = [...CHINA, ...WORLD];
const REEL = ALL.find((p) => p.id === 'reel')!;
const hostOf = (href: string) => { try { return new URL(href).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
/** a contact's platform and id, when the address is one */
function contactOf(href: string): { platform: SocialPlatform; id: string } | null {
  if (!href.startsWith(CONTACT)) return null;
  const [kind = '', id = ''] = href.slice(CONTACT.length).split('/');
  const platform = ALL.find((p) => p.contact && p.id === kind);
  return platform && id ? { platform, id: decodeURIComponent(id) } : null;
}
/** the platform an address is on (a website when none) */
export const platformOf = (href: string): SocialPlatform => contactOf(href)?.platform
  ?? (/#reel$/i.test(href) ? REEL : ALL.find((p) => p.host.test(hostOf(href)))) ?? WEBSITE;
export const platformById = (id: string): SocialPlatform => ALL.find((p) => p.id === id) ?? WEBSITE;
/** a contact's id (WeChat's, 视频号's) as people add or search it; null for a page */
export const contactId = (href: string): string | null => contactOf(href)?.id ?? null;

/** what a link shows besides its platform: one's name there when its address says it, else its host and path */
export function linkWords(href: string): string {
  const contact = contactOf(href);
  if (contact) return contact.id;
  let url: URL;
  try { url = new URL(href.replace(/#reel$/i, '')); } catch { return href; }
  const path = url.pathname.replace(/\/+$/, '');
  const last = decodeURIComponent(path.split('/').pop() ?? '');
  const on = platformOf(href);
  if (on !== WEBSITE && on !== REEL && last && last.length <= 32) return last.startsWith('@') ? last : `@${last}`;
  return `${url.hostname.replace(/^www\./, '')}${path.length > 1 && path.length <= 24 ? path : ''}`;
}

/**
 * What was typed for a platform made its page's address, checked as the platform names its pages: a name there (with
 * or without @, or after its address: `github.com/river`) by the platform's rule, made its page; or one of its own pages
 * pasted whole (its host's, another site's is not), made the page of the name in it, else kept as it is without what a
 * share adds (?xsec_token=…, ?si=…, #…): a short link (b23.tv, xhslink.com, v.douyin.com) is one. WeChat's and 视频号's
 * ids by their rule; a website, or a reel, any https address. → null when it is none of these.
 */
export function linkOf(platform: SocialPlatform, typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  /* an id people add (WeChat, 视频号): kept as it is, under OpenFilm's address */
  if (platform.contact) {
    if (contactOf(text)?.platform === platform) return text;
    const id = text.replace(/^@/, '');
    return (platform.input?.name ?? /^[\w.\-一-鿿]{1,60}$/).test(id) ? platform.page(encodeURIComponent(id)) : null;
  }
  /* a site of one's own, or a reel anywhere: any address (a reel said to be one, a Vimeo page is one already) */
  if (platform === WEBSITE || (platform === REEL && !/^(https?:\/\/)?(www\.)?vimeo\.com\//i.test(text))) {
    const bare = text.replace(/#reel$/i, '');
    const href = /^https?:\/\//i.test(bare) ? bare.replace(/^http:\/\//i, 'https://') : /^[^\s/@]+\.[a-z]{2,}(\/\S*)?$/i.test(bare) ? `https://${bare}` : null;
    if (!href || !/^https:\/\/[^\s/]+\.[^\s]+$/i.test(href)) return null;
    if (platform === WEBSITE) return href;
    return `${href.replace(/#.*$/, '')}#reel`;
  }
  /* one of its pages, whole (or its address written without https://) */
  const whole = /^https?:\/\//i.test(text) ? text : /^[^\s/@]+\.[a-z]{2,}\/\S+$/i.test(text) ? `https://${text}` : null;
  if (whole) {
    let url: URL;
    try { url = new URL(whole.replace(/^http:\/\//i, 'https://')); } catch { return null; }
    if (!platform.host.test(url.hostname.toLowerCase().replace(/^www\./, ''))) return null;
    const name = platform.input?.from(url);
    if (name && platform.input?.name.test(name)) return platform.page(name);
    url.search = ''; url.hash = '';
    const kept = url.toString().replace(/\/$/, '');
    return url.pathname.length > 1 ? kept : null;
  }
  const name = text.replace(/^@/, '');
  if (platform.input) return platform.input.name.test(name) ? platform.page(name) : null;
  return /^[\w.\-一-鿿]{1,80}$/.test(name) ? platform.page(encodeURIComponent(name)) : null;
}

/**
 * What the field for a kept link shows: the name in it after the platform's prefix when it is a page of the name
 * (`github.com/` + `river`), WeChat's and 视频号's id, else the address whole.
 */
export function typedOf(platform: SocialPlatform, href: string): string {
  const id = contactId(href);
  if (id) return id;
  if (platform === WEBSITE || platform === REEL) return href.replace(/#reel$/i, '').replace(/^https:\/\//, '');
  try {
    const name = platform.input?.from(new URL(href));
    if (name && platform.input?.name.test(name) && platform.page(name) === href) return name;
  } catch { /* not an address: as it is */ }
  return href;
}
