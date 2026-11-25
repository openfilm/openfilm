/**
 * The pages of one's own elsewhere a profile names, as people know them: each platform its name, its colour, its mark,
 * which addresses are its, and its page's address from a name there. Chinese speakers see China's first (小红书, 抖音,
 * 哔哩哔哩…), everyone else the world's (YouTube, X, Instagram…). A link of no platform here is a website.
 */
import { Github, Globe, Instagram, Linkedin, Youtube, type LucideIcon } from 'lucide-react';

export interface SocialPlatform {
  id: string;
  /** its name in Chinese and in every other language */
  name: { zh: string; en: string };
  /** the colour of its mark */
  color: string;
  /** its mark: a lucide icon, or the character people know it by */
  mark: LucideIcon | string;
  /** the hosts of its addresses */
  host: RegExp;
  /** its page's address, from one's name there (no @) */
  page: (name: string) => string;
  /** whether one's page there is named by a number or a code people copy (not a name they choose) */
  copied?: true;
}

const P = (p: SocialPlatform) => p;
export const CHINA: readonly SocialPlatform[] = [
  P({ id: 'xiaohongshu', name: { zh: '小红书', en: 'RED (Xiaohongshu)' }, color: '#ff2442', mark: '红', host: /(^|\.)(xiaohongshu\.com|xhslink\.com)$/, page: (n) => `https://www.xiaohongshu.com/user/profile/${n}`, copied: true }),
  P({ id: 'douyin', name: { zh: '抖音', en: 'Douyin' }, color: '#161823', mark: '抖', host: /(^|\.)(douyin\.com|iesdouyin\.com)$/, page: (n) => `https://www.douyin.com/user/${n}`, copied: true }),
  P({ id: 'bilibili', name: { zh: '哔哩哔哩', en: 'Bilibili' }, color: '#00aeec', mark: 'B', host: /(^|\.)(bilibili\.com|b23\.tv)$/, page: (n) => `https://space.bilibili.com/${n}`, copied: true }),
  P({ id: 'weibo', name: { zh: '微博', en: 'Weibo' }, color: '#e6162d', mark: '微', host: /(^|\.)(weibo\.com|weibo\.cn)$/, page: (n) => `https://weibo.com/${n}` }),
  P({ id: 'kuaishou', name: { zh: '快手', en: 'Kuaishou' }, color: '#ff4906', mark: '快', host: /(^|\.)(kuaishou\.com|kwai\.com)$/, page: (n) => `https://www.kuaishou.com/profile/${n}`, copied: true }),
  P({ id: 'zhihu', name: { zh: '知乎', en: 'Zhihu' }, color: '#1772f6', mark: '知', host: /(^|\.)zhihu\.com$/, page: (n) => `https://www.zhihu.com/people/${n}` }),
  P({ id: 'zcool', name: { zh: '站酷', en: 'ZCOOL' }, color: '#e8b500', mark: '酷', host: /(^|\.)zcool\.com\.cn$/, page: (n) => `https://www.zcool.com.cn/u/${n}`, copied: true }),
];
export const WORLD: readonly SocialPlatform[] = [
  P({ id: 'youtube', name: { zh: 'YouTube', en: 'YouTube' }, color: '#ff0000', mark: Youtube, host: /(^|\.)(youtube\.com|youtu\.be)$/, page: (n) => `https://www.youtube.com/@${n}` }),
  P({ id: 'x', name: { zh: 'X', en: 'X' }, color: '#0f1419', mark: '𝕏', host: /(^|\.)(x\.com|twitter\.com)$/, page: (n) => `https://x.com/${n}` }),
  P({ id: 'instagram', name: { zh: 'Instagram', en: 'Instagram' }, color: '#e1306c', mark: Instagram, host: /(^|\.)instagram\.com$/, page: (n) => `https://www.instagram.com/${n}` }),
  P({ id: 'tiktok', name: { zh: 'TikTok', en: 'TikTok' }, color: '#0f1419', mark: '♪', host: /(^|\.)tiktok\.com$/, page: (n) => `https://www.tiktok.com/@${n}` }),
  P({ id: 'linkedin', name: { zh: 'LinkedIn', en: 'LinkedIn' }, color: '#0a66c2', mark: Linkedin, host: /(^|\.)linkedin\.com$/, page: (n) => `https://www.linkedin.com/in/${n}` }),
  P({ id: 'github', name: { zh: 'GitHub', en: 'GitHub' }, color: '#24292f', mark: Github, host: /(^|\.)github\.com$/, page: (n) => `https://github.com/${n}` }),
  P({ id: 'vimeo', name: { zh: 'Vimeo', en: 'Vimeo' }, color: '#17a8e3', mark: 'v', host: /(^|\.)vimeo\.com$/, page: (n) => `https://vimeo.com/${n}` }),
  P({ id: 'behance', name: { zh: 'Behance', en: 'Behance' }, color: '#1769ff', mark: 'Bē', host: /(^|\.)behance\.net$/, page: (n) => `https://www.behance.net/${n}` }),
];
/** a page that is none of these: one's site */
export const WEBSITE: SocialPlatform = { id: 'website', name: { zh: '个人网站', en: 'Website' }, color: '#5b6472', mark: Globe, host: /$^/, page: (n) => n };

const chinese = (language: string) => language.toLowerCase().startsWith('zh');
/** every platform, those the person most likely has first */
export const platformsFor = (language: string): readonly SocialPlatform[] => (chinese(language) ? [...CHINA, ...WORLD] : [...WORLD, ...CHINA]);
export const platformName = (p: SocialPlatform, language: string) => (chinese(language) ? p.name.zh : p.name.en);

const ALL = [...CHINA, ...WORLD];
const hostOf = (href: string) => { try { return new URL(href).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
/** the platform an address is on (a website when none) */
export const platformOf = (href: string): SocialPlatform => ALL.find((p) => p.host.test(hostOf(href))) ?? WEBSITE;
export const platformById = (id: string): SocialPlatform => ALL.find((p) => p.id === id) ?? WEBSITE;

/** what a link shows besides its platform: one's name there when its address says it, else its host and path */
export function linkWords(href: string): string {
  let url: URL;
  try { url = new URL(href); } catch { return href; }
  const path = url.pathname.replace(/\/+$/, '');
  const last = decodeURIComponent(path.split('/').pop() ?? '');
  if (platformOf(href) !== WEBSITE && last && last.length <= 32) return last.startsWith('@') ? last : `@${last}`;
  return `${url.hostname.replace(/^www\./, '')}${path.length > 1 && path.length <= 24 ? path : ''}`;
}

/**
 * What was typed for a platform made its page's address: an address as it is (http made https), else a name there
 * (with or without @) made its page. → null when it can be neither.
 */
export function linkOf(platform: SocialPlatform, typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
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
