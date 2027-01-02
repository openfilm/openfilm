/**
 * Pure look preset capture, LUT resolution, JSON/CUBE export, and naming helpers.
 * No JSX, no DOM or localStorage side effects — safe to run directly under Node tests and in browsers.
 */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import {
  MAX_LOOK_JSON_BYTES,
  MAX_PRESET_LUT_BYTES,
  bakeChainCubeText,
  lookLayerOf,
  lookPresetFileText,
  lutProjectPath,
  roleOf,
  sha256Hex,
  validateLookPreset,
  verifyLutHash,
} from 'openfilm/color';
import { isBakedLut, resolveLutOriginal } from './lut-original.mjs';
import { lutName, wornPath, type ColorClip, type ColorFilter, type ColorText } from './clip-color.ts';

export interface LookPresetLike {
  format: string;
  schemaVersion: number;
  kind: string;
  id?: string;
  name: string;
  names?: Record<string, string>;
  category: string;
  tags: string[];
  favorite: boolean;
  license: string;
  defaultAmount: number;
  inputSpace: string;
  includes: Record<string, boolean>;
  adjustKeys: string[];
  adjust?: Record<string, number>;
  curves?: Record<string, [number, number][]>;
  hueCurves?: Record<string, [number, number][]>;
  hsl?: Record<string, Record<string, number>>;
  wheels?: Record<string, Record<string, number>>;
  primaryWheels?: Record<string, Record<string, number>>;
  extra?: Record<string, any>;
  filter?: { id: string; title: string; grade: any };
  filterAmount?: number;
  lut?: { name: string; sha256: string; size?: number; strength?: number; skin?: number; text?: string };
  by?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CaptureLookOptions {
  name: string;
  category?: string;
  tags?: string[];
  id?: string;
  includes?: Record<string, boolean>;
  adjustKeys?: string[];
  filter?: ColorFilter | null;
  filterAmount?: number;
  lut?: { name: string; sha256: string; strength?: number; skin?: number; text?: string; size?: number } | null;
}

/** Capture only the imported original, never a baked mix presented as a new original. */
export async function captureLookLut(
  path: string, read: import('./lut-original.mjs').ReadLut, keyedStrength?: number,
  clip?: ColorClip, entries?: Record<string, import('./lut-original.mjs').LutEntry>,
) {
  const original = await resolveLutOriginal(path, read, clip, entries);
  if (!original) return null;
  const { file, strength, skin } = original;
  const text = original.text ?? await read(file);
  if (!text || isBakedLut(text)) return null;
  return { name: lutName(file), sha256: await sha256Hex(text), strength: (keyedStrength ?? strength) / 100, skin, text };
}

/**
 * Captures a validated look preset object from `clips[0]`'s own CTF layer and optional screen filter / LUT metadata.
 */
export function captureLookPreset(
  clips: readonly ColorClip[],
  text: ColorText,
  opts: CaptureLookOptions,
): LookPresetLike {
  const first = clips[0];
  if (!first) throw new Error('captureLookPreset: at least one clip is required');
  const ownText = text(wornPath(first)) ?? null;

  const layer = lookLayerOf(ownText, opts.adjustKeys);
  const includes: Record<string, boolean> = opts.includes
    ? { ...opts.includes }
    : { filter: Boolean(opts.filter), lut: Boolean(opts.lut) };
  const components = ['adjust', 'curves', 'wheels', 'primaryWheels', 'hsl', 'hueCurves', 'extra'] as const;
  for (const key of components) includes[key] = Boolean(layer[key] && (!opts.includes || opts.includes[key]));
  if (includes.filter && !opts.filter) includes.filter = false;
  if (includes.lut && !opts.lut) includes.lut = false;

  const raw: Record<string, unknown> = {
    name: opts.name,
    kind: 'look',
    includes,
  };
  if (opts.id !== undefined) raw.id = opts.id;
  if (opts.category !== undefined) raw.category = opts.category;
  if (opts.tags !== undefined) raw.tags = opts.tags;

  for (const key of components) if (includes[key]) raw[key] = layer[key];
  if (includes.adjust) raw.adjustKeys = layer.adjustKeys;
  if (includes.filter && opts.filter) {
    raw.filter = opts.filter;
    if (opts.filterAmount !== undefined) raw.filterAmount = opts.filterAmount;
  }
  if (includes.lut && opts.lut) {
    raw.lut = opts.lut;
  }

  const checked = validateLookPreset(raw);
  if (!checked.ok) throw new Error(checked.error);
  return checked.preset as LookPresetLike;
}

/**
 * Resolves a preset's `.cube` LUT text from inline text, project `looks/luts/`, or Studio's sidecar endpoint,
 * verifying SHA-256 integrity on every source. Returns `null` if no LUT or not found.
 */
export async function lutTextOfPreset(
  p: { lut?: { name?: string; sha256: string; text?: string } | null },
  readProjectText?: (path: string) => string | null | undefined,
): Promise<string | null> {
  if (!p?.lut) return null;
  const { sha256, text: inlineText, name } = p.lut;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('Invalid LUT sha256');
  }

