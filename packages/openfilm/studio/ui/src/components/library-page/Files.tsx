/**
 * 文件: every file of one's own as a wall of pictures in their own shapes, by the shoot it is of, the newest first.
 * Nobody has to have put them in order; the folders of who did are beside it (FolderColumn), over it where these are
 * folded away (FolderRow), and one pressed is the same wall with only its own. So are the other places there:
 * what was not put anywhere yet, what a model made, what is in a film.
 */
import * as React from 'react';
import { ArrowUpRight, FolderOpen, Image, Images, Trash2, Unlink, WandSparkles } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { isPicked, usePicked } from '@/lib/library-picked';
import { comesAndGoes } from '@/lib/library-away';
import { useBinned } from '@/lib/library-binned';
import { BIN, folderOf, folderPlace, LOOSE, MADE, smartOf, TIDY } from '@/lib/library-kinds';
import { useLibraryPlace } from '@/lib/library-place';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
import { firstOfEach, shelved } from '@/lib/library-parts';
import { groupOf, meets, narrowed, type Asked, type Condition } from '@/lib/library-search';
import type { Lost } from '@/lib/library-tidy';
import { sayError } from '@/lib/library-undo';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { openProject } from '@/lib/navigate';
import { sideHistory } from '@/lib/side-history';
import { SAVED } from '@/lib/saved';
import { ArrangeButton } from './Arrange';
import { Away } from './Away';
import { useLanding } from './adds';
import { useColumn } from './column-here';
import { AudioRows } from './audio';
import { cell } from './cell';
import { useDesk } from './desk';
import { Deeper, useFileChips } from './file-chips';
import { FileList } from './FileList';
import { FilterBand, FilterButton } from './FilterBand';
import { FolderMore, follow, More } from './folder-menu';
import { FolderRow } from './FolderRow';
import { BodyContext } from './body';
import { Blank, Frame, Section, type Chip } from './Frame';
import { KIND_ASKED, useHere, type FileKind } from './here';
import { InfoButton } from './Info';
import { useItems } from './items';
import { FilesWall, useLaid, type Laid } from './laid';
import { useMoments } from './moments';
import { bandCell, dropConditions, labelOf, pressCondition, useKnown } from './narrow';
import { chooseFiles, nameFolder } from './own-files';
import { bringSamples } from '../first/samples';
import page from './page.module.css';
import { Papers } from './Papers';
import { usePlace } from './place';
import { useDue } from './reveal';
import { useSays } from './says';
import { Drawn, useAcross } from './shelves';
import { namingCell, renameSmart, smartEntries } from './smart';
import type { Thing } from './things';
import { useSorting } from './sorting';
import { goTidy, takeBack, useTidy, useTidyNews } from './tidying';
import { useView, zoomFiles } from './view';
import { Waiting } from './Waiting';
import { fillIn, toldOf } from './words';

type Kind = '' | FileKind | 'made';
/** The kind of file shown, for as long as the window is open. */
const kindCell = cell<Kind>('');
const ASKED_BY: Readonly<Record<Kind, Condition | null>> = { '': null, ...KIND_ASKED, made: 'made' };
const NO_NAMES: ReadonlySet<string> = new Set();
const isOf = (file: OwnFile, kind: Kind) => { const id = ASKED_BY[kind]; return !id || meets(file, id, { starred: NO_NAMES }); };

