/**
 * A clip's keyframes as Cut keeps them, the plain way an everyday editor has them: position, size (its scale),
 * rotation and opacity, each with its mark in the margin before its own row (Position & size, Appearance), and ‹ ◇ › on
 * the section's head for every property in it. The numbers are where the picture is at the playhead (the box's place, size
 * and turn with the clip's keyframes on top: plugins/film/lib/clip-motion.mjs).
 *
 * ◇ sets a keyframe at the playhead at the value there; ◆ (the playhead on one) takes it away (the last one taken away
 * leaves its value as the clip's own). A property that does not move: its value is the clip's own, for all of it. Once
 * it moves, a value changed (typed, or dragged on the picture) sets a keyframe at the playhead or changes the one
 * there. ‹ and › go to the keyframe before and after, dim where there is none. More (curves, effects' keyframes, each
 * property's row on the timeline) is the Keyframes plugin's.
 */
import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { useT } from 'openfilm/studio/react';
import { MOTION_PROPS, valueAt, type Key, type Motion, type MotionProp, type MotionValue } from '@openfilm/film/page';

type T = ReturnType<typeof useT>;

import type { StaticTransform } from '../lib/clip-transform';
import type { ClipEdit } from '../lib/film-clip-edits';
import styles from './inspector-fields.module.css';

export type { StaticTransform };

export interface TransformSectionProps {
  t: T;
  motion: Motion;
  base: StaticTransform;
  /** The playhead in the clip's own seconds (null: not on it). */
  local: number | null;
  length: number;
  /** One frame, s: keyframes nearer than half of it are the same. */
  frame: number;
  /** The clip's keyframes written, with its own transform changed too when given. */
  onCommit: (motion: Motion, base?: Partial<StaticTransform>) => void;
  onSeek: (s: number) => void;
}

const near = (a: number, b: number, frame: number) => Math.abs(a - b) < frame / 2;
const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/** A property as the panel shows it (on top of the clip's own) and back to a keyframe's value. */
const shown = {
  translate: (v: MotionValue, b: StaticTransform) => [b.x + (v as [number, number])[0], b.y + (v as [number, number])[1]] as [number, number],
  scale: (v: MotionValue, b: StaticTransform) => b.scale * (v as number) * 100,
  rotate: (v: MotionValue, b: StaticTransform) => b.rotate + (v as number),
  opacity: (v: MotionValue) => (v as number) * 100,
};
const keyed = {
  translate: (n: [number, number], b: StaticTransform): MotionValue => [round(n[0] - b.x, 2), round(n[1] - b.y, 2)],
  scale: (n: number, b: StaticTransform): MotionValue => round(n / 100 / (b.scale || 1), 4),
  rotate: (n: number, b: StaticTransform): MotionValue => round(n - b.rotate, 3),
  opacity: (n: number): MotionValue => round(Math.min(1, Math.max(0, n / 100)), 4),
};
/** The clip's own transform at a shown value. */
const asBase = {
  translate: (n: [number, number]): Partial<StaticTransform> => ({ x: n[0], y: n[1] }),
  scale: (n: number): Partial<StaticTransform> => ({ scale: n / 100 }),
  rotate: (n: number): Partial<StaticTransform> => ({ rotate: n }),
  opacity: (n: number): Partial<StaticTransform> => ({ opacity: Math.min(1, Math.max(0, n / 100)) }),
};

/** The motion with a property's keyframe at `t` set (null: taken away). */
export function withKey(motion: Motion, prop: MotionProp, t: number, v: MotionValue | null, frame: number): Motion {
  const was = (motion[prop] ?? []).find((k) => near(k.t, t, frame));
  const keys = (motion[prop] ?? []).filter((k) => k !== was);
  if (v != null) keys.push({ t: round(t), v, ...(was?.ease ? { ease: was.ease } : {}) });
  keys.sort((a, b) => a.t - b.t);
  const next = { ...motion };
  if (keys.length) next[prop] = keys; else delete next[prop];
  return next;
}

/** A change of a clip's Transform: its keyframes, and its own transform when that changes too. */
export interface TransformCommit { motion: Motion; base?: Partial<StaticTransform> }

/**
 * A clip's Transform as numbers, the inspector's and the motion timeline's alike: each property's value where the
 * picture is at the playhead, and what a value typed, a stopwatch or a navigator's middle makes of it (null: nothing,
 * the playhead off the clip).
 */
