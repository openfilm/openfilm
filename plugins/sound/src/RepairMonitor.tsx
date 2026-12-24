import * as React from 'react';
import { Pause, Play, Repeat2 } from 'lucide-react';
import { channels, levels, type Channel, type Sample } from './lib/repair';
import { stamp } from './Monitor';
import type { Audition } from './lib/audition';

type Words = (key: string) => string;

/** An illustration for the empty state. Once the recording is ready the monitor always draws its actual samples. */
export function RepairArt({ busy }: { busy: boolean }) {
  const id = React.useId();
  return <svg className="sr-art" viewBox="0 0 300 76" data-busy={busy} aria-hidden>
    <defs>
      <linearGradient id={id}><stop stopColor="var(--sm-music)" /><stop offset=".48" stopColor="var(--sm-music)" />
        <stop offset=".52" stopColor="var(--sm-voice)" /><stop offset="1" stopColor="var(--sm-voice)" /></linearGradient>
    </defs>
    <g stroke={`url(#${id})`} strokeLinecap="round" strokeWidth="1.7">
      {[.22, 1].map(alpha => <path key={alpha} opacity={alpha} d={Array.from({ length: 100 }, (_, i) => {
        const x = i * 3 + 1.5;
        const wave = Math.sin(i / 6) ** 4 * .6 + .18 + .22 * Math.cos(i / 1.23);
        const noise = Math.sin(7.82 * i) ** 2 * Math.cos(.96 * i) ** 2;
        const h = Math.max(.6, (.35 + .65 * Math.sin(x / 300 * Math.PI)) *
          (alpha === 1 ? wave * 26 + (x < 150 ? noise * 16 + 3 : 0) : 11 + noise * 22));
        return 'M' + x + ' ' + (38 - h).toFixed(1) + 'v' + (2 * h).toFixed(1);
      }).join('')} />)}
    </g>
    <path d="M150 4v68" stroke="currentColor" strokeWidth="1" opacity=".7" />
  </svg>;
}

function waves(sample: Sample, amount: number) {
  const peaks = levels(sample, amount);
  return channels.map((_, k) => peaks.map((p, i) => {
    const h = Math.max(.45, p[k] * 32);
    return 'M' + (i * 2 + 1) + ' ' + (34 - h).toFixed(1) + 'v' + (2 * h).toFixed(1);
  }).join(''));
}

export function RepairMonitor({ player, sample, from, mode, setMode, strength, w, pauseCut }: {
  player: Audition; sample: Sample; from: number; mode: Channel; setMode: (key: Channel) => void;
  strength: number; w: Words; pauseCut: () => void;
}) {
  const [loop, setLoop] = React.useState(false);
  const [at, setAt] = React.useState(0);
  const [playing, setPlaying] = React.useState(player.playing);
  const [compact, dock] = React.useState(false);
  const transport = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => dock(entry.intersectionRatio < .5), { threshold: .5 });
    if (transport.current) observer.observe(transport.current);
    return () => observer.disconnect();
  }, []);
  const paths = React.useMemo(() => waves(sample, strength), [sample, strength]);
  React.useEffect(() => {
    const tick = () => { setAt(player.time); setPlaying(player.playing); };
    tick();
    const timer = window.setInterval(tick, 35);
    return () => window.clearInterval(timer);
  }, [player, sample]);
  React.useEffect(() => { player.loop(loop); }, [player, loop]);
  const offset = Math.min(at, sample.duration);
  const toggle = () => {
    if (player.playing) player.pause();
    else { pauseCut(); player.play(); }
    setPlaying(player.playing);
  };
  return <div className="sr-listen" data-monitor={mode}>
    <div className="sm-player">
      <div className="sm-transport" ref={transport}>
        <button className="sm-play" type="button" aria-label={w(playing ? 'pause' : 'play')} data-repair-play=""
          onClick={toggle}>{playing ? <Pause /> : <Play />}</button>
        <span className="sm-clock">{stamp((from + offset) * 1000)} <span>/ {stamp((from + sample.duration) * 1000)}</span></span>
        <span className="sr-origin">{w('repairSource')}</span>
        <button className="sr-loop" type="button" aria-pressed={loop} aria-label={w('repairLoop')} title={w('repairLoop')}
          onClick={() => setLoop(!loop)}><Repeat2 /></button>
      </div>
      <div className="sm-monitor">
        <svg viewBox="0 0 280 68" aria-hidden preserveAspectRatio="none" strokeWidth="1.42" strokeLinecap="round">
          {mode !== 'originalSound' && <path d={paths[0]} stroke="var(--text-muted)" opacity=".25" />}
          <path d={paths[channels.indexOf(mode)]} stroke="currentColor" />
        </svg>
        <span style={{ left: 100 * offset / sample.duration + '%' }} />
        <input type="range" min={0} max={sample.duration} step={.001} value={offset}
          aria-label={w('seek')} aria-valuetext={stamp((from + offset) * 1000)}
          onChange={e => { player.seek(e.currentTarget.valueAsNumber); setAt(player.time); }} />
      </div>
    </div>
    <div className="sm-ab" role="group" aria-label={w('play')} data-compact={compact}>
      {compact && <button type="button" className="sr-mini" aria-label={w(playing ? 'pause' : 'play')} onClick={toggle}>
        {playing ? <Pause /> : <Play />}
      </button>}
      {channels.map(k => <button type="button" key={k} aria-pressed={mode === k} data-repair-channel={k}
        title={k === 'residual' ? w('repairListen') : undefined} onClick={() => setMode(k)}>{w(k)}</button>)}
    </div>
  </div>;
}
