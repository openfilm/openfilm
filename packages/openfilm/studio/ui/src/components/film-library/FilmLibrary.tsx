/**
 * The Library beside a film, in the place of the conversation and over what one writes: what is in the project (导入),
 * then the same kinds and the same pages as the Library's own (components/library-page), in a third of the room. One press picks a thing, and it is tried
 * on the film's picture at once, a file looked at by itself in the film's place; pressed beside the things, the film is
 * back. The ＋ on it puts it in. Nothing of the film is changed before that, and one press takes it back.
 */
import * as React from 'react';
import { ArrowUpRight, MessageCircle, Mic, Sparkles, X } from 'lucide-react';
import { useT } from '@/i18n';
import { GENERATABLE, type GenerationCategory } from '@/lib/asset-generation';
import { useBrands, type Brand } from '@/lib/library-brands';
import { useRoles } from '@/lib/library-roles';
import { filmOf, looksHere, useLibrarySpot, type LibrarySpot } from '@/lib/library-kinds';
import { pickedNow } from '@/lib/library-picked';
import { bringToFront, PlaceContext } from '@/lib/library-place';
import { seesHere } from '@/lib/library-seen';
import { Ask } from '../library-page/ask';
import { LeavingAsk } from '../library-page/Leaving';
import { isTextField } from '../typing-target';
import { BrandNew } from '../library-page/BrandNew';
import { Corner } from '../library-page/Corner';
import { DeskProvider, useDesk } from '../library-page/desk';
import { useDrops } from '../library-page/use-drops';
import { FolderJump } from '../library-page/FolderJump';
import { useFolders } from '../library-page/folders';
import { Keys } from '../library-page/Keys';
import { Large } from '../library-page/Large';
import { LinkBox } from '../library-page/LinkBox';
import { hush, stopHearing } from '../library-page/listen';
import { ThingMenu } from '../library-page/menu';
import { useAsked } from '../library-page/narrow';
import { Notice } from '../library-page/Notice';
import { KindPage, searches, useLeaving } from '../library-page/pages';
import { RoleNew } from '../library-page/RoleNew';
import { HeadToolsContext } from '../library-page/SmallHead';
import { useTakesIn } from '../library-page/take-in';
import { roleThing, type Thing } from '../library-page/things';
import { fillIn } from '../library-page/words';
import { useCarried, useFilmDesk, useTrying } from './film-desk';
import { Foot, useHeardAsPicked } from './Foot';
import { ImportPage, PoolContext } from './ImportPage';
import type { PoolCommands } from '../MediaPool';
import { KindList } from './List';
import { PanePage } from './PanePage';
import css from './room.module.css';
import { FilesContext, paneCell, SideContext, type Side } from './side';
import type { Voices } from './tell';

interface RoomProps {
  side: Side;
  /** it is seen, on the page in front */
  open: boolean;
  /** how much of its foot what one writes in lies over (px); `beside`: without the way back to the conversation, which stands over the things */
  under: number;
  beside: number;
  /** its name and what closes it stand in it, and not in the bar over it */
  headed: boolean;
  onClose: () => void;
  onWhole: () => void;
}

/** `files`: the project's own, in their pane. */
export function FilmLibrary({ files, ...room }: RoomProps & { files: React.ReactNode }) {
  return <PlaceContext.Provider value="film"><FilesContext.Provider value={files}><Desked {...room} /></FilesContext.Provider></PlaceContext.Provider>;
}

/* the page round it is drawn again for much that is nothing to it */
const Desked = React.memo(function Desked({ side, ...room }: RoomProps) {
  const { over, voices } = useFilmDesk(side);
  return <SideContext.Provider value={side}><DeskProvider projectId={side.projectId} over={over}><Room side={side} voices={voices} {...room} /></DeskProvider></SideContext.Provider>;
});

/* the page of a kind has nothing to do with the film going on beside it: it is drawn again when it is another one */
const Page = React.memo(KindPage);

/** The one thing the page in front is of. */
function usePageOf(): readonly Thing[] | Brand | null {
  const spot = useLibrarySpot();
  const roles = useRoles();
  const brands = useBrands();
  if (spot.kind === 'brand') return brands?.list.find(({ id }) => id === spot.at) ?? null;
  const role = spot.kind === 'role' && spot.at ? roles?.find(({ id }) => id === spot.at) : undefined;
  return role ? [roleThing(role)] : null;
}

/** The kind a thing is made in, of what a model or the editor's own microphone makes. */
const MADE_IN: Readonly<Partial<Record<LibrarySpot['kind'], GenerationCategory>>> = {
  files: 'media', voice: 'voice', template: 'template', sound: 'sound', music: 'music', text: 'text', sticker: 'sticker', filter: 'filter', effect: 'effect', transition: 'transition',
};

