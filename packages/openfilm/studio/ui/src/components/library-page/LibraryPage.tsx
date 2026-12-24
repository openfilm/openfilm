/**
 * The Library (资源库): what a person makes films with, whatever it is, in one place. The sidebar lists its kinds
 * (components/LibraryNavigation); this is the page of the one chosen there, or what the search found in all of them.
 * What every page shares stands around it once: the search and ＋ at its top, one's folders beside one's files, the bar
 * at the foot with what is picked, what was just done with its way back, a thing seen large, what is known of it, the
 * keys.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { dropped } from '@/lib/held-files';
import { BIN, filmOf, folderOf, FREE, LOOSE, MADE, OWN_SKILLS, refOf, REFS, smartOf, spotNamed, showLibrarySpot, TIDY, useLibrarySpot } from '@/lib/library-kinds';
import { clearPicked, NOTHING, pickedNow, renewPicked, setPicked, type Picked } from '@/lib/library-picked';
import { brandsNow } from '@/lib/library-brands';
import { filmNow } from '@/lib/library-put';
import { relOf } from '@/lib/library-places';
import { ROLE_KINDS, rolesNow } from '@/lib/library-roles';
import { seesHere } from '@/lib/library-seen';
import { onLibraryWall, type OwnFile } from '@/lib/library-wall';
import { isMediaFileDrop } from '@/lib/media-drop';
import { SAVED } from '@/lib/saved';
import { sideHistory } from '@/lib/side-history';
import { SidePageFrame } from '../SidePage';
import { isTypingTarget } from '../typing-target';
import { useLanding } from './adds';
import { alikeCell } from './alike';
import { LikePage } from './LikePage';
import { likeCell } from './moments';
import { Ask } from './ask';
import { MusicPage, SoundPage } from './AudioPages';
import { BinAsk, BinPage } from './Bin';
import { BrandNew } from './BrandNew';
import { BrandsPage, dropOnBrands } from './Brands';
import { landInFilm } from './column-drops';
import { useColumn } from './column-here';
import { Corner } from './Corner';
import { DeskProvider, largeCell, queryCell, takeCarried, useDesk } from './desk';
import { Dock } from './Dock';
import { FavsPage } from './Favs';
import { FilesPage } from './Files';
import { FolderColumn } from './FolderColumn';
import { FolderJump } from './FolderJump';
import { useFolders } from './folders';
import { Info } from './Info';
import { Keys } from './Keys';
import { Large } from './Large';
import { LikedPage } from './Liked';
import { isPlaying } from './listen';
import { LOOK_PAGES } from './LookPages';
import { ThingMenu } from './menu';
import { newBrand } from './new-brand';
import { changingCell, narrowCell, useAsked } from './narrow';
import { morePhotosOf, newRole } from './new-role';
import { Notice } from './Notice';
import { nowAt } from './own-files';
import { landFiles, named } from './landing';
import { RoleNew } from './RoleNew';
import { RolesPage } from './Roles';
import { SearchPage } from './Search';
import { SkillDialog } from './skill-dialog';
import { SkillsPage, ToolsPage } from './Skills';
import { StockPage } from './Stock';
import css from './page.module.css';
import { wideCell } from './room';
import { fileThing, likedThing, type Thing } from './things';
import { TidyPage } from './Tidy';
import { VoicePage } from './VoicePage';

/** Photos dropped where roles are: more of the one in front, else someone new (of the kind they were dropped among). */
function dropOnRoles(files: readonly File[], at: string, target: Element): void {
  if (!files.length) return;
  const role = at ? rolesNow().find((one) => one.id === at) : undefined;
  if (role) { morePhotosOf(role, files); return; }
  const among = target.closest<HTMLElement>('[data-role-kind], [data-library-role-add]');
  const kind = among?.dataset.roleKind ?? among?.dataset.libraryRoleAdd;
  newRole(ROLE_KINDS.find((one) => one === kind) ?? 'person', { files });
}

export function LibraryPage({ projectId }: { projectId: string | null }) {
  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '' }}>
      <DeskProvider projectId={projectId}><Room /></DeskProvider>
    </SidePageFrame>
  );
}

