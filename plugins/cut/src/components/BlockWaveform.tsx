/**
 * The waveform on a clip. Without it a sound track is plain bars: no telling where someone speaks, where they breathe,
 * where it is silent — and "did this cut land mid-word" can only be seen on the waveform.
 *
 * Drawn from the bottom, not mirrored: sound rows are short, and a mirrored waveform leaves half the height each way.
 * A skyline still reads when low. On a canvas, not hundreds of divs: dozens of clips with
 * hundreds of peaks each would be tens of thousands of nodes.
 *
 * Peaks come from the server: GET media?what=wave&path= → `{ duration (s), peaks }`, 0..1, with finer detail on zoom;
 * 503 while the file is still being written. Drawn as loud as the clip plays: the file's own level times the clip's
 * volume, the band's top full scale (lib/waveform-columns `waveBarPx`). A volume that pushes a peak past it caps the
 * peak at the top and tints its clipped part; a silent clip is a line. A clip with points on its volume line (`levels`,
 * lib/clip-volume) is drawn as loud as each moment of it plays, so a point raised or lowered lifts or sinks the sound
 * around it. A volume or a point in hand redraws the columns already worked out, at once, without asking the server
 * again.
 */
import * as React from 'react';
import { frameQueue, mediaFetch, waveBarPx, waveformColumns } from 'openfilm/studio';
import { useThemeChanges } from 'openfilm/studio/react';
import { levelAt } from '@openfilm/film/page';
import type { ClipKey } from '../lib/clip-volume';
import { joinWaveDetail, waveDetailRange } from '../lib/wave-detail';

/** A sound's envelope. Only seekable overviews advertise detail chunks. */
interface Wave {
  peaks: number[];
  durationMs: number;
  peakMs?: number;
  chunkMs?: number;
}

/** Peaks per second the server sends; the length when the answer has none. */
const PEAKS_PER_SECOND = 40;

/** At most this many device pixels per canvas: past the browser's limit a canvas goes blank. */
const MAX_CANVAS_PX = 4096;
/** A change this soon after the last drawing is drawn once the changes stop for as long (ms). */
const BURST_MS = 150;

// Share the frame budget with the player and thumbnails. A newer drawing
// replaces the one waiting for this canvas without losing its place.
function drawSoon(el: HTMLCanvasElement, draw: () => void) {
  frameQueue.put(el, 'bitmap', draw);
}

/* the colors a waveform is drawn in, read once per color and theme: read from each canvas, each drawing laid out the
   page's styles again. A CSS variable is read off the canvas; any other color is its `color`, as the browser has it */
const colors = new Map<string, string>();
function colorOf(el: HTMLCanvasElement, color: string, theme: unknown): string {
  const key = `${String(theme)}\0${color}`;
  let c = colors.get(key);
  if (!c) {
    const name = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
    const style = getComputedStyle(el);
    c = (name ? style.getPropertyValue(name).trim() : '') || style.color || color;
    if (colors.size > 64) colors.clear();
    colors.set(key, c);
  }
  return c;
}

/** Waveforms already fetched: the same sound is drawn again on every drag and zoom. */
const CACHE = new Map<string, Wave>();
const DETAIL = new Map<string, Wave>();
const PENDING = new Map<string, Promise<Wave | null>>();

/**
 * The waveform, asked again while the server says it is not ready yet (503: a file an agent has just written).
 * About half a minute at most; after that the block stays plain until its address changes. Asked for as the clip's
 * thumbnails are (`thumbnail`): a clip on screen without its sound reads as a clip with none.
 */
async function fetchWhenReady(url: string, tries = 30): Promise<Response> {
  const res = await mediaFetch(url, undefined, 'thumbnail');
  if (res.status !== 503 || tries <= 1) return res;
  const wait = Math.min(Math.max(Number(res.headers.get('retry-after')) || 1, 0.5), 5) * 1000;
  await new Promise((done) => setTimeout(done, wait));
  return fetchWhenReady(url, tries - 1);
}