  if (typeof inlineText === 'string' && inlineText.length > 0) {
    if (!(await verifyLutHash(inlineText, sha256))) {
      throw new Error('LUT sha256 mismatch');
    }
    return inlineText;
  }

  if (readProjectText) {
    const projectPath = lutProjectPath(name ?? 'LUT', sha256);
    const localText = readProjectText(projectPath);
    if (typeof localText === 'string' && localText.length > 0 && (await verifyLutHash(localText, sha256))) {
      return localText;
    }
  }

  const res = await fetch(`/api/look-presets/lut/${sha256}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { text?: unknown };
  if (typeof data?.text !== 'string' || data.text.length === 0) return null;
  if (!(await verifyLutHash(data.text, sha256))) {
    throw new Error('LUT sha256 mismatch');
  }
  return data.text;
}

/** Count an embedded cube against the LUT allowance, keeping the JSON envelope bounded. */
export async function readLookPresetJson(file: File, sizeError: string): Promise<unknown> {
  if (file.size > MAX_LOOK_JSON_BYTES + MAX_PRESET_LUT_BYTES) throw new Error(sizeError);
  const parsed = JSON.parse(await file.text());
  if (file.size > MAX_LOOK_JSON_BYTES) {
    const text = parsed?.lut?.text;
    if (typeof text !== 'string' || file.size - new TextEncoder().encode(text).byteLength > MAX_LOOK_JSON_BYTES) {
      throw new Error(sizeError);
    }
  }
  return parsed;
}

/** Validates and formats a look preset as a shareable `.json` file string. */
export function exportLookPresetJson(p: unknown): string {
  return lookPresetFileText(p);
}

/** Bakes a color chain in its exact order into a 3D `.cube` file string (empty chain produces identity). */
export function exportChainCube(
  chain: readonly string[],
  text: ColorText,
  size: 17 | 33 | 65 = 33,
  title = 'OpenFilm look',
): string {
  return bakeChainCubeText(chain, text, { size, title });
}

/** Human-readable input color space hint for a clip's color chain. */
export function chainInputSpaceHint(chain: readonly string[]): string {
  if (!chain.length) return 'Rec.709 SDR';
  const first = chain[0]!;
  if (roleOf(first) !== 'input') return 'Rec.709 SDR';
  const base = first.split(/[?#]/)[0]!.split('/').pop() ?? first;
  if (base.toLowerCase() === 'in-rec709.ctf') return 'Rec.709 SDR';
  return gradeZh.customInput(base);
}

/** Suggests the next unused `<base> N` preset name (starting at 1), skipping existing names. */
export function suggestNextPresetName(existing: readonly { name: string }[], base = '我的预设'): string {
  const taken = new Set(existing.map((item) => item.name.trim()));
  const prefix = base.trim() || '我的预设';
  let n = 1;
  while (taken.has(`${prefix} ${n}`)) n += 1;
  return `${prefix} ${n}`;
}
