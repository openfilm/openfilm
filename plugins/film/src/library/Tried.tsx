/**
 * What is said and done over the picture while something of the Library is tried on the film in it (use-film-hand): its
 * name, the film without it for as long as that is held, a sticker or a line of words moved and sized where it will be,
 * and a template's example played in the film's place. Carried over from the Library in the hand, it is seen on the
 * picture while it is held there, and goes in where it is let go of. The thing itself is in the film the picture plays,
 * not here.
 */
import * as React from 'react';
import { AudioLines, Eye, EyeOff, Loader2, Play, Plus } from 'lucide-react';
import { hideDragPicture, prepareTemplatePreview, previewUrl, project, savedSources, templatePreviewUrl, type HandCarried, type HandThing, type LibraryItem } from 'openfilm/studio';
import { useAssetPlaybackKey, useT } from 'openfilm/studio/react';
import { kindOfHand } from '../lib/film-hand.ts';
import type { StageBox, Trying } from '../lib/film-trying.ts';
import type { PreviewHandle } from '../player/Preview.tsx';
import type { FilmHandHere } from './use-film-hand.ts';

/* over the picture on dark glass in either theme: its marks are the main colour as it is in the dark */
const TAG = 'pointer-events-auto flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-black/60 px-2.5 text-[12px] font-medium text-white backdrop-blur-md';
/** Least and most a sticker is sized to, of the picture's width. */
const SMALLEST = 0.03, LARGEST = 1.6;

export function Tried({ here, preview, stage }: {
  here: FilmHandHere;
  preview: React.RefObject<PreviewHandle | null>;
  /** the picture's size, in the film's own pixels */
  stage: { w: number; h: number };
}) {
  const t = useT();
  const { trying, bare } = here;
  const { thing, kind, where, held, getting, shown } = trying;
  if (here.carried) return <LetGoHere here={here} carried={here.carried} preview={preview} stage={stage} />;
  if (!thing || where?.on === 'none') return null;
  const heard = kind === 'sound' || kind === 'recording' || kind === 'music';
  /* a file looked at in the editor's own viewer is named there */
  if (kind === 'picture' && !shown && !getting && !bare) return null;
  const said = getting ? 'getting' : held ? 'isOriginal' : kind === 'music' ? 'scoring' : heard ? 'hearing' : 'seeing';
  const placed = shown && !held && (kind === 'sticker' || kind === 'text') ? shown.film.tracks.flatMap((track) => track.clips).find((c) => c.id === shown.ids[0]) : undefined;
  const box = placed?.box;
  return (
    <div className="pointer-events-none absolute inset-0 z-[6]" data-film-tried={kind ?? ''} data-held={held || undefined} data-getting={getting || undefined}>
      {bare?.of === 'file' ? <Alone key={bare.path} file={bare} projectId={here.hand.projectId} /> : null}
      {kind === 'template' ? thing.of === 'item' ? <Example key={thing.item.id} item={thing.item} />
        : thing.still ? <img alt="" src={thing.still} className="absolute inset-0 h-full w-full bg-black object-contain" /> : null : null}
      {placed && box?.w && box.h ? <Held key={placed.id} clip={placed.id} box={{ x: box.x ?? 0, y: box.y ?? 0, w: box.w, h: box.h }} stage={stage} preview={preview} trying={trying} sized={kind === 'sticker'} /> : null}
      <div className="absolute inset-x-3 top-3 flex items-center gap-2" data-capture-hide="">
        <span className={TAG} data-film-tried-tag="" role="status">
          {getting ? <Loader2 size={14} className="shrink-0 animate-spin text-[#00bec8] motion-reduce:animate-none" aria-hidden />
            : held ? <EyeOff size={14} className="shrink-0 text-white/70" aria-hidden />
              : heard ? <AudioLines size={14} className="shrink-0 text-[#00bec8]" aria-hidden /> : <Eye size={14} className="shrink-0 text-[#00bec8]" aria-hidden />}
          <span className="truncate">{t(`plugin.film.hand.${said}`).replace('{name}', () => thing.name)}</span>
        </span>
        {shown && kind !== 'music' && kind !== 'transition' && kind !== 'picture' ? <Original trying={trying} label={t('plugin.film.hand.original')} /> : null}
      </div>
    </div>
  );
}

