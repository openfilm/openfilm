/** The sites people look for ideas on, each with its own mark and colour (components/SocialLogo): offered for Chat's home, and drawn on it without asking the site for its icon. */
import type { SocialPlatform } from '../SocialLogo';

export interface Site { logo: SocialPlatform; colour: string; host: RegExp; address: string; name: { zh: string; en: string } }
const site = (logo: SocialPlatform, colour: string, host: RegExp, address: string, en: string, zh = en): Site => ({ logo, colour, host, address, name: { zh, en } });
export const SITES: readonly Site[] = [
  site('douyin', '#141519', /(?:^|\.)douyin\.com$/, 'https://www.douyin.com/', 'Douyin', '抖音'),
  site('rednote', '#ff2442', /(?:^|\.)(?:xiaohongshu|rednote)\.com$|(?:^|\.)xhslink\.com$/, 'https://www.xiaohongshu.com/', 'RedNote', '小红书'),
  site('bilibili', '#00a1d6', /(?:^|\.)(?:bilibili\.com|b23\.tv)$/, 'https://www.bilibili.com/', 'Bilibili', '哔哩哔哩'),
  site('youtube', '#ff0033', /(?:^|\.)(?:youtube\.com|youtu\.be)$/, 'https://www.youtube.com/', 'YouTube'),
  site('tiktok', '#141519', /(?:^|\.)tiktok\.com$/, 'https://www.tiktok.com/', 'TikTok'),
  site('instagram', '#d62976', /(?:^|\.)instagram\.com$/, 'https://www.instagram.com/', 'Instagram'),
  site('pinterest', '#e60023', /(?:^|\.)pinterest\.[a-z.]+$/, 'https://www.pinterest.com/', 'Pinterest'),
  site('x', '#141519', /(?:^|\.)(?:x|twitter)\.com$/, 'https://x.com/', 'X'),
  site('reddit', '#ff4500', /(?:^|\.)reddit\.com$/, 'https://www.reddit.com/', 'Reddit'),
];
export const siteAt = (hostname: string): Site | undefined => SITES.find(({ host }) => host.test(hostname));
/** Those offered: China's first to someone who reads Chinese, and only to them. */
export const sitesFor = (language: string): readonly Site[] => (language === 'zh-CN' ? SITES.slice(0, 7) : SITES.slice(3));
