/**
 * Shared state and stage-coordinate mapping for exposure warnings, white balance and point readings.
 *
 * Pure store (like lib/color-compare.ts): safe to run directly under Node tests without a DOM.
 */
import { EXPOSURE_DEFAULTS, EXPOSURE_RANGE, sampleNeighborhoodRgb, type ExposureMode } from 'openfilm/color';

export type { ExposureMode };

type PlaybackLine = { ms: number; at: number; rate: number } | null | undefined;

export function samePlaybackLine(a: PlaybackLine, b: PlaybackLine): boolean {
  // The audio clock eases the page anchor by up to 0.5 ms per check.
  // Allow two checks during a sample, but never a new origin or playback speed.
  return !!a && !!b && a.ms === b.ms && a.rate === b.rate && Math.abs(a.at - b.at) <= 1;
}

export interface ExposureSettings {
  enabled: boolean;
  mode: ExposureMode;
  high: number;
  low: number;
}

export interface ExposureStats {
  clipId: string;
  overPct: number;
  underPct: number;
  hist128: readonly number[];
  width: number;
  height: number;
  time: number;
  error: string | null;
}

export interface WbSamplePoint {
  time: number;
  /** Normalized stage coordinates in [0, 1]. */
  u: number;
  v: number;
  rgb: readonly [number, number, number];
  source: 'original' | 'picker';
  temperature: number;
  tint: number;
  clamped: boolean;
}

export interface WbState {
  active: boolean;
  clipId: string | null;
  point: WbSamplePoint | null;
  notice: string | null;
  tone: '' | 'ok' | 'warn';
}

export interface WbPickPayload {
  clipId: string;
  time: number;
  u: number;
  v: number;
  rgb: readonly [number, number, number];
  source: 'original' | 'picker';
}

const METER_IDS = ['A', 'B', 'C'] as const;
export type MeterId = typeof METER_IDS[number];
type Reading = readonly [number, number, number, number]; // R, G, B, Rec.709 Y′, all 0–255
export type MeterPoint = { id: MeterId; u: number; v: number; base: Reading; current: Reading | null };
type Meter = { active: boolean; status: 'ready' | 'waiting' | 'paused' | 'unavailable'; points: readonly MeterPoint[] };
const emptyMeter: Meter = { active: false, status: 'waiting', points: [] };

/** One neighborhood in the selected clip's final preview, excluding bars and transparent areas. */
export function meterReading(pixels: Uint8Array, frame: { width: number; height: number; placement?: StageClipPlacement },
  stage: { w: number; h: number }, u: number, v: number): Reading | null {
  const { width, height, placement } = frame;
  const hit = stagePointToSamplePixel(u, v, stage, placement, width, height);
  if (!hit) return null;
  const sample = sampleNeighborhoodRgb(pixels, width, height, hit.x, hit.y, { radius: 2 });
  if (sample.opaqueCount !== sample.totalCount) return null;
  const [r, g, b] = sample.rgb;
  return [r, g, b, Math.round(.2126 * r + .7152 * g + .0722 * b)];
}

export interface ColorAssistSnapshot {
  meter: Meter;
  exposure: ExposureSettings;
  exposureStats: ExposureStats | null;
  wb: WbState;
  gradeRev: number;
}

