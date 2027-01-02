/**
 * Formatting for the run views (the run panel, the dry-run sheet, presence, retro): clock, elapsed against a limit,
 * money, relative heartbeats, n-of-limit pairs, and the i18n key of a stop reason. No store, no hooks, no locale of
 * its own — the words (units, "just now") come in from the callers, which read them through `useWords()`. Money is
 * always the plan's own yuan figure (`usage.spent`), shown as `¥ 6.20`; OpenFilm never turns it into a budget
 * (limits are counted, not priced). One non-formatting thing lives here too, because
 * every run view
 * needs it: `lib/cats.ts` names a subcategory's icon as a lucide *string*, and this resolves it to the component.
 */
import type { LucideIcon } from 'lucide-react';
import {
  AudioLines, BookOpen, Captions, Clapperboard, ClipboardList, Combine, Download, Eye, Film, Globe, Layers, Mic,
  Music, Palette, Scissors, Search, Send, SlidersHorizontal, Sparkles, SquarePen, Type, WandSparkles,
} from 'lucide-react';
import { subOf } from './cats';
import type { CategoryKey, Run } from './types';

/** Seconds between an ISO timestamp and `now` (negative when the stamp is in the future; callers clamp). */
export const secondsSince = (iso: string | undefined, now: number): number =>
  iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 1000)) : 0;

/** `mm:ss`, or `h:mm:ss` past an hour. */
export const fmtClock = (totalSeconds: number): string => {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

/** Elapsed since `startedAt`, as a clock. */
export const fmtElapsed = (startedAt: string | undefined, now: number): string =>
  fmtClock(secondsSince(startedAt, now));

/**
 * `08:12 / 40 min`: the elapsed clock against the run's minute limit; `0` is no limit, shown as ∞.
 * `unit` is the localized word for minutes.
 */
export const fmtElapsedVsLimit = (startedAt: string | undefined, limitMinutes: number, now: number, unit: string): string =>
  `${fmtElapsed(startedAt, now)} / ${limitMinutes > 0 ? `${limitMinutes} ${unit}` : '∞'}`;

/** `¥ 6.20` — two decimals, the only money shape the run views use. */
export const fmtMoney = (spent: number): string => `¥ ${spent.toFixed(2)}`;

/** `5 / 12`; a limit of `0` is no limit: `5 / ∞`. */
export const fmtRatio = (n: number, limit: number): string => `${n} / ${limit > 0 ? limit : '∞'}`;

/** How stale a heartbeat is, for the presence rows: fresh (just now), minutes ago, or lost past the stall limit. */
export type Heartbeat = { kind: 'just' | 'minutes' | 'lost'; minutes: number };

/**
 * A worker's last heartbeat against the stall limit. Under a minute → just now; under the stall limit → n minutes
 * ago; past it → lost (the runner flags the worker stalled at the same threshold).
 */
export const heartbeatOf = (iso: string | undefined, stallMinutes: number, now: number): Heartbeat => {
  const seconds = secondsSince(iso, now);
  if (seconds < 60) return { kind: 'just', minutes: 0 };
  const minutes = Math.floor(seconds / 60);
  return minutes < stallMinutes ? { kind: 'minutes', minutes } : { kind: 'lost', minutes };
};

/** `14:31` — the wall-clock time of an ISO stamp, for "handed back at" lines. */
export const fmtTime = (iso: string | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** The i18n key of why a run stopped (`runStates.stopped.<key>`); empty string when it did not stop. */
export const stopReasonKey = (run: Run | null | undefined): string =>
  run?.stopReason ? `runStates.stopped.${run.stopReason}` : '';

/**
 * The i18n key of a run's mode word (`run.mode.<key>`): the header reads "full auto · manager: …".
 * The keys cover `Run['mode']` — 'human' | 'parallel' | 'auto'.
 */
export const runModeKey = (run: Run | null | undefined): string => `run.mode.${run?.mode ?? 'human'}`;

/** How many of the run's `asks` still wait for the person (the dry-run sheet's "will ask you N times" uses the stop rows instead). */
export const askCount = (run: Run | null | undefined): number => run?.asks.length ?? 0;

/* ── lucide names → components, for the run views' rows ── */

const ICONS: Record<string, LucideIcon> = {
  SquarePen, ClipboardList, Search, BookOpen,
  Clapperboard, Globe, Layers,
  Scissors, Film,
  WandSparkles, Sparkles, Combine,
  SlidersHorizontal, Palette,
  Mic, Music, AudioLines,
  Captions, Type,
  Eye, Download, Send,
};

/** A subcategory's icon component (its type's first when the key is unknown); falls back to scissors. */
export const subIconOf = (cat: CategoryKey, sub: string | undefined): LucideIcon => ICONS[subOf(cat, sub).icon] ?? Scissors;