export async function loadWave(url: string, detail = false): Promise<Wave | null> {
  const cache = detail ? DETAIL : CACHE;
  if (cache.has(url)) return cache.get(url) ?? null;
  const already = PENDING.get(url);
  if (already) return already;
  const task = (detail ? mediaFetch(url, undefined, 'background') : fetchWhenReady(url))
    .then(async (r) => {
      if (!r.ok) return null;
      const body = (await r.json()) as { peaks?: number[]; duration?: number; durationMs?: number; peakMs?: number; chunkSeconds?: number };
      if (!body.peaks?.length) return null;
      const durationMs = typeof body.durationMs === 'number' ? body.durationMs
        : typeof body.duration === 'number' ? body.duration * 1000
          : (body.peaks.length / PEAKS_PER_SECOND) * 1000;
      return {
        peaks: body.peaks.map((v) => Math.max(0, Math.min(1, Number(v) || 0))),
        durationMs, peakMs: body.peakMs, chunkMs: (body.chunkSeconds ?? 0) * 1000,
      };
    })
    .catch(() => null)
    .then((wave) => {
      if (wave) {
        cache.set(url, wave);
        while (cache.size > (detail ? 32 : 256)) cache.delete(cache.keys().next().value!);
      }
      PENDING.delete(url);
      return wave;
    });
  PENDING.set(url, task);
  return task;
}

/** Keep the overview until every visible chunk is ready. Moving within a chunk reuses the same peaks. */
function useWaveDetail(url: string, overview: Wave | null, start: number, span: number, pixels: number) {
  const chunkMs = overview?.chunkMs ?? 0;
  const range = waveDetailRange(start, span, pixels, overview?.durationMs ?? 0, chunkMs);
  const first = range?.first;
  const last = range?.last;
  const [loaded, setLoaded] = React.useState<{ url: string; first: number; last: number; wave: Wave } | null>(null);
  React.useEffect(() => {
    if (first == null || last == null) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      const requests = Array.from({ length: last - first + 1 }, (_, i) => loadWave(`${url}&waveChunk=${first + i}`, true));
      void Promise.all(requests).then((parts) => {
        if (alive && parts.every((p): p is Wave => p != null)) {
          setLoaded({ url, first, last, wave: joinWaveDetail(parts, chunkMs) });
        }
      });
    }, BURST_MS);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [url, first, last, chunkMs]);
  return loaded?.url === url && loaded.first === first && loaded.last === last
    ? { wave: loaded.wave, start: start - loaded.first * chunkMs }
    : { wave: overview, start };
}

/** A clip's volume points as the waveform takes them: as the clip shows them, where its drawn left edge is, and its scale. */
export interface WaveLevels {
  /** its points along it on the film (lib/clip-volume clipKeys) */
  keys: readonly ClipKey[];
  /** how far into the clip its drawn left edge is (ms): a clip drawn trimmed live starts later */
  offsetMs: number;
  pxPerMs: number;
}