export interface StageClipPlacement {
  /** Normalized clip coordinates to stage pixels, including rotation and mirroring. */
  basis?: [number, number, number, number, number, number];
  box: { x: number; y: number; w: number; h: number };
  picture: { x: number; y: number; w: number; h: number; across: [number, number]; down: [number, number] } | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function createColorAssist() {
  let state: ColorAssistSnapshot = {
    meter: emptyMeter,
    exposure: { enabled: false, mode: EXPOSURE_DEFAULTS.mode, high: EXPOSURE_DEFAULTS.high, low: EXPOSURE_DEFAULTS.low },
    exposureStats: null,
    wb: { active: false, clipId: null, point: null, notice: null, tone: '' },
    gradeRev: 0,
  };
  const listeners = new Set<() => void>();
  let wbHandler: ((payload: WbPickPayload) => Promise<void> | void) | null = null;

  const emit = () => {
    for (const listener of [...listeners]) listener();
  };

  return {
    getSnapshot: (): ColorAssistSnapshot => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setExposure(patch: Partial<ExposureSettings>) {
      const prev = state.exposure;
      const nextHigh = patch.high != null
        ? clamp(Math.round(patch.high), EXPOSURE_RANGE.high.min, EXPOSURE_RANGE.high.max)
        : prev.high;
      const nextLow = patch.low != null
        ? clamp(Math.round(patch.low), EXPOSURE_RANGE.low.min, EXPOSURE_RANGE.low.max)
        : prev.low;
      const nextMode = patch.mode ?? prev.mode;
      // Adjusting mode or thresholds while off turns exposure check on immediately (matches Batch 2 preview).
      const autoEnable = patch.enabled === undefined && (patch.mode !== undefined || patch.high !== undefined || patch.low !== undefined);
      const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : (autoEnable ? true : prev.enabled);
      if (nextEnabled === prev.enabled && nextMode === prev.mode && nextHigh === prev.high && nextLow === prev.low) return;
      state = {
        ...state,
        exposure: { enabled: nextEnabled, mode: nextMode, high: nextHigh, low: nextLow },
        exposureStats: nextEnabled ? state.exposureStats : null,
      };
      emit();
    },
    setExposureStats(stats: ExposureStats | null) {
      if (stats && (!state.exposure.enabled || stats.clipId !== state.wb.clipId)) return;
      if (stats === state.exposureStats) return;
      state = { ...state, exposureStats: stats };
      emit();
    },
    setMeterActive(active: boolean) {
      if (active === state.meter.active || !state.wb.clipId) return;
      state = { ...state, meter: { ...state.meter, active, status: 'waiting' },
        wb: active ? { ...state.wb, active: false } : state.wb };
      emit();
    },
    placeMeterPoint(u: number, v: number, reading: Reading, move?: MeterId) {
      const { meter } = state;
      if (!meter.active) return;
      const id = move ?? METER_IDS.find(letter => !meter.points.some(p => p.id === letter));
      if (!id) return;
      const point = { id, u, v, base: reading, current: reading };
      const points = move ? meter.points.map(p => p.id === move ? point : p) : [...meter.points, point];
      state = { ...state, meter: { ...meter, points } };
      emit();
    },
    removeMeterPoint(id?: MeterId) {
      const points = id ? state.meter.points.filter(p => p.id !== id) : [];
      state = { ...state, meter: { ...state.meter, points } };
      emit();
    },
    measure(clipId: string, read: ((u: number, v: number) => Reading | null) | Exclude<Meter['status'], 'ready'>) {
      const { meter } = state;
      if (!meter.active || clipId !== state.wb.clipId) return;
      const status = typeof read === 'function' ? 'ready' : read;
      const points = meter.points.map(p => {
        const current = typeof read === 'function' ? read(p.u, p.v) : null;
        return p.current === current || current?.every((n, i) => n === p.current?.[i]) ? p : { ...p, current };
      });
      if (status === meter.status && points.every((p, i) => p === meter.points[i])) return;
      state = { ...state, meter: { ...meter, status, points } };
      emit();
    },
    setWbActive(active: boolean, clipId?: string | null) {
      const nextClip = clipId !== undefined ? clipId : state.wb.clipId;
      const changedClip = nextClip !== state.wb.clipId;
      state = {
        ...state,
        meter: changedClip ? emptyMeter : active ? { ...state.meter, active: false } : state.meter,
        wb: {
          active: Boolean(active),
          clipId: nextClip,
          point: changedClip ? null : state.wb.point,
          notice: changedClip ? null : (active ? null : state.wb.notice),
          tone: changedClip ? '' : (active ? '' : state.wb.tone),
        },
      };
      emit();
    },
    setWbResult(point: WbSamplePoint | null, notice: string | null, tone: '' | 'ok' | 'warn' = 'ok') {
      state = {
        ...state,
        wb: { ...state.wb, point, notice, tone },
      };
      emit();
    },
    setWbNotice(notice: string | null, tone: '' | 'ok' | 'warn' = 'warn') {
      state = {
        ...state,
        wb: { ...state.wb, notice, tone },
      };
      emit();
    },
    syncClip(clipId: string | null) {
      const wbChanged = state.wb.clipId !== clipId;
      const expChanged = state.exposureStats != null && state.exposureStats.clipId !== clipId;
      if (!wbChanged && !expChanged) return;
      state = {
        ...state,
        meter: wbChanged ? emptyMeter : state.meter,
        exposureStats: expChanged ? null : state.exposureStats,
        wb: wbChanged ? { active: false, clipId, point: null, notice: null, tone: '' } : state.wb,
      };
      emit();
    },
    bumpGrade() {
      state = { ...state, gradeRev: state.gradeRev + 1 };
      emit();
    },
    registerWbHandler(handler: ((payload: WbPickPayload) => Promise<void> | void) | null) {
      wbHandler = handler;
      return () => { if (wbHandler === handler) wbHandler = null; };
    },
    async dispatchWbPick(payload: WbPickPayload) {
      await wbHandler?.(payload);
    },
    /** Escape releases the active pointer tool before turning off exposure warnings. */
    handleEscape(): boolean {
      if (state.meter.active) {
        state = { ...state, meter: { ...state.meter, active: false } };
        emit();
        return true;
      }
      if (state.wb.active) {
        state = { ...state, wb: { ...state.wb, active: false } };
        emit();
        return true;
      }
      if (state.exposure.enabled) {
        state = { ...state, exposure: { ...state.exposure, enabled: false }, exposureStats: null };
        emit();
        return true;
      }
      return false;
    },
  };
}

export type ColorAssistStore = ReturnType<typeof createColorAssist>;

/** Map the fitted source picture to the stage. A cover crop may extend outside the clip. */
export function pictureStageRect(stage: { w: number; h: number }, placement?: StageClipPlacement | null) {
  const box = placement?.box ?? { x: 0, y: 0, w: stage.w, h: stage.h };
  const fit = placement?.picture;
  const flipX = (fit?.across[0] ?? 1) < 0, flipY = (fit?.down[1] ?? 1) < 0;
  const [a, b, c, d, e, f] = placement?.basis ?? [
    flipX ? -box.w : box.w, 0, 0, flipY ? -box.h : box.h,
    box.x + (flipX ? box.w : 0), box.y + (flipY ? box.h : 0),
  ];
  const { x, y, w, h } = fit ?? { x: 0, y: 0, w: 1, h: 1 };
  const left = e + a * x + c * y, top = f + b * x + d * y;
  const xx = a * w, xy = b * w, yx = c * h, yy = d * h;
  function inside(u: number, v: number) {
    const localX = x + w * u, localY = y + h * v;
    return localX >= 0 && localX <= 1 && localY >= 0 && localY <= 1;
  }
  function visible(u: number, v: number, split: number) {
    const sx = left + xx * u + yx * v, sy = top + xy * u + yy * v;
    return inside(u, v) && sx >= split * stage.w && sx < stage.w && sy >= 0 && sy < stage.h;
  }
  return { left, top, xx, xy, yx, yy, flipX, flipY, inside, visible };
}

/** Invert the same placement used to paint warnings. The marker stays in stage coordinates. */
export function stagePointToSamplePixel(
  stageU: number, stageV: number, stage: { w: number; h: number },
  placement: StageClipPlacement | null | undefined, sampleWidth: number, sampleHeight: number,
): { x: number; y: number; u: number; v: number } | null {
  if (!(stage.w > 0 && stage.h > 0 && sampleWidth > 0 && sampleHeight > 0) ||
      stageU < 0 || stageU > 1 || stageV < 0 || stageV > 1) return null;
  const r = pictureStageRect(stage, placement);
  const det = r.xx * r.yy - r.xy * r.yx;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return null;
  const dx = stageU * stage.w - r.left, dy = stageV * stage.h - r.top;
  const u = (dx * r.yy - dy * r.yx) / det, v = (dy * r.xx - dx * r.xy) / det;
  if (u < 0 || u > 1 || v < 0 || v > 1 || !r.inside(u, v)) return null;
  const x = clamp(Math.floor(u * sampleWidth), 0, sampleWidth - 1);
  const y = clamp(Math.floor(v * sampleHeight), 0, sampleHeight - 1);
  return { x, y, u: stageU, v: stageV };
}
