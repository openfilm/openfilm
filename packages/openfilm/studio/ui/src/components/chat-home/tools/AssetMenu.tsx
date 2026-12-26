/**
 * The assets by the place to write: the button, and the card it opens (CardPair), as does an `@` typed in the words. One's
 * own files, the people, things and places kept for every film, and what is ready made: pictures, parted down the left as
 * they are beside a film. A press puts one into what is written; the ring at a corner takes several. At the foot, the Assets page.
 */
import * as React from 'react';
import { ChevronRight, Loader2, Pause, Play, X } from 'lucide-react';
import { LibraryIcon } from '../../LibraryIcon';
import { useLanguage, useT } from '@/i18n';
import { typeLabel } from '@/i18n/subjects';
import { placed, useAssetOrder } from '@/lib/asset-order';
import { found } from '@/lib/home-tools';
import type { HeldFile } from '@/lib/held-files';
import type { HostComposerControl } from '@/lib/host';
import { SUBJECT_TYPES, subjectType } from '@/lib/library-roles';
import { savedSources } from '@/lib/saved';
import { Picture } from '../../library-page/Picture';
import type { Hearing } from '../hearing';
import { useAssets, type Asset, type AssetTab } from './assets';
import { CardPair, type CardGroup, type CardRow, type CardTab } from './CardPair';
import type { Asking } from './shared';
import bits from './bits.module.css';
import css from './AssetMenu.module.css';

const TABS: readonly AssetTab[] = ['recent', 'files', 'roles', 'stock'];
/* as the sidebar has them; the looks of captions are among the texts */
const MATERIALS = ['text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter'] as const;
const FILES = ['image', 'video', 'audio', 'file'] as const;
const LATEST = 10, FOUND = 20, MORE = 60;
/* where it was left, for as long as the window is open */
let last: AssetTab = 'recent';
const lastPart: Partial<Record<AssetTab, string>> = {};

interface Props { asking: Asking; hearing: Hearing; control: React.RefObject<HostComposerControl | null>; onHold: (files: readonly HeldFile[]) => void; /** the Assets page, at a kind */ onAll: (place: string) => void }

function useHeard(hearing: Hearing) {
  const asked = React.useRef('');
  /* what is heard is heard from the card: it stops with it, and what was still being got is not played after */
  const quiet = React.useRef(hearing.stop);
  quiet.current = hearing.stop;
  React.useEffect(() => () => { asked.current = ''; quiet.current(); }, []);
  return (asset: Asset) => {
    if (hearing.now?.id === asset.key || !asset.sound) { hearing.stop(); return; }
    asked.current = asset.key;
    void asset.sound().then((src) => { if (src && asked.current === asset.key) hearing.play(asset.key, src); }, () => {});
  };
}

/** Its picture, once it is in sight or near it: some are small pages of their own, and what is got for a hundred at once is
 *  waited for by the one that is looked at. A video of one's own plays while the pointer is on it. */
function Seen({ asset }: { asset: Asset }) {
  const { thing } = asset, video = thing.kind === 'file' && thing.file.kind === 'video' ? thing.file : null;
  const [plays, setPlays] = React.useState(false);
  const wait = React.useRef(0), box = React.useRef<HTMLDivElement>(null), [near, setNear] = React.useState(false);
  React.useEffect(() => {
    const sees = new IntersectionObserver((all) => setNear(all.at(-1)!.isIntersecting), { root: box.current!.closest('[role="listbox"]'), rootMargin: '160px 0px' });
    sees.observe(box.current!);
    return () => { sees.disconnect(); window.clearTimeout(wait.current); };
  }, []);
  const on = (yes: boolean) => { window.clearTimeout(wait.current); if (yes) wait.current = window.setTimeout(() => setPlays(true), 160); else setPlays(false); };
  return (
    <div ref={box} className={css.seen}
      /* one as high as it is wide is no scene: it is seen to its edges */
      onLoadCapture={({ target }) => { if (thing.kind === 'item' && thing.item.cat === 'sticker' && target instanceof HTMLImageElement) box.current!.toggleAttribute('data-whole', target.naturalHeight >= target.naturalWidth); }}
      {...(video ? { onPointerEnter: () => on(true), onPointerLeave: () => on(false) } : {})}>
      {near ? <Picture thing={thing} large /> : null}
      {video && plays ? <video src={savedSources.file(video)} muted loop playsInline autoPlay onPlaying={({ currentTarget }) => { currentTarget.dataset.on = ''; }} /> : null}
    </div>
  );
}

