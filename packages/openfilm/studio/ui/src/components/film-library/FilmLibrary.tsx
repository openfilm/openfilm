/**
 * The Library beside a film, in the place of the conversation and over what one writes: the same kinds and the same
 * pages as the Library's own (components/library-page), in a third of the room. One press picks a thing, and it is tried
 * on the film's picture at once; the bar at the foot says where it would go, and puts it there or takes it into what one
 * writes to the AI. Nothing of the film is changed before that, and one press takes it back.
 */
import * as React from 'react';
import { Maximize2, Mic, Sparkles, X } from 'lucide-react';
import { useT } from '@/i18n';
import { GENERATABLE, type GenerationCategory } from '@/lib/asset-generation';
import { filmOf, looksHere, useLibrarySpot, type LibrarySpot } from '@/lib/library-kinds';
import { pickedNow } from '@/lib/library-picked';
import { bringToFront, PlaceContext } from '@/lib/library-place';
import { seesHere } from '@/lib/library-seen';
import { Ask } from '../library-page/ask';
import { BinAsk } from '../library-page/Bin';
import { isTextField } from '../typing-target';
import { BrandNew } from '../library-page/BrandNew';
import { Corner } from '../library-page/Corner';
import { DeskProvider } from '../library-page/desk';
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
import { SkillDialog } from '../library-page/skill-dialog';
import { HeadToolsContext } from '../library-page/SmallHead';
import { useTakesIn } from '../library-page/take-in';
import type { Thing } from '../library-page/things';
import { fillIn } from '../library-page/words';
import { Bar } from './Bar';
import { useCarried, useFilmDesk, useTrying } from './film-desk';
import { FilmPage, filmPartCell } from './FilmPage';
import { KindList } from './List';
import { PanePage } from './PanePage';
import css from './room.module.css';
import { FilesContext, paneCell, SideContext, type Side } from './side';
import type { Voices } from './tell';

