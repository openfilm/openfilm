/**
 * Picking the moments an image or slides export takes (lib/export-moments), on the export window's stage as every
 * kind lays it out (FilmStrip): the film large at one moment in the export's frame; under it the quick picks, that
 * moment's time and "Add this frame"; the strip, each frame picked a pin on it; and the frames picked, in time order.
 *
 * A press or a drag on the strip only finds a moment; adding one is the button or Return. A pin pressed picks that
 * frame (Delete removes it), dragged moves it. ←/→ step a frame, Shift a second.
 */
import { Check, Plus, X } from 'lucide-react';
import React from 'react';

import { useT } from 'openfilm/studio/react';
import { ContextMenu, type ContextMenuEntry } from 'openfilm/studio/ui';
import { cleanMoments, everyCount, everyMoments, filmFrameUrl, momentAt, sameFrame, sceneMiddles } from '../../lib/export-moments';
import { filmFrameBox, formatFilmTime, formatTimecode, type FilmFrameBox, type FilmFrameFill, type FilmFrameId } from '@openfilm/film/page';
import { FilmStrip, StageColumn, StageStill, STILL_W, THUMB_W, useFilmFrames, useStill } from './FilmStrip';
import type { StripPreview } from '../../lib/export-strip-preview';

/** How wide every picture is drawn: the large one's width, the strip's and the list's shown smaller. */
/** The intervals "every few seconds" offers. */
const EVERY_SECONDS = [1, 2, 3, 5, 10, 15, 30, 60];

export interface MomentPickerProps {
  projectId: string;
  stripPreview?: StripPreview;
  revision?: string | null | undefined;
  totalMs: number;
  fps: number;
  stage: { w: number; h: number };
  frame: FilmFrameId;
  fill: FilmFrameFill;
  /** The picture clips, for "the middle of each scene" and for the strip's pull. */
  scenes: readonly { startMs: number; durMs: number }[];
  /** The markers on the film (ms). */
  markersMs: readonly number[];
  playheadMs?: number | undefined;
  value: readonly number[];
  onChange: (list: number[]) => void;
  max: number;
  /** A line under the list (what the pictures leave out). */
  note?: string | undefined;
}