const partOf = ({ thing, among }: Asset): string => (thing.kind === 'role' ? subjectType(thing.role) : thing.kind === 'file' ? ((FILES as readonly string[]).includes(thing.file.kind) ? thing.file.kind : 'file') : among === 'caption' ? 'text' : among);
/* people stand, covers are as wide as they are high */
const shapeOf = ({ thing, among }: Asset): CardRow['shape'] => (thing.kind === 'role' ? 'tall' : among === 'music' ? 'square' : undefined);

function Menu({ asking, hearing, control, onHold, onAll, from }: Props & { from: React.RefObject<HTMLButtonElement | null> }) {
  const t = useT(), lang = useLanguage();
  const assets = useAssets(), order = useAssetOrder();
  const heard = useHeard(hearing);
  const [tab, setTab] = React.useState<AssetTab>(asking.own ? last : 'recent');
  const [part, setPart] = React.useState(lastPart);
  const [most, setMost] = React.useState(MORE);
  const [marked, setMarked] = React.useState<readonly Asset[]>([]);
  const asked = asking.asked.trim();
  React.useEffect(() => setMost(MORE), [tab, part, asked]);
  const give = (some: readonly Asset[]) => { hearing.stop(); asking.onTaken(); assets.give(some, { control: control.current, hold: onHold }); };
  const mark = (asset: Asset) => setMarked((now) => (now.some(({ key }) => key === asset.key) ? now.filter(({ key }) => key !== asset.key) : [...now, asset]));

  /* ── what a tab is parted into: only what there is something of ── */
  const of: Readonly<Record<AssetTab, readonly Asset[]>> = { recent: [], files: assets.files, roles: assets.roles, stock: assets.stock };
  const there = new Set(of[tab].map(partOf));
  const every: CardTab = { id: '', name: t('homeTools.sift_all') };
  const parts: readonly CardTab[] = tab === 'files' ? [every, ...FILES.filter((id) => there.has(id)).map((id) => ({ id, name: t(`homeTools.asset_${id}`) }))]
    : tab === 'roles' ? [every, ...placed(SUBJECT_TYPES, order.subjects).filter((id) => there.has(id)).map((id) => ({ id, name: typeLabel(id, t, lang) }))]
      : tab === 'stock' ? placed(MATERIALS, order.materials).filter((id) => there.has(id)).map((id) => ({ id, name: t(`libraryKinds.${id}`) })) : [];
  const at = parts.some(({ id }) => id === part[tab]) ? part[tab]! : parts[0]?.id ?? '';

  const row = (asset: Asset, shape?: CardRow['shape']): CardRow => {
    const now = hearing.now?.id === asset.key ? hearing.now : null, on = marked.some(({ key }) => key === asset.key);
    const label = t(now ? 'homePage.quiet' : 'homePage.hear').replace('{name}', asset.name);
    return {
      key: asset.key, name: asset.name, shape,
      /* once one of several is taken, a press takes another */
      use: () => { if (marked.length) mark(asset); else give([asset]); },
      icon: <Seen asset={asset} />,
      word: asset.length || undefined,
      acts: asset.sound ? (
        <button type="button" className={css.play} data-on={now ? '' : undefined} data-asset-hear="" aria-label={label} title={label} onClick={(event) => { event.stopPropagation(); heard(asset); }}>
          {now?.coming ? <Loader2 className="animate-spin" aria-hidden /> : now ? <Pause fill="currentColor" strokeWidth={0} aria-hidden /> : <Play fill="currentColor" strokeWidth={0} aria-hidden />}
        </button>
      ) : undefined,
      mark: { on, label: t(on ? 'homeTools.unmark' : 'homeTools.mark').replace('{name}', asset.name), press: () => mark(asset) },
    };
  };
  const group = (title: string, some: readonly Asset[], shaped = false): CardGroup[] => (some.length ? [{ ...(title ? { title } : {}), rows: some.map((asset) => row(asset, shaped ? shapeOf(asset) : undefined)) }] : []);
  const says = ({ name, more, sort }: Asset) => ({ name, more: `${sort} ${more}` });
  const listed = ((): CardGroup[] => {
    /* what is looked for is found in all of them, those of the open tab first */
    if (asked) return [...(tab === 'recent' ? [] : [tab]), ...(['files', 'roles', 'stock'] as const).filter((kind) => kind !== tab)].flatMap((kind) => group(t(`homeTools.tab_${kind}`), found(of[kind], asked, says).slice(0, FOUND)));
    if (tab !== 'recent') return group('', of[tab].filter((asset) => !at || partOf(asset) === at).sort((a, b) => Number(tab === 'stock' && assets.starred(b)) - Number(tab === 'stock' && assets.starred(a))).slice(0, most), true);
    const used = assets.recent.slice(0, LATEST);
    return [...group(t('homeTools.usedLast'), used), ...group(t('homeTools.addedLast'), assets.files.filter((asset) => !used.includes(asset)).slice(0, LATEST))];
  })();
  return (
    <CardPair wall label={t('desktopNavigation.library')} data={{ 'data-home-asset-list': tab }} from={from} keys={asking.keys} asked={asking.asked} own={asking.own} onAsked={asking.onAsked} find={t(`homeTools.find_${tab}`)} onClose={asking.onClose}
      tabs={TABS.map((id) => ({ id, name: t(`homeTools.tab_${id}`) }))} tab={tab} onTab={(next) => { last = next as AssetTab; setTab(last); hearing.stop(); }}
      parts={parts.length > 1 ? { list: parts, at, onPart: (id) => { lastPart[tab] = id; setPart({ ...lastPart }); hearing.stop(); } } : undefined}
      groups={listed} waiting={!listed.length && assets.waiting} onEnd={() => { if (!asked && of[tab].length > most) setMost(most + MORE); }}
      none={asked ? { title: t('homeTools.notFound').replace('{q}', asked), text: t('homeTools.notFoundAsset') } : { title: t('homeTools.empty'), text: t(`homeTools.emptyAssets_${tab === 'roles' ? 'roles' : 'files'}`) }}
      left={marked.length ? <button type="button" className={bits.words} data-marked-none="" onClick={() => setMarked([])}><X strokeWidth={1.8} aria-hidden />{t('homeTools.marked').replace('{n}', String(marked.length))}</button> : undefined}
      right={marked.length ? <button type="button" className={bits.main} data-small="" data-give="" onClick={() => give(marked)}>{t('homeTools.give')}</button>
        : <button type="button" className={bits.words} data-home-library="" onClick={() => { asking.onTaken(); hearing.stop(); onAll(tab === 'roles' ? 'role' : tab === 'stock' ? at : 'files'); }}>{t('homeTools.openLibrary')}<ChevronRight strokeWidth={1.7} aria-hidden /></button>} />
  );
}

export function AssetMenu(props: Props) {
  const t = useT(), label = t('desktopNavigation.library');
  const button = React.useRef<HTMLButtonElement>(null);
  const { asking: { open, onPress } } = props;
  return <>
    <button ref={button} type="button" data-home-assets="" aria-haspopup="dialog" aria-expanded={open} aria-label={label} onMouseDown={(event) => { if (open) event.preventDefault(); }} onClick={onPress}>
      <LibraryIcon size={16} /><span>{label}</span>
    </button>
    {open ? <Menu {...props} from={button} /> : null}
  </>;
}