interface RoomProps {
  side: Side;
  /** it is seen, on the page in front */
  open: boolean;
  /** how much of its foot what one writes in lies over (px) */
  under: number;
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

/** The kind a thing is made in, of what a model or the editor's own microphone makes. */
const MADE_IN: Readonly<Partial<Record<LibrarySpot['kind'], GenerationCategory>>> = {
  files: 'media', voice: 'voice', template: 'template', sound: 'sound', music: 'music', text: 'text', sticker: 'sticker', filter: 'filter', effect: 'effect', transition: 'transition',
};

function Room({ side, voices, open, under, headed, onClose, onWhole }: RoomProps & { voices: Voices }) {
  const t = useT();
  const spot = useLibrarySpot();
  const asked = useAsked();
  const pane = paneCell.use();
  const root = React.useRef<HTMLDivElement>(null);
  const field = React.useRef<HTMLInputElement>(null);
  const { hand } = side;

  /* in front, the keys, what is pasted and what is said are its; gone from there it holds nothing over the film */
  React.useLayoutEffect(() => (open ? bringToFront('film') : undefined), [open]);
  /* and the keyboard, of the button that opened it: Space plays the film, and does not press that one again */
  React.useEffect(() => {
    const at = document.activeElement;
    if (!open) hush(); else if (at && at !== document.body && !isTextField(at)) root.current?.focus({ preventScroll: true });
  }, [open]);
  React.useEffect(() => () => stopHearing(), []);
  useLeaving(spot, asked);
  useTrying(hand, open);
  useCarried(hand);
  const { dropping, leave, over } = useTakesIn(spot, root);
  /* held over the name of a folder it goes into that one */
  const columns = React.useRef<HTMLDivElement>(null);
  const drops = useDrops(columns, useFolders(), leave);
  React.useEffect(() => { if (!open || !seesHere()) return undefined; const soon = setTimeout(() => { void fetch('/api/saved/seen').catch(() => {}); }, 1200); return () => clearTimeout(soon); }, [open]);

  const film = spot.kind === 'files' && filmOf(spot.at) !== null;
  /* the project's own files are looked through in their pane: the one search there is looks in them */
  const part = filmPartCell.use();
  const files = film && (part === 'all' || !hand);
  const sought = !files && searches(spot, asked);
  /* looked for, or gone to another kind: what was being made there is done with */
  React.useEffect(() => { if (sought) paneCell.set(null, 'film'); }, [sought]);

  const keys = React.useRef({ hand, onClose });
  keys.current = { hand, onClose };
  const filmKeys = React.useMemo(() => ({
    space: () => { const { hand: now } = keys.current; if (now) now.toggle(); },
    enter: () => root.current?.querySelector<HTMLElement>('[data-room-main]')?.click(),
    leave: () => keys.current.onClose(),
  }), []);

  const make = side.generation && GENERATABLE.find((one) => one === MADE_IN[spot.kind]);
  const tools = !pane && !sought && !film && (make || (spot.kind === 'voice' && side.recorder)) ? <>
    {spot.kind === 'voice' && side.recorder ? <button type="button" aria-label={t('filmLibrary.record')} title={t('filmLibrary.record')} data-film-record="" onClick={() => paneCell.set({ as: 'record' })}><Mic size={15} strokeWidth={1.7} /></button> : null}
    {make ? <button type="button" aria-label={t('filmLibrary.makeOne')} title={t('filmLibrary.makeOne')} data-film-make={make} onClick={() => paneCell.set({ as: 'make', kind: make })}><Sparkles size={15} strokeWidth={1.7} /></button> : null}
  </> : null;
  const placeholder = files ? t('filmLibrary.searchFiles') : film ? t('filmLibrary.searchHere') : spot.kind === 'files' || looksHere(spot) ? undefined : fillIn(t('filmLibrary.searchKind'), { kind: t(`libraryKinds.${spot.kind}`) });
  return (
    <div ref={root} className={css.room} role="region" aria-label={t('desktopNavigation.library')} tabIndex={-1} data-film-library="" data-dropping={dropping || undefined} data-shown={open || undefined} style={{ bottom: under }}
      {...over} onDragStart={() => { if (pickedNow<Thing>().list.length) hand?.tryOut(null); }}>
      {headed ? <LibraryHead onClose={onClose} onWhole={onWhole} /> : null}
      <div ref={columns} className={css.columns} {...drops}>
        <KindList />
        <div className={css.search}><Corner field={field} placeholder={placeholder} bare={files} /></div>
        <HeadToolsContext.Provider value={tools}>
          {pane ? <PanePage pane={pane} /> : film && !sought ? <FilmPage /> : <Page spot={spot} asked={asked} />}
        </HeadToolsContext.Provider>
        <Notice />
      </div>
      <Bar voices={voices} sought={sought || Boolean(pane)} />
      <Large />
      <ThingMenu />
      <SkillDialog />
      <RoleNew />
      <BrandNew />
      <Ask />
      <LinkBox />
      <BinAsk />
      <FolderJump />
      <Keys field={field} film={filmKeys} />
    </div>
  );
}

/** Its name, the way to the whole of it, and what closes it: in place of the conversation's name while it is open. */
export function LibraryHead({ onClose, onWhole }: { onClose: () => void; onWhole: () => void }) {
  const t = useT();
  const close = t('filmLibrary.close');
  return (
    <div className={css.head} data-film-library-head="">
      <b>{t('desktopNavigation.library')}</b>
      <button type="button" aria-label={t('filmLibrary.whole')} title={t('filmLibrary.whole')} data-film-whole="" onClick={onWhole}><Maximize2 size={14} strokeWidth={1.8} /></button>
      <button type="button" aria-label={close} title={`${close} · Esc`} data-film-close="" onClick={onClose}><X size={16} strokeWidth={1.8} /></button>
    </div>
  );
}
