/**
 * A film's chapters as it is published (library/FilmPublishPage), in a row of its More (chapters are not needed to
 * publish, River, 2026-12-06: chapters are optional, under More): how many and where they come from,
 * the film's length drawn in its chapters as the player's bar will draw them, 编辑 opening them in a window of their
 * own (ChaptersDialog): the film large with the chapters along a bar under it, each line between two dragged to
 * move where the next one starts, one added where it plays; beside it the chapters, each its first frame, its time
 * (a click plays from there), its name to write, × taking it out, its stretch going to the one before (River,
 * 2026-12-06: the chapters' design felt too rough). What is done in it is kept as it is done.
 */
import * as React from 'react';
import { Plus, RotateCcw, X } from 'lucide-react';
import { useT } from '@/i18n';
import { timeOf, type FilmChapter } from '@/lib/film-pages';
import type { FilmCaptionTrack } from '@/lib/film-captions';
import { FilmPlayer, type FilmPlayerHandle } from './FilmPlayer';
import { PublishDialog } from './PublishDialog';
import styles from './FilmPublishParts.module.css';

/** The least a chapter lasts, in seconds. */
const LEAST = 1;

/** The film's length in its chapters, each its share of the bar, a hair between them; `at` lights the one playing. */
export function ChapterBar({ chapters, duration, at, onPick }: { chapters: readonly FilmChapter[]; duration: number; at?: number | null; onPick?: (from: number) => void }) {
  if (!chapters.length || !duration) return <span className={styles.bar} data-empty="" aria-hidden><i style={{ flex: 1 }} /></span>;
  return (
    <span className={styles.bar} aria-hidden={!onPick || undefined}>
      {chapters.map((c, i) => {
        const on = at != null && at >= c.from && at < c.to;
        return onPick
          ? <button key={`${c.from}-${i}`} type="button" tabIndex={-1} style={{ flex: Math.max(0.001, c.to - c.from) }} data-on={on || undefined} onClick={() => onPick(c.from)} title={`${timeOf(c.from)} ${c.title}`} />
          : <i key={`${c.from}-${i}`} style={{ flex: Math.max(0.001, c.to - c.from) }} data-on={on || undefined} />;
      })}
    </span>
  );
}

/**
 * In the row named 章节: how many, 编辑 (or 添加 with none), the bar and the first few. Set with or without its render
 * (River, 2026-12-06: "章节怎么无法编辑"): without one, at times picked on the bar; `canEdit` false only while its
 * length is not known.
 */
export function ChaptersLine({ chapters, duration, edited, canEdit, onEdit }: {
  chapters: readonly FilmChapter[]; duration: number | null; edited: boolean; canEdit: boolean; onEdit: () => void;
}) {
  const t = useT();
  return (
    <div className={styles.chaptersLine} data-film-chapters="">
      <div className={styles.lineHead}>
        <b>{chapters.length ? t(edited ? 'filmPublish.chaptersMine' : 'filmPublish.chaptersCount').replace('{n}', String(chapters.length)) : t('filmPublish.chaptersZero')}</b>
        <button type="button" className={styles.lineEdit} onClick={onEdit} disabled={!canEdit} data-film-chapters-edit="">{t(chapters.length ? 'filmPublish.chaptersEdit' : 'filmPublish.chaptersAddFirst')}</button>
      </div>
      {chapters.length ? (
        <>
          <ChapterBar chapters={chapters} duration={duration ?? chapters[chapters.length - 1]!.to} />
          <ol className={styles.lineList}>
            {chapters.slice(0, 4).map((c, i) => <li key={`${c.from}-${i}`}><time>{timeOf(c.from)}</time><span>{c.title}</span></li>)}
            {chapters.length > 4 ? <li className={styles.lineMore}>{t('filmPublish.chaptersMore').replace('{n}', String(chapters.length - 4))}</li> : null}
          </ol>
        </>
      ) : <p className={styles.lineNote}>{t('filmPublish.chaptersWhy')}</p>}
    </div>
  );
}

