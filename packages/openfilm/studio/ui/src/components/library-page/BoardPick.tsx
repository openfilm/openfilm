/** Pictures of the library chosen for a mood board: pressed one after the other, ⇧ up to one, and put on it together. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { useWholeWall, type OwnFile } from '@/lib/library-wall';
import { isPicture } from './board-put';
import { useBoardText } from '@/i18n/library-boards';
import css from './boards.module.css';
import { Small } from './FileCell';
import { useSpaceText } from '@/i18n/library-files';
import { fillIn } from './words';

/** So many are drawn at first, and so many more each time its foot is come to. */
const SOME = 120;

export function BoardPick({ onPick, onClose }: { onPick: (files: readonly OwnFile[]) => void; onClose: () => void }) {
  const words = useBoardText();
  const space = useSpaceText();
  const { files } = useWholeWall();
  const [typed, setTyped] = React.useState('');
  const [most, setMost] = React.useState(SOME);
  const [picked, setPicked] = React.useState<readonly string[]>([]);
  const last = React.useRef(-1);
  const box = React.useRef<HTMLDivElement>(null);
  const all = React.useMemo(() => files.filter((file) => isPicture(file) && !file.link?.missing).sort((a, b) => b.mtimeMs - a.mtimeMs), [files]);
  const sought = typed.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = sought.length ? all.filter((file) => { const said = [file.path, ...(file.tags ?? []), file.note ?? ''].join(' ').toLocaleLowerCase(); return sought.every((word) => said.includes(word)); }) : all;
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
      <div ref={box} className={css.pick} role="dialog" aria-modal="true" aria-label={words('pick')} tabIndex={-1} data-board-picker=""
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          event.stopPropagation();
          if (event.key === 'Escape') { event.preventDefault(); onClose(); }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey || (event.target as Element).matches('input'))) { event.preventDefault(); done(); }
          if (event.key === 'Tab') {
            const own = [...box.current!.querySelectorAll<HTMLElement>('input, button:not(:disabled)')];
            const end = event.shiftKey ? own[0] : own.at(-1);
            if (document.activeElement === end) { event.preventDefault(); (event.shiftKey ? own.at(-1) : own[0])?.focus(); }
          }
        }}>
        <header>
          <b>{words('pick')}</b>
          <input type="text" value={typed} placeholder={space('sift')} aria-label={space('sift')} spellCheck={false} onChange={(event) => { setTyped(event.target.value); setMost(SOME); last.current = -1; }} />
          <button type="button" aria-label={space('cancel')} onClick={onClose}><X size={16} strokeWidth={1.7} aria-hidden /></button>
        </header>
        <div className={css.tiles} onScroll={(event) => { const { scrollTop, clientHeight, scrollHeight } = event.currentTarget; if (most < shown.length && scrollTop + clientHeight * 2 > scrollHeight) setMost(most + SOME); }}><div>
          {shown.slice(0, most).map((file, i) => (
            <button key={file.path} type="button" aria-pressed={picked.includes(file.path)} aria-label={file.name} title={file.name} data-path={file.path} onClick={(event) => press(file, i, event.shiftKey)} onDoubleClick={() => onPick([file])}>
              <Small file={file} /><i><Check size={12} strokeWidth={2.6} aria-hidden /></i>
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
