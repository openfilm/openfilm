/** What every page of the subjects is made of: a picture as it is best seen, a voice to hear, and how loud it is along the way. */
import * as React from 'react';
import { Pause, Play } from 'lucide-react';
import { useT } from '@/i18n';
import type { Role, RolePicture, RoleVoice } from '@/lib/library-roles';
import { sampleUrl } from '@/lib/library-voices';
import { subjectOf, type Subject } from '../../../../../src/role-parts.mjs';
import { waveOf } from '../chat-home/tools/wave';
import { ImgOr } from './ImgOr';
import { hear, useHearing, usePlaying } from './listen';
import css from './subjects.module.css';
import { useRoleVoice } from './VoicePick';

export const subjectIs = (role: Role): Subject => subjectOf(role);
/** As wide as it is asked for, where it is one that Studio makes smaller. */
const sized = (url: string, wide: number): string => (url.startsWith('/api/library/roles/') ? `${url}?w=${wide}` : url);
/** What of it is best seen by itself; a place, a picture of a style and someone who speaks to one are what is all around too. */
const ALONE: ReadonlySet<Subject> = new Set(['person', 'object', 'product', 'other']);
export const isAlone = (picture: RolePicture, subject: Subject): boolean => Boolean(picture.cutUrl && !picture.plain && ALONE.has(subject));

/** A picture of it: standing by itself on a quiet ground when it was taken out of its own, else whole. `wide`: how wide it is asked for. */
export function Cell({ picture, subject, wide = 960, ground = true, eager = false }: { picture: RolePicture & { shows?: string; /** how much of it is left off: what is empty round a cut one */ empty?: string | undefined }; subject: Subject; wide?: number; ground?: boolean; eager?: boolean }) {
  const alone = isAlone(picture, subject);
  const shows = picture.shows ?? picture.view;
  return (
    <span className={css.cell} data-alone={alone ? '' : undefined} data-ground={alone && ground ? '' : undefined} data-half={alone && picture.half ? '' : undefined}
      data-head={shows === 'expression' ? '' : undefined} data-flat={alone && subject !== 'person' ? '' : undefined} data-of={subject}>
      <ImgOr src={alone ? picture.cutUrl! : sized(picture.url, wide)} {...(picture.empty ? { style: { objectViewBox: `inset(${picture.empty})` } as React.CSSProperties } : {})} {...(eager ? {} : { loading: 'lazy' as const })} decoding="async" />
    </span>
  );
}

/** Hear its voice. `large`: on the picture of someone who speaks. */
export function HearVoice({ voice, large = false, over = false }: { voice: RoleVoice | undefined; large?: boolean; over?: boolean }) {
  const t = useT();
  const thing = useRoleVoice(voice);
  const now = usePlaying(thing?.key ?? '');
  if (!thing) return null;
  const on = now === 'playing' || now === 'loading';
  const words = `${t(on ? 'assetDrawer.pause' : 'assetDrawer.play')} ${thing.name}`;
  const size = large ? 18 : over ? 13 : 11;
  return <button type="button" className={css.hear} data-on={on || undefined} data-large={large || undefined} data-over={over || undefined} aria-label={words} title={words} data-library-role-hear=""
    onClick={(event) => { event.stopPropagation(); hear(thing); }} onDoubleClick={(event) => event.stopPropagation()}>
    {on ? <Pause size={size} fill="currentColor" strokeWidth={0} /> : <Play size={size} fill="currentColor" strokeWidth={0} />}
  </button>;
}

const FLAT = Array.from({ length: 28 }, () => 0.12);
/** How loud its voice is along its sample, lit as far as it was heard. */
export function VoiceWave({ voice }: { voice: RoleVoice | undefined }) {
  const thing = useRoleVoice(voice);
  const src = thing ? sampleUrl(thing.voice) : null;
  const [bars, setBars] = React.useState<readonly number[]>(FLAT);
  React.useEffect(() => {
    let live = true;
    setBars(FLAT);
    if (src) void waveOf(src).then((wave) => { if (live && wave) setBars(FLAT.map((_, i) => Math.max(wave.bars[i * 2] ?? 0, wave.bars[i * 2 + 1] ?? 0))); });
    return () => { live = false; };
  }, [src]);
  const now = usePlaying(thing?.key ?? '');
  return <span className={css.wave} aria-hidden="true">{now ? <Heard bars={bars} /> : bars.map((bar, i) => <i key={i} style={{ height: `${Math.round(12 + bar * 88)}%` }} />)}</span>;
}
function Heard({ bars }: { bars: readonly number[] }) {
  const { time, duration } = useHearing();
  const at = duration ? time / duration : 0;
  return <>{bars.map((bar, i) => <i key={i} data-on={i / bars.length <= at || undefined} style={{ height: `${Math.round(12 + bar * 88)}%` }} />)}</>;
}
