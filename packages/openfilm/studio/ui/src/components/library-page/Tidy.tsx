/**
 * 整理: what the library found by itself that can be put in order, in one page. Files moved away and found again, what is
 * in no folder and what has only a number (Sort), photos nearly the same, files kept twice, what came out blurred, dark
 * or by mistake, and what takes the room. Each part says
 * what it is and has one button; nothing is done before it is pressed, and what is in a film is never among what goes.
 */
import * as React from 'react';
import { Check, File as FileIcon, Film, Folder, Image as ImageIcon, Maximize2, Music } from 'lucide-react';
import { api, type StorageUsage } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { useBinned } from '@/lib/library-binned';
import { BIN, LOOSE, TIDY } from '@/lib/library-kinds';
import { conditionWord } from '@/lib/library-search';
import { alikeKey, howMuch, lostKey, mayGo, poorKey, type Alike, type Lost, type Poor } from '@/lib/library-tidy';
import { say, sayError } from '@/lib/library-undo';
import { placeOf } from '@/lib/library-away';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { pickFromComputer } from '@/lib/saved';
import { shapeOf } from '@/lib/wall-layout';
import { Away } from './Away';
import { Chore, letBe, Quiet, see } from './chore';
import { searchIn, useDesk } from './desk';
import { Small, WaveOf } from './FileCell';
import { useFolders } from './folders';
import { Blank, Frame } from './Frame';
import { letLost, trashFiles } from './own-files';
import { Grown } from './parted';
import { Names, Places } from './Sort';
import { useSorting } from './sorting';
import type { Thing } from './things';
import css from './tidy.module.css';
import { sawTidy, takeBack, tidyAt, useTidy } from './tidying';
import { bytes, clock, fillIn, listed, seconds } from './words';

const NONE: readonly Thing[] = [];
type Files = ReadonlyMap<string, OwnFile>;

export function TidyPage() {
  const t = useT();
  const desk = useDesk();
  const { ready, files, byPath, away } = useLibraryWall();
  const tidy = useTidy(true);
  const sorting = useSorting(true);
  const { loose } = useFolders();
  React.useEffect(() => { if (tidy.ready && !tidy.left) sawTidy(tidy); }, [tidy]);
  /* where one came from, for as long as one is here */
  const [from] = React.useState(() => tidyAt.get()?.from ?? '');
  React.useEffect(() => () => tidyAt.set(null), []);
  const { homes, names } = sorting;
  const rest = React.useMemo(() => (homes.length && !sorting.left ? files.filter(loose).length - homes.reduce((sum, home) => sum + home.files.length, 0) : 0), [homes, sorting.left, files, loose]);
  const some = tidy.lost.length + howMuch(tidy) + homes.length + names.length > 0;
  const left = Math.max(tidy.left, sorting.left);
  return (
    <Frame at={`files:${TIDY}`} title={t('libraryPage.tidy')} order={NONE} say={left ? fillIn(t('libraryPage.tidyLooking'), { n: left.toLocaleString() }) : undefined}
      back={{ label: t(from === LOOSE ? 'libraryKinds.loose' : 'libraryKinds.files'), onBack: () => desk.go({ kind: 'files', at: from }) }}>
      {away ? <Away at={away} /> : !ready || !tidy.ready || !sorting.ready ? null : (
        <div className={css.chores} data-library-chores="">
          {tidy.lost.length ? <Missing lost={tidy.lost} /> : null}
          {homes.length ? <Places homes={homes} rest={rest} /> : null}
          {names.length ? <Names names={names} /> : null}
          {tidy.alike.length ? <Alikes groups={tidy.alike} byPath={byPath} /> : null}
          {tidy.same.length ? <Twice groups={tidy.same} byPath={byPath} /> : null}
          {tidy.poor.length ? <Spoiled poor={tidy.poor} byPath={byPath} /> : null}
          {some || left ? null : <div className={css.clean}><Blank title={t('libraryPage.tidyClean')}>{t('libraryPage.tidyCleanNote')}</Blank></div>}
          <Room byPath={byPath} />
        </div>
      )}
    </Frame>
  );
}

