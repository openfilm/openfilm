import * as React from 'react';
import { ArrowLeft, AudioLines, ChevronLeft, ChevronRight, File, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { RightSidebarToggle } from '../library-page/RightSidebarToggle';
import { useT } from '@/i18n';
import { savedSources } from '@/lib/saved';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { FileStage } from '../viewer/AssetViewer';
import './FileReview.css';

export interface Review {
  list: readonly WorkspaceResource[];
  index: number;
  details?: boolean;
}

function Frame({ file }: { file: WorkspaceResource }) {
  const src = savedSources.poster?.(file) ?? (file.kind === 'image'
    ? savedSources.still?.(file) ?? savedSources.file(file)
    : savedSources.pagePoster?.(file));
  const [failed, setFailed] = React.useState(false);
  if (src && !failed) return <img alt="" draggable={false} src={src} decoding="async" onError={() => setFailed(true)} />;
  return file.kind === 'audio' ? <AudioLines size={16} /> : <File size={16} />;
}

/** Preview in the file browser, with the same order it had when opened.
 * Only the small group around the playhead needs thumbnails. */
export function FileReview({ review, details, onClose, onStep, onDetails }: {
  review: Review; details: boolean; onClose: () => void; onStep: (index: number) => void; onDetails: () => void;
}) {
  const t = useT();
  const { index, list } = review;
  const file = list[index]!;
  const panel = React.useRef<HTMLElement>(null);
  const room = React.useRef<HTMLDivElement>(null);
  const [full, setFull] = React.useState(false);
  const [bounds, setBounds] = React.useState({ width: 0, height: 0 });
  const [original, setOriginal] = React.useState<{ width: number; height: number } | null>(null);
  const [scale, setScale] = React.useState<number | null>(null);
  const [failed, setFailed] = React.useState(false);
  const image = file.kind === 'image' && !failed;
  const fit = original && bounds.width && bounds.height ? Math.min(bounds.width / original.width, bounds.height / original.height) : 1;
  const zoom = scale ?? fit;
  const first = Math.max(0, Math.min(list.length - 9, index - 4));
  const step = (by: number) => onStep((index + list.length + by) % list.length);

  React.useLayoutEffect(() => {
    const viewport = room.current!;
    const measure = () => setBounds({ width: viewport.clientWidth, height: viewport.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    measure();
    const changed = () => setFull(document.fullscreenElement === panel.current);
    document.addEventListener('fullscreenchange', changed);
    return () => { observer.disconnect(); document.removeEventListener('fullscreenchange', changed); };
  }, []);
  React.useLayoutEffect(() => {
    // Zoom controls and the previous media element disappear when stepping.
    // Move focus first, so arrow keys and Escape still belong to the preview.
    panel.current?.focus({ preventScroll: true });
    setOriginal(null); setScale(null); setFailed(false);
  }, [file.path]);
  React.useLayoutEffect(() => {
    const node = room.current!;
    node.scrollLeft = (node.scrollWidth - node.clientWidth) / 2;
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
  }, [zoom, original, bounds]);

  const drag = React.useRef<{ x: number; y: number } | null>(null);
  // Closing the inspector can remove the currently focused control.
  React.useLayoutEffect(() => {
    if (document.activeElement === document.body) panel.current?.focus({ preventScroll: true });
  }, [details, full, bounds]);

  const label = (key: string) => ({ title: t(key), 'aria-label': t(key) });
  return <section className="file-review" ref={panel} data-asset-viewer={file.path} data-asset-preview={file.path}
    aria-label={file.name} tabIndex={-1}
    onKeyDown={e => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
      if (e.key === 'Escape') {
        if (full) void document.exitFullscreen();
        else onClose();
      } else if ((e.target as HTMLElement).closest('video, audio, input')) return;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') step(e.key === 'ArrowLeft' ? -1 : 1);
      else if (e.key === ' ' && !(e.target as HTMLElement).closest('button')) {
        if (!e.repeat) onClose();
      }
      else return;
      e.preventDefault(); e.stopPropagation();
    }}>
    <header data-viewer-bar="">
      <button type="button" {...label('assetDrawer.closePreview')} onClick={onClose}><ArrowLeft /></button>
      <strong title={file.name} aria-live="polite">{file.name}</strong>
      {image && original && <div className="review-scale">
        <button type="button" disabled={zoom <= fit / 2} {...label('articleEditor.cropSmaller')} onClick={() => setScale(Math.max(fit / 2, zoom / 1.25))}><Minus /></button>
        <button type="button" className="review-percent" {...label('articleEditor.cropReset')} onClick={() => setScale(null)}>{Math.round(zoom * 100)}%</button>
        <button type="button" disabled={zoom >= fit * 8} {...label('articleEditor.cropLarger')} onClick={() => setScale(Math.min(fit * 8, zoom * 1.25))}><Plus /></button>
      </div>}
      <div className="review-paging">
        {list.length > 1 && <>
          <button type="button" {...label('assetDrawer.previous')} onClick={() => step(-1)}><ChevronLeft /></button>
          <span>{index + 1} / {list.length}</span>
          <button type="button" {...label('assetDrawer.next')} onClick={() => step(1)}><ChevronRight /></button>
        </>}
        {document.fullscreenEnabled && <button type="button" {...label(full ? 'film.exitFullscreen' : 'film.fullscreen')}
          onClick={() => full ? void document.exitFullscreen() : void panel.current?.requestFullscreen().catch(() => {})}>{full ? <Minimize2 /> : <Maximize2 />}</button>}
        {!full && !details && <RightSidebarToggle open={false} onClick={onDetails} />}
      </div>
    </header>
    <div className="review-room" ref={room} tabIndex={-1} data-viewer-room="" data-pan={image && zoom > fit || undefined}
      onPointerDown={e => {
        if (image) panel.current?.focus({ preventScroll: true });
        if (e.button !== 0 || !image || zoom <= fit) return;
        const node = e.currentTarget;
        drag.current = { x: node.scrollLeft + e.clientX, y: node.scrollTop + e.clientY };
        node.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onDoubleClick={() => { if (image) setScale(zoom > fit ? null : fit * 2); }}>
      {image ? <img key={file.path} alt={file.name} draggable={false}
        src={savedSources.still?.(file) ?? savedSources.file(file)}
        style={original ? { width: original.width * zoom, height: original.height * zoom } : { maxWidth: '100%', maxHeight: '100%' }}
        onLoad={e => setOriginal({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
        onError={() => setFailed(true)} /> : <FileStage key={file.path} file={file} sources={savedSources} />}
    </div>
    {list.length > 1 && <div className="review-frames">
      {list.slice(first, first + 9).map((entry, i) => <button type="button" key={entry.path} title={entry.name} aria-label={entry.name}
        aria-current={i + first === index ? 'true' : undefined} onClick={() => onStep(i + first)}>
        <Frame file={entry} />
      </button>)}
    </div>}
  </section>;
}
