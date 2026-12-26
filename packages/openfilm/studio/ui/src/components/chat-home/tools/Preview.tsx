/**
 * What is seen of a tool before it is used: a skill's film at work, a connector as it is talked to, a voice as its face
 * with its sound under it. The same in the card beside the list (CardPair) and on a tool's page (ToolPage).
 */
import * as React from 'react';
import { Loader2, Pause, Play } from 'lucide-react';
import { useLanguage, useT, type Language } from '@/i18n';
import { voicePalette, type LibraryVoice } from '@/lib/library-voices';
import type { PluginExample } from '@/lib/plugins';
import { triesFor } from '@/lib/home-tries';
import { pickedFirst } from '@/lib/scenes';
import type { Hearing } from '../hearing';
import { Cover, Shown } from '../Shown';
import { ThingIcon, coverOf, filmOf, type Thing } from '../things';
import { Orb } from './Orb';
import type { Tools } from './use-tools';
import { BARS, waveOf, type Wave } from './wave';
import css from './Preview.module.css';

export interface Said { say: string; does?: string }
/** What one could say to it, each with what it does then where its maker tells. */
export function saidOf(thing: Thing, language: Language): readonly Said[] {
  const own = thing.kind === 'connector' ? thing.plugin.examples : thing.kind === 'scene' || thing.kind === 'skill' ? thing.skill?.examples : undefined;
  const told = (own?.[language] ?? own?.en ?? []).map((one: PluginExample): Said => (typeof one === 'string' ? { say: one } : one));
  const ours = thing.kind === 'scene' ? triesFor(thing.scene, language).map((say): Said => ({ say })) : [];
  return ours.length ? ours : told;
}

const minutes = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A sound's loudness along its length, and how far it has been heard. */
function Heard({ src, on, far }: { src: string; on: boolean; far: () => number }) {
  const [wave, setWave] = React.useState<Wave | null>(null);
  const line = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => { let live = true; setWave(null); void waveOf(src).then((read) => { if (live) setWave(read); }); return () => { live = false; }; }, [src]);
  React.useEffect(() => {
    if (!on) { line.current?.style.setProperty('--far', '0'); return undefined; }
    let next = 0;
    const step = () => { line.current?.style.setProperty('--far', String(far())); next = requestAnimationFrame(step); };
    step();
    return () => cancelAnimationFrame(next);
  }, [on, far]);
  return <>
    <span ref={line} className={css.wave} aria-hidden>{Array.from({ length: BARS }, (_, at) => <i key={at} style={{ height: `${Math.max(10, (wave?.bars[at] ?? 0) * 100)}%`, '--at': (at + .5) / BARS } as React.CSSProperties} />)}</span>
    <time>{wave ? minutes(wave.seconds) : ''}</time>
  </>;
}

function Voice({ thing, voice, hearing, size }: { thing: Thing; voice: LibraryVoice; hearing: Hearing; size: number }) {
  const t = useT();
  const on = hearing.now?.id === thing.id, coming = on && hearing.now?.coming, src = hearing.sourceOf(thing);
  const glow = voicePalette(voice).spots[1]?.color;
  const far = React.useRef(hearing.far);
  far.current = hearing.far;
  const read = React.useCallback(() => far.current(), []);
  return (
    <div className={css.voice} style={{ '--glow': glow } as React.CSSProperties}>
      <Orb voice={voice} size={size} live playing={on && !coming} level={hearing.level} />
      {src ? (
        <span className={css.heard}>
          <button type="button" onClick={() => hearing.hear(thing)} aria-label={t(on ? 'homePage.quiet' : 'homePage.hear').replace('{name}', thing.name)} data-hear={thing.id}>
            {coming ? <Loader2 className="animate-spin" aria-hidden /> : on ? <Pause fill="currentColor" strokeWidth={0} aria-hidden /> : <Play fill="currentColor" strokeWidth={0} aria-hidden />}
          </button>
          <Heard src={src} on={on && !coming} far={read} />
        </span>
      ) : <p>{t('homeTools.hearLater')}</p>}
    </div>
  );
}

/** One of its examples as it goes in a conversation: what is said to it, and what comes of that. */
function Talk({ thing }: { thing: Thing }) {
  const language = useLanguage(), t = useT();
  const [first] = saidOf(thing, language);
  return (
    <div className={css.talk}>
      <span className={css.ground} aria-hidden><ThingIcon thing={thing} size={120} /></span>
      <span className={css.who}><ThingIcon thing={thing} size={30} />{thing.name}</span>
      <span className={css.asks}>{first?.say ?? t('homePage.sayTo').replace('{name}', thing.name)}</span>
      <span className={css.does}>{first?.does ?? thing.gist}</span>
    </div>
  );
}

/** `plays`: its film runs; else its first picture. */
export function Preview({ thing, tools, hearing, plays = true, orb = 112 }: { thing: Thing; tools: Tools; hearing: Hearing; plays?: boolean; orb?: number }) {
  const language = useLanguage();
  const still = React.useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const voice = tools.voiceOf(thing);
  if (voice) return <Voice thing={thing} voice={voice} hearing={hearing} size={orb} />;
  const cover = coverOf(thing), film = filmOf(thing) ?? null;
  if (cover) return <div className={css.film}><Cover poster={cover} film={film} playing={plays && !still} /></div>;
  if (thing.kind === 'scene') return <div className={css.film}><SceneShown thing={thing} language={language} playing={plays && !still} /></div>;
  return <Talk thing={thing} />;
}

export function SceneShown({ thing, language, playing }: { thing: Extract<Thing, { kind: 'scene' }>; language: Language; playing: boolean }) {
  const { scene } = thing;
  const first = React.useMemo(() => pickedFirst(scene, language), [scene, language]);
  return <Shown scene={scene} look={scene.look && first[scene.look]} picks={first} playing={playing} />;
}
