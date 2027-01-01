/**
 * 素材网站: the websites one goes to for pictures, films and references, in tabs as a browser has them, on the page itself,
 * filling the space beside the folders. A new tab shows the websites there are: one's own first, to
 * add to, put in order and call something else, then those offered, by what one goes to them for. A picture pointed at on
 * a page has a button that puts it into the library (page-keep).
 */
import * as React from 'react';
import { AppWindowMac, ArrowLeft, ArrowRight, ChevronDown, Copy, ExternalLink, Globe, Images, LoaderCircle, Lock, Pencil, Pin, Plus, RotateCw, Search, SquarePlus, Trash2, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost, type HostSite } from '@/lib/host';
import { FREE, SITES } from '@/lib/library-kinds';
import type { Website } from '@/lib/library-places';
import { useLibraryPlace } from '@/lib/library-place';
import type { Asked } from '@/lib/library-search';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Tooltip } from '../Tooltip';
import { AssetMark } from './asset-marks';
import { askCell } from './ask';
import { useDesk } from './desk';
import { Blank, Frame } from './Frame';
import { nameHere, NameField, useNaming } from './naming';
import page from './page.module.css';
import { addSite, hostOf, MOST_TABS, openSite, putSite, removeSite, renameSite, useMarksOf, useOffers, useSiteNews, useSiteOf, useSites, useSiteTabs } from './site-list';
import { isDrawn, SiteMark } from './SiteMark';
import { useSiteRoom } from './site-room';
import { spaceWord, useSpaceText } from '@/i18n/library-files';
import css from './sites.module.css';
import { fillIn } from './words';

const NONE: readonly [] = [];

/** ＋ and the last tile: an address is asked for. */
export function useAddSite(): () => void {
  const lang = useLanguage();
  const list = useSites();
  return () => askCell.set({ title: spaceWord(lang, 'addSite'), placeholder: 'example.com', action: lang === 'zh-CN' ? '添加' : spaceWord(lang, 'addSite'), run: (text) => addSite(text, list ?? [], lang) });
}

export function SitesPage({ asked }: { asked: Asked }) {
  const words = useSpaceText();
  const place = useLibraryPlace();
  return studioHost?.sites && place === 'page' ? <Tabs /> : <Frame at={SITES} title={words('sites')} order={NONE}><Websites typed={asked.words.join(' ')} /></Frame>;
}

const tileOf = (site: Website) => `site:${site.url}`;
/** One of them: its mark, with its name under it. */
function Tile({ site, ...rest }: { site: Website } & React.ButtonHTMLAttributes<HTMLButtonElement> & { [data: `data-${string}`]: string | boolean | undefined }) {
  const { naming, name } = useNaming(tileOf(site), site.name);
  const its = { className: css.site, 'data-names': tileOf(site), 'data-site': site.url };
  if (naming) return <div {...its}><SiteMark site={site} size={52} /><NameField naming={naming} /></div>;
  return <button type="button" title={hostOf(site.url)} {...its} {...rest}><SiteMark site={site} size={52} /><span>{name}</span></button>;
}