function Room({ side, voices, open, under, beside, headed, onClose, onWhole }: RoomProps & { voices: Voices }) {
  const t = useT();
  const spot = useLibrarySpot();
  const asked = useAsked();
  const pane = paneCell.use();
  const root = React.useRef<HTMLDivElement>(null);
  const field = React.useRef<HTMLInputElement>(null);
  const { hand } = side;

  /* in front, the keys, what is pasted and what is said are its; gone from there it holds nothing over the film */
  React.useLayoutEffect(() => (open ? bringToFront('film') : undefined), [open]);
  /* Move focus off the button that opened the Library so Space won't press it again. */
  React.useEffect(() => {
    const at = document.activeElement;
    if (!open) hush(); else if (at && at !== document.body && !isTextField(at)) root.current?.focus({ preventScroll: true });
  }, [open]);
  React.useEffect(() => () => stopHearing(), []);
  useLeaving(spot, asked);
  const pool = React.useRef<PoolCommands | null>(null);
  useTrying(hand, open, { viewed: side.files.viewed, sources: () => pool.current?.sources, letGo: () => pool.current?.letGo() });
  useHeardAsPicked();
  const desk = useDesk();
  useCarried(hand);
  const { dropping, leave, over } = useTakesIn(spot, root);
  /* held over the name of a folder it goes into that one */
  const columns = React.useRef<HTMLDivElement>(null);
  const drops = useDrops(columns, useFolders(), leave);
  React.useEffect(() => { if (!open || !seesHere()) return undefined; const soon = setTimeout(() => { void fetch('/api/saved/seen').catch(() => {}); }, 1200); return () => clearTimeout(soon); }, [open]);

  const film = spot.kind === 'files' && filmOf(spot.at) !== null;
  /* the project's own files are looked through in their pane, which has its own line over them */
  const sought = !film && searches(spot, asked, 'film');
  /* looked for, or gone to another kind: what was being made there is done with */
  React.useEffect(() => { if (sought) paneCell.set(null, 'film'); }, [sought]);

  const keys = React.useRef({ hand, onClose, desk });
  keys.current = { hand, onClose, desk };
  const filmKeys = React.useMemo(() => ({
    space: () => { const { hand: now } = keys.current; if (now) now.toggle(); },
    enter: () => { const [first] = pickedNow<Thing>().list; if (first) keys.current.desk.beside?.plus(first)?.run(); },
    leave: () => keys.current.onClose(),
  }), []);

  /* someone of one's films, a brand, looked at on its own page: said to the AI from there */
  const page = usePageOf();
  const tell = !pane && !sought && page ? desk.beside?.tell : undefined;
  const make = side.generation && GENERATABLE.find((one) => one === MADE_IN[spot.kind]);
  const tools = !pane && !sought && !film && (make || tell || (spot.kind === 'voice' && side.recorder)) ? <>
    {tell && page ? <button type="button" aria-label={t('filmLibrary.tell')} title={t('filmLibrary.tell')} data-film-tell="" onClick={() => tell(page)}><MessageCircle size={15} strokeWidth={1.7} /></button> : null}
    {spot.kind === 'voice' && side.recorder ? <button type="button" aria-label={t('filmLibrary.record')} title={t('filmLibrary.record')} data-film-record="" onClick={() => paneCell.set({ as: 'record' })}><Mic size={15} strokeWidth={1.7} /></button> : null}
    {make ? <button type="button" aria-label={t('filmLibrary.makeOne')} title={t('filmLibrary.makeOne')} data-film-make={make} onClick={() => paneCell.set({ as: 'make', kind: make })}><Sparkles size={15} strokeWidth={1.7} /></button> : null}
  </> : null;
  const placeholder = spot.kind === 'files' || looksHere(spot) ? undefined : fillIn(t('filmLibrary.searchKind'), { kind: t(`libraryKinds.${spot.kind}`) });
  return (
    <div ref={root} className={css.room} role="region" aria-label={t('desktopNavigation.library')} tabIndex={-1} data-film-library="" data-dropping={dropping || undefined} data-shown={open || undefined} style={{ bottom: beside, '--foot': `${under - beside}px`, '--under': `${under - beside}px` } as React.CSSProperties}
      data-browsing-files={spot.kind === 'files' && !film && !pane ? '' : undefined}
      {...over} onDragStart={() => { if (pickedNow<Thing>().list.length) hand?.tryOut(null); }}>
      {headed ? <LibraryHead onClose={onClose} onWhole={onWhole} /> : null}
      <PoolContext.Provider value={pool}><div ref={columns} className={css.columns} {...drops}>
        <KindList />
        {film && !pane ? null : <div className={css.search}><Corner field={field} placeholder={placeholder} bare /></div>}
        <HeadToolsContext.Provider value={tools}>
          {pane ? <PanePage pane={pane} /> : film ? <ImportPage /> : <Page spot={spot} asked={asked} />}
        </HeadToolsContext.Provider>
        <Notice />
      </div>
      <Foot voices={voices} sought={sought || Boolean(pane)} /></PoolContext.Provider>
      <Large />
      <ThingMenu />
      <RoleNew />
      <BrandNew />
      <Ask />
      <LinkBox />
      <LeavingAsk />
      <FolderJump />
      <Keys field={field} film={filmKeys} />
    </div>
  );
}

/** Its name and the way to the Library's own page, in place of the conversation's name while it is open; `onClose`: where no way back stands at its foot. */
export function LibraryHead({ onClose, onWhole }: { onClose?: () => void; onWhole: () => void }) {
  const t = useT();
  const close = t('filmLibrary.close');
  return (
    <div className={css.head} data-film-library-head="">
      <b>{t('desktopNavigation.library')}</b>
      <button type="button" aria-label={t('filmLibrary.whole')} title={t('filmLibrary.whole')} data-film-whole="" onClick={onWhole}><ArrowUpRight size={16} strokeWidth={1.8} /></button>
      {onClose ? <button type="button" aria-label={close} title={`${close} · Esc`} data-film-close="" onClick={onClose}><X size={16} strokeWidth={1.8} /></button> : null}
    </div>
  );
}
