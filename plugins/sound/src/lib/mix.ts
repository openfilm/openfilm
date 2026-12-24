import type { CutAudioClip, CutChange, CutState } from 'openfilm/workbench/cut';
import { audioRepairOf, clipVolumeKeys } from '@openfilm/film/page';
import { planSound, type Key, type PlanClip } from './plan.ts';

export interface Analysis {
  activeDb: number | null;
  peakDb: number | null;
  noiseDb: number | null;
  ranges: [number, number][];
  method: 'energy' | 'transcript';
  peaks: number[];
}
export const roles = ['voice', 'music', 'ambience', 'sfx', 'mixed'] as const;
export type Role = typeof roles[number];
export type Range = readonly [number, number];
export type Readings = Map<string, Analysis | null>;
export const defaults = { match: true, targetDb: -20, duckDb: 10, releaseMs: 650, clean: 35 };
export type Settings = typeof defaults;
interface Managed {
  keys?: string;
  volume?: [number, number];
  clean?: [number, number];
}
export interface Row extends Omit<CutAudioClip, 'role'> {
  role: Role;
  assigned: boolean;
  savedRole?: string;
  attrs: Record<string, string>;
  keys: readonly Key[] | null;
  clean: number;
  managed: Managed;
  sourceKey: string;
  measuredSrc: string;
  reading?: Analysis | null;
}

export function sourceOf(c: CutAudioClip) {
  return { src: c.src, stream: c.stream, from: c.inMs / 1000, to: (c.inMs + (c.endMs - c.startMs) * c.speed) / 1000 };
}
export const inRange = (c: Pick<Row, 'startMs' | 'endMs'>, range?: Range) =>
  c.endMs > c.startMs && (!range || (range[1] > range[0] && c.startMs < range[1] && c.endMs > range[0]));

function guess(c: CutAudioClip, transcript: boolean): Role {
  const name = c.src.split('/').pop() ?? '';
  if (transcript || /^(avatar-|vo[-_])|对白|旁白|口播|配音|访谈/i.test(name)) return 'voice';
  if (/ambien(ce|t)|room[-_ ]?tone|环境|底噪/i.test(name)) return 'ambience';
  if (c.role === 'music' || /配乐|音乐|伴奏|乐曲|bgm|(?:^|[-_ ])(?:music|soundtrack|instrumental)(?=[-_. 0-9])/i.test(name)) return 'music';
  if (c.role === 'sfx' || /音效|拟音|(?:^|[-_ ])(?:sfx|foley)(?=[-_. 0-9])/i.test(name)) return 'sfx';
  return c.role === 'footage' ? 'mixed' : 'voice';
}

// Retain the original values while the written ones are untouched. A hand edit takes ownership of the line.
// Fingerprint the generated points so a 1000-point music envelope doesn't get written into the film twice.
function signature(keys: readonly Key[]) {
  const text = JSON.stringify(keys);
  let a = 0, b = 0;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b, 31) + text.charCodeAt(i) | 0;
  }
  return [keys.length, a, b].join('.');
}
function managedOf(raw?: string): Managed {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    const pair = (x: unknown, max: number) => Array.isArray(x) && x.length === 2 && x.every(n => Number.isFinite(n) && n >= 0 && n <= max);
    return { keys: typeof o?.keys === 'string' ? o.keys : undefined,
      volume: pair(o?.volume, 5) ? o.volume : undefined, clean: pair(o?.clean, 1) ? o.clean : undefined };
  } catch { return {}; }
}

export function rowsOf(now: Pick<CutState, 'audio' | 'film'>, readings: Readings, overrides: ReadonlyMap<string, Role>,
  files?: ReadonlySet<string>): Row[] {
  const clips = new Map(now.film?.tracks.flatMap(t => t.clips.map(c => [c.id, c] as const)));
  return now.audio.map(c => {
    const clip = clips.get(c.id);
    const attrs = clip?.attrs ?? {};
    const own = Array.isArray(clip?.overrides) ? clip.overrides.find(o => o && o.at === undefined) : null;
    const repair = audioRepairOf(clip);
    const repaired = repair && (!files || files.has(repair.src));
    const measuredSrc = repaired ? repair.src : c.src;
    const sourceKey = JSON.stringify(repaired
      ? { ...sourceOf(c), src: measuredSrc, stream: 1, ...(c.stream === 1 ? { timingSrc: c.src } : {}) }
      : sourceOf(c));
    const reading = readings.get(sourceKey);
    const savedRole = attrs['data-sound-role'];
    const role = overrides.get(c.id) ?? (roles.find(r => r === savedRole) ?? guess(c, !!repaired || reading?.method === 'transcript'));
    return { ...c, role, assigned: overrides.has(c.id), savedRole, attrs, sourceKey, measuredSrc, reading, clean: own?.voiceClean ?? 0,
      managed: managedOf(attrs['data-sound-mix']), keys: clipVolumeKeys({ overrides: own ? [own] : [] }) as Key[] | null };
  }).sort((a, b) => a.startMs - b.startMs);
}