/** Its chapters in a window of their own: the film and its bar at the left, the list at the right. */
export function ChaptersDialog({ chapters, timeline, duration, src, poster, captions, frame, onChange, onClose }: {
  chapters: FilmChapter[];
  /** as its timeline gives them: what 恢复 brings back */
  timeline: readonly FilmChapter[];
  duration: number | null;
  src: string | null; poster: string;
  captions?: readonly FilmCaptionTrack[] | undefined;
  /** a frame of its render, so wide; null with no render */
  frame: ((seconds: number, width: number) => string) | null;
  /** with none left, [] */
  onChange: (next: FilmChapter[] | null) => void;
  onClose: () => void;
}) {
  const t = useT();
  const player = React.useRef<FilmPlayerHandle>(null);
  const end = duration ?? chapters[chapters.length - 1]?.to ?? 0;
  /* where it plays, read a few times a second; with no render, where the bar was pressed (nothing plays) */
  const [now, setNow] = React.useState(0);
  React.useEffect(() => {
    if (!src) return undefined;
    const id = window.setInterval(() => setNow(player.current?.time() ?? 0), 200);
    return () => window.clearInterval(id);
  }, [src]);
  const seek = (s: number) => { if (src) player.current?.seek(s, false); setNow(s); };
  const playing = chapters.findIndex((c) => now >= c.from && now < c.to);
  const edited = JSON.stringify(chapters) !== JSON.stringify(timeline);

  const rename = (i: number, title: string) => onChange(chapters.map((c, j) => (j === i ? { ...c, title } : c)));
  const remove = (i: number) => {
    const next = chapters.map((c) => ({ ...c }));
    if (i === 0 && next[1]) next[1].from = 0;
    else if (next[i - 1]) next[i - 1]!.to = next[i]!.to;
    next.splice(i, 1);
    onChange(next.length > 1 ? next : []);
  };
  const when = Math.round(now * 10) / 10;
  const inside = chapters.findIndex((c) => when >= c.from && when < c.to);
  const canAdd = end > 0 && when >= LEAST && when <= end - LEAST
    && (!chapters.length || (inside >= 0 && when - chapters[inside]!.from >= LEAST && chapters[inside]!.to - when >= LEAST));
  const add = () => {
    if (!canAdd) return;
    if (!chapters.length) { onChange([{ title: t('filmPublish.chapterFirst'), from: 0, to: when }, { title: t('filmPublish.chapterNew'), from: when, to: end }]); return; }
    const c = chapters[inside]!;
    onChange([...chapters.slice(0, inside), { ...c, to: when }, { title: t('filmPublish.chapterNew'), from: when, to: c.to }, ...chapters.slice(inside + 1)]);
  };

  /* a line between two chapters dragged along the bar: where the later one starts, a second at least from each end */
  const track = React.useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = React.useState<number | null>(null);
  const drag = (i: number) => (e: React.PointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(i);
    const lo = chapters[i - 1]!.from + LEAST, hi = chapters[i]!.to - LEAST;
    const move = (x: number) => {
      const r = track.current?.getBoundingClientRect();
      if (!r || !r.width || hi <= lo) return;
      const s = Math.round(Math.min(hi, Math.max(lo, ((x - r.left) / r.width) * end)) * 10) / 10;
      onChange(chapters.map((c, j) => (j === i - 1 ? { ...c, to: s } : j === i ? { ...c, from: s } : c)));
      seek(s);
    };
    const target = e.currentTarget;
    const onMove = (ev: PointerEvent) => move(ev.clientX);
    const onUp = () => { setDragging(null); target.removeEventListener('pointermove', onMove); target.removeEventListener('pointerup', onUp); target.removeEventListener('pointercancel', onUp); };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };
  const pct = (s: number) => `${(s / (end || 1)) * 100}%`;
  /* the bar pressed or dragged along (not on a line between two): the time there, to the tenth of a second, as a
     player's bar seeks; how a time is picked with no render */
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !end || (e.target as Element).closest('[role="separator"]')) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const at = (x: number) => Math.round(Math.min(end, Math.max(0, ((x - box.left) / box.width) * end)) * 10) / 10;
    e.preventDefault();
    seek(at(e.clientX));
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => seek(at(ev.clientX));
    const onUp = () => { target.removeEventListener('pointermove', onMove); target.removeEventListener('pointerup', onUp); target.removeEventListener('pointercancel', onUp); };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <PublishDialog title={t('filmPublish.chaptersTitle')} note={t('filmPublish.chaptersNote')} size="lg" onClose={onClose} data={{ 'data-film-chapters-dialog': '' }}
      foot={(
        <>
          {edited && timeline.length ? (
            <button type="button" className={styles.quiet} onClick={() => onChange(null)} data-film-chapters-reset=""><RotateCcw size={14} aria-hidden />{t('filmPublish.chaptersReset')}</button>
          ) : <span className={styles.footNote}>{t('filmPublish.chaptersKept')}</span>}
          <span className={styles.footSpace} />
          <button type="button" className={styles.primary} onClick={onClose} data-film-chapters-done="">{t('filmPublish.readmeDone')}</button>
        </>
      )}>
      <div className={styles.chaptersEdit}>
        <div className={styles.chaptersFilm}>
          <div className={styles.chaptersPlayer}>
            <FilmPlayer ref={player} src={src} poster={poster} duration={duration} chapters={chapters} label={t('filmPublish.chaptersTitle')} still captions={captions} />
          </div>
          {/* the chapters along the film, each line between two dragged to move it */}
          <div ref={track} className={styles.track} data-dragging={dragging !== null || undefined} onPointerDown={scrub} data-film-chapters-track="">
            <ChapterBar chapters={chapters} duration={end} at={now} />
            {chapters.slice(1).map((c, k) => (
              <span key={k} className={styles.trackLine} style={{ left: pct(c.from) }} role="separator" aria-label={timeOf(c.from)}
                onPointerDown={drag(k + 1)} data-on={dragging === k + 1 || undefined}><i /></span>
            ))}
            {end ? <span className={styles.trackHead} style={{ left: pct(Math.min(now, end)) }} aria-hidden /> : null}
          </div>
          <div className={styles.trackFoot}>
            <span className={styles.trackTime}>{timeOf(now)} / {timeOf(end)}</span>
            <button type="button" className={styles.addHere} onClick={add} disabled={!canAdd} data-film-chapter-add="">
              <Plus size={15} aria-hidden />{t('filmPublish.chapterAdd').replace('{time}', timeOf(when))}
            </button>
          </div>
          <p className={styles.trackHint}>{src ? t('filmPublish.chaptersDragHint') : t('filmPublish.chaptersNoRender')}</p>
        </div>

        <div className={styles.chaptersList}>
          {chapters.length ? (
            <ol>
              {chapters.map((c, i) => (
                <li key={i} data-on={i === playing || undefined}>
                  <button type="button" className={styles.chapterFrame} onClick={() => seek(c.from)} aria-label={timeOf(c.from)} tabIndex={-1}>
                    {frame ? <img src={frame(Math.min(c.from + 0.1, Math.max(0, end - 0.05)), 240)} alt="" loading="lazy" /> : <img src={poster} alt="" />}
                  </button>
                  <span className={styles.chapterWords}>
                    <button type="button" className={styles.chapterTime} onClick={() => seek(c.from)}>{timeOf(c.from)}<em>– {timeOf(c.to)}</em></button>
                    <input value={c.title} maxLength={80} placeholder={t('filmPublish.chapterNew')} aria-label={t('filmPublish.chapterName').replace('{time}', timeOf(c.from))}
                      onChange={(e) => rename(i, e.target.value)} onFocus={() => seek(c.from)} />
                  </span>
                  <button type="button" className={styles.chapterRemove} onClick={() => remove(i)} aria-label={t('filmPublish.chapterRemove')} title={t('filmPublish.chapterRemove')}><X size={15} aria-hidden /></button>
                </li>
              ))}
            </ol>
          ) : (
            <div className={styles.chaptersEmpty}>
              <b>{t('filmPublish.chaptersEmptyTitle')}</b>
              <span>{t('filmPublish.chaptersEmptyText')}</span>
            </div>
          )}
        </div>
      </div>
    </PublishDialog>
  );
}