/** Photos of a group stand on one line, lower when there are more of them; more than that go on to the next. */
const COLUMN = 920; const TALL = 148; const LOW = 96;

/* ── moved away ── */

/** Its own name, and whether it is in the same place as before under another one. */
const baseOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const renamed = (was: string, to: string): boolean => was.slice(0, -baseOf(was).length) === to.slice(0, -baseOf(to).length);
const MARKS: readonly (readonly [RegExp, typeof Film])[] = [[/\.(mov|mp4|m4v|mkv|webm|avi|mts|mxf)$/i, Film], [/\.(jpe?g|png|heic|heif|webp|gif|tiff?|dng|raw|cr[23]|nef|arw|avif)$/i, ImageIcon], [/\.(mp3|wav|m4a|aac|flac|aiff?|ogg|opus)$/i, Music]];

function Missing({ lost }: { lost: readonly Lost[] }) {
  const t = useT();
  const found = lost.filter((one) => one.to);
  const films = new Set(lost.flatMap((one) => one.films)).size;
  const n = lost.reduce((sum, one) => sum + (one.folder ? one.files : 1), 0);
  const note = [t(!found.length ? 'libraryPage.lostGone' : found.length < lost.length ? 'libraryPage.lostSome' : 'libraryPage.lostMoved'), ...(films ? [fillIn(t(films > 1 ? 'libraryPage.lostFilms' : 'libraryPage.lostFilm'), { n: films })] : [])];
  return (
    <Chore id="lost" title={fillIn(t(n > 1 ? 'libraryPage.lostMany' : 'libraryPage.lostOne'), { n })} note={note.join(note[0]!.endsWith('。') ? '' : ' ')}
      action={found.length ? t('libraryPage.takeBack') : undefined} onAction={() => takeBack(found)}>
      <Grown of="tidy:lost" things={lost} draw={(shown) => <div className={css.moved}>{shown.map((one) => <Gone key={one.path} one={one} />)}</div>} />
    </Chore>
  );
}
function Gone({ one }: { one: Lost }) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const Mark = one.folder ? Folder : MARKS.find(([ending]) => ending.test(one.name))?.[1] ?? FileIcon;
  const point = async () => {
    const to = await pickFromComputer(fillIn(t('libraryPage.pointAtTitle'), { name: one.name }), one.folder);
    if (to === 'no-dialog') sayError(t('media.noDialog'));
    else if (to.length) await takeBack([{ ...one, to: to[0]! }]);
  };
  const run = (job: () => Promise<void>) => { setBusy(true); void job().catch(() => sayError(t('libraryPage.failed'))).finally(() => setBusy(false)); };
  return (
    <div>
      <span className={css.mark}><Mark size={18} strokeWidth={1.6} /></span>
      <span>
        <b title={one.was}>{one.name}</b>
        <small>
          {[...(one.folder ? [fillIn(t(one.files === 1 ? 'libraryPage.fileIn' : 'libraryPage.filesIn'), { n: one.files })] : []), fillIn(t('libraryPage.wasIn'), { place: placeOf(one.was) })].join(' · ')}
          {one.to ? <> → <em title={one.to}>{fillIn(t(renamed(one.was, one.to) ? 'libraryPage.foundRenamed' : one.folder ? 'libraryPage.foundFolder' : 'libraryPage.foundIn'), { place: placeOf(one.to), name: baseOf(one.to) })}</em></> : null}
        </small>
      </span>
      {one.to ? <Quiet onClick={() => letBe([lostKey(one)], 'libraryPage.notThisSaid')}>{t('libraryPage.notThis')}</Quiet> : <>
        <Quiet disabled={busy} onClick={() => run(point)}>{t('libraryPage.pointAt')}</Quiet>
        <Quiet disabled={busy} onClick={() => letLost(one)}>{t('libraryPage.letLost')}</Quiet>
      </>}
    </div>
  );
}

/* ── nearly the same, and the same twice ── */

const gone = (groups: readonly Alike[], kept: ReadonlyMap<string, string>, byPath: Files) => groups.flatMap((group) => mayGo(group, kept.get(alikeKey(group)) ?? group.best, byPath)).map((path) => byPath.get(path)!);

