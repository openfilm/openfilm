/**
 * 文件: every file of one's own as a wall of pictures in their own shapes, by the shoot it is of, the newest first.
 * Nobody has to have put them in order; the folders of who did are beside it (FolderColumn), and one pressed is the same
 * wall with only its own, under those that are in it (FolderRow). So are the other places there:
 * what was not put anywhere yet, what a model made, what is in a film.
 */
import * as React from 'react';
import { ArrowUpRight, FolderOpen, Image, Images, Unlink } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useBoards } from '@/lib/library-boards';
import { isPicked, usePicked } from '@/lib/library-picked';
import { comesAndGoes, diskOf } from '@/lib/library-away';
import { folderOf, folderPlace, MADE, RECENT, TIDY } from '@/lib/library-kinds';
import { useLibraryPlace } from '@/lib/library-place';
import { relOf } from '@/lib/library-places';
import { useFileSpaces } from '@/lib/file-spaces';
import { groupOf, meets, narrowed, type Asked, type Condition } from '@/lib/library-search';
import type { Lost } from '@/lib/library-tidy';
import { sayError } from '@/lib/library-undo';
import type { Shown } from '@/lib/library-seen';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { openProject } from '@/lib/navigate';
import { sideHistory } from '@/lib/side-history';
import { SAVED } from '@/lib/saved';
import { ArrangeButton } from './Arrange';
import { Away } from './Away';
import { useLanding } from './adds';
import { AudioRows } from './audio';
import { cell } from './cell';
import { useDesk } from './desk';
import { Deeper, useFileChips } from './file-chips';
import { FileList } from './FileList';
import { FilterBand, FilterButton, type KindsNow } from './FilterBand';
import { FolderMore, follow } from './folder-menu';
import { FolderRow } from './FolderRow';
import { useFolders } from './folders';
import { BodyContext } from './body';
import { Blank, Frame } from './Frame';
import { KIND_ASKED, useHere, type FileKind } from './here';
import { useSpaceText } from '@/i18n/library-files';
import { FilesWall, useLaid, type Laid } from './laid';
import { useMoments } from './moments';
import { bandCell, dropConditions, labelOf, pressCondition, useKnown } from './narrow';
import { chooseFiles, nameFolder } from './own-files';
import night from '../chat-home/sample/pictures/rain.webp?url';
import coast from '../chat-home/sample/pictures/beach.webp?url';
import { bringSamples } from '../first/samples';
import { useOnlyHere } from './only-here';
import page from './page.module.css';
import { Papers } from './Papers';
import { beneath, usePlace } from './place';
import { useDue } from './reveal';
import { useSays } from './says';
import { goTidy, takeBack, useTidy, useTidyNews } from './tidying';
import { useView, zoomFiles } from './view';
import { Waiting } from './Waiting';
import { fillIn, toldOf } from './words';

function dirInSpace(at: string, dir: string) {
  const file = folderOf(at) ?? '';
  return file.startsWith(dir + '/') ? file.slice(dir.length + 1) : '';
}

type Kind = '' | FileKind;
const KINDS: readonly FileKind[] = ['video', 'image', 'audio', 'other'];
/** The kind of file shown, for as long as the window is open. */
const kindCell = cell<Kind>('');
const ASKED_BY: Readonly<Record<Kind, Condition | null>> = { '': null, ...KIND_ASKED };
const NO_NAMES: ReadonlySet<string> = new Set();
const NO_MOMENTS: readonly Shown[] = [];
const isOf = (file: OwnFile, kind: Kind) => { const id = ASKED_BY[kind]; return !id || meets(file, id, { starred: NO_NAMES }); };