export function BlockWaveform({
  url, width, height, color, clipColor = color, volume = 1, levels, inMs = 0, durMs, visiblePx, reverse = false, sourceAt,
}: {
  url: string;
  width: number;
  height: number;
  /**
   * The waveform's color; may be a CSS variable (`var(--tl-wave)`): a canvas cannot read variables, so it is read
   * back off the element, following the theme.
   */
  color: string;
  /** The color of a peak's part that the volume pushes past full scale; a CSS variable, as `color`. */
  clipColor?: string;
  /** The clip's volume, linear (1 as is, 0 silent): each peak is drawn that much louder or quieter. */
  volume?: number;
  /** Its volume points, when it has any: each column drawn at its moment's level too, as it is heard. */
  levels?: WaveLevels;
  /**
   * Draw only this stretch (px within the clip). Zoomed in, a clip can be tens of thousands of pixels wide and only a
   * slice is on screen: a canvas over the whole clip would be stretched past the limit (blurry) or burn memory on what
   * cannot be seen.
   */
  visiblePx?: { from: number; to: number };
  /**
   * Where in the source the clip starts and how much it plays. The envelope is the whole file's; without taking off
   * the in point the whole file is squeezed into the clip and the waveform lies about where the sound is.
   */
  inMs?: number;
  durMs: number;
  reverse?: boolean;
  /** For a clip whose speed changes: which ms of its file is heard at each part of its width (0 its left edge, 1 its right). */
  sourceAt?: ((part: number) => number) | undefined;
}): React.ReactElement | null {
  const ref = React.useRef<HTMLCanvasElement | null>(null);
  const [loaded, setLoaded] = React.useState<{ url: string; wave: Wave | null; answered?: boolean }>(() => ({ url, wave: CACHE.get(url) ?? null, answered: CACHE.has(url) }));
  // A new edit must never display the previous arrangement while its request is in flight.
  const overview = loaded.url === url ? loaded.wave : CACHE.get(url) ?? null;
  /* asked for and not answered yet (a sound just put on, its waveform still being worked out) */
  const unanswered = !overview && !(loaded.url === url && loaded.answered);

  React.useEffect(() => {
    let alive = true;
    /* the same wave already in hand (from the cache) renders nothing: a clip drawn as it scrolls into view is not
       drawn twice */
    void loadWave(url).then((wave) => { if (alive) setLoaded((cur) => (cur.url === url && cur.wave === wave && cur.answered ? cur : { url, wave, answered: true })); });
    return () => { alive = false; };
  }, [url]);

  /* its color is read as it draws: a theme changed, it draws again */
  const theme = useThemeChanges();
  const from = Math.max(0, Math.min(width, Math.floor(visiblePx?.from ?? 0)));
  const to = Math.max(from, Math.min(width, Math.ceil(visiblePx?.to ?? width)));
  const sliceW = to - from;
  const drawW = Math.min(Math.round(sliceW), MAX_CANVAS_PX);
  const sourceOffset = reverse ? width - to : from;
  const bend = sourceAt && width > 0 ? [sourceAt(from / width), sourceAt(to / width)] : null;
  const sliceIn = bend ? Math.min(...bend) : inMs + (width > 0 ? (sourceOffset / width) * durMs : 0);
  const sliceDur = bend ? Math.abs(bend[1]! - bend[0]!) : width > 0 ? (sliceW / width) * durMs : durMs;
  /* where it is slow, fewer peaks lie under each pixel than there are on average */
  const { wave, start } = useWaveDetail(url, overview, sliceIn, sliceDur, bend ? drawW * 3 : drawW);
  const sourceAtNow = React.useRef(sourceAt);
  sourceAtNow.current = sourceAt;
  const bendKey = sourceAt && bend ? [0, 0.2, 0.4, 0.6, 0.8, 1].map((k) => Math.round(sourceAt((from + k * sliceW) / width))).join(',') : '';

  /* when it was last drawn: a change soon after is part of a burst (a zoom, a scroll) */
  const drawnAt = React.useRef(-Infinity);
  /* the columns last worked out, and for what stretch of which sound at what size: a volume in hand changes none of
     it, and only paints them again */
  const shape = `${inMs}:${durMs}:${width}:${from}:${sliceW}:${reverse}:${bendKey}`;
  const columnsOf = React.useRef<{ wave: Wave; shape: string; columns: number[] } | null>(null);
  const drawnSize = React.useRef('');
  /* the points as a value: a clip drawn again with the same points draws nothing again */
  const levelsKey = levels?.keys.length ? `${levels.offsetMs}:${levels.pxPerMs}:${levels.keys.map((k) => `${k.ms},${k.level},${k.ease ?? ''}`).join(';')}` : '';
  const levelsNow = React.useRef(levels);
  levelsNow.current = levels;
  React.useEffect(() => {
    const el = ref.current;
    if (!el || !wave?.peaks.length || sliceW <= 0 || height <= 0) return undefined;
    /* only a volume, a color or the theme changed: drawn at the next frame, so a volume line in hand moves the
       waveform with it */
    const repaint = columnsOf.current?.wave === wave && columnsOf.current.shape === shape && drawnSize.current === `${shape}:${height}`;
    /* drawn soon (see drawSoon); in a burst of zoom or scroll steps, once the burst stops (the stretched old bitmap
       holds meanwhile): redrawn at every step, the waveforms were most of what a zoom cost */
    const draw = () => {
      drawnAt.current = performance.now();
      drawnSize.current = `${shape}:${height}`;
      /* capped in device pixels, not CSS pixels: capping CSS pixels would also drop Retina's 2×, and this layer is
         thin enough that blur makes it useless. Full ratio while it fits, down to 1× at the cap. */
      const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, MAX_CANVAS_PX / drawW));
      el.width = Math.max(1, Math.round(drawW * dpr));
      el.height = Math.max(1, Math.round(height * dpr));
      const ctx = el.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, drawW, height);

      /* one column per pixel: more peaks than pixels takes the maximum (sampling would miss a drum hit and draw
         silence); fewer peaks than pixels interpolates (nearest-peak steps are the sampling grid, not the sound) */
      let columns = columnsOf.current?.wave === wave && columnsOf.current.shape === shape ? columnsOf.current.columns : null;
      if (!columns) {
        const at = sourceAtNow.current;
        if (at) {
          /* each column its own stretch of the file, as long as its speed makes it */
          const edge = (x: number) => at((from + (x / drawW) * sliceW) / width) - sliceIn + start;
          columns = Array.from({ length: drawW }, (_, x) => {
            const a = edge(x), b = edge(x + 1);
            return waveformColumns(wave, Math.min(a, b), Math.max(Math.abs(b - a), 1e-6), 1)[0] ?? 0;
          });
        } else {
          columns = waveformColumns(wave, start, sliceDur, drawW);
          if (reverse) columns.reverse();
        }
        columnsOf.current = { wave, shape, columns };
      }
      /* two paths, two fills (the sound, and what of it clips): thousands of fillRect calls would be thousands of
         draws */
      const clipped = new Path2D();
      let clips = false;
      /* each column's moment on the clip (ms into it on the film), for its level among the points */
      const lv = levelsKey ? levelsNow.current : undefined;
      const points = lv && lv.pxPerMs > 0 ? lv.keys.map((k): readonly [number, number, string?] => (k.ease ? [k.ms, k.level, k.ease] : [k.ms, k.level])) : null;
      const pxPerCol = sliceW / drawW;
      ctx.beginPath();
      for (let x = 0; x < drawW; x += 1) {
        const level = points ? levelAt(points, lv!.offsetMs + (from + (x + 0.5) * pxPerCol) / lv!.pxPerMs) : 1;
        const { barPx, clipPx } = waveBarPx(columns[x]!, volume * level, height);
        ctx.rect(x, height - barPx + clipPx, 1, barPx - clipPx);
        if (clipPx > 0) { clipped.rect(x, height - barPx, 1, clipPx); clips = true; }
      }
      ctx.fillStyle = colorOf(el, color, theme);
      ctx.fill();
      if (clips) {
        ctx.fillStyle = colorOf(el, clipColor, theme);
        ctx.fill(clipped);
      }
    };
    const timer = window.setTimeout(() => drawSoon(el, draw), !repaint && performance.now() - drawnAt.current < BURST_MS ? BURST_MS : 0);
    return () => { window.clearTimeout(timer); frameQueue.cancel(el); };
  }, [wave, drawW, height, color, clipColor, volume, levelsKey, start, sliceDur, from, sliceW, shape, theme, reverse]);

  /* while its waveform is worked out, a faint pulse where it will be: the clip has a sound, coming */
  if (unanswered && sliceW > 0) {
    return (
      <span
        data-wave-waiting=""
        className="pointer-events-none absolute bottom-0 animate-pulse motion-reduce:animate-none"
        style={{ left: from, width: sliceW, height: Math.max(2, Math.round(height * 0.35)), background: color, opacity: 0.35 }}
      />
    );
  }
  if (!wave?.peaks.length || sliceW <= 0) return null;
  return (
    <canvas
      ref={ref}
      data-wave-volume={volume}
      data-wave-keys={levels?.keys.length || undefined}
      className="pointer-events-none absolute bottom-0"
      style={{ left: from, width: sliceW, height, color }}
    />
  );
}
