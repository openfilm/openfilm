/** Pictures of the library chosen for a mood board: pressed one after the other, ⇧ up to one, and put on it together. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Folder, Heart, Play, Search, X } from 'lucide-react';
import { useFileSpaces } from '@/lib/file-spaces';
import { useStarredSaved } from '@/lib/saved';
import { useWholeWall, type OwnFile } from '@/lib/library-wall';
import { isPicture } from './board-put';
import { useBoardText } from '@/i18n/library-boards';
import css from './boards.module.css';
import { Small } from './FileCell';
import { useSpaceText } from '@/i18n/library-files';
import { clock, fillIn } from './words';

/** So many are drawn at first, and so many more each time its foot is come to. */
const SOME = 120;

export function BoardPick({ onPick, onClose }: { onPick: (files: readonly OwnFile[]) => void; onClose: () => void }) {
  const words = useBoardText();
  const space = useSpaceText();
  const { files } = useWholeWall();
  const { scope } = useFileSpaces();
  const starred = useStarredSaved();
  const [source, setSource] = React.useState('');
  const [typed, setTyped] = React.useState('');
  const [most, setMost] = React.useState(SOME);
  const [picked, setPicked] = React.useState<readonly string[]>([]);
  const last = React.useRef(-1);
  const box = React.useRef<HTMLDivElement>(null);
  const tiles = React.useRef<HTMLDivElement>(null);
  const all = React.useMemo(() => files.filter((file) => isPicture(file) && !file.link?.missing).sort((a, b) => b.mtimeMs - a.mtimeMs), [files]);
  const folders = React.useMemo(() => {
    const names = new Map(scope.spaces.filter(one => one.dir).map(one => [one.dir, one.name]));
    return [...new Set(all.map(file => file.dir).filter(Boolean))].map(dir => {
      const [root, ...rest] = dir.split('/');
      return { dir, name: [names.get(root!) ?? root, ...rest].join(' / ') };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [scope, all]);
  const folder = folders.find(one => source === 'dir:' + one.dir);
  const shown = React.useMemo(() => {
    const sought = typed.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(file => {
      if (source === 'liked' && !starred.has(file.path)) return false;
      if (folder && file.dir !== folder.dir && !file.dir.startsWith(folder.dir + '/')) return false;
      if (!sought.length) return true;
      const said = [file.path, ...(file.tags ?? []), file.note ?? ''].join(' ').toLocaleLowerCase();
      return sought.every(word => said.includes(word));
    });
  }, [all, starred, folder, source, typed]);
  const reset = () => { setMost(SOME); last.current = -1; tiles.current?.scrollTo(0, 0); };
  const filter = (value: string) => { setSource(value); reset(); };
  React.useEffect(() => { const had = document.activeElement as HTMLElement | null; box.current?.focus(); return () => had?.focus?.({ preventScroll: true }); }, []);
  const press = (file: OwnFile, i: number, to: boolean) => {
    const from = last.current;
    last.current = i;
    setPicked((was) => {
      if (to && from >= 0) return [...new Set([...was, ...shown.slice(Math.min(from, i), Math.max(from, i) + 1).map((one) => one.path)])];
      return was.includes(file.path) ? was.filter((one) => one !== file.path) : [...was, file.path];
    });
  };
  const done = () => { const of = new Map(all.map((file) => [file.path, file])); const its = picked.flatMap((path) => of.get(path) ?? []); if (its.length) onPick(its); };
  return createPortal(
    <div className={css.veil} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} className={css.pick} role="dialog" aria-modal="true" aria-label={words('pick')} tabIndex={-1} data-board-picker="" data-few={all.length <= 6 || undefined}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          event.stopPropagation();
          if (event.key === 'Escape') { event.preventDefault(); onClose(); }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey || (event.target as Element).matches('input'))) { event.preventDefault(); done(); }
          if (event.key === 'Tab') {
            const own = [...box.current!.querySelectorAll<HTMLElement>('input, select:not(:disabled), button:not(:disabled)')];
            const end = event.shiftKey ? own[0] : own.at(-1);
            if (document.activeElement === end) { event.preventDefault(); (event.shiftKey ? own.at(-1) : own[0])?.focus(); }
          }
        }}>
        <header>
          <b>{words('pick')}</b>
          <button type="button" aria-label={space('cancel')} onClick={onClose}><X size={16} strokeWidth={1.7} aria-hidden /></button>
        </header>
        <div className={css.sources}>
          <button type="button" aria-pressed={!source} onClick={() => filter('')}>{space('all')}</button>
          <button type="button" aria-pressed={source === 'liked'} onClick={() => filter('liked')}><Heart size={14} aria-hidden />{space('starred')}</button>
          {folders.length > 0 && <label className={css.folder} data-active={folder ? '' : undefined}>
            <Folder size={14} aria-hidden /><span>{folder?.name ?? space('inFolder')}</span><ChevronDown size={12} aria-hidden />
            <select aria-label={space('inFolder')} value={folder ? source : ''} onChange={event => filter(event.target.value)}>
              <option value="">{space('all')}</option>
              {folders.map(one => <option key={one.dir} value={'dir:' + one.dir}>{one.name}</option>)}
            </select>
          </label>}
          <label className={css.search}><Search size={14} aria-hidden /><input type="search" value={typed} placeholder={space('find')} aria-label={space('find')} spellCheck={false} onChange={(event) => { setTyped(event.target.value); reset(); }} /></label>
        </div>
        <div ref={tiles} className={css.tiles} onScroll={(event) => { const { scrollTop, clientHeight, scrollHeight } = event.currentTarget; if (most < shown.length && scrollTop + clientHeight * 2 > scrollHeight) setMost(most + SOME); }}><div>
          {shown.slice(0, most).map((file, i) => (
            <button key={file.path} type="button" aria-pressed={picked.includes(file.path)} aria-label={file.name} title={file.name} data-path={file.path} onClick={(event) => press(file, i, event.shiftKey)} onDoubleClick={() => onPick([file])}>
              <Small file={file} /><i><Check size={12} strokeWidth={2.6} aria-hidden /></i>
              {file.kind === 'video' && <small><Play size={10} fill="currentColor" aria-hidden />{file.durationMs ? clock(file.durationMs) : null}</small>}
            </button>
          ))}
          {shown.length ? null : <p>{all.length ? space('siftNone') : words('pickNone')}</p>}
        </div></div>
        <footer>
          <button type="button" onClick={onClose}>{space('cancel')}</button>
          <button type="button" data-main="" disabled={!picked.length} data-board-pick-done="" onClick={done}>{picked.length ? fillIn(words('addN'), { n: picked.length.toLocaleString() }) : words('add')}</button>
        </footer>
      </div>
    </div>, document.body,
  );
}