/** The websites there are; `typed`: only those called so. */
function Websites({ typed: said }: { typed: string }) {
  const t = useT();
  const words = useSpaceText();
  const desk = useDesk();
  const list = useSites();
  const offers = useOffers();
  const add = useAddSite();
  const [menu, setMenu] = React.useState<{ x: number; y: number; site: Website; own: boolean } | null>(null);
  const [held, setHeld] = React.useState<Website | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  useMarksOf(React.useMemo(() => [...(list ?? []).filter(({ icon }) => !icon), ...offers.flatMap(({ sites }) => sites)].map(({ url }) => url).filter((url) => !isDrawn(url)), [list, offers]));
  const typed = said.trim().toLocaleLowerCase();
  const called = (name: string, host = '') => !typed || name.toLocaleLowerCase().includes(typed) || host.includes(typed);
  const those = (sites: readonly Website[]) => sites.filter((site) => called(site.name, hostOf(site.url)));
  if (!list) return null;
  const own = those(list), others = offers.map(({ name, sites }) => ({ name, sites: those(sites) })).filter(({ sites }) => sites.length);
  const free = called(t('libraryKinds.stock'));
  const open = (site: Website, behind = false) => openSite(site, fillIn(words('tabsFull'), { n: MOST_TABS }), behind);
  const letGo = () => { setHeld(null); setOver(null); };
  const tile = (site: Website, mine: boolean) => (
    <Tile key={site.url} site={site} data-own-site={mine || undefined} data-held={held?.url === site.url || undefined} data-over={(mine && over === site.url && held?.url !== site.url) || undefined} data-asked={menu?.site === site || undefined}
      draggable={!typed} onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/x-openfilm-site', site.url); setHeld(site); }} onDragEnd={letGo}
      onDragOver={(event) => { if (held && mine) { event.preventDefault(); event.stopPropagation(); setOver(site.url); } }} onDrop={(event) => { if (!held || !mine) return; event.preventDefault(); event.stopPropagation(); putSite(held, site.url, list); letGo(); }}
      onClick={(event) => open(site, event.metaKey || event.ctrlKey)} onAuxClick={(event) => { if (event.button === 1) open(site, true); }}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, site, own: mine }); }} />
  );
  const actions = ({ site, own: mine }: { site: Website; own: boolean }): ContextMenuEntry[] => [
    ...(studioHost?.sites ? [{ id: 'behind', icon: <SquarePlus size={14} />, label: words('siteNewTab'), onSelect: () => open(site, true) }] : []),
    { id: 'outside', icon: <ExternalLink size={14} />, label: words('siteOutside'), onSelect: () => { window.open(site.url, '_blank', 'noopener,noreferrer'); } },
    { id: 'copy', icon: <Copy size={14} />, label: words('copyAddress'), onSelect: () => { void navigator.clipboard.writeText(site.url); } },
    { id: 'line', separator: true },
    ...(mine ? [
      { id: 'name', icon: <Pencil size={14} />, label: words('rename'), onSelect: () => nameHere({ of: tileOf(site), value: site.name, run: (name) => renameSite(site, name, list) }) },
      { id: 'remove', icon: <Trash2 size={14} />, label: words('siteUnpin'), onSelect: () => removeSite(site, list, fillIn(words('siteGone'), { name: site.name })) },
    ] : [{ id: 'pin', icon: <Pin size={14} />, label: words('sitePin'), onSelect: () => putSite(site, null, list) }]),
  ];
  if (typed && !own.length && !others.length && !free) return <Blank title={fillIn(t('libraryPage.notFound'), { words: said.trim() })}>{studioHost?.sites ? words('siteEnter') : null}</Blank>;
  return (
    <div className={css.sites} data-library-sites="">
      {own.length || free || !typed ? (
        <section onDragOver={(event) => { if (held) event.preventDefault(); }} onDrop={(event) => { if (!held) return; event.preventDefault(); event.stopPropagation(); if (!list.includes(held)) putSite(held, null, list); letGo(); }}>
          <h2>{words('siteOwn')}</h2>
          <div>
            {own.map((site) => tile(site, true))}
            {free ? <button type="button" className={css.site} data-site="free" title={words('freeSay')} onClick={() => desk.go({ kind: 'files', at: FREE })}><span className={css.mark} data-free=""><Images size={24} strokeWidth={1.5} aria-hidden /></span><span>{t('libraryKinds.stock')}</span></button> : null}
            {typed ? null : <button type="button" className={`${css.site} ${css.add}`} data-site-add="" onClick={add}><span className={css.mark}><Plus size={22} strokeWidth={1.5} aria-hidden /></span><span>{words('addSite')}</span></button>}
          </div>
        </section>
      ) : null}
      {others.map(({ name, sites }) => <section key={name} data-site-group={name}><h2>{words(name)}</h2><div>{sites.map((site) => tile(site, false))}</div></section>)}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={actions(menu)} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

const BLANK: HostSite = { id: '', blank: true, title: '', icon: null, address: '', host: '', loading: false, failed: false, crashed: false, back: false, forward: false, keepable: false, keeping: null };

/** The tabs, the line under them, and the room the one in front is shown in. */
function Tabs() {
  useSiteNews();
  const words = useSpaceText();
  const { active, tabs } = useSiteTabs();
  const all = tabs.length ? tabs : [BLANK];
  const front = all.find((one) => one.id === active) ?? all[0]!;
  const list = useSites();
  const offers = useOffers();
  const host = studioHost!.sites!;
  const field = React.useRef<HTMLInputElement>(null);
  const strip = React.useRef<HTMLDivElement>(null);
  const room = React.useRef<HTMLDivElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; tab: HostSite } | null>(null);
  /* what is being typed, of the tab it is typed in; none: the page's address */
  const [draft, setDraft] = React.useState<{ of: string; text: string } | null>(null);
  const typed = draft?.of === front.id ? draft.text : null;
  const away = front.failed || front.crashed;
  const busy = front.keeping === 'reading' || front.keeping === 'taking';
  const choosing = front.keeping === 'asking';
  useSiteRoom(room, !front.blank && !away);
  const reach = React.useCallback(() => { requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); }); }, []);
  React.useEffect(() => host.onAddress(reach), [host, reach]);
  React.useEffect(() => { setDraft((now) => (now && now.of !== front.id ? null : now)); }, [front.id]);
  const fresh = () => {
    // The initial blank tab is virtual until it has a neighbour.
    if (!tabs.length) void host.act('new');
    if (tabs.length < MOST_TABS) void host.act('new');
    reach();
  };
  React.useLayoutEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [front.id, all.length]);
  const turn = (event: React.KeyboardEvent<HTMLDivElement>, index: number) => {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1
      : event.key === 'ArrowLeft' ? (index + all.length - 1) % all.length : event.key === 'ArrowRight' ? (index + 1) % all.length : -1;
    if (next < 0) return;
    event.preventDefault();
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    if (next !== index) void host.act('select', all[next]!.id);
  };
  const go = () => {
    const text = (typed ?? '').trim();
    if (!text) return;
    field.current?.blur();
    setDraft(null);
    /* a website there is, called so: as a browser fills in the one meant */
    const said = text.toLocaleLowerCase();
    const known = host.address(text) ? null : [...(list ?? []), ...offers.flatMap(({ sites }) => sites)].find((site) => site.name.toLocaleLowerCase().startsWith(said));
    void host.go(known?.url ?? text);
  };
  const button = (name: string, icon: React.ReactNode, onPress: () => void, { off = false, id }: { off?: boolean; id: string }) => (
    <Tooltip label={name} side="bottom"><button type="button" className={css.press} aria-label={name} disabled={off} data-site-act={id} onClick={onPress}>{icon}</button></Tooltip>
  );
  const nameOf = (tab: HostSite) => (tab.blank ? words('siteFresh') : tab.title || tab.host.replace(/^www\./, ''));
  const actions = (tab: HostSite): ContextMenuEntry[] => {
    const its = tab.address && /^https?:/i.test(tab.address);
    return [
      ...(its ? [
        { id: 'reload', icon: <RotateCw size={14} />, label: words('siteReload'), onSelect: () => void host.act('reload', tab.id) },
        { id: 'copy', icon: <Copy size={14} />, label: words('copyAddress'), onSelect: () => { void navigator.clipboard.writeText(tab.address); } },
        { id: 'outside', icon: <ExternalLink size={14} />, label: words('siteOutside'), onSelect: () => void host.act('outside', tab.id) },
        { id: 'line', separator: true as const },
      ] : []),
      { id: 'close', icon: <X size={14} />, label: words('tabClose'), onSelect: () => void host.act('close', tab.id) },
      ...(all.length > 1 ? [{ id: 'others', label: words('tabCloseOthers'), onSelect: () => { for (const one of all) if (one.id !== tab.id) void host.act('close', one.id); } }] : []),
    ];
  };
  return <>
    <header className={css.strip} data-site-tabs="">
      <div ref={strip} role="tablist" aria-label={words('sites')} data-own-keys="">
        {all.map((tab, index) => (
          <div key={tab.id} role="tab" className={css.tab} aria-selected={tab === front} data-site-tab={tab.id} title={nameOf(tab)}
            aria-label={nameOf(tab)} tabIndex={tab === front ? 0 : -1} onKeyDown={event => turn(event, index)}
            onPointerDown={(event) => { if (event.button === 0 && tab !== front && !(event.target as Element).closest('button')) void host.act('select', tab.id); }}
            onAuxClick={(event) => { if (event.button === 1 && tab.id) void host.act('close', tab.id); }}
            onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); if (tab.id) setMenu({ x: event.clientX, y: event.clientY, tab }); }}>
            <TabMark tab={tab} />
            <span>{nameOf(tab)}</span>
            {all.length > 1 || !tab.blank ? <button type="button" aria-label={words('tabClose')} title={words('tabClose')} tabIndex={tab === front ? 0 : -1} data-site-tab-close="" onClick={() => void host.act('close', tab.id)}><X size={14} strokeWidth={2.1} aria-hidden /></button> : null}
          </div>
        ))}
      </div>
      <Tooltip label={words('siteFresh')} side="bottom"><button type="button" className={css.fresh} aria-label={words('siteFresh')} disabled={tabs.length >= MOST_TABS} data-site-act="new" onClick={fresh}><Plus size={18} strokeWidth={1.7} aria-hidden /></button></Tooltip>
    </header>
    <form className={css.bar} data-library-site={front.blank ? undefined : ''} onSubmit={(event) => { event.preventDefault(); go(); }}>
      {button(words('siteBack'), <ArrowLeft size={16} strokeWidth={1.7} aria-hidden />, () => void host.act('back'), { off: !front.back, id: 'back' })}
      {button(words('siteForward'), <ArrowRight size={16} strokeWidth={1.7} aria-hidden />, () => void host.act('forward'), { off: !front.forward, id: 'forward' })}
      {front.loading ? button(words('siteStop'), <X size={16} strokeWidth={1.7} aria-hidden />, () => void host.act('stop'), { id: 'stop' }) : button(words('siteReload'), <RotateCw size={14} strokeWidth={1.8} aria-hidden />, () => void host.act('reload'), { off: front.blank, id: 'reload' })}
      <label className={css.address}>
        {front.blank || typed !== null ? <Search size={13} strokeWidth={1.8} aria-hidden /> : front.address.startsWith('https:') ? <Lock size={12} strokeWidth={1.8} aria-hidden /> : <Globe size={13} strokeWidth={1.7} aria-hidden />}
        <input ref={field} value={typed ?? front.address.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')} placeholder={words('siteType')} aria-label={words('siteAddress')} spellCheck={false} autoComplete="off" data-site-address=""
          onFocus={(event) => { const it = event.currentTarget; if (!front.blank && typed === null) setDraft({ of: front.id, text: front.address }); requestAnimationFrame(() => it.select()); }}
          onBlur={() => { if (!front.blank) setDraft(null); }}
          onChange={(event) => setDraft({ of: front.id, text: event.target.value })}
          onKeyDown={(event) => { if (event.nativeEvent.isComposing) { event.stopPropagation(); return; } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(null); if (typed === null || !front.blank) event.currentTarget.blur(); } }} />
      </label>
      {button(words('siteOutside'), <ExternalLink size={15} strokeWidth={1.7} aria-hidden />, () => void host.act('outside'), { off: front.blank || away, id: 'outside' })}
      {front.keepable && <button type="button" className={css.keep} disabled={busy} data-site-act="keep" onClick={() => void host.act('keep')}
        aria-label={words('siteKeep')} title={words('siteKeep')} aria-haspopup="dialog" aria-expanded={choosing} aria-busy={busy}>
        {busy ? <LoaderCircle size={16} strokeWidth={1.8} aria-hidden /> : <AssetMark name="library" size={16} />}
        <span>{words('siteKeep')}<ChevronDown size={12} strokeWidth={1.8} aria-hidden /></span>
      </button>}
    </form>
    <div ref={room} className={css.room} data-library-site-room="" data-blank={front.blank || undefined}>
      {front.blank ? <Websites typed={typed ?? ''} />
        : away ? <Blank title={fillIn(words('siteAway'), { name: front.host || front.address })} actions={<button type="button" className={`${page.button} ${page.soft}`} onClick={() => void host.act('reload')}>{words('retry')}</button>}>{words('siteAwaySay')}</Blank> : null}
    </div>
    {menu ? <ContextMenu x={menu.x} y={menu.y} items={actions(menu.tab)} onClose={() => setMenu(null)} /> : null}
  </>;
}

/** What a tab is of, small: how its page is coming, its own mark, that of the website it is known as. */
function TabMark({ tab }: { tab: HostSite }) {
  const known = useSiteOf(tab);
  if (tab.loading) return <i className={css.tabMark}><LoaderCircle size={13} strokeWidth={2.2} aria-hidden /></i>;
  if (tab.icon) return <i className={css.tabMark}><img src={tab.icon} alt="" draggable={false} /></i>;
  return <i className={css.tabMark}>{known && !tab.blank ? <SiteMark site={known} size={16} /> : tab.blank ? <AppWindowMac size={16} strokeWidth={1.7} aria-hidden /> : <Globe size={15} strokeWidth={1.7} aria-hidden />}</i>;
}