export function MomentPicker(props: MomentPickerProps) {
  const { projectId, totalMs, fps, value, onChange, max } = props;
  const t = useT();
  const m = (key: string) => t(`plugin.cut.exportCenter.moments.${key}`);
  const box = React.useMemo(() => filmFrameBox(props.stage, props.frame, props.fill), [props.stage, props.frame, props.fill]);
  const playhead = props.playheadMs != null && props.playheadMs > 0 && props.playheadMs < totalMs ? momentAt(props.playheadMs, totalMs, fps) : null;
  const [cursor, setCursor] = React.useState(() => value[0] ?? playhead ?? momentAt(totalMs / 2, totalMs, fps));
  /** the frame picked that is selected (its pin lit), if it is still picked */
  const [selectedMs, setSelected] = React.useState<number | null>(null);
  const selected = selectedMs != null && value.some((ms) => sameFrame(ms, selectedMs, fps)) ? selectedMs : null;
  const picked = value.some((ms) => sameFrame(ms, cursor, fps));
  const full = value.length >= max;

  const [cells, setCells] = React.useState<readonly number[]>([]);
  const url = (ms: number) => filmFrameUrl(projectId, ms, STILL_W);
  const thumb = (ms: number) => filmFrameUrl(projectId, ms, THUMB_W);
  const still = { url: url(cursor), thumb: thumb(cursor) };
  const frames = useFilmFrames(projectId, still, [
    ...cells.map(thumb),
    ...value.map(thumb),
  ], props.revision);
  /* while the moment's picture is drawn, the last one stays (a strip frame only before there was one) */
  const stillSrc = useStill(frames, still, () => (cells.length
    ? frames.get(thumb(cells.reduce((a, b) => (Math.abs(b - cursor) < Math.abs(a - cursor) ? b : a))))
    : undefined));

  const set = (list: number[]) => {
    onChange(list);
    setSelected(null);
    if (list.length && !list.some((ms) => sameFrame(ms, cursor, fps))) setCursor(list[0]!);
  };
  /** Adding a frame picked already never removes it: it selects it. */
  const add = (ms: number) => {
    const at = momentAt(ms, totalMs, fps);
    if (value.some((v) => sameFrame(v, at, fps))) { setSelected(at); return; }
    if (full) return;
    onChange(cleanMoments([...value, at], totalMs, fps, max));
    setSelected(at);
  };
  const remove = (ms: number) => {
    onChange(value.filter((v) => !sameFrame(v, ms, fps)));
    if (selected != null && sameFrame(selected, ms, fps)) setSelected(null);
  };
  const move = (from: number, to: number) => {
    onChange(cleanMoments(value.map((v) => (sameFrame(v, from, fps) ? to : v)), totalMs, fps, max));
    setSelected(to);
    setCursor(to);
  };

  /* Return adds the moment shown, Delete removes the frame selected (or the moment shown, if it is picked) */
  const onKey = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing || (e.target as Element).closest('button,input,select,textarea,[contenteditable]')) return;
    if (e.key === 'Enter') add(cursor);
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selected != null) remove(selected);
      else if (picked) remove(cursor);
      else return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  /* "every few seconds": the intervals that give more than one frame and no more than the most */
  const [everyMenu, setEveryMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const everyRef = React.useRef<HTMLButtonElement | null>(null);
  const everyItems: ContextMenuEntry[] = EVERY_SECONDS
    .map((s) => ({ s, n: everyCount(s * 1000, totalMs) }))
    .filter(({ n }) => n > 1 && n <= max)
    .map(({ s, n }) => ({
      id: String(s),
      label: m('everyN').replace('{s}', String(s)).replace('{n}', String(n)),
      onSelect: () => set(everyMoments(s * 1000, totalMs, fps, max)),
    }));
  const markers = React.useMemo(() => cleanMoments(props.markersMs, totalMs, fps, max), [props.markersMs, totalMs, fps, max]);
  const snaps = React.useMemo(() => props.scenes.flatMap((s) => [s.startMs, s.startMs + s.durMs]), [props.scenes]);

  const chip = 'flex h-[26px] shrink-0 items-center rounded-full bg-[var(--bg-field)] px-3 text-[12px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-pressed)] hover:text-[var(--text)]';
  return (
    <div onKeyDown={onKey} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <StageColumn
        ratio={box.w / Math.max(1, box.h)}
        still={(size) => <StageStill box={box} size={size} src={stillSrc} label={formatFilmTime(cursor)} />}
        below={(
          <>
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="mr-1 shrink-0 text-[12px] text-[var(--text-faint)]">{m('quick')}</span>
              {playhead != null ? <button type="button" className={chip} onClick={() => set([playhead])}>{m('playhead')}</button> : null}
              <button type="button" className={chip} onClick={() => set(sceneMiddles(props.scenes, totalMs, fps, max))}>{m('scenes')}</button>
              {markers.length > 0 ? <button type="button" className={chip} onClick={() => set(markers)}>{m('markers')}</button> : null}
              {everyItems.length > 0 ? (
                <button ref={everyRef} type="button" className={chip} aria-haspopup="menu" aria-expanded={Boolean(everyMenu)}
                  onClick={(e) => {
                    if (everyMenu) { setEveryMenu(null); return; }
                    const r = e.currentTarget.getBoundingClientRect();
                    setEveryMenu({ x: r.left, y: r.bottom + 4, top: r.top - 4 });
                  }}>
                  {m('every')}
                </button>
              ) : null}
              <span className="ml-auto shrink-0 pl-3 text-[13px] tabular-nums text-[var(--text)]">{formatFilmTime(cursor)}</span>
              <button
                type="button"
                onClick={() => add(cursor)}
                disabled={picked || full}
                className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--bg-field)] pl-2.5 pr-3 text-[12.5px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--bg-pressed)] disabled:cursor-default disabled:opacity-50 disabled:hover:bg-[var(--bg-field)]"
              >
                {picked ? <Check size={13} /> : <Plus size={13} />}
                {m(picked ? 'added' : 'add')}
                {!picked && !full ? <kbd className="font-sans text-[11px] text-[var(--text-faint)]">↵</kbd> : null}
              </button>
            </div>
            <FilmStrip
              totalMs={totalMs}
              fps={fps}
              ratio={props.stage.w / Math.max(1, props.stage.h)}
              frameSrc={(ms) => frames.get(thumb(ms))}
              preview={props.stripPreview}
              onCells={setCells}
              playhead={cursor}
              onPlayhead={(ms) => { setCursor(ms); if (selected != null && !sameFrame(selected, ms, fps)) setSelected(null); }}
              marks={value}
              selectedMark={selected}
              onMark={setSelected}
              onMoveMark={move}
              snaps={snaps}
              label={m('strip')}
              labels={{ fit: t('plugin.cut.exportCenter.stripFit'), zoom: t('plugin.cut.exportCenter.stripZoom'), preview: t('plugin.cut.exportCenter.stripSourcePreview') }}
            />
            <Picked
              value={value}
              selected={selected}
              box={box}
              fps={fps}
              src={(ms) => frames.get(thumb(ms))}
              onPick={(ms) => { if (selected != null && sameFrame(ms, selected, fps)) setSelected(null); else { setSelected(ms); setCursor(ms); } }}
              onRemove={remove}
              onClear={() => set([])}
              heading={m('picked').replace('{n}', String(value.length))}
              limit={full ? m('limit').replace('{n}', String(max)) : null}
              empty={m('none')}
              note={props.note}
              t={m}
            />
          </>
        )}
      />
      {everyMenu ? (
        <ContextMenu x={everyMenu.x} y={everyMenu.y} flipTo={everyMenu.top} dense trigger={everyRef} items={everyItems} onClose={() => setEveryMenu(null)} />
      ) : null}
    </div>
  );
}