/** The picture while something is carried over from the Library: over it, it is seen as it would be there; let go of, it goes in. */
function LetGoHere({ here, carried, preview, stage }: {
  here: FilmHandHere; carried: HandCarried; preview: React.RefObject<PreviewHandle | null>; stage: { w: number; h: number };
}) {
  const t = useT();
  const { trying } = here;
  const { thing } = carried;
  const [over, setOver] = React.useState(false);
  const at = React.useRef<{ x: number; y: number } | null>(null);
  const kind = thing && kindOfHand(thing);
  /* a sticker, a line of words: it lies where the pointer holds it, and is its own picture there */
  const lies = kind === 'sticker' || kind === 'text';
  const clip = over && lies ? trying.shown?.film.tracks.flatMap((track) => track.clips).find((c) => c.id === trying.shown!.ids[0]) : undefined;
  const { w, h } = clip?.box ?? {};
  const place = () => {
    const middle = at.current;
    if (!middle || !clip || !w || !h) return;
    const box = { x: Math.round(middle.x - w / 2), y: Math.round(middle.y - h / 2), w, h };
    void preview.current?.stage?.('place', { clip: clip.id, box, ...(clip.size ? { size: { w, h } } : {}) });
  };
  /* as it comes, where the pointer is by then */
  React.useEffect(place, [clip?.id, w, h]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { hideDragPicture(Boolean(clip)); return () => hideDragPicture(false); }, [Boolean(clip)]); // eslint-disable-line react-hooks/exhaustive-deps

  const leave = () => {
    if (!at.current) return;
    at.current = null;
    setOver(false);
    if (thing) { trying.aim(thing, null); trying.letGo(); }
  };
  /* carried away without having been let go of here */
  const gone = React.useRef(leave);
  gone.current = leave;
  React.useEffect(() => () => gone.current(), []);

  const move = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const r = e.currentTarget.getBoundingClientRect();
    const first = !at.current;
    at.current = { x: ((e.clientX - r.left) / (r.width || 1)) * stage.w, y: ((e.clientY - r.top) / (r.height || 1)) * stage.h };
    if (thing && lies) trying.aim(thing, at.current);
    if (!first) { place(); return; }
    setOver(true);
    if (thing) trying.tryOut(thing, true);
  };
  const { getting, where } = trying;
  const none = Boolean(thing) && where?.on === 'none';
  const said = !over ? null : getting && thing ? t('plugin.film.hand.getting').replace('{name}', () => thing.name) : carried.say(thing ? where : null);
  return (
    <div className="pointer-events-auto absolute inset-0 z-[7]" data-film-drop={over ? 'over' : ''}
      onDragEnter={move} onDragOver={move} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) leave(); }}
      onDrop={(e) => { e.preventDefault(); move(e); at.current = null; carried.put(); }}>
      {over && !none ? <span className="pointer-events-none absolute inset-0 rounded-[8px] shadow-[inset_0_0_0_2px_#00bec8]" /> : null}
      {said && !clip ? <span className="pointer-events-none absolute inset-x-3 top-3 flex justify-center">
        <span className={TAG} role="status">
          {getting ? <Loader2 size={14} className="shrink-0 animate-spin text-[#00bec8] motion-reduce:animate-none" aria-hidden /> : none ? null : <Plus size={14} className="shrink-0 text-[#00bec8]" aria-hidden />}
          <span className="truncate">{said}</span>
        </span>
      </span> : null}
    </div>
  );
}

/** The film without what is tried, for as long as this is held. */
function Original({ trying, label }: { trying: Trying; label: string }) {
  const go = () => trying.hold(false);
  /* let go anywhere, or gone while it is held: the thing is back */
  React.useEffect(() => {
    window.addEventListener('pointerup', go);
    window.addEventListener('pointercancel', go);
    window.addEventListener('blur', go);
    return () => { window.removeEventListener('pointerup', go); window.removeEventListener('pointercancel', go); window.removeEventListener('blur', go); };
  }, [trying]);
  const key = (e: React.KeyboardEvent) => e.key === ' ' || e.key === 'Enter';
  return (
    <button type="button" className={`${TAG} shrink-0 cursor-pointer select-none hover:bg-black/75`} data-film-tried-original=""
      onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); trying.hold(true); }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (key(e)) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) trying.hold(true); } }}
      onKeyUp={(e) => { if (key(e)) { e.preventDefault(); e.stopPropagation(); go(); } }}
      onBlur={go}>{label}</button>
  );
}

