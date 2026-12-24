/**
 * A transition of the library played on a picture: the person's own (the film's at the playhead, else theirs in the
 * project), else a plain one, never the library's sample. A dissolve into the shot that comes next (`next`; not known:
 * the picture turned round), a dip to black or white and back, a cut's camera move (out, then in: lib/clip-presets cutCardKeyframes), two shots moving at once (a
 * push, a wipe: the picture going out by the move's `out` while the picture turned round comes in by its `in`, over
 * black), a transition's page over it.
 * On a card (LibraryDrawer) the picture is drawn under it; over the viewer (LibraryTrial, `live`) the film is, and only
 * what moves is drawn. Played again and again while `playing`, a moment between; with `onEnded`, once.
 */
import * as React from 'react';
import { pageUrl, type LibraryItem } from 'openfilm/studio';
import { cardBody, cutCardKeyframes } from '../lib/clip-presets.ts';

/** The picture with none of the person's own (the editor's). */
export { PLAIN } from 'openfilm/studio';
import { PLAIN } from 'openfilm/studio';

const STYLE = `
@keyframes of-dissolve { 0%, 15% { opacity: 0 } 65%, 100% { opacity: 1 } }
@keyframes of-dip { 0%, 10% { opacity: 0 } 50% { opacity: 1 } 90%, 100% { opacity: 0 } }`;

/** How long one round of it takes, s. */
/** How long a two-shot move waits before it starts and after it ends, s. */
const LAP_HOLD = 0.35;

function secsOf(item: LibraryItem): number {
  if (item.kind === 'motion' && item.lap) return (item.motion?.in?.secs ?? 0.6) + 2 * LAP_HOLD;
  if (item.kind === 'motion') return (item.motion?.out?.secs ?? 0.35) + (item.motion?.in?.secs ?? 0.35);
  if (item.kind === 'fade') return 1.2;
  return (item.durationMs ?? 1000) / 1000;
}
/** What moves a picture, or stops it on its way (`data-posed`: kept where motion is reduced, globals.css). */
type Moving = { style?: React.CSSProperties | undefined; 'data-posed'?: string };

export function TransitionOnPicture({ item, picture, next = null, playing, posed = false, live = false, blur = 0.15, onEnded }: {
  item: LibraryItem;
  /** the picture it plays on (null: the plain one) */
  picture: string | null;
  /** the picture it goes to (null: the same one, turned round) */
  next?: string | null;
  playing: boolean;
  /** standing in the middle of it while it does not play, so that one card is told from another */
  posed?: boolean;
  /** over the film itself: only what moves is drawn */
  live?: boolean;
  /** a card's blurs, of a stage's */
  blur?: number;
  /** played once, then nothing is drawn and this is told */
  onEnded?: () => void;
}) {
  const [round, setRound] = React.useState(0);
  const secs = secsOf(item);
  const once = Boolean(onEnded);
  const told = React.useRef(onEnded);
  told.current = onEnded;
  /* a page's time starts when it has loaded */
  const [begun, setBegun] = React.useState(item.kind !== 'page');
  const [ended, setEnded] = React.useState(false);
  React.useEffect(() => {
    if (!playing) return undefined;
    if (once) {
      if (!begun) return undefined;
      const timer = window.setTimeout(() => { setEnded(true); told.current?.(); }, secs * 1000);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setInterval(() => setRound((r) => r + 1), (secs + 0.6) * 1000);
    return () => window.clearInterval(timer);
  }, [playing, secs, once, begun]);
  const img = ({ style, ...rest }: Moving = {}, src = picture ?? PLAIN) => <img src={src} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-cover" style={style} {...rest} />;
  const coming = ({ style, ...rest }: Moving = {}) => (next ? img({ style, ...rest }, next) : img({ style: { transform: 'scaleX(-1)', ...style }, ...rest }));
  const name = `of-cut-${item.id.replace(/[^a-z0-9]+/gi, '-')}`;
  const moving = (() => {
    if (ended || (!playing && !posed)) return null;
    /* an animation of it: from its start, or a picture of it stopped `at` its time (0–1) */
    const run = (anim: string, s: number, ease: string, hold: number, at: number): Moving => (playing
      ? { style: { animation: `${anim} ${s}s ${ease} ${hold}s both` } }
      : { 'data-posed': '', style: { '--posed': `${s}s`, animation: `${anim} ${s}s ${ease} ${-at * s}s both paused` } as React.CSSProperties });
    if (item.kind === 'fade') {
      if (item.fade === 'dissolve') return coming(run('of-dissolve', secs, 'ease-in-out', 0, 0.4));
      const { style, ...rest } = run('of-dip', secs, 'ease-in-out', 0, 0.36);
      return <span className="pointer-events-none absolute inset-0" style={{ background: item.fade === 'dip-white' ? '#fff' : '#000', ...style }} {...rest} />;
    }
    if (item.kind === 'motion' && item.lap && item.motion?.in) {
      const into = item.motion.in;
      const out = item.motion.out;
      /* each picture in a box that moves (the move's own transform in the screen's directions), the one coming in
         turned round inside its box */
      const box = (anim: Moving, into: boolean) => (
        <span className="pointer-events-none absolute inset-0 overflow-hidden" {...anim}>
          {into ? coming() : img()}
        </span>
      );
      return (
        <>
          <style>{`@keyframes ${name}-in { ${cardBody(into.body, blur)} }${out ? ` @keyframes ${name}-out { ${cardBody(out.body, blur)} }` : ''}`}</style>
          <span className="pointer-events-none absolute inset-0 bg-black" />
          {box(out ? run(`${name}-out`, out.secs, out.ease, LAP_HOLD, 0.32) : {}, false)}
          {box(run(`${name}-in`, into.secs, into.ease, LAP_HOLD, 0.32), true)}
        </>
      );
    }
    if (item.kind === 'motion' && item.motion?.out && item.motion.in) {
      return (
        <>
          <style>{`@keyframes ${name} { ${cutCardKeyframes(item.motion.out, item.motion.in, blur)} }`}</style>
          {img(run(name, secs, 'linear', 0, 0.4))}
        </>
      );
    }
    if (item.kind === 'page' && item.src && playing) {
      return <iframe title="" src={pageUrl(item)} tabIndex={-1} onLoad={() => setBegun(true)} className="pointer-events-none absolute inset-0 h-full w-full border-0" style={{ colorScheme: 'normal' }} />;
    }
    return null;
  })();
  return (
    <>
      <style>{STYLE}</style>
      {/* on a card, the picture under it (a camera move draws its own, moving) */}
      {!live && !((playing || posed) && item.kind === 'motion') ? img() : null}
      {moving ? <React.Fragment key={round}>{moving}</React.Fragment> : null}
    </>
  );
}