export function transformModel(motion: Motion, base: StaticTransform, local: number | null, length: number, frame: number) {
  const on = local != null && local >= -frame / 2 && local <= length + frame / 2;
  const at = on ? Math.min(Math.max(local, 0), length) : 0;
  /* a property's value where the picture is now, as shown */
  const now = (prop: MotionProp) => {
    const keys = motion[prop];
    if (prop === 'translate') return shown.translate(keys?.length ? valueAt(prop, keys, at) : [0, 0], base);
    if (prop === 'opacity') return keys?.length ? shown.opacity(valueAt(prop, keys, at)) : base.opacity * 100;
    return shown[prop](keys?.length ? valueAt(prop, keys, at) : prop === 'scale' ? 1 : 0, base);
  };
  /* a value typed: a keyframe here when the property moves, else the clip's own value */
  const set = (prop: MotionProp, n: number | [number, number]): TransformCommit | null => {
    if (motion[prop]?.length) {
      if (!on) return null;
      return { motion: withKey(motion, prop, at, (keyed[prop] as (n: never, b: StaticTransform) => MotionValue)(n as never, base), frame) };
    }
    return { motion, base: (asBase[prop] as (n: never) => Partial<StaticTransform>)(n as never) };
  };
  /* the stopwatch: on, the first keyframe here at the value it has; off, no keyframes and that value its own */
  const stopwatch = (prop: MotionProp): TransformCommit | null => {
    const value = now(prop);
    if (motion[prop]?.length) {
      const next = { ...motion };
      delete next[prop];
      return { motion: next, base: (asBase[prop] as (n: never) => Partial<StaticTransform>)(value as never) };
    }
    if (!on) return null;
    const first = prop === 'opacity' ? keyed.opacity(value as number) : prop === 'translate' ? [0, 0] as [number, number] : prop === 'scale' ? 1 : 0;
    return { motion: withKey(motion, prop, at, first, frame) };
  };
  /* the navigator's middle: a keyframe here added (at its value now) or taken away */
  const toggleHere = (prop: MotionProp): TransformCommit | null => {
    if (!on) return null;
    const has = (motion[prop] ?? []).some((k) => near(k.t, at, frame));
    return { motion: withKey(motion, prop, at, has ? null : valueAt(prop, motion[prop], at), frame) };
  };
  return { on, at, now, set, stopwatch, toggleHere };
}

/** A clip's keyframes for its Transform's fields: the model, and what a diamond, an arrow or a section's head does. */
export interface TransformKeys {
  model: ReturnType<typeof transformModel>;
  motion: Motion;
  frame: number;
  commit: (c: TransformCommit | null) => void;
  /** What a change writes, to go with others in one step (a section's reset: its box and its keyframes). */
  edits: (c: TransformCommit) => ClipEdit[];
  onSeek: (s: number) => void;
}

/** Each of `props`' keyframe at the playhead, at the value each has there (those there already kept). */
export function keyAllHere(motion: Motion, model: ReturnType<typeof transformModel>, frame: number, base: StaticTransform, props: readonly MotionProp[] = MOTION_PROPS): TransformCommit | null {
  if (!model.on) return null;
  let next = motion;
  for (const prop of props) {
    if ((motion[prop] ?? []).some((k) => near(k.t, model.at, frame))) continue;
    const v = motion[prop]?.length ? valueAt(prop, motion[prop], model.at)
      : (keyed[prop] as (n: never, b: StaticTransform) => MotionValue)(model.now(prop) as never, base);
    next = withKey(next, prop, model.at, v, frame);
  }
  return next === motion ? null : { motion: next };
}

/**
 * Each of `props`' keyframe at the playhead taken away; a property left without any keeps the value it has there as
 * the clip's own.
 */
export function unkeyHere(motion: Motion, model: ReturnType<typeof transformModel>, frame: number, props: readonly MotionProp[]): TransformCommit | null {
  if (!model.on) return null;
  let next = motion;
  let own: Partial<StaticTransform> | undefined;
  for (const prop of props) {
    if (!(motion[prop] ?? []).some((k) => near(k.t, model.at, frame))) continue;
    next = withKey(next, prop, model.at, null, frame);
    if (!next[prop]?.length) own = { ...own, ...(asBase[prop] as (n: never) => Partial<StaticTransform>)(model.now(prop) as never) };
  }
  return next === motion ? null : { motion: next, ...(own ? { base: own } : {}) };
}

/** Every one of `props`' keyframes taken away (a section's reset), each keeping the clip's own value. */
export function withoutProps(motion: Motion, props: readonly MotionProp[]): Motion {
  const next = { ...motion };
  for (const prop of props) delete next[prop];
  return next;
}

/**
 * ‹ ◇ ›, in a section's head, for its properties: ◇ sets a keyframe at the
 * playhead, ◆ (the playhead on one) takes it away; ‹ and › go to the keyframe before and after, dim where there is
 * none. Hovered, ◇ shows a + (what a click does). All of it waits while the playhead is off the clip.
 */
