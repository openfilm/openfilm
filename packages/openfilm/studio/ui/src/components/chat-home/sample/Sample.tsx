/**
 * What is shown of a card until it has a film of its own: a drawn sample of what it makes (lib/scenes `shows`), an act
 * played over real pictures with type and shapes. It is drawn in units of its own box, so the same one stands on a
 * card, in a row of looks and in the dialog, wide or tall.
 *
 * At rest it is the moment that tells the most; it moves while `playing` alone, and for nobody who asked for less
 * motion. It wears the look picked for it, and the pictures and words the person gave take the place of ours, so the
 * dialog's is of what they will have. An act of its own name below and its rules in Sample.module.css make a new one;
 * the pictures' origin is in pictures/README.md.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import type { Shows } from '@/lib/scenes';
import { ACTS } from './acts';
import styles from './Sample.module.css';

/** A picture or a video of the person's, by an address to show it by. */
export interface Own { url: string; video: boolean }

export interface SampleProps {
  shows: Shows;
  /** its look picked (lib/scene-picks); none: as its act is drawn without one */
  look?: string | undefined;
  /** the rest of what is picked, for what can be seen of it */
  picks?: Readonly<Record<string, string>> | undefined;
  /** the person's pictures, in place of ours */
  own?: readonly Own[] | undefined;
  /** the person's words, in place of ours */
  said?: string | undefined;
  playing?: boolean;
}

/** What an act is drawn with. */
export interface Stage {
  look: string | undefined;
  pick: (id: string) => string | undefined;
  /** our words for it; `said`: the person's when they wrote some; `ours`: what is true of our sample alone, '' once there is something of theirs */
  say: (id: string) => string;
  said: (id: string) => string;
  ours: (id: string) => string;
  /** what the person wrote; '' for nothing */
  told: string;
  /** its pictures by number (the first of them), or one of ours by its name */
  pic: (which?: number | string, className?: string) => React.ReactNode;
  /** what stands in front of the first picture's ground, cut out of it; none of the person's own */
  cut: (className?: string) => React.ReactNode;
  own: boolean;
  count: number;
}

const FILES = import.meta.glob('./pictures/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
/* how far from a picture's left what matters in it is, where that is not its middle: a tall frame shows that part */
const FOCUS: Readonly<Record<string, number>> = {
  host: 55, hiker: 33, rain: 52, press: 55, stage: 33, hall: 55, coast: 66, alley: 60, train: 36, pour: 50, latte: 52, picnic: 42,
  ramen: 55, bar: 60, cafe: 40, cake: 50, toast: 52, wedding: 52, family: 45, sunrise: 62, beach: 70, crowd: 50, street: 42, bedroom: 50, living: 40,
  anime: 50, watercolor: 52, clay: 45, comic: 45, poster: 62, papercut: 50, team: 45, rings: 55,
};
/* where a picture is held so that its focus is in the middle of a tall frame */
const held = (name: string): React.CSSProperties => ({ objectPosition: `${Math.round(Math.min(100, Math.max(0, 50 + ((FOCUS[name.replace(/-cut$/, '')] ?? 50) - 50) * 1.45)))}% 50%` });

/* words of ours that name what is in our pictures: over the person's own there are others, `own_<id>` */
const OF_OURS = new Set(['captions', 'shorts', 'talkSmall', 'talkBig', 'talkPair', 'talkPoints', 'product', 'appStep', 'shop', 'house', 'remakeYours']);
/** Whether the person's pictures can stand in it: a place cut in behind them, or another hand's drawing of them, is for the film to make. */
export const wears = ([act]: Shows): boolean => act !== 'background' && act !== 'style';

/** Whether a sample is a before and an after, its line in the middle to be moved: `--held` on what it stands in says where. */
export const hasSplit = ([act]: Shows): boolean => act === 'background' || act === 'beauty' || act === 'grade' || act === 'old';

export const pictureUrl = (name: string): string => FILES[`./pictures/${name}.webp`] ?? '';
const cx = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ');

export const Sample = React.memo(function Sample({ shows: [act, ...pictures], look, picks, own: given = [], said, playing = false }: SampleProps) {
  const t = useT();
  const draw = ACTS[act];
  if (!draw) return null;
  const own = act === 'background' ? [] : given;
  const cutName = pictures.find((name) => name.endsWith('-cut')), ours = pictures.filter((name) => name !== cutName);
  const pic: Stage['pic'] = (which = 0, className) => {
    const mine = typeof which === 'number' ? own[own.length ? which % own.length : 0] : undefined;
    /* the same video again is a later moment of it */
    if (mine?.video) return <video className={cx(styles.pic, className)} src={`${mine.url}#t=${0.4 + (typeof which === 'number' ? Math.floor(which / own.length) : 0) * 1.6}`} muted loop playsInline preload="metadata" ref={(el) => { if (el) { if (playing) void el.play().catch(() => {}); else el.pause(); } }} />;
    const name = typeof which === 'string' ? which : ours[which % Math.max(1, ours.length)] ?? '';
    return <img className={cx(styles.pic, className)} src={mine?.url ?? pictureUrl(name)} style={mine ? undefined : held(name)} alt="" draggable={false} decoding="async" />;
  };
  const say = (id: string) => t(`chatSample.${own.length && OF_OURS.has(id) ? 'own_' : ''}${id}`), told = said?.trim() ?? '';
  const stage: Stage = {
    look, say, pic, told, own: own.length > 0, count: Math.max(ours.length, 1),
    pick: (id) => picks?.[id],
    said: (id) => told || say(id),
    ours: (id) => (told || own.length ? '' : say(id)),
    cut: (className) => (cutName && !own.length ? <img className={cx(styles.pic, className)} src={pictureUrl(cutName)} style={held(cutName)} alt="" draggable={false} decoding="async" /> : null),
  };
  return <div className={styles.sample} data-act={act} data-look={look} data-play={playing || undefined} data-own={own.length ? '' : undefined} aria-hidden>{draw(stage)}</div>;
});