export function FilesPage({ at, asked }: { at: string; /** what narrows it: conditions, and no words */ asked: Asked }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const wall = useLibraryWall();
  const view = useView(desk.tools);
  const kind = kindCell.use();
  const band = bandCell.use() && desk.tools;
  const { smart: folders } = useLibraryPlaces();
  const own = smartOf(at);
  const all = [...asked.conditions, ...own === null ? [] : folders.find((one) => one.id === own)?.conditions ?? []];
  const known = useKnown(all, band);
  const { seen } = known;
  const { title, say, files: inside, dir, film, smart, shown: found, gone } = usePlace(at, known);
  const column = useColumn();
  const small = useLibraryPlace() === 'film';
  const landing = useLanding();
  const land = landing === SAVED ? '' : relOf(landing);
  /* a film or a folder that fills itself, there no longer */
  React.useEffect(() => { if (gone) desk.go({ kind: 'files', at: '' }); }, [gone, desk]);
  const kinds = React.useMemo(() => new Set(inside.flatMap((file) => [file.kind === 'mg' ? 'other' : file.kind, ...(file.made ? ['made'] : [])])), [inside]);
  /* what a model made has a row of its own where one's folders stand beside the page */
  const chips: Chip[] = [{ id: '', label: t('libraryPage.everything') }, ...(['video', 'image', 'audio', 'other', 'made'] as const).filter((one) => kinds.has(one) && !(one === 'made' && (column.open || at === MADE))).map((one) => ({ id: one, label: t(`libraryPage.kind_${one}`) }))];
  /* a kind that was typed is the one shown; two of them are both */
  const typed = asked.conditions.filter((id) => groupOf(id) === 'kind');
  const shown = typed.length ? (typed.length > 1 ? '' : chips.find((chip) => ASKED_BY[chip.id as Kind] === typed[0])?.id ?? '') as Kind : chips.some((chip) => chip.id === kind) ? kind : '';
  const whole = React.useMemo(() => (typed.length || !shown ? inside : inside.filter((file) => isOf(file, shown))), [inside, typed.length, shown]);
  const files = React.useMemo(() => narrowed(whole, asked.conditions, known), [whole, asked.conditions, known]);
  const laid = useLaid(files, land);
  const none = wall.ready && !wall.files.length;
  const starts = useStarts(none);
  /* a clip among those that show what is asked for is shown, and played, from where it does */
  const sought = all.filter((id) => id.startsWith('sees:'));
  const thing = sought.length === 1 ? seen?.word(sought[0]!.slice(5)) ?? '' : '';
  const { shown: showing } = useSays(thing);
  const moments = thing ? showing : found;
  useMoments(moments);
  /* what can be put in order: said here when it was known as the page came up, so that nothing moves while one looks */
  const tidy = useTidy();
  const news = useTidyNews(tidy);
  const [told] = React.useState(tidy.ready);
  const top = dir ? `${SAVED}/${dir.split('/')[0]}` : '';
  const moved = told && !asked.conditions.length ? tidy.lost.filter((one) => one.to && (!top || one.path === top)) : [];
  /* what was just brought in is not left unseen for another kind being shown */
  const due = useDue();
  const room = useLibraryPlace();
  React.useEffect(() => { if (shown && due.some((path) => { const file = wall.byPath.get(path); return file && !isOf(file, shown); })) kindCell.set('', room); }, [due, wall.byPath, shown, room]);
  /* one just made has its name written over at once, and from then on is as the others */
  const naming = namingCell.use();
  React.useEffect(() => () => { if (naming && naming === smart?.id) namingCell.set(null, room); }, [naming, smart?.id, room]);
  const link = top ? wall.links[top] : undefined;
  const folder = dir ? `${SAVED}/${dir}` : '';
  const place = `files:${at}:${shown}:${asked.conditions.join()}`;
  const there = wall.ready && !none && !wall.away;
  /* beside a film the places are named over the files: what is one of them, or in one, needs no way back but a folder's own */
  const places = useFileChips(at);
  const named = small && places.chip !== null && (!dir || places.chip === at);
  const back = named ? null : dir ? { name: dir.split('/').at(-2) ?? t('libraryKinds.files'), at: folderPlace(dir.split('/').slice(0, -1).join('/')) } : at ? { name: t('libraryKinds.files'), at: '' } : null;
  const press = (id: Condition) => pressCondition(id, lang);
  const onKind = (id: Kind) => { typed.forEach(press); kindCell.set(id); };
  useHere(there ? { all: inside, shown: files, kind: shown === 'made' ? '' : shown, onKind, narrows: true, top: !at } : null);
  return (
    <Frame at={place} title={title} naming={Boolean(smart && naming === smart.id)}
      onTitle={smart ? (name) => void renameSmart(folders, smart.id, name) : folder ? (name) => void nameFolder(folder, name, follow).catch((error: unknown) => sayError(toldOf(error, t('libraryPage.failed')))) : undefined}
      more={smart ? <More items={() => smartEntries(t, smart, folders)} /> : folder ? <FolderMore path={folder} link={wall.links[folder]} /> : undefined}
      conditions={!desk.tools ? asked.conditions.map((id) => ({ id, label: labelOf(id, lang, seen), onDrop: () => press(id) })) : undefined}
      say={link?.missing && !moved.length ? t(comesAndGoes(link.to) ? 'libraryPage.diskAway' : 'libraryPage.folderLost') : say} order={none ? starts.order : laid.order}
      back={back ? { label: back.name, onBack: () => desk.go({ kind: 'files', at: back.at }) } : undefined}
      {...(small ? { chips: there ? places.chips : undefined, chip: places.chip ?? undefined, onChip: places.onChip } : { chips: there ? chips : undefined, chip: shown, onChip: (id: string) => onKind(id as Kind) })}
      tools={there && !small ? <>
        {film ? <button type="button" className={`${page.button} ${page.soft} ${page.small}`} data-library-this-film="" onClick={() => { if (film === desk.projectId) sideHistory.leave(); else openProject(film); }}>{t('libraryPage.openAFilm')}<ArrowUpRight size={14} strokeWidth={1.8} /></button> : null}
        {!at ? <button type="button" className={`${page.button} ${page.quietButton} ${page.small} ${page.dotted}`} data-library-tidy="" onClick={() => goTidy()}><WandSparkles size={14} strokeWidth={1.8} />{t('libraryPage.tidy')}{news ? <i title={t('libraryPage.tidySome')} /> : null}</button> : at === LOOSE ? <Found /> : null}
        {!desk.tools ? null : <><FilterButton on={asked.conditions.length > 0} /><ArrangeButton /><InfoButton /></>}
      </> : undefined}
      band={there && desk.tools ? <FilterBand files={whole} asked={asked} known={known} kind={ASKED_BY[at === MADE ? 'made' : shown]} within={folder || undefined} keeps={!film && !smart && at !== LOOSE} /> : undefined}>
      {moved.length ? <Moved moved={moved} /> : null}
      {there && small && dir ? <Deeper dir={dir} /> : null}
      {there && !small && column.tiles && (!at || dir) && !shown && !asked.conditions.length ? <FolderRow dir={dir} files={wall.files} liked={wall.liked} /> : null}
      {wall.away ? <Away at={wall.away} />
        : !wall.ready ? (wall.error ? <Blank title={t('libraryPage.readFailed')}>{t('libraryPage.triesAgain')}</Blank> : <Waiting />)
        : none ? <><Hello landing={landing} />{starts.body}</>
        : !files.length ? (asked.conditions.length ? <Blank title={t('libraryPage.noneMeet')} actions={<button type="button" className={`${page.button} ${page.soft}`} onClick={() => dropConditions(lang)}>{t('libraryPage.showAll')}</button>} />
          : dir ? <Blank title={t('libraryPage.folderEmpty')}>{t(column.open ? 'libraryPage.folderEmptyNote' : 'libraryPage.folderEmptyHere')}</Blank>
          : smart ? <Blank title={t('libraryPage.smartNone')}>{t('libraryPage.smartNoneNote')}</Blank>
          : at === LOOSE || (at && !film && folderOf(at)) ? <Blank title={t('libraryPage.looseNone')}>{t('libraryPage.looseNoneNote')}</Blank>
          : film ? <Blank title={t('libraryPage.filmNone')}>{t('libraryPage.filmNoneNote')}</Blank>
          : <Blank title={t('libraryPage.noneHere')} />)
        : view.as === 'list' ? <FileList things={laid.order} />
        : shown === 'audio' ? <AudioRows things={laid.order} />
        : shown === 'other' ? <Papers key={place} of={place} things={laid.order} />
        : <><Shoots laid={laid} size={view.size} of={title} />{desk.tools ? <Pinch /> : null}</>}
    </Frame>
  );
}