export function mixOf(rows: Row[], setup: Settings, range?: Range) {
  const included = rows.filter(c => !c.muted && inRange(c, range));
  const protectedIds = new Set<string>();
  const bases = new Map<string, { volume: number; clean: number; autoKeys: boolean }>();
  const failed = included.filter(c => c.reading === null).length;
  const clips: PlanClip[] = included.map(c => {
    const { clean, volume, keys } = c.managed;
    const whole = !range || (range[0] <= c.startMs && range[1] >= c.endMs);
    const autoKeys = !!(whole && keys && c.keys && keys === signature(c.keys));
    const protect = c.locked || !c.reading || !!(keys && !c.keys) || !!(c.keys?.length && !autoKeys)
      || !!(volume && c.volume !== volume[1]) || !!(clean && c.clean !== clean[1]);
    if (protect) protectedIds.add(c.id);
    const base = { volume: whole && volume ? volume[0] : c.volume, clean: whole && clean ? clean[0] : c.clean, autoKeys };
    bases.set(c.id, base);
    return { ...c, role: c.role === 'voice' || c.role === 'music' ? c.role : 'other',
      locked: protect, volume: base.volume, keys: autoKeys ? null : c.keys,
      activeDb: c.reading?.activeDb, peakDb: c.reading?.peakDb,
      speech: c.reading?.ranges.map(([a, b]) => [a * 1000, b * 1000] as const) };
  });
  const plan = planSound(clips, { ...setup, range });
  const edits: CutChange[] = [], deltas = new Map<string, number>();
  const byId = new Map(plan.changes.map(c => [c.id, c]));
  const voices = included.filter(c => c.role === 'voice' && c.reading?.ranges.length);
  for (const c of included) {
    if (c.locked || !c.reading) continue;
    const add = (prop: string, value: unknown) => edits.push({ clip: c.id, prop, value });
    const attrs = { ...c.attrs };
    if (c.role !== c.savedRole && (c.assigned || byId.has(c.id) || (c.role === 'voice' && setup.clean > 0 && c.reading.ranges.length && !protectedIds.has(c.id)))) {
      attrs['data-sound-role'] = c.role;
    }
    if (!protectedIds.has(c.id)) {
      const base = bases.get(c.id)!;
      const change = byId.get(c.id);
      const whole = !range || (range[0] <= c.startMs && range[1] >= c.endMs);
      const managed: Managed = whole ? {} : { ...c.managed };
      // Do not delete music automation when its dialogue could not be analysed.
      if (failed && base.autoKeys) { protectedIds.add(c.id); continue; }
      const volume = change?.volume ?? base.volume;
      const clean = c.role === 'voice' && whole && c.reading.ranges.length ? setup.clean / 100 : base.clean;
      if (change) deltas.set(c.id, change.db);
      if (change?.keys) managed.keys = signature(change.keys);
      if (volume !== base.volume) managed.volume = [base.volume, volume];
      if (clean !== base.clean) managed.clean = [base.clean, clean];
      if (volume !== c.volume) add('volume', volume);
      if (clean !== c.clean) add('voiceClean', clean || null);
      if ((base.autoKeys || change?.keys) && JSON.stringify(c.keys) !== JSON.stringify(change?.keys ?? null)) {
        add('volumeKeys', change?.keys ?? null);
      }
      if (managed.clean || managed.keys || managed.volume) attrs['data-sound-mix'] = JSON.stringify(managed);
      else if (whole) delete attrs['data-sound-mix'];
    }
    if (JSON.stringify(attrs) !== JSON.stringify(c.attrs)) add('attrs', attrs);
  }
  const preview = edits.filter(e => e.prop !== 'attrs');
  const start = range?.[0] ?? 0;
  return { edits, preview, deltas, protectedIds, failed, voices,
    music: included.filter(c => c.role === 'music'),
    previewMs: plan.previewMs ?? Math.max(start, (voices[0]?.startMs ?? included[0]?.startMs ?? start) - 400) };
}