function Alikes({ groups, byPath }: { groups: readonly Alike[]; byPath: Files }) {
  const t = useT();
  /* the one the person would rather keep, by its group */
  const [kept, setKept] = React.useState<ReadonlyMap<string, string>>(new Map());
  const going = React.useMemo(() => gone(groups, kept, byPath), [groups, kept, byPath]);
  return (
    <Chore id="alike" title={fillIn(t(groups.length > 1 ? 'libraryPage.alikeMany' : 'libraryPage.alikeOne'), { n: groups.length })} note={fillIn(t(going.length === 1 ? 'libraryPage.alikeNoteOne' : 'libraryPage.alikeNote'), { n: going.length })}
      action={t('libraryPage.keepBest')} onAction={async () => trashFiles(going)}>
      <Grown of="tidy:alike" things={groups} draw={(shown) => shown.map((group) => {
        const files = group.files.map((path) => byPath.get(path)!);
        const best = kept.get(alikeKey(group)) ?? group.best;
        const shapes = files.map((file) => shapeOf(file.w, file.h, 4 / 3));
        const inLine = shapes.reduce((sum, shape) => sum + shape * LOW + 8, 96) <= COLUMN;
        return (
          <div key={alikeKey(group)} className={css.duel} data-line={inLine || undefined}>
            {files.map((file, i) => {
              const stays = file.path === best;
              const used = !stays && Boolean(file.used?.length);
              return (
                <span key={file.path} className={css.one} data-kept={stays || undefined} data-stays={used || undefined} style={{ aspectRatio: shapes[i], width: shapes[i]! * (inLine ? TALL : LOW) }}>
                  <button type="button" aria-pressed={stays} aria-label={file.name} onClick={() => setKept(new Map(kept).set(alikeKey(group), file.path))} onDoubleClick={() => see(files, i)}><Small file={file} /></button>
                  {stays ? <span className={css.badge}><Check size={14} strokeWidth={2.2} />{t('libraryPage.keepThis')}</span> : used ? <span className={css.badge}>{t('libraryPage.inFilm')}</span> : null}
                  <button type="button" className={css.near} aria-label={t('libraryPage.enlarge')} title={t('libraryPage.enlarge')} onClick={() => see(files, i)}><Maximize2 size={13} strokeWidth={1.9} /></button>
                </span>
              );
            })}
            <Quiet onClick={() => letBe([alikeKey(group)])}>{t('libraryPage.keepAll')}</Quiet>
          </div>
        );
      })} />
    </Chore>
  );
}

function Twice({ groups, byPath }: { groups: readonly Alike[]; byPath: Files }) {
  const t = useT();
  const lang = useLanguage();
  const going = React.useMemo(() => gone(groups, new Map(), byPath), [groups, byPath]);
  return (
    <Chore id="same" title={fillIn(t(groups.length > 1 ? 'libraryPage.sameMany' : 'libraryPage.sameOne'), { n: groups.length })} note={fillIn(t('libraryPage.sameNote'), { size: bytes(going.reduce((sum, file) => sum + file.size, 0)) })}
      action={t(groups.length > 1 ? 'libraryPage.keepOne' : 'libraryPage.keepOneOnly')} onAction={async () => trashFiles(going)}>
      <Grown of="tidy:same" things={groups} draw={(shown) => <div className={css.moved}>{shown.map((group) => {
        const files = group.files.map((path) => byPath.get(path)!);
        const best = byPath.get(group.best)!;
        return (
          <div key={alikeKey(group)}>
            <Picture file={best} onSee={() => see([best], 0)} />
            <span>
              <b title={best.name}>{best.name}</b>
              <small>{fillIn(t('libraryPage.copies'), { n: files.length, places: listed([...new Set(files.map((file) => file.dir.split('/').at(-1) || t('libraryKinds.files')))], lang) })}</small>
            </span>
            <Quiet onClick={() => letBe([alikeKey(group)])}>{t('libraryPage.keepAll')}</Quiet>
          </div>
        );
      })}</div>} />
    </Chore>
  );
}
/** A file small, beside its name; pressed, it is seen large. */
const Picture = ({ file, onSee }: { file: OwnFile; onSee: () => void }) => (
  <button type="button" className={css.mark} aria-label={file.name} onClick={onSee}>
    {file.kind === 'audio' ? <WaveOf file={file} bars={24} /> : file.kind === 'other' ? <FileIcon size={18} strokeWidth={1.6} /> : <Small file={file} />}
  </button>
);