/** The frames picked, in time order, small, in one row: pressed to pick one (its pin lit), × to take it out. */
function Picked({ value, selected, box, fps, src, onPick, onRemove, onClear, heading, limit, empty, note, t }: {
  value: readonly number[];
  selected: number | null;
  box: FilmFrameBox;
  fps: number;
  src: (ms: number) => string | undefined;
  onPick: (ms: number) => void;
  onRemove: (ms: number) => void;
  onClear: () => void;
  heading: string;
  limit: string | null;
  empty: string;
  note: string | undefined;
  t: (key: string) => string;
}) {
  const h = 44;
  const w = Math.round((h * box.w) / Math.max(1, box.h));
  return (
    <div className="flex min-w-0 flex-col gap-2 pt-1">
      <div className="flex min-h-[18px] items-center gap-3">
        <span className="text-[12px] font-semibold text-[var(--text-muted)]">{heading}</span>
        {limit ? <span className="text-[12px] text-[var(--warn)]">{limit}</span> : null}
        {value.length ? (
          <button type="button" onClick={onClear} className="ml-auto rounded-[6px] px-1.5 py-0.5 text-[12px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {t('clear')}
          </button>
        ) : null}
      </div>
      {value.length ? (
        <div className="-mx-1 flex min-w-0 gap-2 overflow-x-auto overscroll-contain px-1 pb-1 pt-1">
          {value.map((ms, i) => {
            const on = selected != null && Math.abs(ms - selected) < 500 / fps;
            const pic = src(ms);
            return (
              <div key={ms} className="group relative shrink-0" style={{ width: w }}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={formatTimecode(ms, { fps })}
                  title={formatTimecode(ms, { fps })}
                  onClick={() => onPick(ms)}
                  className={`relative block overflow-hidden rounded-[5px] bg-black transition-shadow ${on ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-[var(--border)] hover:ring-[var(--text-faint)]'}`}
                  style={{ width: w, height: h }}
                >
                  {pic ? <img src={pic} alt="" draggable={false} className="h-full w-full object-cover" /> : null}
                  <span className="absolute bottom-1 left-1 min-w-[16px] rounded-[4px] bg-black/60 px-1 text-center text-[10px] font-medium leading-[14px] tabular-nums text-white">{i + 1}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(ms)}
                  aria-label={t('remove')}
                  title={t('remove')}
                  className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--dialog-main)] text-[var(--text-muted)] opacity-0 shadow-[0_1px_3px_rgba(0,0,0,0.3),0_0_0_0.5px_var(--border)] transition-opacity hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <X size={11} strokeWidth={2.4} />
                </button>
              </div>
            );
          })}
        </div>
      ) : <p className="text-[12px] leading-[1.5] text-[var(--text-faint)]">{empty}</p>}
      {note ? <p className="text-[11.5px] leading-[1.45] text-[var(--text-faint)]">{note}</p> : null}
    </div>
  );
}
