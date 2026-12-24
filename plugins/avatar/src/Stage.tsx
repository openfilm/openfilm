import * as React from 'react';
import { Camera, Clapperboard, FolderOpen, ImagePlus, Images, LoaderCircle, Maximize2, Minimize2, Minus, Plus, Upload } from 'lucide-react';
import { addTo, formatClipDuration, project, readResourceDragData, type MediaSources, type ProjectFile, type ProjectState } from 'openfilm/studio';
import { usePluginsOn, useT, useVideoPlayback } from 'openfilm/studio/react';
import { portraitUrl } from './lib/portraits';
import type { Presenter } from './lib/presenters';

const photoType = /\.(jpe?g|png|webp)$/i;
export const isPhoto = (f: ProjectFile) => f.kind === 'image' && photoType.test(f.path);

/** Zoom the preview only. Pan inside the actual photograph, excluding its letterboxing. */
function Portrait({ src, alt, scale, toggle, onSize }: {
  src: string; alt: string; scale: number; toggle: () => void; onSize: (size: string) => void;
}) {
  const ref = React.useRef<HTMLImageElement>(null);
  const pan = React.useRef({ x: 0, y: 0 });
  const start = React.useRef<{ x: number; y: number } | undefined>(undefined);
  const place = React.useCallback((x: number, y: number) => {
    const img = ref.current;
    if (!img?.naturalWidth) return;
    const ratio = scale * Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
    const clamp = (value: number, overflow: number) => {
      const edge = Math.max(0, overflow / 2);
      return Math.min(edge, Math.max(-edge, value));
    };
    pan.current = { x: clamp(x, img.naturalWidth * ratio - img.clientWidth),
      y: clamp(y, img.naturalHeight * ratio - img.clientHeight) };
    img.style.transform = `translate(${pan.current.x}px, ${pan.current.y}px) scale(${scale})`;
  }, [scale]);
  React.useLayoutEffect(() => {
    const img = ref.current!;
    const center = () => place(0, (scale - 1) * img.clientHeight * .14);
    center();
    const resize = new ResizeObserver(center);
    resize.observe(img);
    return () => resize.disconnect();
  }, [place, scale]);
  return <img ref={ref} src={src} alt={alt} draggable={false} onDoubleClick={toggle} data-zoomed={scale > 1}
    onLoad={({ currentTarget: img }) => {
      onSize(img.naturalWidth + ' × ' + img.naturalHeight);
      place(0, (scale - 1) * img.clientHeight * .14);
    }}
    onPointerDown={e => {
      if (scale === 1 || e.button !== 0) return;
      start.current = { x: e.clientX - pan.current.x, y: e.clientY - pan.current.y };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => { if (start.current) place(e.clientX - start.current.x, e.clientY - start.current.y); }}
    onLostPointerCapture={() => { start.current = undefined; }} />;
}

function Player({ file, sources }: { file: ProjectFile; sources: MediaSources }) {
  const t = useT();
  const playback = useVideoPlayback(file, sources);
  return playback.preparing || playback.failed ? <span role="status">{playback.message(t, 'plugin.avatar.playback')}</span>
    : <video key={file.path} data-avatar-player="" controls playsInline preload="metadata" src={playback.src} onError={playback.onError} />;
}

interface StageProps {
  state: ProjectState;
  presenter?: Presenter;
  photo?: ProjectFile;
  video?: ProjectFile;
  disabled: boolean;
  message: string;
  focused: boolean;
  onFocusMode: () => void;
  onPhoto: (path: string) => void;
  onImport: (file: File) => void;
  onInvalid: () => void;
}

export function Stage({ state, presenter, photo, video, disabled, message, focused, onFocusMode, onPhoto, onImport, onInvalid }: StageProps) {
  const t = useT();
  const w = (key: string) => t('plugin.avatar.' + key);
  const input = React.useRef<HTMLInputElement>(null);
  const [drag, setDrag] = React.useState(false);
  const [zoom, setZoom] = React.useState(1.5);
  React.useEffect(() => { if (!focused) setZoom(1.5); }, [focused]);
  const [expanded, setExpanded] = React.useState(false);
  const [dimensions, setDimensions] = React.useState<{ url: string; size: string }>();
  const [original, setOriginal] = React.useState<string>();
  const cutOn = usePluginsOn(state.id).includes('cut');
  const photos = React.useMemo(() => state.files.filter(isPhoto), [state.files]);
  const showing = video && original !== video.path ? video : undefined;
  const label = presenter ? w(presenter.id) : w('photo');
  const image = presenter ? portraitUrl(presenter.id) : photo && state.sources.file(photo);
  const choose = (path: string) => { setOriginal(video?.path); onPhoto(path); };
  const browse = () => input.current?.click();
  const take = (file: File) => photoType.test(file.name) && file.size ? onImport(file) : onInvalid();

  return (
    <section className="av-stage">
      <input type="file" hidden data-avatar-photo="" ref={input} disabled={disabled} accept=".jpg,.jpeg,.png,.webp" onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) take(file);
        e.target.value = '';
      }} />
      <header className="av-bar">
        {video ? <div className="av-tabs">
          <button aria-pressed={!showing} onClick={() => setOriginal(video.path)}>{label}</button>
          <button aria-pressed={Boolean(showing)} onClick={() => setOriginal(undefined)}>{w('video')}</button>
        </div> : <h2><Camera />{label}{presenter && <small>{w(presenter.id + 'Role')}</small>}</h2>}
        {showing ? <button className="av-button av-primary" data-avatar-send="" disabled={!cutOn || disabled}
          onClick={e => {
            if (e.detail < 2) addTo('cut', [showing.path], { show: true });
          }}><Clapperboard />{w('send')}</button>
          : <div className="av-tools">
            {photos.length > 0 && <button className="av-icon" disabled={disabled} aria-expanded={expanded}
              title={w('projectPhotos')} aria-label={w('projectPhotos')} onClick={() => setExpanded(!expanded)}><Images /></button>}
            <button className="av-button" disabled={disabled} onClick={browse}><ImagePlus />{w(photo ? 'change' : 'choosePhoto')}</button>
          </div>}
      </header>
      <div className="av-screen" data-drag={drag} onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) { e.dataTransfer.dropEffect = 'copy'; setDrag(true); }
      }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false); }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDrag(false);
        if (disabled) return;
        const file = e.dataTransfer.files[0];
        if (file) { take(file); return; }
        const item = readResourceDragData(e.dataTransfer);
        const found = photos.find((p) => p.path === item?.path);
        if (found) choose(found.path);
        else onInvalid();
      }}>
        {showing ? <Player file={showing} sources={state.sources} /> : image ?
          <Portrait key={image} src={image} alt={photo?.name ?? label} scale={focused ? zoom : 1} toggle={onFocusMode}
            onSize={size => setDimensions({ url: image, size })} />
          : <button className="av-drop" type="button" disabled={disabled} onClick={browse}>
            <span className="av-portrait"><ImagePlus size={34} strokeWidth={1.5} /></span>
            <strong>{w('drop')}</strong><span>{w('tip')}</span>
            <span className="av-button av-import"><Upload />{w('import')}</span>
            <small>JPG · PNG · WebP</small>
          </button>}
        {drag && <div className="av-drag"><ImagePlus size={30} />{w('drop')}<small>{w('tip')}</small></div>}
        {message && <div role="status" className="av-overlay"><LoaderCircle className="av-spin" size={17} />{message}</div>}
      </div>
      <div className="av-info">
        {showing ? <>
          <span>{cutOn ? showing.name : w('enableCut')}</span>
          {showing.durationMs ? <time>{formatClipDuration(showing.durationMs)}</time> : null}
          <button className="av-icon" title={w('reveal')} aria-label={w('reveal')}
            onClick={() => project(state.id).showFile(showing.path)}><FolderOpen /></button>
        </> : <><span>{photo ? photo.name : w('drop')}</span>{dimensions && dimensions.url === image && <small>{dimensions.size}</small>}</>}
        {focused && image && !showing && <div className="av-tools av-zoom">
          <button className="av-icon" aria-label={w('zoomOut')} disabled={zoom <= 1} onClick={() => setZoom(zoom - .25)}><Minus /></button>
          <button className="av-scale" aria-label={w('fit')} title={w('fit')} onClick={() => setZoom(1)}>{zoom * 100}%</button>
          <button className="av-icon" aria-label={w('zoomIn')} disabled={zoom >= 3} onClick={() => setZoom(zoom + .25)}><Plus /></button>
        </div>}
        <button className="av-icon" data-avatar-focus="" aria-pressed={focused} onClick={onFocusMode}
          title={w(focused ? 'exitFocus' : 'focus')} aria-label={w(focused ? 'exitFocus' : 'focus')}>
          {focused ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      {!showing && expanded && photos.length > 0 && <div className="av-strip">
        <h3>{w('projectPhotos')} <span>{photos.length}</span></h3>
        <div className="av-thumbs">
          <button onClick={browse} disabled={disabled} title={w('import')} aria-label={w('import')}><ImagePlus size={20} /></button>
          {photos.map((f) => <button key={f.path} disabled={disabled} title={f.name} aria-pressed={f.path === photo?.path} onClick={() => choose(f.path)}>
            <img loading="lazy" src={state.sources.poster?.(f) ?? state.sources.file(f)} alt={f.name} />
          </button>)}
        </div>
      </div>}
    </section>
  );
}