export function KeyNav({ t, keys, on, at, frame, here: hereGiven, label: labelGiven, onDiamond, onSeek }: {
  t: T;
  keys: readonly Key[];
  /** The playhead on the clip. */
  on: boolean;
  /** The playhead, s of the clip. */
  at: number;
  frame: number;
  /** ◆: given for a section's head (each of its properties keyed here), else any of `keys` here. */
  here?: boolean;
  /** What ◇ says (a section's: which properties it keys). */
  label?: string;
  onDiamond: () => void;
  onSeek: (s: number) => void;
}) {
  const here = on && (hereGiven ?? keys.some((k) => near(k.t, at, frame)));
  const prev = on ? [...keys].reverse().find((k) => k.t < at - frame / 2) : undefined;
  const next = on ? keys.find((k) => k.t > at + frame / 2) : undefined;
  const label = !on ? t('plugin.cut.inspector.keyOutside') : here ? t('plugin.cut.inspector.keyRemove') : labelGiven ?? t('plugin.cut.inspector.keyAdd');
  return (
    <span className="-mr-1 flex shrink-0 items-center" data-key-nav={keys.length ? (here ? 'here' : 'moving') : 'still'}>
      <NavButton label={t('plugin.cut.inspector.keyPrev')} disabled={!prev} onClick={() => prev && onSeek(prev.t)}><ChevronLeft size={12} strokeWidth={1.75} /></NavButton>
      <NavButton label={label} disabled={!on} onClick={onDiamond} diamond><KeyDiamond filled={here} /></NavButton>
      <NavButton label={t('plugin.cut.inspector.keyNext')} disabled={!next} onClick={() => next && onSeek(next.t)}><ChevronRight size={12} strokeWidth={1.75} /></NavButton>
    </span>
  );
}

/**
 * A property's keyframe mark, in the margin before its row's name (inspector-fields FieldRow `nav`): seen while the row
 * is pointed at, and always once the property moves; ◆ in the accent on a keyframe. The section's head goes from one
 * keyframe to the next.
 */
export function KeyMark({ t, keys, on, at, frame, here: hereGiven, onDiamond }: {
  t: T;
  keys: readonly Key[];
  /** The playhead on the clip. */
  on: boolean;
  /** The playhead, s of the clip. */
  at: number;
  frame: number;
  /** ◆: given for a row of several properties (each of them keyed here), else any of `keys` here. */
  here?: boolean;
  onDiamond: () => void;
}) {
  const here = on && (hereGiven ?? keys.some((k) => near(k.t, at, frame)));
  const label = !on ? t('plugin.cut.inspector.keyOutside') : here ? t('plugin.cut.inspector.keyRemove') : t('plugin.cut.inspector.keyAdd');
  return (
    <button type="button" className={styles.key} aria-label={label} title={label} disabled={!on} onClick={onDiamond}
      {...(keys.length ? { 'data-moves': '' } : {})} {...(here ? { 'data-here': '' } : {})}>
      <KeyDiamond filled={here} />
    </button>
  );
}

/** A property's mark in a Transform's row (TransformKeys): what a click does, by whether it moves. */
export function PropKeyMark({ t, keys: k, prop }: { t: T; keys: TransformKeys; prop: MotionProp }) {
  const list = k.motion[prop] ?? [];
  const diamond = () => {
    const here = list.some((x) => near(x.t, k.model.at, k.frame));
    /* not moving yet, or its last keyframe taken away: as a stopwatch, its value kept as the clip's own */
    if (!list.length || (here && list.length === 1)) { k.commit(k.model.stopwatch(prop)); return; }
    k.commit(k.model.toggleHere(prop));
  };
  return <KeyMark t={t} keys={list} on={k.model.on} at={k.model.at} frame={k.frame} onDiamond={diamond} />;
}

/**
 * A section head's ‹ ◇ › for its properties (`props`): ◇ keys each of them at the playhead, at the value it has there;
 * ◆, each keyed here, takes those keyframes away; ‹ › go to the nearest keyframe of any of them.
 */
export function GroupKeyNav({ t, keys: k, base, props, label }: { t: T; keys: TransformKeys; base: StaticTransform; props: readonly MotionProp[]; label: string }) {
  const all = props.flatMap((p) => k.motion[p] ?? []).sort((a, b) => a.t - b.t);
  const here = k.model.on && props.every((p) => (k.motion[p] ?? []).some((x) => near(x.t, k.model.at, k.frame)));
  return (
    <KeyNav t={t} keys={all} on={k.model.on} at={k.model.at} frame={k.frame} here={here} label={label}
      onDiamond={() => k.commit(here ? unkeyHere(k.motion, k.model, k.frame, props) : keyAllHere(k.motion, k.model, k.frame, base, props))}
      onSeek={k.onSeek} />
  );
}

function NavButton({ label, disabled, diamond, onClick, children }: { label: string; disabled?: boolean; diamond?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className={`group/key grid h-[20px] place-items-center rounded-[3px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-30 ${diamond ? 'w-[18px]' : 'w-[15px]'}`}>
      {children}
    </button>
  );
}

/** ◇, or ◆ in the accent (on a keyframe); hollow and hovered, a + in it. */
export function KeyDiamond({ filled }: { filled: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M6 1 11 6 6 11 1 6Z" fill={filled ? 'var(--accent)' : 'none'} stroke={filled ? 'var(--accent)' : 'currentColor'} strokeWidth="1.3" strokeLinejoin="round" />
      {filled ? null : <path d="M6 4v4M4 6h4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" className="opacity-0 group-hover/key:opacity-100" />}
    </svg>
  );
}

export type { Key };
