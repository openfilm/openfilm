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
  /** the colour of its mark */
  color: string;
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
  P({ id: 'wechat', name: { zh: '微信', en: 'WeChat' }, color: '#07c160', mark: { logo: 'wechat' }, host: /$^/, page: (n) => `${CONTACT}wechat/${n}`, contact: true }),
  P({ id: 'bilibili', name: { zh: '哔哩哔哩', en: 'Bilibili' }, color: '#00aeec', mark: { logo: 'bilibili' }, host: /(^|\.)(bilibili\.com|b23\.tv)$/, page: (n) => `https://space.bilibili.com/${n}`, copied: true }),
  P({ id: 'xiaohongshu', name: { zh: '小红书', en: 'RED (Xiaohongshu)' }, color: '#ff2442', mark: { logo: 'rednote' }, host: /(^|\.)(xiaohongshu\.com|xhslink\.com)$/, page: (n) => `https://www.xiaohongshu.com/user/profile/${n}`, copied: true }),
  P({ id: 'douyin', name: { zh: '抖音', en: 'Douyin' }, color: '#161823', mark: { logo: 'douyin' }, host: /(^|\.)(douyin\.com|iesdouyin\.com)$/, page: (n) => `https://www.douyin.com/user/${n}`, copied: true }),
  P({ id: 'channels', name: { zh: '视频号', en: 'WeChat Channels' }, color: '#fa9d3b', mark: { logo: 'channels' }, host: /$^/, page: (n) => `${CONTACT}channels/${n}`, contact: true }),
];
export const WORLD: readonly SocialPlatform[] = [
  P({ id: 'github', name: { zh: 'GitHub', en: 'GitHub' }, color: '#181717', mark: { logo: 'github' }, host: /(^|\.)github\.com$/, page: (n) => `https://github.com/${n}` }),
  P({ id: 'x', name: { zh: 'X', en: 'X' }, color: '#000000', mark: { logo: 'x' }, host: /(^|\.)(x\.com|twitter\.com)$/, page: (n) => `https://x.com/${n}` }),
  P({ id: 'youtube', name: { zh: 'YouTube', en: 'YouTube' }, color: '#ff0000', mark: { logo: 'youtube' }, host: /(^|\.)(youtube\.com|youtu\.be)$/, page: (n) => `https://www.youtube.com/@${n}` }),
  P({ id: 'tiktok', name: { zh: 'TikTok', en: 'TikTok' }, color: '#000000', mark: { logo: 'tiktok' }, host: /(^|\.)tiktok\.com$/, page: (n) => `https://www.tiktok.com/@${n}` }),
  P({ id: 'instagram', name: { zh: 'Instagram', en: 'Instagram' }, color: '#ff0069', mark: { logo: 'instagram' }, host: /(^|\.)instagram\.com$/, page: (n) => `https://www.instagram.com/${n}` }),
  P({ id: 'reel', name: { zh: 'Reel 作品集', en: 'Reel' }, color: '#6d4aff', mark: Clapperboard, host: /(^|\.)vimeo\.com$/, page: (n) => `https://vimeo.com/${n}` }),
  P({ id: 'linkedin', name: { zh: 'LinkedIn', en: 'LinkedIn' }, color: '#0a66c2', mark: { logo: 'linkedin' }, host: /(^|\.)linkedin\.com$/, page: (n) => `https://www.linkedin.com/in/${n}` }),
  P({ id: 'pinterest', name: { zh: 'Pinterest', en: 'Pinterest' }, color: '#bd081c', mark: { logo: 'pinterest' }, host: /(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, page: (n) => `https://www.pinterest.com/${n}` }),
  P({ id: 'reddit', name: { zh: 'Reddit', en: 'Reddit' }, color: '#ff4500', mark: { logo: 'reddit' }, host: /(^|\.)(reddit\.com|redd\.it)$/, page: (n) => `https://www.reddit.com/user/${n}` }),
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
 * What was typed for a platform made its page's address: an address as it is (http made https), else a name there
 * (with or without @) made its page. → null when it can be neither.
 */
export function linkOf(platform: SocialPlatform, typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  /* an id people add (WeChat, 视频号): kept as it is, under OpenFilm's address */
  if (platform.contact) {
    if (contactOf(text)?.platform === platform) return text;
    const id = text.replace(/^@/, '');
    return /^[\w.\-一-鿿]{1,60}$/.test(id) ? platform.page(encodeURIComponent(id)) : null;
  }
  /* a reel anywhere: as a website's address is taken, then said to be the reel (a Vimeo page is one already) */
  if (platform === REEL && !/^(https?:\/\/)?(www\.)?vimeo\.com\//i.test(text)) {
    const site = linkOf(WEBSITE, text.replace(/#reel$/i, ''));
    return site ? `${site.replace(/#.*$/, '')}#reel` : null;
  }
  if (/^https?:\/\//i.test(text)) {
    if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(text)) return null;
    const https = text.replace(/^http:\/\//i, 'https://');
    /* a platform's page needs none of what a share adds after it (?xsec_token=…, ?si=…, #…): kept short */
    if (platform === WEBSITE && platformOf(https) === WEBSITE) return https;
    try { const url = new URL(https); url.search = ''; url.hash = ''; return url.toString().replace(/\/$/, ''); } catch { return https; }
  }
  if (platform === WEBSITE) return /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(text) ? `https://${text}` : null;
  if (/^[^\s/]+\.[a-z]{2,}\/\S+$/i.test(text) && platform.host.test(text.split('/')[0]!.replace(/^www\./, ''))) return `https://${text}`;
  const name = text.replace(/^@/, '');
  return /^[\w.\-一-鿿]{1,80}$/.test(name) ? platform.page(encodeURIComponent(name)) : null;
}
