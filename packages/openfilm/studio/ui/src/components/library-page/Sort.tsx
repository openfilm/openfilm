/**
 * 整理's first two parts, thought of by the computer itself (sorting.ts). Where what lies in no folder would go: each
 * folder with what would go into it beside it, and why. And what those that only have a number could be called, each name
 * to be written over. Nothing is moved or named before it is pressed; one that does not belong is left out.
 */
import * as React from 'react';
import { File as FileIcon, FolderPlus, X } from 'lucide-react';
import { useT } from '@/i18n';
import { useLibraryPlaces } from '@/lib/library-places';
import { asOne, nameKey, placeKey, type Called, type Home } from '@/lib/library-sorted';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { takeWhole } from '@/lib/name-in-place';
import { SAVED } from '@/lib/saved';
import { shapeOf } from '@/lib/wall-layout';
import { Chore, letBe, Quiet, see } from './chore';
import { Small, WaveOf } from './FileCell';
import { FolderMark } from './folder-menu';
import { coversOf } from './folders';
import { jumpCell } from './jump';
import page from './page.module.css';
import { Grown } from './parted';
import css from './sort.module.css';
import { callThem, filesCalled, foldersCalled, putAway, writeOver } from './sorting';
import { clock, fillIn } from './words';

const keyOf = (home: Home): string => home.to ?? `+${home.name}`;
const stemOf = (name: string): string => name.replace(/\.[^.]*$/, '');
/** How high the pictures stand, and how many of a folder are shown before one asks for the rest. */
const HIGH = 96; const FIRST = 12;

/* ── where they go ── */

/** `rest`: how many more are in no folder, and none was found for. */
export function Places({ homes, rest }: { homes: readonly Home[]; rest: number }) {
  const t = useT();
  const { files } = useLibraryWall();
  const n = homes.reduce((sum, home) => sum + home.files.length, 0);
  const covers = React.useMemo(() => coversOf(new Set(homes.flatMap((home) => (home.to === null ? [] : [home.to.slice(SAVED.length + 1)]))), files), [homes, files]);
  const lone = homes.length === 1;
  return (
    <Chore id="place" title={fillIn(t(n > 1 ? 'libraryPage.placeMany' : 'libraryPage.placeOne'), { n })} note={rest > 0 ? fillIn(t(rest > 1 ? 'libraryPage.placeRest' : 'libraryPage.placeRestOne'), { n: rest }) : t('libraryPage.placeNote')}
      action={t(lone ? 'libraryPage.placeThese' : 'libraryPage.placeAll')} onAction={() => putAway(homes)}>
      <div className={css.homes}>{homes.map((home) => <Goes key={keyOf(home)} home={home} cover={home.to === null ? undefined : covers.get(home.to.slice(SAVED.length + 1))} lone={lone} />)}</div>
    </Chore>
  );
}

function Goes({ home, cover, lone }: { home: Home; cover: OwnFile | undefined; lone: boolean }) {
  const t = useT();
  const { byPath } = useLibraryWall();
  const { colors } = useLibraryPlaces();
  const [all, setAll] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const things = React.useMemo(() => asOne(home.files).map((paths) => ({ paths, file: byPath.get(paths[0]!)! })), [home.files, byPath]);
  const files = things.map(({ file }) => file);
  /* one more is no more than the number that would stand for it */
  const shown = all || things.length <= FIRST + 1 ? things : things.slice(0, FIRST);
  const under = home.to?.slice(SAVED.length + 1).split('/').slice(0, -1).join(' / ');
  const color = home.to === null ? undefined : colors[home.to];
  const why = home.why.map(({ is, word }) => fillIn(t(`libraryPage.why_${is}`), { word: word ?? '' })).join(' · ');
  return (
    <div className={css.home} data-library-home={keyOf(home)}>
      <div className={css.where}>
        <span className={css.cover} data-new={home.to === null || undefined}>{home.to === null ? <FolderPlus size={22} strokeWidth={1.5} aria-hidden /> : cover ? <Small file={cover} /> : <FolderMark color={color} size={22} />}</span>
        <div>
          {home.to === null ? <NewName of={home.name} /> : <p className={css.name} title={home.to.slice(SAVED.length + 1)}>{color ? <FolderMark color={color} size={14} /> : null}<b>{home.name}</b>{under ? <span>{under}</span> : null}</p>}
          <p className={css.why} title={why}>{home.to === null ? `${t('libraryPage.newOne')} · ${why}` : why}</p>
          <p className={css.does}>
            {lone ? null : <button type="button" className={`${page.button} ${page.soft} ${page.small}`} data-library-home-put="" disabled={busy} onClick={() => { setBusy(true); void putAway([home]).finally(() => setBusy(false)); }}>{t('libraryPage.placeThese')}</button>}
            <Quiet onClick={() => jumpCell.set({ files: home.files.flatMap((path) => byPath.get(path) ?? []) })}>{t('libraryPage.placeElse')}</Quiet>
          </p>
        </div>
      </div>
      <div className={css.what}>
        {shown.map(({ paths, file }, i) => {
          const seen = file.kind === 'image' || file.kind === 'video' || file.kind === 'mg';
          const shape = seen ? shapeOf(file.w, file.h, 4 / 3) : 4 / 3;
          return (
            <span key={file.path} className={css.one} style={{ aspectRatio: shape, width: shape * HIGH }}>
              <button type="button" aria-label={file.name} onClick={() => see(files, i)}>
                {seen ? <Small file={file} /> : <span className={css.said}>{file.kind === 'audio' ? <WaveOf file={file} bars={28} /> : <FileIcon size={20} strokeWidth={1.5} />}<small>{file.name}</small></span>}
                {file.durationMs && file.kind === 'video' ? <span className={css.length}>{clock(file.durationMs)}</span> : null}
              </button>
              <button type="button" className={css.not} aria-label={t('libraryPage.notThere')} title={t('libraryPage.notThere')} onClick={() => letBe(paths.map(placeKey))}><X size={13} strokeWidth={2} /></button>
            </span>
          );
        })}
        {shown.length < things.length ? <button type="button" className={css.more} onClick={() => setAll(true)}>+{(things.length - shown.length).toLocaleString()}</button> : null}
      </div>
    </div>
  );
}