export function FilesPage({ at, asked }: { at: string; /** what narrows it: conditions, and no words */ asked: Asked }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const wall = useLibraryWall();
  const view = useView(desk.tools);
  const kind = kindCell.use();
  const { scope } = useFileSpaces();
  const words = useSpaceText();
  const current = scope.active;
  const location = scope.active.dir ? dirInSpace(at, scope.active.dir) : folderOf(at) ?? '';
  const band = bandCell.use() && desk.tools;
  const { tree, top: rootFolders } = useFolders();
  const known = useKnown(asked.conditions, band);
  const { seen } = known;
  const small = useLibraryPlace() === 'film';
  const { title, say, files: inside, dir, film, disk, given, gone } = usePlace(at, known, view.deep || small);
  const landing = useLanding();
  const land = landing === SAVED ? '' : relOf(landing);
  /* a film or a disk, there no longer */
  React.useEffect(() => { if (gone) desk.go({ kind: 'files', at: '' }); }, [gone, desk]);
  const kinds = React.useMemo(() => { const there = new Set(inside.map((file) => (file.kind === 'mg' ? 'other' : file.kind))); return KINDS.filter((one) => there.has(one)); }, [inside]);
  /* a kind that was typed is the one shown; two of them are both */
  const typed = asked.conditions.filter((id) => groupOf(id) === 'kind');
  const shown: Kind = typed.length ? (typed.length > 1 ? '' : kinds.find((one) => ASKED_BY[one] === typed[0]) ?? '') : kind && kinds.includes(kind) ? kind : '';
  const whole = React.useMemo(() => (typed.length || !shown ? inside : inside.filter((file) => isOf(file, shown))), [inside, typed.length, shown]);
  const files = React.useMemo(() => narrowed(whole, asked.conditions, known), [whole, asked.conditions, known]);
  const laid = useLaid(files, land, given);
  const none = wall.ready && !wall.files.length;
  const first = !at && !asked.conditions.length && none;
  const last = React.useRef(current.id);
  React.useLayoutEffect(() => {
    if (last.current !== current.id) kindCell.set('');
    last.current = current.id;
  }, [current.id]);
  /* a clip among those that show what is asked for is shown, and played, from where it does */
  const sought = asked.conditions.filter((id) => id.startsWith('sees:'));
  const thing = sought.length === 1 ? seen?.word(sought[0]!.slice(5)) ?? '' : '';
  const { shown: showing } = useSays(thing);
  useMoments(thing ? showing : NO_MOMENTS);
  /* what can be put in order: said here when it was known as the page came up, so that nothing moves while one looks */
  const tidy = useTidy();
  const news = useTidyNews(tidy);
  const [told] = React.useState(tidy.ready);
  const top = dir ? `${scope.root}/${location.split('/')[0]}` : '';
  const moved = told && !asked.conditions.length ? tidy.lost.filter((one) => one.to && (!top || one.path === top)) : [];
  /* what was just brought in is not left unseen for another kind being shown */
  const due = useDue();
  const room = useLibraryPlace();
  React.useEffect(() => { if (shown && due.some((path) => { const file = wall.byPath.get(path); return file && !isOf(file, shown); })) kindCell.set('', room); }, [due, wall.byPath, shown, room]);
  const link = top ? wall.links[top] : undefined;
  const folder = dir ? `${SAVED}/${dir}` : '';
  const place = `files:${current.id}:${at}:${shown}:${asked.conditions.join()}`;
  const there = wall.ready && !wall.away;
  /* beside a film the places are named over the files: what is one of them, or in one, needs no way back but a folder's own */
  const places = useFileChips(at);
  const named = small && places.chip !== null && (!dir || places.chip === at);
  const back = named ? null : dir ? { name: location.split('/').at(-2) ?? words('all'), at: location.includes('/') ? folderPlace(dir.split('/').slice(0, -1).join('/')) : '' } : at ? { name: t('libraryKinds.files'), at: '' } : null;
  useOnlyHere(`${current.id}:${at}`, (thing) => thing.kind === 'file' && inside.includes(thing.file));
  const press = (id: Condition) => pressCondition(id, lang);
  const onKind = (id: Kind) => { typed.forEach(press); kindCell.set(id); };
  const narrows: KindsNow = { all: kinds, on: shown, onPress: onKind };
  /* All files is the library root. Its folders stay above the complete collection at every desktop width. */
  const boards = useBoards();
  const inIt = !at ? rootFolders.length + (boards?.length ?? 0) : dir ? tree.get(dir)?.kids.length ?? 0 : 0;
  const onTitle = folder ? (name: string) => void nameFolder(folder, name, follow).catch((error: unknown) => sayError(toldOf(error, t('libraryPage.failed')))) : undefined;
  /* a folder with nothing but folders in it is told of by what is in those */
  const held = React.useMemo(() => (dir && !small && !inside.length && inIt ? wall.files.filter((file) => beneath(file.dir, dir)) : null), [dir, small, inside, inIt, wall.files]);
  useHere(there ? { all: held ?? inside, shown: held ?? files, title, onTitle, folder: folder || undefined, kind: shown, onKind, narrows: !held, top: !at } : null);
  const cards = there && !small && !shown && !asked.conditions.length && inIt > 0;
  return (
    <>
      <Frame at={place} title={title}
        onTitle={onTitle}
        more={folder ? <FolderMore path={folder} link={wall.links[folder]} /> : undefined}
        conditions={!desk.tools ? asked.conditions.map((id) => ({ id, label: labelOf(id, lang, seen), onDrop: () => press(id) })) : undefined}
        say={link?.missing && !moved.length ? (comesAndGoes(link.to) ? fillIn(t('libraryPage.diskAway'), { disk: diskOf(link.to) }) : t('libraryPage.folderLost')) : small || film || at === MADE ? say : undefined} order={laid.order}
        back={back ? { label: back.name, listed: true, onBack: () => desk.go({ kind: 'files', at: back.at }) } : undefined}
        {...(small ? { chips: there ? places.chips : undefined, chip: places.chip ?? undefined, onChip: places.onChip } : {})}
        tools={there && !small ? <>
          {film ? <button type="button" className={`${page.button} ${page.soft} ${page.small}`} data-library-this-film="" onClick={() => { if (film === desk.projectId) sideHistory.leave(); else openProject(film); }}>{t('libraryPage.openAFilm')}<ArrowUpRight size={14} strokeWidth={1.8} /></button> : null}
          {desk.tools && !first && inside.length ? <>
            <ArrangeButton audio={shown === 'audio'} news={!at && Boolean(news)} onTidy={none ? undefined : () => goTidy()} />
            <FilterButton files={whole} asked={asked} known={known} kinds={narrows} />
          </> : null}
        </> : undefined}
        band={there && desk.tools ? <FilterBand files={whole} asked={asked} known={known} kind={ASKED_BY[at === MADE ? '' : shown]} kinds={narrows}
          {...(at ? { all: wall.files, onAll: () => desk.go({ kind: 'files', at: '' }) } : {})} /> : undefined}>
        {moved.length ? <Moved moved={moved} /> : null}
        {there && small && dir ? <Deeper dir={dir} /> : null}
        {cards ? <FolderRow dir={dir} boards={at ? [] : boards ?? []} /> : null}
        {cards && files.length ? <h2 className={page.contents}>{dir ? fillIn(words('contents'), { n: files.length.toLocaleString() }) : t('libraryKinds.files')}</h2> : null}
        {wall.away ? <Away at={wall.away} />
          : !wall.ready ? (wall.error ? <Blank title={t('libraryPage.readFailed')}>{t('libraryPage.triesAgain')}</Blank> : <Waiting />)
          : first ? <Hello landing={landing} />
          : !files.length ? (asked.conditions.length ? <Blank title={t('libraryPage.noneMeet')} actions={<button type="button" className={`${page.button} ${page.soft}`} onClick={() => dropConditions(lang)}>{t('libraryPage.showAll')}</button>} />
            : cards && dir ? null
            : dir ? <Hello landing={folder} folder />
            : at === RECENT ? <Blank title={words('recentNone')} />
            : disk ? <Blank title={fillIn(t('libraryPage.diskAway'), { disk })} />
            : film ? <Blank title={t('libraryPage.filmNone')}>{t('libraryPage.filmNoneNote')}</Blank>
            : <Blank title={t('libraryPage.noneHere')} />)
          : view.as === 'list' ? <FileList things={laid.order} />
          : shown === 'audio' ? <AudioRows things={laid.order} />
          : small && shown === 'other' ? <Papers key={place} of={place} things={laid.order} />
          : <><Shoots laid={laid} size={view.size} of={title} />{desk.tools ? <Pinch /> : null}</>}
      </Frame>
    </>
  );
}

