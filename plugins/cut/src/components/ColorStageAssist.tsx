/**
 * Viewer-side overlays for read-only monitoring and direct stage WB picking:
 *   1. Exposure check zebra overlay (`data-exposure-overlay`) painted strictly over the selected
 *      clip's fitted picture rectangle from the unified final-frame sampler (`sampleColorFrame`).
 *   2. White balance eyedropper overlay (`data-wb-overlay`) with crosshair cursor, magnified
 *      hover loupe, 9x9 sampling reticle, live RGB readout, and click-to-sample dispatch.
 *
 *   3. Point readings from a single final frame shared with the exposure check.
 * All overlays carry `data-capture-hide` and stay outside the film and its exports.
 */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import {
  computeExposureOverlay,
  sampleNeighborhoodRgb,
  validateWhiteBalanceSample,
} from 'openfilm/color';
import type { ColorHost } from '../lib/color-files';
import {
  meterReading,
  pictureStageRect,
  type ColorAssistStore,
  type MeterId,
  type MeterPoint,
  samePlaybackLine,
  stagePointToSamplePixel,
  type StageClipPlacement,
} from '../lib/color-assist';
import { framePixels, type FrameSample } from '../lib/match-frame';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function wbRejectMessage(reason: 'transparent' | 'blown' | 'dark' | 'saturated', zh: boolean): string {
  switch (reason) {
    case 'blown':
      return zh ? '高光过亮，避开灯泡和反光。未改变参数。' : 'Highlight is clipped; avoid light sources or specular reflections. Unchanged.';
    case 'dark':
      return zh ? gradeZh.tooDark : 'Area is too dark; pick an evenly lit neutral surface. Unchanged.';
    case 'saturated':
      return zh ? gradeZh.tooSaturated : 'Color is too saturated; pick a white or neutral gray surface. Unchanged.';
    case 'transparent':
      return zh ? gradeZh.transparent : 'Area is transparent; click an opaque region of the picture. Unchanged.';
  }
}

type WbBuffers = {
  clipId: string;
  source: 'original' | 'picker';
  sample: FrameSample;
  samplePixels: Uint8Array;
  finalCanvas: HTMLCanvasElement | null;
  placement: StageClipPlacement | null;
};

function sampleToCanvas(sample: FrameSample, pixels: Uint8Array): HTMLCanvasElement | null {
  const cv = document.createElement('canvas');
  cv.width = sample.width;
  cv.height = sample.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const img = ctx.createImageData(sample.width, sample.height);
  img.data.set(pixels);
  ctx.putImageData(img, 0, 0);
  return cv;
}

