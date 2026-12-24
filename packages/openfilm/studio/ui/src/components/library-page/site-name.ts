/** What a site is called: the ones people know by a name, in the app's words; another by how it calls itself, else by its address. */
import { siteOf } from '@/lib/scenes';

/* the sites whose names are the app's words, and those that are the same in every language */
const SAID = new Set(['douyin', 'rednote', 'bilibili', 'wechat', 'youtube', 'instagram']);
const SAME: Readonly<Record<string, string>> = { tiktok: 'TikTok', x: 'X' };
export function siteName(address: string, t: (key: string) => string, itself = ''): string {
  const site = siteOf(address);
  return SAID.has(site) ? t(`appMenu.social.${site}`) : SAME[site] ?? (itself || site);
}
