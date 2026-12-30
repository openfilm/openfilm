/**
 * Pure white-balance eyedropper write builder shared by ProjectView and Node tests.
 *
 * Solves temperature and tint in ACEScct through openfilm/color's `solveWhiteBalance`,
 * and writes ONLY `temperature` and `tint` (preserving exposure, contrast, highlights,
 * shadows, curves, HSL, wheels, extra ops, filters, LUTs, local color, and unrelated keyframes).
 */
import {
  SDR_INPUT,
  adjustOf,
  chainOf,
  partsOf,
  solveWhiteBalance,
  withAdjust,
} from 'openfilm/color';
import type { Motion } from '@openfilm/film/page';
import { colorBase, layerWrite, wornPath, type ColorClip, type ColorText, type ColorWrite } from './clip-color.ts';
import { editLayer, layerAt } from './color-keys.ts';
import { layerId as idOf } from './color-moment.ts';

export interface WhiteBalanceWriteResult {
  temperature: number;
  tint: number;
  clamped: boolean;
  unchanged: boolean;
  blocked: boolean;
  write: ColorWrite | null;
}

export function whiteBalancePaths(clip: ColorClip): string[] {
  const chain = chainOf(clip.style);
  const parts = partsOf(chain);
  const paths = new Set<string>();
  if (parts.input) paths.add(parts.input);
  for (const layer of parts.layers) paths.add(layer);
  const worn = wornPath(clip);
  if (worn) paths.add(worn);
  return [...paths];
}

export function buildWhiteBalanceWrite(
  clip: ColorClip,
  text: ColorText,
  motion: Motion,
  at: number | null,
  frame: number,
  rgb: readonly [number, number, number],
  source: 'original' | 'picker',
  standard: Readonly<Record<string, string>>,
): WhiteBalanceWriteResult {
  const parts = partsOf(chainOf(clip.style));
  const input = parts.input || SDR_INPUT;
  const inputCtf = text(input) ?? standard[input];
  if (!inputCtf) throw new Error('Missing input color transform for white balance');

  const worn = wornPath(clip);
  const had = worn ? (text(worn, clip.id) ?? null) : null;
  const wornIdx = worn ? parts.layers.indexOf(worn) : -1;
  const preLayers = wornIdx >= 0 ? parts.layers.slice(0, wornIdx) : parts.layers;
  if (worn && !had?.trim()) throw new Error(`Missing color layer: ${worn}`);
  const preAdjustTexts = preLayers.map((p) => {
    const layer = text(p);
    if (!layer?.trim()) throw new Error(`Missing color layer: ${p}`);
    return layer;
  });

  const moment = at == null ? 0 : Math.round(at * 1000) / 1000;
  const nowLayer = layerAt(had, motion, moment, idOf(clip));
  const currentAdjust = adjustOf(nowLayer);

  const solved = solveWhiteBalance(rgb, {
    inputCtf,
    preAdjustTexts,
    ownLayerText: nowLayer,
    mode: source,
    currentAdjust,
  });

  if (currentAdjust.temperature === solved.temperature && currentAdjust.tint === solved.tint) {
    return {
      temperature: solved.temperature,
      tint: solved.tint,
      clamped: solved.clamped,
      unchanged: true,
      blocked: false,
      write: null,
    };
  }

  const edited = editLayer(
    had,
    motion,
    at,
    frame,
    { edit: (old) => withAdjust(old, { temperature: solved.temperature, tint: solved.tint }, idOf(clip)) },
    idOf(clip),
  );
  if (!edited) {
    return {
      temperature: solved.temperature,
      tint: solved.tint,
      clamped: solved.clamped,
      unchanged: false,
      blocked: true,
      write: null,
    };
  }

  const baseWrite = layerWrite([clip], text, 'own', () => edited.layer, standard);
  baseWrite.base ??= colorBase([clip], text);
  const base = baseWrite.base[0]!;
  base.motion = motion;
  for (const path of [input, ...preLayers]) {
    const rev = text.revisions?.get(path);
    if (rev !== undefined && !base.revisions.some(([p]) => p === path)) base.revisions.push([path, rev]);
  }
  const write: ColorWrite = edited.motion === motion
    ? baseWrite
    : { ...baseWrite, motions: [{ id: clip.id, motion: edited.motion }] };

  return {
    temperature: solved.temperature,
    tint: solved.tint,
    clamped: solved.clamped,
    unchanged: false,
    blocked: false,
    write,
  };
}