export function ColorStageAssist({
  host,
  stage,
  ungraded,
  splitAt,
  playing,
  fullscreen,
  zh,
}: {
  host: ColorHost;
  stage: { w: number; h: number };
  ungraded: boolean;
  splitAt: number | null;
  playing: boolean;
  fullscreen: boolean;
  zh: boolean;
}) {
  const assist = host.assist;
  const snap = React.useSyncExternalStore(
    assist ? assist.subscribe : () => () => {},
    assist ? assist.getSnapshot : () => null,
  );

  const clipId = snap?.wb.clipId ?? null;
  const exposureOn = Boolean(assist && snap?.exposure.enabled && clipId && !ungraded && !fullscreen);
  const wbOn = Boolean(assist && snap?.wb.active && clipId && !ungraded && !fullscreen && !playing);
  const meterActive = Boolean(snap?.meter.active);
  const meterOn = meterActive && !playing && !fullscreen && !ungraded && splitAt == null;
  const { sampleFrame, playhead } = host;

  React.useEffect(() => {
    if (!assist || !clipId || (!snap?.wb.active && !snap?.exposure.enabled && !meterActive)) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey ||
          (e.target as Element | null)?.closest?.('input:not([type=range]), textarea, [contenteditable=true], [inert]') ||
          document.querySelector('[role="menu"], [role="listbox"], [role="dialog"], [data-popover-panel]')) return;
      if (fullscreen) {
        // Leave the browser's default fullscreen exit intact, but keep the timeline selection.
        e.stopPropagation();
        return;
      }
      if (assist.handleEscape()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [assist, clipId, fullscreen, snap?.wb.active, snap?.exposure.enabled, meterActive]);
  const expMode = snap?.exposure.mode ?? 'both';
  const expHigh = snap?.exposure.high ?? 93;
  const expLow = snap?.exposure.low ?? 6;
  const gradeRev = snap?.gradeRev ?? 0;

  /* ── Shared final picture. Only request the larger sample while measuring points. ── */
  const zebraCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [expFrame, setExpFrame] = React.useState<{ pixels: Uint8Array; sample: FrameSample; splitAt: number | null } | null>(null);
  const refresh = React.useRef<(() => void) | null>(null);
  const sampling = exposureOn || meterOn;
  // Changing only the requested resolution must not blank the active exposure overlay.
  React.useLayoutEffect(() => {
    setExpFrame(null);
    assist?.setExposureStats(null);
  }, [assist, clipId, sampling, playing, playhead, sampleFrame, splitAt, stage.w, stage.h]);
  React.useLayoutEffect(() => {
    if (!clipId || !sampleFrame || !assist) return;
    if (meterActive) assist.measure(clipId, meterOn ? 'waiting' : 'paused');
    if (!exposureOn && !meterOn) return;
    let cancelled = false, busy = false, pending = false, seek = 0;
    let timer: number | undefined;
    const schedule = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sample, ms);
    };
    const sample = async () => {
      if (cancelled) return;
      if (busy) { pending = true; return; }
      busy = true;
      const requested = seek;
      let baking = false;
      try {
        const frame = await sampleFrame(clipId, meterOn ? 1024 : 384, 'final');
        if (cancelled || requested !== seek) return;
        if (!frame || frame.clipId !== clipId || frame.purpose !== 'final') throw new Error('Unavailable');
        const pixels = framePixels(frame);
        setExpFrame({ sample: frame, pixels, splitAt });
        if (meterOn) assist.measure(clipId, (u, v) => meterReading(pixels, frame, stage, u, v));
        baking = Boolean(frame.baking);
      } catch {
        if (cancelled || requested !== seek) return;
        setExpFrame(null);
        if (meterOn) assist.measure(clipId, 'unavailable');
        if (exposureOn) assist.setExposureStats({
          clipId, overPct: 0, underPct: 0, hist128: [], width: 0, height: 0, time: 0,
          error: zh ? gradeZh.unreadableFrame : 'Current frame unavailable. Pause on the selected clip.',
        });
      } finally {
        busy = false;
        if (!cancelled && (pending || baking)) schedule(pending ? 40 : 100);
        pending = false;
      }
    };
    refresh.current = () => { void sample(); };
    let anchor = playhead?.clock.line?.();
    const unsub = playhead?.store.subscribe(() => {
      const next = playhead.clock.line?.();
      const continued = samePlaybackLine(anchor, next);
      anchor = next;
      if (continued) return;
      seek++;
      if (meterOn) assist.measure(clipId, 'waiting');
      setExpFrame(null);
      assist.setExposureStats(null);
      schedule(65);
    });
    // The first sample runs in the effect below, after the parent's comparison message.
    const interval = window.setInterval(sample, playing ? 260 : 1200);
    return () => {
      cancelled = true;
      if (meterOn) assist.measure(clipId, 'paused');
      refresh.current = null;
      unsub?.();
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [assist, clipId, exposureOn, meterActive, meterOn, playing, playhead, sampleFrame, splitAt, stage.w, stage.h, zh]);

  React.useEffect(() => {
    if (!exposureOn && !meterOn) return;
    refresh.current?.();
    const settle = window.setTimeout(() => refresh.current?.(), 180);
    const settled = window.setTimeout(() => refresh.current?.(), 450);
    return () => { window.clearTimeout(settle); window.clearTimeout(settled); };
  }, [assist, clipId, exposureOn, meterActive, meterOn, gradeRev, playing, playhead, sampleFrame, splitAt, stage.w, stage.h, zh]);

  const expRect = React.useMemo(() => pictureStageRect(stage, expFrame?.sample.placement),
    [stage.w, stage.h, expFrame]);
  const expResult = React.useMemo(() => {
    if (!exposureOn || !expFrame || expFrame.sample.clipId !== clipId || expFrame.splitAt !== splitAt) return null;
    const { width, height } = expFrame.sample;
    return computeExposureOverlay(expFrame.pixels, width, height, {
      include: (x, y) => expRect.visible((x + 0.5) / width, (y + 0.5) / height, splitAt ?? 0),
      mode: expMode,
      high: expHigh,
      low: expLow,
      channels: expFrame.sample.channels,
    });
  }, [exposureOn, clipId, expFrame, expMode, expHigh, expLow, expRect, splitAt]);

  React.useLayoutEffect(() => {
    if (!assist || !exposureOn || !clipId || !expResult || !expFrame) return;
    assist.setExposureStats({
      clipId,
      overPct: expResult.overPct,
      underPct: expResult.underPct,
      hist128: expResult.hist128,
      width: expResult.width,
      height: expResult.height,
      time: expFrame.sample.time,
      error: null,
    });
    const cv = zebraCanvasRef.current;
    if (!cv) return;
    if (cv.width !== expResult.width || cv.height !== expResult.height) {
      cv.width = expResult.width;
      cv.height = expResult.height;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const img = new ImageData(new Uint8ClampedArray(expResult.overlay), expResult.width, expResult.height);
    ctx.putImageData(img, 0, 0);
  }, [assist, clipId, exposureOn, expResult, expFrame]);

  /* ── 2. White balance eyedropper sampling & interactive stage overlay ── */
  const wbOverlayRef = React.useRef<HTMLDivElement | null>(null);
  const loupeCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [wbBuf, setWbBuf] = React.useState<WbBuffers | null>(null);
  const [loupe, setLoupe] = React.useState<{ left: number; top: number; rgb: readonly [number, number, number]; x: number; y: number } | null>(null);
  const wbSeqRef = React.useRef(0);
  const wbBusyRef = React.useRef(false);

  const loadWbBuffers = React.useCallback(async () => {
    if (!wbOn || !clipId || !sampleFrame || !assist) return;
    const seq = ++wbSeqRef.current;
    try {
      let source: 'original' | 'picker' = 'original';
      let sample = await sampleFrame(clipId, 768, 'original');
      if (seq !== wbSeqRef.current) return;
      if (!sample || sample.clipId !== clipId) {
        source = 'picker';
        sample = await sampleFrame(clipId, 768, 'picker');
        if (seq !== wbSeqRef.current) return;
      }
      if (!sample || sample.clipId !== clipId) {
        setWbBuf(null);
        assist.setWbNotice(
          zh ? gradeZh.waitToSample : 'Move the playhead onto the selected clip before sampling.',
          'warn',
        );
        return;
      }
      const samplePixels = framePixels(sample);
      const finalSample = await sampleFrame(clipId, 512, 'final');
      if (seq !== wbSeqRef.current) return;
      if (sample.purpose !== source || (finalSample && finalSample.time !== sample.time)) return;
      const finalCanvas = finalSample && finalSample.clipId === clipId
        ? sampleToCanvas(finalSample, framePixels(finalSample))
        : sampleToCanvas(sample, samplePixels);
      setWbBuf({
        clipId,
        source,
        sample,
        samplePixels,
        finalCanvas,
        placement: finalSample?.placement ?? sample.placement ?? null,
      });
    } catch {
      if (seq === wbSeqRef.current) setWbBuf(null);
    }
  }, [assist, clipId, sampleFrame, wbOn, zh]);

  React.useLayoutEffect(() => {
    wbSeqRef.current++;
    setWbBuf(null);
    setLoupe(null);
    if (!wbOn || !clipId) return;
    void loadWbBuffers();
    let timer = window.setTimeout(loadWbBuffers, 260);
    const unsub = playhead?.store.subscribe(() => {
      wbSeqRef.current++;
      setWbBuf(null);
      setLoupe(null);
      window.clearTimeout(timer);
      timer = window.setTimeout(loadWbBuffers, 90);
    });
    return () => {
      wbSeqRef.current++;
      unsub?.();
      window.clearTimeout(timer);
    };
  }, [wbOn, clipId, gradeRev, playhead, loadWbBuffers, splitAt]);

  React.useLayoutEffect(() => {
    if (!loupe || !wbBuf?.finalCanvas || !loupeCanvasRef.current) return;
    const cv = loupeCanvasRef.current;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const src = wbBuf.finalCanvas;
    const sx = (loupe.x / wbBuf.sample.width) * src.width;
    const sy = (loupe.y / wbBuf.sample.height) * src.height;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(src, sx - 14, sy - 10, 28, 20, 0, 0, cv.width, cv.height);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 22, 32, 32);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(37, 23, 30, 30);
  }, [loupe, wbBuf]);

  const locatePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = wbOverlayRef.current;
    if (!el || !wbBuf) return null;
    const rect = el.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    const stageU = (e.clientX - rect.left) / rect.width;
    const stageV = (e.clientY - rect.top) / rect.height;
    const mapped = stagePointToSamplePixel(
      stageU, stageV, stage, wbBuf.placement, wbBuf.sample.width, wbBuf.sample.height,
    );
    return { mapped, localX: e.clientX - rect.left, localY: e.clientY - rect.top, boxW: rect.width, boxH: rect.height };
  };

  const onWbMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!wbOn || !wbBuf || e.pointerType === 'touch') return;
    const hit = locatePointer(e);
    if (!hit?.mapped) { setLoupe(null); return; }
    const sample = sampleNeighborhoodRgb(wbBuf.samplePixels, wbBuf.sample.width, wbBuf.sample.height, hit.mapped.x, hit.mapped.y);
    const left = clamp(hit.localX + (hit.localX > hit.boxW * 0.62 ? -124 : 16), 4, Math.max(4, hit.boxW - 116));
    const top = clamp(hit.localY - 48, 4, Math.max(4, hit.boxH - 104));
    setLoupe({ left, top, rgb: sample.rgb, x: hit.mapped.x, y: hit.mapped.y });
  };

  const onWbDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !wbOn || !assist || !clipId || wbBusyRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    setLoupe(null);
    if (!wbBuf || wbBuf.clipId !== clipId || playhead?.clock.line?.() ||
        (playhead && Math.abs(playhead.clock.get() - wbBuf.sample.time * 1000) > 1.01)) {
      void loadWbBuffers();
      assist.setWbNotice(
        zh ? gradeZh.waitForFrame : 'Frame not ready yet; try again in a moment.',
        'warn',
      );
      return;
    }
    const hit = locatePointer(e);
    if (!hit?.mapped) {
      assist.setWbNotice(
        zh ? gradeZh.avoidBars : 'Click inside the picture area, not the letterbox bars.',
        'warn',
      );
      return;
    }
    const sampled = sampleNeighborhoodRgb(wbBuf.samplePixels, wbBuf.sample.width, wbBuf.sample.height, hit.mapped.x, hit.mapped.y);
    const check = validateWhiteBalanceSample(sampled);
    if (!check.ok) {
      assist.setWbNotice(wbRejectMessage(check.reason, zh), 'warn');
      return;
    }
    wbBusyRef.current = true;
    const pickedSource = wbBuf.source;
    void assist.dispatchWbPick({
      clipId,
      time: wbBuf.sample.time,
      u: hit.mapped.u,
      v: hit.mapped.v,
      rgb: sampled.rgb,
      source: pickedSource,
    }).finally(() => {
      wbBusyRef.current = false;
    });
  };

  const wbPoint = snap?.wb.clipId === clipId ? snap?.wb.point : null;
  if (!exposureOn && !wbOn && !meterOn) return null;

  return (
    <>
      {exposureOn ? (
        <div
          data-exposure-overlay="1"
          data-capture-hide=""
          className="pointer-events-none absolute inset-0 z-[18] overflow-hidden"
          style={splitAt != null ? { clipPath: `inset(0 0 0 ${splitAt * 100}%)` } : undefined}
        >
          {expResult ? (
            <canvas
              ref={zebraCanvasRef}
              data-exposure-canvas="1"
              className="pointer-events-none absolute block"
              style={{
                left: `${100 * expRect.left / stage.w}%`, top: `${100 * expRect.top / stage.h}%`,
                width: '100%', height: '100%', transformOrigin: '0 0',
                transform: `matrix(${expRect.xx / stage.w}, ${expRect.xy / stage.w}, ${expRect.yx / stage.h}, ${expRect.yy / stage.h}, 0, 0)`,
              }}
            />
          ) : null}
        </div>
      ) : null}

      {exposureOn && expResult ? (
        <div
          data-exposure-viewer-stats="1"
          data-capture-hide=""
          className="pointer-events-none absolute bottom-2 left-2 z-[21] flex items-center gap-2.5 rounded-full bg-black/72 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm"
        >
          {splitAt != null ? <span>{zh ? '调色侧' : 'Graded side'}</span> : null}
          {expMode !== 'low' ? (
            <span className="flex items-center gap-1.5 text-[#ffce64]">
              <span
                aria-hidden
                className="inline-block h-2.5 w-3.5 rounded-[2px]"
                style={{ background: 'repeating-linear-gradient(-50deg,#ffce64 0 2.5px,#2a2a2a 2.5px 5px)' }}
              />
              <span>{zh ? '高光' : 'High'} <span className="font-mono tabular-nums">{expResult.overPct.toFixed(2)}%</span></span>
            </span>
          ) : null}
          {expMode !== 'high' ? (
            <span className="flex items-center gap-1.5 text-[#72aaff]">
              <span
                aria-hidden
                className="inline-block h-2.5 w-3.5 rounded-[2px]"
                style={{ background: 'repeating-linear-gradient(-50deg,#72aaff 0 2.5px,#2a2a2a 2.5px 5px)' }}
              />
              <span>{zh ? '暗部' : 'Low'} <span className="font-mono tabular-nums">{expResult.underPct.toFixed(2)}%</span></span>
            </span>
          ) : null}
        </div>
      ) : null}

      {meterOn && assist && snap && clipId ? (
        <MeterOverlay key={clipId} assist={assist} points={snap.meter.points} zh={zh} read={(u, v) => {
          if (!expFrame || expFrame.sample.clipId !== clipId || snap.meter.status !== 'ready' || playhead?.clock.line?.()) return null;
          return meterReading(expFrame.pixels, expFrame.sample, stage, u, v);
        }} />
      ) : null}

      {wbOn ? (
        <div
          ref={wbOverlayRef}
          data-wb-overlay="1"
          data-capture-hide=""
          onPointerMove={onWbMove}
          onPointerLeave={() => setLoupe(null)}
          onPointerDown={onWbDown}
          className="pointer-events-auto absolute inset-0 z-[19] cursor-crosshair select-none"
        >
          {wbPoint && wbBuf && Math.abs(wbPoint.time - wbBuf.sample.time) < 0.001 ? (
            <div
              data-wb-point="1"
              className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#111,inset_0_0_0_1px_#111]"
              style={{
                left: `${wbPoint.u * 100}%`, top: `${wbPoint.v * 100}%`,
              }}
            />
          ) : null}
          {loupe ? (
            <div
              data-wb-loupe="1"
              className="pointer-events-none absolute w-[112px] rounded-[7px] border border-white/60 bg-[#151515] p-1 text-center font-mono text-[10.5px] text-white shadow-[0_3px_15px_rgba(0,0,0,0.65)]"
              style={{ left: loupe.left, top: loupe.top }}
            >
              <canvas ref={loupeCanvasRef} width={104} height={76} className="mb-1 block w-full rounded-[4px]" />
              <span data-wb-loupe-rgb="1">{loupe.rgb.join(' · ')}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function MeterOverlay({ assist, points, read, zh }: {
  assist: ColorAssistStore; points: readonly MeterPoint[]; zh: boolean;
  read: (u: number, v: number) => MeterPoint['current'];
}) {
  const overlay = React.useRef<HTMLDivElement>(null);
  // Preview extends the frame past the visible box to hide subpixel seams. Match that
  // actual frame so a pin near either edge samples the pixels under it, also on resize.
  React.useLayoutEffect(() => {
    const el = overlay.current!;
    const box = el.parentElement!;
    const fit = () => {
      const frame = box.querySelector('iframe[title="film"]:not([data-loading]):not([data-leaving])')?.getBoundingClientRect();
      const rect = box.getBoundingClientRect();
      if (!frame?.width || !frame.height || !rect.width || !rect.height) return;
      el.style.left = `${100 * (frame.left - rect.left) / rect.width}%`;
      el.style.top = `${100 * (frame.top - rect.top) / rect.height}%`;
      el.style.width = `${100 * frame.width / rect.width}%`;
      el.style.height = `${100 * frame.height / rect.height}%`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const drag = React.useRef<{ pointer: number; id: MeterId; dx: number; dy: number } | null>(null);
  const [notice, setNotice] = React.useState('');
  React.useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 1800);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const place = (e: React.PointerEvent<HTMLDivElement>, move?: typeof drag.current) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const u = (e.clientX - rect.left - (move?.dx ?? 0)) / rect.width;
    const v = (e.clientY - rect.top - (move?.dy ?? 0)) / rect.height;
    const value = read(u, v);
    if (value) {
      assist.placeMeterPoint(u, v, value, move?.id);
      setNotice('');
    } else if (!move) setNotice(zh ? '请在画面就绪后点选有效区域' : 'Wait for the picture and click inside it');
  };
  return (
    <div ref={overlay} data-meter-overlay="" data-capture-hide="" className="pointer-events-auto absolute inset-0 z-[19] touch-none select-none overflow-hidden cursor-crosshair"
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        e.stopPropagation();
        const id = (e.target as Element).closest<HTMLElement>('[data-meter-pin]')?.dataset.meterPin;
        const pin = points.find(p => p.id === id);
        if (pin) {
          const rect = e.currentTarget.getBoundingClientRect();
          drag.current = { pointer: e.pointerId, id: pin.id, dx: e.clientX - rect.left - pin.u * rect.width, dy: e.clientY - rect.top - pin.v * rect.height };
          e.currentTarget.setPointerCapture(e.pointerId);
        } else if (points.length === 3) setNotice(zh ? '已有三个点，可拖动或移除' : 'Three points placed. Drag or remove a point.');
        else place(e);
      }}
      onPointerMove={e => { if (drag.current?.pointer === e.pointerId) place(e, drag.current); }}
      onLostPointerCapture={() => { drag.current = null; }}>
      {points.map(({ id, u, v, current }) => (
        <div key={id} data-meter-pin={id} className="absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full shadow-[0_0_0_1px_#111,inset_0_0_0_1px_#111] active:cursor-grabbing"
          style={{ left: `${u * 100}%`, top: `${v * 100}%`, border: '2px solid white' }}>
          <span className="pointer-events-none absolute flex items-center gap-1 whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white"
            style={{ [u > .65 ? 'right' : 'left']: '120%', [v > .8 ? 'bottom' : 'top']: 0 }}>
            <b>{id}</b>{current ? `${current.slice(0, 3).join(' ')} · Y ${current[3]}` : '—'}
          </span>
        </div>
      ))}
      {notice ? <span role="status" className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded bg-black/80 px-2 py-1 text-xs text-white">{notice}</span> : null}
    </div>
  );
}
