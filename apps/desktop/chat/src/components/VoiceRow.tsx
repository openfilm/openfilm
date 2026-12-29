/**
 * The composer while one speaks: take it back, the sound going by, stop, send. It stands where the composer's own
 * buttons are, so nothing moves under the hand that pressed the microphone; what is written and held already stays over
 * it, and more may be typed there meanwhile.
 *
 * Stop has the words written, to be read first; Send has them sent as soon as they are there. Either may still be
 * pressed while the sound is being turned into text, and Esc or the cross takes it all back until then.
 * `round`: as large as Chat's home has its buttons.
 */
import React from 'react';
import { ArrowUp, Loader2, Square, X } from 'lucide-react';
import { useT } from '@/i18n';
import { VOICE_LONGEST_MS, type Voice } from '@/lib/voice';
import { Tooltip } from './Tooltip';

/** A dot, from one to the next (px), and how long each stands for: about eight seconds are seen at a time. */
const DOT = 2.5, STEP = 6, EACH_MS = 80;
/** The newest ones, a little brighter: that is where it comes in. */
const NEWEST = 12;

/** The sound as it goes by: dots while nobody speaks, as tall as it is loud. Drawn without the composer being drawn again. */
function Wave({ voice }: { voice: Voice }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const listening = voice.phase === 'recording';
  React.useEffect(() => {
    const board = canvas.current!, pen = board.getContext('2d')!, ink = getComputedStyle(board), { past } = voice;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0, began = performance.now(), loudest = 0;
    const draw = () => {
      const now = performance.now(), { clientWidth: width, clientHeight: height } = board, sharp = devicePixelRatio || 1;
      if (listening) {
        loudest = Math.max(loudest, voice.level());
        /* not seen for a while: nothing is made up for it */
        if (now - began > 1000) began = now - EACH_MS;
        while (now - began >= EACH_MS) { past.push(Math.min(1, loudest * 2) ** 0.85); began += EACH_MS; loudest = 0; }
        if (past.length > 1000) past.splice(0, past.length - 500);
      }
      const across = Math.round(width * sharp), down = Math.round(height * sharp);
      if (board.width !== across || board.height !== down) { board.width = across; board.height = down; }
      pen.setTransform(sharp, 0, 0, sharp, 0, 0);
      pen.clearRect(0, 0, width, height);
      /* the words' colour, which goes with the theme (a canvas takes `currentColor` for black) */
      pen.fillStyle = ink.color;
      const on = listening && !calm ? (now - began) / EACH_MS : 0;
      for (let i = 0, x = width - DOT - on * STEP; x > -DOT; i += 1, x -= STEP) {
        const loud = past[past.length - 1 - i] ?? 0, tall = DOT + loud * (height - DOT);
        pen.globalAlpha = Math.min(1, 0.3 + loud * 1.4 + 0.25 * Math.max(0, 1 - i / NEWEST));
        pen.beginPath();
        pen.roundRect(x, (height - tall) / 2, DOT, tall, DOT / 2);
        pen.fill();
      }
      if (listening) frame = requestAnimationFrame(draw);
    };
    draw();
    if (listening) return () => cancelAnimationFrame(frame);
    const sized = new ResizeObserver(draw);
    sized.observe(board);
    return () => sized.disconnect();
  }, [listening]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvas} aria-hidden data-voice-wave="" className={`openfilm-voice-wave h-[22px] min-w-0 flex-1 transition-opacity duration-200 ${listening ? '' : 'opacity-40'}`} />;
}

/** The last half minute of what the service hears at once, counted down: it stops by itself then, and is written. */
function Left({ voice }: { voice: Voice }) {
  const t = useT();
  const left = () => Math.max(0, Math.ceil((VOICE_LONGEST_MS - (performance.now() - voice.since())) / 1000));
  const [seconds, setSeconds] = React.useState(left);
  React.useEffect(() => {
    const timer = setInterval(() => setSeconds(left()), 250);
    return () => clearInterval(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return seconds > 30 ? null : <span data-voice-left="" className="shrink-0 whitespace-nowrap text-[12px] tabular-nums leading-none opacity-70">{t('voice.left').replace('{seconds}', String(seconds))}</span>;
}

export function VoiceRow({ voice, round = false }: { voice: Voice; round?: boolean }) {
  const t = useT();
  const { phase, sending } = voice;
  const hearing = phase === 'hearing';
  const now = React.useRef(voice);
  now.current = voice;
  /* Enter sends, as it does what is typed, and Esc takes it back: where one writes or where nothing is held (a dialog's
     keys are its own, a button's Enter presses it, and in a list opened by a `/` or an `@` it picks) */
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const at = event.target as Element;
      if (document.querySelector('[data-prompt-menu]') || !(at === document.body || at.closest?.('[data-prompt-shell]'))) return;
      const enter = event.key === 'Enter' && !event.shiftKey && !event.isComposing && !at.closest?.('button');
      if (!enter && (event.key !== 'Escape' || event.isComposing)) return;
      event.preventDefault();
      event.stopPropagation();
      if (enter) now.current.finish(true); else now.current.cancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const button = `flex ${round ? 'h-8 w-8' : 'h-7 w-7'} shrink-0 items-center justify-center rounded-full transition duration-150 active:scale-95`;
  const plain = `${button} border border-[color-mix(in_srgb,currentColor_16%,transparent)] hover:bg-[color-mix(in_srgb,currentColor_9%,transparent)]`;
  const turning = <Loader2 size={round ? 16 : 14} className="animate-spin" />;
  return (
    <div role="group" aria-label={t('voice.start')} data-voice-row={phase}
      className={`openfilm-voice-row flex w-full min-w-0 items-center text-[var(--voice-on,var(--text))] ${round ? 'gap-2.5' : 'gap-2'}`}>
      <Tooltip label={t('voice.cancel')} shortcut="Esc">
        <button type="button" aria-label={t('voice.cancel')} data-voice-cancel="" onClick={voice.cancel} className={plain}><X size={round ? 17 : 15} /></button>
      </Tooltip>
      <Wave voice={voice} />
      {hearing ? null : <Left voice={voice} />}
      <Tooltip label={t('voice.done')}>
        <button type="button" aria-label={t('voice.done')} aria-busy={hearing && !sending} data-voice-stop="" onClick={() => voice.finish(false)} className={plain}>
          {hearing && !sending ? turning : <Square size={round ? 11 : 10} fill="currentColor" />}
        </button>
      </Tooltip>
      <Tooltip label={t('voice.send')} shortcut="Enter">
        <button type="button" aria-label={t('voice.send')} aria-busy={hearing && sending} data-voice-send="" onClick={() => voice.finish(true)}
          className={`${button} bg-[var(--voice-send,var(--text))] text-[var(--voice-ink,var(--bg-panel))] hover:opacity-85`}>
          {hearing && sending ? turning : <ArrowUp size={round ? 18 : 16} strokeWidth={2.2} />}
        </button>
      </Tooltip>
      <span role="status" className="sr-only">{t(hearing ? 'voice.hearing' : 'voice.listening')}</span>
    </div>
  );
}