/** Two fingers drawn apart on the trackpad make the pictures larger, together smaller. */
function Pinch() {
  const body = React.useContext(BodyContext);
  React.useEffect(() => {
    const el = body.current;
    if (!el) return undefined;
    const pinch = (event: WheelEvent) => { if (event.ctrlKey) { event.preventDefault(); zoomFiles(Math.exp(-event.deltaY / 100)); } };
    el.addEventListener('wheel', pinch, { passive: false });
    return () => el.removeEventListener('wheel', pinch);
  }, [body]);
  return null;
}

/** The wall by shoot, each with what picks all of it: 取消 while all of it is. The page's own name (`of`) is not said again over its files: only when they are of. */
function Shoots({ laid, size, of }: { laid: Laid; size: number; of: string }) {
  const t = useT();
  const desk = useDesk();
  const { list: picked } = usePicked();
  const parts = React.useMemo(() => laid.parts.map((part) => (part.name ? { ...part, ...(part.name === of && part.note ? { name: part.note, note: undefined } : {}), all: t(picked.length && part.things.every((thing) => isPicked(thing.key)) ? 'libraryPage.letAll' : 'libraryPage.pickAll'), onAll: () => desk.pressAll(part.things) } : part)), [laid.parts, picked, of, desk, t]);
  return <FilesWall parts={parts} of={laid.of} size={size} />;
}

