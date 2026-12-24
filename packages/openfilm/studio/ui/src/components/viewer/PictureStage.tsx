/**
 * A picture as large as the room between the arrows, and nearer when one looks closer: two fingers drawn apart, or two
 * presses on it, go to it where the pointer is, and then it is carried about by the hand or with two fingers. How near it
 * is stands at the foot with − and +; the number itself goes between its own size and all of it.
 *
 * `small`: a small picture of it that is there at once, seen until the large one is.
 */
import * as React from 'react';
import { Minus, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { held, isLarger, mostOf, nearer, nearOf, stepped, wholeOf, type Look, type Size } from '@/lib/picture-zoom';
import { Tooltip } from '../Tooltip';
import css from './viewer.module.css';

const MIDDLE = { x: 0, y: 0 };

export function PictureStage({ src, small, size, onBroken }: { src: string; small?: string | undefined; size?: Size | undefined; onBroken: () => void }) {
  const t = useT();
  const stage = React.useRef<HTMLDivElement>(null);
  const space = React.useRef<HTMLDivElement>(null);
  const [own, setOwn] = React.useState<Size | null>(size ?? null);
  const [room, setRoom] = React.useState<Size | null>(null);
  /* none: all of it, however large the window is made */
  const [look, setLook] = React.useState<Look | null>(null);
  const [easy, setEasy] = React.useState(false);
  const [there, setThere] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = space.current;
    if (!el) return undefined;
    const tell = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const whole = own && room ? wholeOf(own, room) : 1;
  const now: Look = own && room && look ? held({ ...look, scale: Math.max(look.scale, whole) }, own, room) : { scale: whole, ...MIDDLE };
  const larger = Boolean(own && room && isLarger(now, own, room));
  /* as it is this moment, for what comes faster than it is drawn (two fingers on a trackpad) */
  const live = React.useRef(now);
  live.current = now;
  const go = (scale: number, at: { x: number; y: number } = MIDDLE, slowly = false) => {
    if (!own || !room) return;
    const next = nearer(live.current, scale, at, own, room);
    live.current = next;
    setEasy(slowly);
    setLook(next.scale <= whole * 1.001 ? null : next);
  };
  const carry = (x: number, y: number) => {
    if (!own || !room) return;
    live.current = held({ ...live.current, x: live.current.x + x, y: live.current.y + y }, own, room);
    setEasy(false);
    setLook(live.current);
  };
  /* where the pointer is, from the middle of the room */
  const from = (event: { clientX: number; clientY: number }) => {
    const box = space.current!.getBoundingClientRect();
    return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
  };
  const near = nearOf(whole);
  const turn = (at = MIDDLE) => go(look ? whole : near, at, true);
  const step = (closer: boolean) => go(stepped(live.current.scale, closer), MIDDLE, true);
  const does = { go, carry, from, turn, step, larger };
  const latest = React.useRef(does);
  latest.current = does;

  React.useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    /* heard here and not by React, which would let the page under it scroll */
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const now = latest.current;
      if (event.ctrlKey || event.metaKey) now.go(live.current.scale * Math.exp(-Math.min(40, Math.max(-40, event.deltaY)) / 100), now.from(event));
      else if (now.larger) now.carry(-event.deltaX, -event.deltaY);
    };
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || (event.target as Element | null)?.closest?.('input, textarea')) return;
      const does = { '+': () => latest.current.step(true), '=': () => latest.current.step(true), '-': () => latest.current.step(false), 0: () => latest.current.turn() }[event.key];
      if (!does) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      does();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', key, true);
    return () => { el.removeEventListener('wheel', wheel); window.removeEventListener('keydown', key, true); };
  }, []);

  const box = own && room ? { width: own.w * now.scale, height: own.h * now.scale, transform: `translate(calc(-50% + ${now.x}px), calc(-50% + ${now.y}px))` } : null;
  const says = t(look ? 'viewer.whole' : near === 1 ? 'viewer.own' : 'viewer.twice');
  return (
    <div ref={stage} className={css.picture} data-viewer-room="">
      <div ref={space} className={css.room} data-viewer-room="">
        <div className={css.held} style={box ?? { visibility: 'hidden' }} data-easy={easy || undefined} data-larger={larger || undefined} data-viewer-held=""
          onDoubleClick={(event) => turn(from(event))}
          onPointerDown={(event) => {
            if (event.button !== 0 || !larger) return;
            event.preventDefault();
            const el = event.currentTarget;
            try { el.setPointerCapture(event.pointerId); } catch { /* it is up again already */ }
            let at = { x: event.clientX, y: event.clientY };
            const move = (to: PointerEvent) => { carry(to.clientX - at.x, to.clientY - at.y); at = { x: to.clientX, y: to.clientY }; };
            const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', up);
            el.addEventListener('pointercancel', up);
          }}>
          {small && !there ? <img src={small} alt="" draggable={false} /> : null}
          <img src={src} alt="" draggable={false} style={there ? undefined : { opacity: 0 }} onError={onBroken}
            onLoad={(event) => {
              const picture = event.currentTarget;
              /* a drawing may have no size of its own: as large as the room then */
              if (picture.naturalWidth && picture.naturalHeight) setOwn({ w: picture.naturalWidth, h: picture.naturalHeight }); else if (!own && room) setOwn(room);
              void picture.decode().then(() => setThere(true), () => setThere(true));
            }} />
        </div>
      </div>
      {box ? (
        <div className={css.near} data-viewer-near="">
          <button type="button" aria-label={t('viewer.further')} disabled={!look} onMouseDown={(event) => event.preventDefault()} onClick={() => step(false)}><Minus size={14} strokeWidth={2} /></button>
          <Tooltip label={says} shortcut="0"><button type="button" aria-label={says} onMouseDown={(event) => event.preventDefault()} onClick={() => turn()}>{Math.round(now.scale * 100)}%</button></Tooltip>
          <button type="button" aria-label={t('viewer.nearer')} disabled={now.scale >= mostOf(whole) - 1e-3} onMouseDown={(event) => event.preventDefault()} onClick={() => step(true)}><Plus size={14} strokeWidth={2} /></button>
        </div>
      ) : null}
    </div>
  );
}