/* what is picked is told anew as one's files are: the film it went into, a note, the name it was given. What is gone is let go of. */
function renewed(thing: Thing, files: ReadonlyMap<string, OwnFile>): Thing | null {
  if (thing.kind !== 'file' && thing.kind !== 'liked') return thing;
  const file = nowAt(thing.file.path, files);
  return !file ? null : file === thing.file ? thing : thing.kind === 'file' ? fileThing(file) : likedThing(file);
}

/* a song goes on being heard, with its bar, wherever one looks meanwhile */
const letGoOfSilent = () => { if (!pickedNow().list.some((one) => isPlaying(one.key))) clearPicked(); };

function Room() {
  const t = useT();
  const desk = useDesk();
  const spot = useLibrarySpot();
  const asked = useAsked();
  const field = React.useRef<HTMLInputElement>(null);

  /* the window's one history: where one is here, and going to a place of it from elsewhere */
  const [opening] = React.useState(() => sideHistory.pending('library'));
  React.useLayoutEffect(() => { if (opening) showLibrarySpot(spotNamed(opening.place, opening.at)); }, [opening]);
  React.useEffect(() => sideHistory.register('library', (to) => { if (to.page === 'library') showLibrarySpot(spotNamed(to.place, to.at)); }), []);
  React.useEffect(() => { sideHistory.here({ page: 'library', place: spot.kind, at: spot.at }); }, [spot]);

  /* another place: what was looked for in the last one is done with (but for words taken along to it), and at another
     kind so is what was picked, but for a song going on and for what Chat gathers from page to page */
  const last = React.useRef(spot);
  const aside = React.useRef<Picked<Thing>>(NOTHING);
  React.useLayoutEffect(() => {
    const was = last.current;
    if (was.kind === spot.kind && was.at === spot.at) return;
    last.current = spot;
    queryCell.set(takeCarried());
    likeCell.set(null);
    /* what narrows one's files goes along from folder to folder, and no further */
    if (spot.kind !== 'files' || spot.at === TIDY || spot.at === FREE || spot.at === BIN || refOf(spot.at) !== null) narrowCell.set([]);
    if (changingCell.get()?.at !== spot.at) changingCell.set(null);
    /* what is picked in the bin is never picked with what is kept: what Chat has gathered waits outside it */
    if (spot.at === BIN) { aside.current = desk.chat ? pickedNow<Thing>() : NOTHING; clearPicked(); } else if (was.at === BIN) { setPicked(aside.current); aside.current = NOTHING; }
    if (was.kind === spot.kind) return;
    alikeCell.set(null);
    if (!desk.chat) letGoOfSilent();
  }, [spot, desk.chat]);
  /* other words: what was picked goes with those it was found by */
  const words = asked.words.join(' ');
  const sought = React.useRef(words);
  React.useLayoutEffect(() => {
    if (sought.current === words) return;
    sought.current = words;
    likeCell.set(null);
    if (!desk.chat) letGoOfSilent();
  }, [words, desk.chat]);
  React.useEffect(() => onLibraryWall(({ ready, error, byPath }) => { if (ready && !error) renewPicked<Thing>((thing) => renewed(thing, byPath)); }), []);
  /* left: what was looked for is done with */
  React.useEffect(() => () => { queryCell.set(''); narrowCell.set([]); changingCell.set(null); likeCell.set(null); }, []);
  /* what is new among one's pictures is looked at from now on, so that it is known by the time it is looked for */
  React.useEffect(() => { if (!seesHere()) return undefined; const soon = setTimeout(() => { void fetch('/api/saved/seen').catch(() => {}); }, 1200); return () => clearTimeout(soon); }, []);

  /* how wide it is, for what can stand beside its things (column-here) */
  const whole = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = whole.current!;
    const tell = () => wideCell.set(el.clientWidth);
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const landing = useLanding(spot.at);
  const column = useColumn();
  const { inbox } = useFolders();
  const [dropping, setDropping] = React.useState(false);
  /* what comes in from outside the app, let go of over the page (`on`: over what) or pasted, goes to the kind in front */
  const takeIn = (data: DataTransfer, on: Element) => {
    const { files, folders } = dropped(data);
    if (!files.length && !folders.length) return false;
    if (spot.kind === 'role') { dropOnRoles(files, spot.at, on); return true; }
    if (spot.kind === 'brand') { dropOnBrands(files, spot.at, on, brandsNow().list, newBrand); return true; }
    /* over one of the folders above the wall: into it */
    const folder = on.closest<HTMLElement>('[data-library-folder-tile]:not([data-away])')?.dataset.libraryFolderTile;
    /* where what comes in is not seen by itself, one is taken to where it is; among a film's, it goes into the film too */
    if (spot.kind === 'files' && (spot.at === MADE || spot.at === BIN || smartOf(spot.at) !== null)) showLibrarySpot({ kind: 'files', at: '' });
    const film = spot.kind === 'files' ? filmNow(filmOf(spot.at) ?? '') : undefined;
    void landInFilm(film, landFiles(spot.kind, files.map(named), folders.map((one) => one.file), folder ? `${SAVED}/${folder}` : landing), t);
    return true;
  };
  /* ⌘V: files copied in the Finder, a picture copied from a page or a chat. Left to what else may have the keyboard */
  const pasted = React.useRef(takeIn);
  React.useLayoutEffect(() => { pasted.current = takeIn; });
  React.useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || !event.clipboardData || isTypingTarget(event.target) || largeCell.get() || document.querySelector('[role="dialog"][aria-modal="true"], .of-menu')) return;
      if (pasted.current(event.clipboardData, document.body)) event.preventDefault();
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, []);
  /* words are looked for in all there is, and so are conditions of one's files on another kind's page; the free sites,
     the bin and what is installed have searches of their own, and one's files are narrowed by a condition where they are */
  const itsOwn = spot.at === FREE || spot.at === BIN || spot.at === OWN_SKILLS || spot.kind === 'plugin' || spot.kind === 'connector';
  const searches = !itsOwn && (asked.words.length > 0 || (asked.conditions.length > 0 && (spot.kind !== 'files' || spot.at === TIDY || refOf(spot.at) !== null)));
  const like = likeCell.use();
  /* the place among one's files that is shown, for the folders beside them: none, while something is looked for */
  const lit = searches || like ? null : refOf(spot.at) !== null ? REFS : inbox && folderOf(spot.at) === relOf(inbox) ? LOOSE : spot.at;
  const page = ((): React.ReactNode => {
    if (like) return <LikePage path={like.path} at={like.at} />;
    if (searches) return <SearchPage asked={asked} />;
    const Look = LOOK_PAGES[spot.kind as keyof typeof LOOK_PAGES];
    if (Look) return <Look at={spot.at} />;
    switch (spot.kind) {
      case 'music': return <MusicPage />;
      case 'sound': return <SoundPage />;
      case 'voice': return <VoicePage />;
      case 'skill': return <SkillsPage at={spot.at} />;
      case 'plugin': return <ToolsPage key="plugin" sort="editors" />;
      case 'connector': return <ToolsPage key="connector" sort="connectors" />;
      case 'fav': return <FavsPage />;
      case 'role': return <RolesPage at={spot.at} />;
      case 'brand': return <BrandsPage at={spot.at} />;
      default: {
        const ref = refOf(spot.at);
        return ref !== null ? <LikedPage at={ref} /> : spot.at === FREE ? <StockPage asked={asked} /> : spot.at === TIDY ? <TidyPage /> : spot.at === BIN ? <BinPage asked={asked} /> : <FilesPage at={spot.at} asked={asked} />;
      }
    }
  })();
  return (
    <div ref={whole} className={`${css.page} ${dropping ? css.dropping : ''}`} data-library-kind-shown={spot.kind} data-library-chat={desk.chat || undefined}
      onDragOver={(event) => { if (!isMediaFileDrop(event.dataTransfer)) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; setDropping(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
      onDrop={(event) => {
        setDropping(false);
        if (!isMediaFileDrop(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        takeIn(event.dataTransfer, event.target as Element);
      }}>
      <div className={css.column}>
        {page}
        {column.open ? <FolderColumn lit={lit} onOver={() => setDropping(false)} /> : null}
        <Info />
        <Corner field={field} />
        <Dock />
        <Notice />
      </div>
      <Large />
      <ThingMenu />
      <SkillDialog />
      <RoleNew />
      <BrandNew />
      <Ask />
      <BinAsk />
      <FolderJump />
      <Keys field={field} />
    </div>
  );
}
