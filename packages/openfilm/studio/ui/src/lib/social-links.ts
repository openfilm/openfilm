/**
 * The pages of one's own elsewhere a profile names, as people know them: each platform its name, its colour, its mark
 * (the brand's own, components/SocialLogo), which addresses are its, and its page's address from a name there.
 * Chinese speakers see China's first (微信, 哔哩哔哩, 小红书, 抖音, 视频号), everyone else the world's (GitHub, X,
 * YouTube, TikTok, Instagram, Reel, LinkedIn, Pinterest, Reddit). A link of no platform here is a website.
 *
 * An email address comes first, for everyone.
 *
 * WeChat and WeChat Channels (视频号) have no page to link to, only an id people add or search, and an email address is
 * no page either: kept as an OpenFilm address (`https://openfilm.dev/wechat/<id>`, `…/email/<address>`, the Community
 * keeps https links only), shown as the id and copied when pressed (`contact`). A reel is a showreel anywhere: a Vimeo
 * page, or any address chosen as the Reel (kept with `#reel` after it, so it is told from a website).
 */
import { Clapperboard, Globe, Mail, type LucideIcon } from 'lucide-react';
import type { SocialPlatform as BrandMark } from '../components/SocialLogo';

export interface SocialPlatform {
  id: string;
  /** its name in Chinese and in every other language */
  name: { zh: string; en: string };
  /** what is written before the field (its page's address up to the name) and the rule a name there follows; a page
      of its own pasted whole is taken too (its host's: another site's is not), its name read by `from`, but not one
      whose path `notOne` says is no one's page (the site's own: 抖音's /user/self, GitHub's /settings, whoever opens
      it sees their own); `lead`: what people write before a name there, left out (Reddit's u/, Bilibili's UID:) */
  input?: { prefix: string; name: RegExp; from: (url: URL) => string | null; notOne?: RegExp; lead?: RegExp };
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

/** where a contact's id is kept (see above), as it is (the Community keeps any https link of 200 characters: a 视频号
    name of 30 Chinese characters made %XX would not fit) */
const CONTACT = 'https://openfilm.dev/';
const P = (p: SocialPlatform) => p;
/** an address's path in its parts, each read as typed (%E5%B0%8F → 小) */
const parts = (u: URL) => u.pathname.split('/').filter(Boolean).map(plain);
function plain(text: string): string { try { return decodeURIComponent(text); } catch { return text; } }
/** a site's own pages: under none of them is anyone's name */
const own = (...words: string[]) => new RegExp(`^/(${words.join('|')})(/|$)`, 'i');
/** an email address: kept whole under OpenFilm's address in 200 characters, so nothing an address breaks on (/ ? # %) */
const ADDRESS = /^(?=.{6,170}$)[A-Za-z0-9._+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/;
/** what people write before an address (mailto:, Email:, 邮箱：) */
const ADDRESS_LEAD = /^(mailto:|(e-?mail|邮箱|电子邮[件箱])\s*[:：]\s*)/i;
export const EMAIL: SocialPlatform = { id: 'email', name: { zh: '邮箱', en: 'Email' }, mark: Mail, host: /$^/, page: (n) => `${CONTACT}email/${n}`, contact: true,
  input: { prefix: '', name: ADDRESS, from: () => null, lead: ADDRESS_LEAD } };
export const CHINA: readonly SocialPlatform[] = [
  P({ id: 'wechat', name: { zh: '微信', en: 'WeChat' }, mark: { logo: 'wechat' }, host: /$^/, page: (n) => `${CONTACT}wechat/${n}`, contact: true, input: { prefix: '', name: /^[A-Za-z][A-Za-z0-9_-]{5,19}$/, from: () => null, lead: /^(微信号?|wechat(\s*id)?)\s*[:：]\s*/i } }),
  P({ id: 'bilibili', name: { zh: '哔哩哔哩', en: 'Bilibili' }, mark: { logo: 'bilibili' }, host: /(^|\.)(bilibili\.com|b23\.tv)$/, page: (n) => `https://space.bilibili.com/${n}`, copied: true, input: {
    prefix: 'space.bilibili.com/', name: /^\d{1,16}$/, lead: /^uid\s*[:：]?\s*/i,
    /* space.bilibili.com/<uid>, or the phone's m.bilibili.com/space/<uid> */
    from: (u) => (u.hostname.startsWith('space.') ? parts(u)[0] : /^\/space\/(\d{1,16})/.exec(u.pathname)?.[1]) ?? null } }),
  P({ id: 'xiaohongshu', name: { zh: '小红书', en: 'RED (Xiaohongshu)' }, mark: { logo: 'rednote' }, host: /(^|\.)(xiaohongshu\.com|xhslink\.com)$/, page: (n) => `https://www.xiaohongshu.com/user/profile/${n}`, copied: true, input: {
    prefix: 'xiaohongshu.com/user/profile/', name: /^[0-9a-f]{24}$/i, from: (u) => /^\/user\/profile\/([0-9a-f]{24})/i.exec(u.pathname)?.[1] ?? null,
    notOne: /^\/(explore|notification|login|search_result)\/?$/i } }),
  P({ id: 'douyin', name: { zh: '抖音', en: 'Douyin' }, mark: { logo: 'douyin' }, host: /(^|\.)(douyin\.com|iesdouyin\.com)$/, page: (n) => `https://www.douyin.com/user/${n}`, copied: true, input: {
    prefix: 'douyin.com/user/', name: /^[A-Za-z0-9_-]{20,100}$/,
    /* douyin.com/user/<sec_uid>, or the app's iesdouyin.com/share/user/<sec_uid> */
    from: (u) => /^\/(?:share\/)?user\/([A-Za-z0-9_-]{20,100})/.exec(u.pathname)?.[1] ?? null,
    notOne: own('user/self', 'jingxuan', 'follow', 'friend', 'discover', 'search', 'hot') } }),
  P({ id: 'channels', name: { zh: '视频号', en: 'WeChat Channels' }, mark: { logo: 'channels' }, host: /$^/, page: (n) => `${CONTACT}channels/${n}`, contact: true, input: {
    /* a name as it is shown (any letters, a ·, an emoji), or its sph… id: no space, nothing an address breaks on */
    prefix: '', name: /^[^\s<>"'/\\?#%]{1,30}$/u, from: () => null, lead: /^视频号(名称|名|id)?\s*[:：]\s*/i } }),
];
export const WORLD: readonly SocialPlatform[] = [
  P({ id: 'github', name: { zh: 'GitHub', en: 'GitHub' }, mark: { logo: 'github' }, host: /(^|\.)github\.com$/, page: (n) => `https://github.com/${n}`, input: {
    prefix: 'github.com/', name: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/,
    /* an account's page, a repository's (its owner), or an organisation's or a sponsor's page of one */
    from: (u) => { const [first, second] = parts(u); return (/^(orgs|sponsors)$/i.test(first ?? '') ? second : first) ?? null; },
    notOne: own('settings', 'notifications', 'login', 'logout', 'signup', 'join', 'session', 'dashboard', 'new', 'explore', 'marketplace', 'topics', 'trending', 'collections', 'features', 'pricing', 'search', 'issues', 'pulls', 'codespaces', 'copilot', 'about', 'enterprise', 'organizations') } }),
  P({ id: 'x', name: { zh: 'X', en: 'X' }, mark: { logo: 'x' }, host: /(^|\.)(x\.com|twitter\.com)$/, page: (n) => `https://x.com/${n}`, input: {
    prefix: 'x.com/', name: /^[A-Za-z0-9_]{1,15}$/,
    /* x.com/<name>; x.com/i/user/<number> is one's too, kept as it is */
    from: (u) => { const first = parts(u)[0]; return first && first !== 'i' ? first : null; },
    notOne: own('home', 'explore', 'notifications', 'messages', 'settings', 'search', 'compose', 'login', 'logout', 'signup', 'hashtag', 'i/flow') } }),
  P({ id: 'youtube', name: { zh: 'YouTube', en: 'YouTube' }, mark: { logo: 'youtube' }, host: /(^|\.)(youtube\.com|youtu\.be)$/, page: (n) => `https://www.youtube.com/@${n}`, input: {
    /* a handle may be in any language's letters (@小河拍电影), with . _ - and · */
    prefix: 'youtube.com/@', name: /^[\p{L}\p{M}\p{N}._·-]{3,30}$/u, from: (u) => /^@(.+)$/.exec(parts(u)[0] ?? '')?.[1] ?? null,
    notOne: own('feed', 'results', 'account') } }),
  P({ id: 'tiktok', name: { zh: 'TikTok', en: 'TikTok' }, mark: { logo: 'tiktok' }, host: /(^|\.)tiktok\.com$/, page: (n) => `https://www.tiktok.com/@${n}`, input: {
    prefix: 'tiktok.com/@', name: /^[A-Za-z0-9_.]{2,24}$/, from: (u) => /^\/@([A-Za-z0-9_.]{2,24})/.exec(u.pathname)?.[1] ?? null,
    notOne: own('foryou', 'following', 'explore', 'messages', 'profile', 'upload', 'setting', 'search') } }),
  P({ id: 'instagram', name: { zh: 'Instagram', en: 'Instagram' }, mark: { logo: 'instagram' }, host: /(^|\.)instagram\.com$/, page: (n) => `https://www.instagram.com/${n}`, input: {
    prefix: 'instagram.com/', name: /^[A-Za-z0-9_.]{1,30}$/,
    /* instagram.com/<name>, or a story of theirs (stories/<name>/…); a post (p/…, reel/…) names no one, kept as it is */
    from: (u) => { const [first, second] = parts(u); return (first === 'stories' ? second : /^(p|reel|reels|tv)$/i.test(first ?? '') ? null : first) ?? null; },
    notOne: own('explore', 'accounts', 'direct') } }),
  P({ id: 'reel', name: { zh: 'Reel 作品集', en: 'Reel' }, mark: Clapperboard, host: /(^|\.)vimeo\.com$/, page: (n) => `https://vimeo.com/${n}` }),
  P({ id: 'linkedin', name: { zh: 'LinkedIn', en: 'LinkedIn' }, mark: { logo: 'linkedin' }, host: /(^|\.)linkedin\.com$/, page: (n) => `https://www.linkedin.com/in/${n}`, input: {
    prefix: 'linkedin.com/in/', name: /^[A-Za-z0-9-]{3,100}$/, from: (u) => /^\/in\/([A-Za-z0-9-]{3,100})/.exec(u.pathname)?.[1] ?? null,
    /* linkedin.com/in/me is whoever opens it */
    notOne: own('in/me', 'feed', 'mynetwork', 'jobs', 'messaging', 'notifications', 'login', 'signup', 'search') } }),
  P({ id: 'pinterest', name: { zh: 'Pinterest', en: 'Pinterest' }, mark: { logo: 'pinterest' }, host: /(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, page: (n) => `https://www.pinterest.com/${n}`, input: {
    prefix: 'pinterest.com/', name: /^[A-Za-z0-9_]{3,30}$/,
    /* pinterest.<any>/<name>; a pin.it short link's code is no name, nor is a pin (pin/…), kept as they are */
    from: (u) => { const first = parts(u)[0]; return /(^|\.)pin\.it$/i.test(u.hostname) || /^(pin|ideas)$/i.test(first ?? '') ? null : first ?? null; },
    notOne: own('search', 'settings', 'login', 'homefeed', 'today', 'business') } }),
  P({ id: 'reddit', name: { zh: 'Reddit', en: 'Reddit' }, mark: { logo: 'reddit' }, host: /(^|\.)(reddit\.com|redd\.it)$/, page: (n) => `https://www.reddit.com/user/${n}`, input: {
    prefix: 'reddit.com/user/', name: /^[A-Za-z0-9_-]{3,20}$/, lead: /^\/?u(ser)?\//i, from: (u) => /^\/(?:user|u)\/([A-Za-z0-9_-]{3,20})/.exec(u.pathname)?.[1] ?? null,
    notOne: own('settings', 'login', 'message', 'notifications', 'submit') } }),
];
/** a page that is none of these: one's site */
export const WEBSITE: SocialPlatform = { id: 'website', name: { zh: '个人网站', en: 'Website' }, mark: Globe, host: /$^/, page: (n) => n };

const chinese = (language: string) => language.toLowerCase().startsWith('zh');
/** every platform: an email address, then those the person most likely has first */
export const platformsFor = (language: string): readonly SocialPlatform[] => (chinese(language) ? [EMAIL, ...CHINA, ...WORLD] : [EMAIL, ...WORLD, ...CHINA]);
export const platformName = (p: SocialPlatform, language: string) => (chinese(language) ? p.name.zh : p.name.en);

const ALL = [EMAIL, ...CHINA, ...WORLD];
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

/**
 * What a link shows besides its platform: one's name there (@river) when its address is the page of a name one chose,
 * else its host and short path (a UID, a short link's code or a channel's id is no @name).
 */
export function linkWords(href: string): string {
  const contact = contactOf(href);
  if (contact) return contact.id;
  let url: URL;
  try { url = new URL(href.replace(/#reel$/i, '')); } catch { return href; }
  const on = platformOf(href);
  const name = on.input && !on.copied ? on.input.from(url) : null;
  if (name && on.input?.name.test(name)) return `@${name}`;
  const path = plain(url.pathname.replace(/\/+$/, ''));
  return `${url.hostname.replace(/^www\./, '')}${path.length > 1 && path.length <= 24 ? path : ''}`;
}

/** the addresses in words a share copied around them (抖音's 长按复制此条消息… https://v.douyin.com/… 8@5.com) */
export const linksIn = (text: string) => text.match(/https?:\/\/[^\s，。！？、；：“”‘’"'<>()（）【】「」]+/gi) ?? [];
/** the platform's own address in words a share copied around it, if they hold one */
const sharedIn = (platform: SocialPlatform, text: string) => linksIn(text).find((found) => platform.host.test(hostOf(found))) ?? null;
/** a name as it was typed, without the ＠ before it or what people write before one on the platform, if it has such
    words (its `lead`: u/, UID:, 邮箱：) */
const nameIn = (platform: SocialPlatform, text: string) => {
  const name = text.replace(/^[@＠]/, '');
  const lead = platform.input?.lead;
  return lead ? name.replace(lead, '') : name;
};
/** the platform of the first address in what was typed or pasted (whole, or in a share's words), when it is one of
    these; an email address pasted whole is one's email */
export function platformIn(text: string): SocialPlatform | null {
  if (ADDRESS.test(text.trim().replace(ADDRESS_LEAD, ''))) return EMAIL;
  const [found] = linksIn(text.trim());
  const on = found ? platformOf(found) : WEBSITE;
  return on === WEBSITE ? null : on;
}

/**
 * What was typed for a platform made its page's address, checked as the platform names its pages: a name there (with
 * or without @, or after its address: `github.com/river`) by the platform's rule, made its page; or one of its own pages
 * pasted whole (its host's, another site's is not), or with the words its app's "copy link" puts around it, made the
 * page of the name in it, else kept as it is without what a share adds (?xsec_token=…, ?si=…, #…): a short link
 * (b23.tv, xhslink.com, v.douyin.com) is one, a post is one; a page of the site's own, no one's (抖音's /user/self,
 * GitHub's /settings), is not. WeChat's and 视频号's ids by their rule; a website, or a reel, any https address. What
 * people write before a name (＠, u/, UID:, 微信号：) is left out. → null when it is none of these.
 */
export function linkOf(platform: SocialPlatform, typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  /* an id people add (WeChat, 视频号): kept as it is, under OpenFilm's address */
  if (platform.contact) {
    if (contactOf(text)?.platform === platform) return text;
    const id = nameIn(platform, text);
    return (platform.input?.name ?? /^[\w.\-一-鿿]{1,60}$/).test(id) ? platform.page(id) : null;
  }
  /* a site of one's own, or a reel anywhere: any address (a reel said to be one, a Vimeo page is one already) */
  if (platform === WEBSITE || (platform === REEL && !/^(https?:\/\/)?(www\.)?vimeo\.com\//i.test(text))) {
    const bare = text.replace(/#reel$/i, '');
    const href = /^https?:\/\//i.test(bare) ? bare.replace(/^http:\/\//i, 'https://') : /^[^\s/@]+\.[a-z]{2,}(\/\S*)?$/i.test(bare) ? `https://${bare}` : null;
    if (!href || !/^https:\/\/[^\s/]+\.[^\s]+$/i.test(href)) return null;
    if (platform === WEBSITE) return href;
    return `${href.replace(/#.*$/, '')}#reel`;
  }
  /* one of its pages, whole (or its address written without https://), or in the words its app's "copy link" puts
     around it (Douyin, Xiaohongshu and Bilibili do) */
  const whole = /\s/.test(text) ? sharedIn(platform, text)
    : /^https?:\/\//i.test(text) ? text : /^[^\s/@]+\.[a-z]{2,}\/\S+$/i.test(text) ? `https://${text}` : null;
  if (whole) {
    let url: URL;
    try { url = new URL(whole.replace(/^http:\/\//i, 'https://')); } catch { return null; }
    if (!platform.host.test(url.hostname.toLowerCase().replace(/^www\./, ''))) return null;
    if (platform.input?.notOne?.test(url.pathname)) return null;
    const name = platform.input?.from(url);
    if (name && platform.input?.name.test(name)) return platform.page(name);
    url.search = ''; url.hash = '';
    const kept = url.toString().replace(/\/$/, '');
    return url.pathname.length > 1 ? kept : null;
  }
  const name = nameIn(platform, text);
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