/** Files moved away from where they were, and found again: what uses them has them back with one press. */
function Moved({ moved }: { moved: readonly Lost[] }) {
  const t = useT();
  const desk = useDesk();
  const [busy, setBusy] = React.useState(false);
  const n = moved.reduce((sum, one) => sum + (one.folder ? one.files : 1), 0);
  return (
    <div className={page.note} data-library-moved="">
      <Unlink size={14} strokeWidth={1.8} />
      <span>{moved.length === 1 ? fillIn(t('libraryPage.moved_one'), { name: moved[0]!.name }) : fillIn(t('libraryPage.moved_many'), { n })}</span>
      <button type="button" onClick={() => desk.go({ kind: 'files', at: TIDY })}>{t('libraryPage.look')}</button>
      <button type="button" disabled={busy} onClick={() => { setBusy(true); void takeBack(moved).finally(() => setBusy(false)); }}>{t('libraryPage.takeBack')}</button>
    </div>
  );
}

/** Nothing of one's own yet: where to take it from. */
function Hello({ landing, folder = false }: { landing: string; folder?: boolean }) {
  const words = useSpaceText();
  const t = useT();
  const { go } = useDesk();
  const [busy, setBusy] = React.useState(false);
  const samples = async () => { setBusy(true); const folder = await bringSamples(); setBusy(false); if (folder === null) sayError(t('firstTime.samplesFailed')); else go({ kind: 'files', at: folderPlace(folder) }); };
  return (
    <section className={page.hello} data-library-hello="">
      <div className={page.emptyIllustration} aria-hidden><img src={night} alt="" draggable={false} /><img src={coast} alt="" draggable={false} /><span /></div>
      <div><h2>{words('drop')}</h2><p>{folder ? t('libraryPage.folderEmptyNote') : words('importHint')}</p></div>
      <div className={page.sources}>
        <button type="button" data-first-from="files" onClick={() => void chooseFiles(false, landing)}><Image size={20} strokeWidth={1.6} />{words('importFiles')}</button>
        {!folder && <button type="button" onClick={() => void chooseFiles(true, landing)}><FolderOpen size={20} strokeWidth={1.6} />{words('linkFolder')}</button>}
        {!folder && <button type="button" disabled={busy} aria-busy={busy || undefined} data-library-samples="" onClick={() => void samples()}><Images size={20} strokeWidth={1.6} />{t('firstTime.samples')}</button>}
      </div>
    </section>
  );
}
