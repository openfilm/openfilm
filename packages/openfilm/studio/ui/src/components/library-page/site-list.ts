/**
 * The websites of the Library (社区): one's own and those offered (site-offers), and those that are open, each in a tab.
 * Until the person changes them, their own are the first few of those offered.
 */
import * as React from 'react';
import { lookup, useLanguage, type Language } from '@/i18n';
import { studioHost, type HostSite, type HostSites } from '@/lib/host';
import { shelfActions, useLibraryPlaces, type Website } from '@/lib/library-places';
import { say, sayError } from '@/lib/library-undo';
import { siteAt } from '../chat-home/sites';
import { cell } from './cell';
import { offeredFor } from './site-offers';
import { spaceWord } from '@/i18n/library-files';
import { Told } from './words';

export const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
/** Two addresses of one page: with or without www, a slash at the end, a capital in the name. */
const same = (a: string, b: string): boolean => { const plain = (url: string) => { try { const { hostname, pathname, search } = new URL(url); return `${hostname.replace(/^www\./, '')}${pathname.replace(/\/+$/, '')}${search}`; } catch { return url; } }; return plain(a) === plain(b); };

export function useSites(): readonly Website[] | null {
  const lang = useLanguage();
  const { ready, sites } = useLibraryPlaces();
  return ready ? sites ?? offeredFor(lang).first : null;
}

/** Those offered, by what they are for, but those that are among one's own. */
export function useOffers() {
  const lang = useLanguage();
  const own = useSites();
  return React.useMemo(() => offeredFor(lang).groups.map(({ name, sites }) => ({ name, sites: sites.filter((site) => !own?.some((one) => same(one.url, site.url))) })), [lang, own]);
}

/** The tabs, as the app says they are. */
const NO_TABS: HostSites = { active: null, tabs: [] };
const tabsCell = cell<HostSites>(NO_TABS, true);
export const useSiteTabs = () => tabsCell.use();
const front = ({ active, tabs }: HostSites): HostSite | null => { const tab = tabs.find((one) => one.id === active); return tab && !tab.blank ? tab : null; };
/** The website in front; none: a new tab. */
export const useOpenSite = (): HostSite | null => front(useSiteTabs());
const base = (host: string) => host.replace(/^www\./, '').split('.').slice(-2).join('.');
/** Which of the websites known a page is of. */
export function useSiteOf(open: HostSite | null): Website | null {
  const own = useSites();
  const offers = useOffers();
  if (!open?.host) return null;
  const all = [...(own ?? []), ...offers.flatMap(({ sites }) => sites)];
  return all.find((one) => hostOf(one.url) === open.host.replace(/^www\./, '')) ?? all.find((one) => base(hostOf(one.url)) === base(open.host)) ?? null;
}

/** As many tabs as the app has at a time (browser.mjs MOST_TABS). */
export const MOST_TABS = 12;
/** Opened on the page itself, in a tab of the app's browser; with no app around it, in a tab of the browser one is in. `full`: said when there are as many as may be. */
export function openSite(site: Website, full: string, behind = false): void {
  const host = studioHost?.sites;
  if (!host) { window.open(site.url, '_blank', 'noopener,noreferrer'); return; }
  void host.open(site.url, behind).then((opened) => { if (!opened) sayError(full); }, () => sayError(lookup('libraryPage.failed')));
}

/** What the app says of the tabs, while the page of them is there. */
export function useSiteNews(): void {
  React.useEffect(() => {
    const host = studioHost?.sites;
    if (!host) return undefined;
    const stop = host.onState((now) => tabsCell.set(now));
    void host.state().then((now) => tabsCell.set(now), () => {});
    return () => { stop(); void host.away(); };
  }, []);
}

/** The websites' own marks, as they are found; those that are drawn here need none. */
const marksCell = cell<Readonly<Record<string, string>>>({}, true);
export const useMark = (url: string): string | undefined => marksCell.use()[url];
export function useMarksOf(urls: readonly string[]): void {
  const list = urls.join(' ');
  React.useEffect(() => {
    const host = studioHost?.sites;
    if (!host || !list) return undefined;
    const more = (found: Record<string, string>) => marksCell.set({ ...marksCell.get(), ...found });
    const stop = host.onMarks(more);
    void host.marks(list.split(' ')).then(more, () => {});
    return stop;
  }, [list]);
}

const typed = (text: string): string | null => {
  if (studioHost?.sites) return studioHost.sites.address(text);
  const whole = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try { const url = new URL(whole); return /^[^\s.]+(\.[^\s.]+)+$/.test(url.hostname) ? url.href : null; } catch { return null; }
};

/** One added by its address: there at once under its address' name, and called what it calls itself as soon as that is known. */
export async function addSite(text: string, list: readonly Website[], lang: Language): Promise<void> {
  const url = typed(text);
  if (!url) throw new Told(spaceWord(lang, 'siteWrong'));
  if (list.some((one) => same(one.url, url))) throw new Told(spaceWord(lang, 'siteThere'));
  const known = siteAt(new URL(url).hostname);
  const home = known && new URL(url).pathname === '/';
  const site: Website = { url, name: home ? known.name[lang === 'zh-CN' ? 'zh' : 'en'] : hostOf(url) };
  const next = [...list, site];
  if (!await shelfActions.sites(next)) throw new Error('sites');
  if (home) return;
  void studioHost?.sites?.about(url).then((about) => {
    if (!about || (!about.name && !about.icon)) return undefined;
    return shelfActions.sites(next.map((one) => (one === site ? { ...site, ...(about.name ? { name: about.name } : {}), ...(about.icon ? { icon: about.icon } : {}) } : one)));
  }).catch(() => {});
}
/** Kept, or said that it was not. */
const keep = (list: readonly Website[]): Promise<boolean> => shelfActions.sites(list).then((kept) => { if (!kept) sayError(lookup('libraryPage.failed')); return kept; });
export function removeSite(site: Website, list: readonly Website[], removed: string): void {
  void keep(list.filter((one) => one !== site)).then((kept) => { if (kept) say(removed, { undo: () => keep(list) }); });
}
export const renameSite = (site: Website, name: string, list: readonly Website[]): Promise<boolean> => keep(list.map((one) => (one === site ? { ...one, name } : one)));
/** Put where another one is, those after it one further on; one that is only offered becomes one's own there. */
export function putSite(site: Website, to: string | null, list: readonly Website[]): void {
  if (site.url === to) return;
  const rest = list.filter((one) => one.url !== site.url);
  const at = to === null ? rest.length : list.findIndex((one) => one.url === to);
  if (at < 0) return;
  void keep([...rest.slice(0, at), site, ...rest.slice(at)]);
}