/** What is in no folder yet, and how many of them the library found one for (整理). */
function Found() {
  const t = useT();
  const n = useSorting(true).homes.reduce((sum, home) => sum + home.files.length, 0);
  return n ? <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} data-library-found-homes="" onClick={() => goTidy('place', LOOSE)}><WandSparkles size={14} strokeWidth={1.8} />{fillIn(t(n > 1 ? 'libraryPage.foundHomes' : 'libraryPage.foundHome'), { n: n.toLocaleString() })}</button> : null;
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
function Hello({ landing }: { landing: string }) {
  const t = useT();
  const { go } = useDesk();
  const { items: gone } = useBinned();
  const [busy, setBusy] = React.useState(false);
  const samples = async () => { setBusy(true); const folder = await bringSamples(); setBusy(false); if (folder === null) sayError(t('firstTime.samplesFailed')); else go({ kind: 'files', at: folderPlace(folder) }); };
  return (
    <section className={page.hello} data-library-hello="">
      <div><h2>{t('libraryPage.hello')}</h2><p>{t('libraryPage.helloNote')}</p></div>
      <div className={page.sources}>
        <button type="button" data-first-from="files" onClick={() => void chooseFiles(false, landing)}><Image size={20} strokeWidth={1.6} />{t('libraryPage.pickMedia')}</button>
        <button type="button" onClick={() => void chooseFiles(true, landing)}><FolderOpen size={20} strokeWidth={1.6} />{t('libraryPage.pickAFolder')}</button>
        <button type="button" disabled={busy} aria-busy={busy || undefined} data-library-samples="" onClick={() => void samples()}><Images size={20} strokeWidth={1.6} />{t('firstTime.samples')}</button>
      </div>
      {/* all of it was thrown away */}
      {gone.length ? <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} data-library-bin-left="" onClick={() => go({ kind: 'files', at: BIN })}><Trash2 size={14} strokeWidth={1.8} />{fillIn(t('libraryPage.binHas'), { n: gone.length.toLocaleString() })}</button> : null}
    </section>
  );
}
/** And what is here already, to begin with: a row each of the templates, the music and the filters. */
const STARTS = [['template', 'libraryPage.helloTemplates'], ['music', null], ['filter', null]] as const;
const NOTHING: readonly Thing[] = [];
function useStarts(on: boolean): { order: readonly Thing[]; body: React.ReactNode } {
  const t = useT();
  const desk = useDesk();
  const items = useItems();
  const across = useAcross();
  const lang = useLanguage();
  const rows = React.useMemo(() => {
    if (!on || !items) return [];
    /* of the songs one of each mood, so that the few there are room for are not all of one */
    const songs = firstOfEach(shelved('music', items.music, (thing) => thing.item, lang), 1).flatMap((mood) => mood.shown);
    return STARTS.map(([kind, note]) => ({ kind, note, all: items[kind].length, things: (kind === 'music' ? songs : items[kind]).slice(0, across(kind)) })).filter((row) => row.things.length);
  }, [on, items, across, lang]);
  const order = React.useMemo(() => (rows.length ? rows.flatMap((row): readonly Thing[] => row.things) : NOTHING), [rows]);
  return {
    order,
    body: rows.map(({ kind, note, all, things }) => (
      <React.Fragment key={kind}>
        <Section name={t(`libraryKinds.${kind}`)} note={note ? t(note) : undefined} {...(all > things.length ? { more: all, onMore: () => desk.go({ kind, at: '' }) } : {})} />
        <Drawn kind={kind} things={things} />
      </React.Fragment>
    )),
  };
}