/** What is written over a name: kept as one goes on, put back by Esc, or when nothing is left of it. */
function useWritten(over: typeof filesCalled, of: string, thought: string) {
  const map = over.use();
  const [text, setText] = React.useState(map.get(of) ?? thought);
  const back = React.useRef(false);
  React.useEffect(() => setText(over.get().get(of) ?? thought), [over, of, thought]);
  const keep = () => {
    const next = back.current ? '' : text.trim();
    back.current = false;
    writeOver(over, of, next === thought ? '' : next);
    setText(next || thought);
  };
  return {
    value: text, spellCheck: false, maxLength: 200, onBlur: keep,
    onFocus: (event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setText(event.target.value),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      back.current = event.key === 'Escape';
      const field = event.currentTarget;
      /* on to the next: a row of names is written one after another */
      const on = event.key === 'Enter' ? [...field.closest('section')?.querySelectorAll<HTMLInputElement>('input') ?? []] : [];
      field.blur();
      on[on.indexOf(field) + 1]?.focus();
    },
  };
}
function NewName({ of }: { of: string }) {
  const t = useT();
  return <input onMouseDown={takeWhole} className={`of-rename ${css.field}`} data-library-home-name="" aria-label={t('libraryPage.folderName')} title={t('libraryPage.rename')} {...useWritten(foldersCalled, of, of)} />;
}

/* ── what they are called ── */

export function Names({ names }: { names: readonly Called[] }) {
  const t = useT();
  const { byPath } = useLibraryWall();
  const files = React.useMemo(() => names.map(({ path }) => byPath.get(path)!), [names, byPath]);
  const lone = names.length === 1;
  return (
    <Chore id="name" title={fillIn(t(lone ? 'libraryPage.nameOne' : 'libraryPage.nameMany'), { n: names.length.toLocaleString() })} note={t('libraryPage.nameNote')} action={t(lone ? 'libraryPage.useName' : 'libraryPage.useNames')} onAction={() => callThem(names)}>
      <Grown of="tidy:name" things={names} draw={(shown) => <div className={css.names}>{shown.map((one, i) => <Name key={one.path} one={one} file={files[i]!} onSee={() => see(files, i)} />)}</div>} />
    </Chore>
  );
}
function Name({ one, file, onSee }: { one: Called; file: OwnFile; onSee: () => void }) {
  const t = useT();
  return (
    <figure data-library-called={file.path}>
      <button type="button" className={css.seen} aria-label={file.name} onClick={onSee}><Small file={file} />{file.durationMs ? <span className={css.length}>{clock(file.durationMs)}</span> : null}</button>
      <button type="button" className={css.not} aria-label={t('libraryPage.notNamed')} title={t('libraryPage.notNamed')} onClick={() => letBe([nameKey(one.path)])}><X size={13} strokeWidth={2} /></button>
      <figcaption><input onMouseDown={takeWhole} className={`of-rename ${css.field}`} aria-label={fillIn(t('libraryPage.nameFor'), { name: file.name })} {...useWritten(filesCalled, one.path, stemOf(one.name))} /><small>{file.name}</small></figcaption>
    </figure>
  );
}