/* ── what did not come out ── */

function Spoiled({ poor, byPath }: { poor: readonly Poor[]; byPath: Files }) {
  const t = useT();
  const files = React.useMemo(() => poor.map((one) => byPath.get(one.path)!), [poor, byPath]);
  return (
    <Chore id="poor" title={fillIn(t(poor.length > 1 ? 'libraryPage.poorMany' : 'libraryPage.poorOne'), { n: poor.length })} note={t('libraryPage.poorNote')} action={t('libraryPage.trash')} onAction={async () => trashFiles(files)}>
      <Grown of="tidy:poor" things={poor} draw={(shown) => <div className={css.poor}>{shown.map((one, i) => {
        const file = byPath.get(one.path)!;
        return (
          <figure key={one.path}>
            <button type="button" aria-label={file.name} onClick={() => see(files, i)}><Small file={file} />{file.durationMs ? <span className={css.length}>{clock(file.durationMs)}</span> : null}</button>
            <button type="button" className={css.keep} onClick={() => letBe([poorKey(one)])}>{t('libraryPage.keepIt')}</button>
            <figcaption>{fillIn(t(`libraryPage.poor_${one.why}`), { length: seconds(file.durationMs ?? 0, t) })}</figcaption>
          </figure>
        );
      })}</div>} />
    </Chore>
  );
}

/* ── what takes the room ── */

function Room({ byPath }: { byPath: Files }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const { links } = useLibraryWall();
  const { items: gone } = useBinned();
  const [usage, setUsage] = React.useState<StorageUsage | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { let live = true; void api.storage().then((next) => { if (live) setUsage(next); }, () => {}); return () => { live = false; }; }, []);
  const [used, unused] = React.useMemo(() => { let a = 0; let b = 0; for (const file of byPath.values()) if (file.used?.length) a += file.size; else b += file.size; return [a, b]; }, [byPath]);
  const cache = usage ? usage.clearable + (usage.savedCache?.clearable ?? 0) : 0;
  const clear = async () => {
    setBusy(true);
    try { const { freed } = await api.clearForHint(); say(fillIn(t('libraryPage.cleared'), { size: bytes(freed) })); setUsage(await api.storage(true)); } catch { sayError(t('libraryPage.failed')); } finally { setBusy(false); }
  };
  if (!byPath.size) return null;
  const lines = [
    { id: 'used', name: t('libraryPage.spaceUsed'), size: used, action: null },
    { id: 'unused', name: t('libraryPage.spaceNew'), size: unused, action: <Quiet onClick={() => searchIn('files', conditionWord('unused', lang))}>{t('libraryPage.seeWhich')}</Quiet> },
    { id: 'bin', name: t('recycleBin.title'), size: gone.reduce((sum, one) => sum + one.size, 0), action: <Quiet onClick={() => desk.go({ kind: 'files', at: BIN })}>{t('libraryPage.look')}</Quiet> },
    /* only once it is known, and worth a press */
    ...(cache > 50e6 ? [{ id: 'cache', name: t('libraryPage.spaceCache'), size: cache, action: <Quiet disabled={busy} onClick={() => void clear()}>{t(busy ? 'libraryPage.clearing' : 'libraryPage.clearCache')}</Quiet> }] : []),
  ].filter((line) => line.size > 0);
  return (
    <Chore id="room" title={fillIn(t('libraryPage.spaceAll'), { size: bytes(used + unused) })} {...(Object.keys(links).length ? { note: t('libraryPage.spaceNote') } : {})}>
      <div className={css.bar} aria-hidden>{lines.map((line) => <i key={line.id} data-of={line.id} style={{ flexGrow: line.size }} />)}</div>
      <ul className={css.parts}>{lines.map((line) => <li key={line.id}><i data-of={line.id} /><span>{line.name}</span><small>{bytes(line.size)}</small>{line.action}</li>)}</ul>
    </Chore>
  );
}