/** The place of what is tried, moved by dragging it and sized by its corner: it goes in there. */
function Held({ clip, box, stage, preview, trying, sized }: {
  clip: string; box: StageBox; stage: { w: number; h: number }; preview: React.RefObject<PreviewHandle | null>; trying: Trying; sized: boolean;
}) {
  const t = useT();
  const [now, setNow] = React.useState<StageBox | null>(null);
  const root = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ x: number; y: number; k: number; by: 'move' | 'size'; box: StageBox } | null>(null);
  const shown = now ?? box;
  const begin = (by: 'move' | 'size') => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, k: stage.w / (root.current?.parentElement?.getBoundingClientRect().width || stage.w), by, box: shown };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) * d.k, dy = (e.clientY - d.y) * d.k;
    let next: StageBox;
    if (d.by === 'move') {
      /* its middle stays in the picture */
      const x = Math.max(-d.box.w / 2, Math.min(stage.w - d.box.w / 2, d.box.x + dx));
      const y = Math.max(-d.box.h / 2, Math.min(stage.h - d.box.h / 2, d.box.y + dy));
      next = { ...d.box, x: Math.round(x), y: Math.round(y) };
    } else {
      /* about its middle, in its own shape */
      const w = Math.max(stage.w * SMALLEST, Math.min(stage.w * LARGEST, d.box.w + Math.max(dx, (dy * d.box.w) / d.box.h) * 2));
      const h = (w * d.box.h) / d.box.w;
      next = { x: Math.round(d.box.x + (d.box.w - w) / 2), y: Math.round(d.box.y + (d.box.h - h) / 2), w: Math.round(w), h: Math.round(h) };
    }
    setNow(next);
    void preview.current?.stage?.('place', { clip, box: next, size: { w: next.w, h: next.h } });
  };
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    if (now) trying.moveTo(now);
  };
  /* the film shown has it there now */
  React.useEffect(() => { if (!drag.current) setNow(null); }, [box.x, box.y, box.w, box.h]);
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <div ref={root} data-film-tried-box="" title={t('plugin.film.hand.move')}
      className="pointer-events-auto absolute cursor-move touch-none rounded-[3px] outline-[1.5px] outline-dashed outline-white/90 shadow-[0_0_0_2px_rgb(0_0_0/.28)]"
      style={{ left: pct(shown.x, stage.w), top: pct(shown.y, stage.h), width: pct(shown.w, stage.w), height: pct(shown.h, stage.h) }}
      onPointerDown={begin('move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {sized ? <span data-film-tried-size="" title={t('plugin.film.hand.size')} onPointerDown={begin('size')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        className="absolute -bottom-[7px] -right-[7px] h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-full bg-[var(--accent)] shadow-[0_0_0_2px_#fff,0_1px_5px_2px_rgb(0_0_0/.45)]" /> : null}
    </div>
  );
}

/** A template's example in the film's place, with its music. */
function Example({ item }: { item: LibraryItem }) {
  const [srcs, setSrcs] = React.useState<readonly string[] | null>(null);
  React.useEffect(() => {
    let live = true;
    /* its full example when it is to be had, else the short one that came with it */
    const short = [previewUrl(item)];
    void prepareTemplatePreview(item).then((ready) => { if (live) setSrcs(ready ? [templatePreviewUrl(item), ...short] : short); }, () => { if (live) setSrcs(short); });
    return () => { live = false; };
  }, [item]);
  return <Plays id={item.id} srcs={srcs} />;
}

/** A file in the place of a film that has nothing in it yet: what the film would begin with. */
function Alone({ file, projectId }: { file: HandThing & { of: 'file' }; projectId: string }) {
  const [broken, setBroken] = React.useState(false);
  const srcs = React.useMemo(() => {
    const folder = project(projectId).get()?.film;
    const own = file.saved ? savedSources.file({ path: file.path, name: file.name, dir: '', size: 0, mtimeMs: 0, kind: file.kind === 'image' ? 'image' : 'video' }) : folder ? `${folder}${file.path.split('/').map(encodeURIComponent).join('/')}` : null;
    return own ? [own] : [];
  }, [file, projectId]);
  if (file.kind === 'video') return <Plays id={file.path} srcs={srcs} />;
  const picture = file.kind === 'image' && srcs[0] && !broken ? srcs[0] : file.still;
  return picture ? <img alt="" src={picture} className="absolute inset-0 h-full w-full bg-black object-contain" onError={() => setBroken(true)} /> : null;
}

/** What plays by itself in the film's place, with its sound: a press stops it and plays it on. `srcs`: the first of them that can be played; null: being got. */
function Plays({ id, srcs }: { id: string; srcs: readonly string[] | null }) {
  const t = useT();
  const video = React.useRef<HTMLVideoElement>(null);
  const [plays, setPlays] = React.useState(true);
  const [tries, setTries] = React.useState(0);
  const src = srcs?.[tries];
  const failed = srcs !== null && !src;
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {}); else v.pause();
  };
  useAssetPlaybackKey(true, toggle);
  return (
    <button type="button" data-film-example={id} data-asset-preview-control="" aria-label={t(`plugin.film.hand.${plays ? 'pauseExample' : 'playExample'}`)}
      className="pointer-events-auto absolute inset-0 grid cursor-default place-items-center overflow-hidden bg-black" onPointerDown={(e) => e.stopPropagation()} onClick={toggle}>
      {src ? <video ref={video} src={src} autoPlay loop playsInline className="block h-full w-full object-contain"
        onPlay={() => setPlays(true)} onPause={() => setPlays(false)}
        onError={() => setTries((n) => n + 1)} /> : null}
      {failed ? <span className="absolute text-[13px] text-white/80">{t('plugin.film.hand.noExample')}</span>
        : !src ? <Loader2 size={20} className="absolute animate-spin text-white/70 motion-reduce:animate-none" aria-hidden />
          : !plays ? <span className="absolute grid h-14 w-14 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md"><Play size={22} fill="currentColor" aria-hidden /></span> : null}
    </button>
  );
}
