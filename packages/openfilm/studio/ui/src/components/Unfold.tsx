/**
 * What opens under a row and folds back into it (the sidebar's lists). It grows to its height and what is below moves
 * down with it, so one sees where it came from and where the rest went; folded, nothing of it is there.
 *
 * It is open, or not, at once as the page comes, on a page that is not in front (every tab draws its own sidebar), and
 * for whoever asked for less motion. Pressed again on its way, it turns round from where it is.
 */
import * as React from 'react';

/** The longer the way the longer it takes, from a few rows to a whole list (ms). It sets off gently: a list as long as the
    Library's that is all but open in its first frame is only seen to jump. */
const timeOf = (height: number) => Math.min(340, Math.round(170 + height * 0.32));
const EASE = 'cubic-bezier(.32, .12, .12, 1)';
const atOnce = () => document.visibilityState !== 'visible' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Unfold({ open, onOpened, rememberHeight, children, ...rest }: {
  open: boolean;
  /** When switching to Chat the rows leave immediately. Fold the space they occupied. */
  rememberHeight?: boolean;
  /** it is wholly open, as high as it will be */
  onOpened?: () => void;
} & React.HTMLAttributes<HTMLDivElement>) {
  const box = React.useRef<HTMLDivElement>(null);
  /* what is in it is there from the moment it opens until it has folded */
  const [there, setThere] = React.useState(open);
  if (open && !there) setThere(true);
  const was = React.useRef(open);
  const moving = React.useRef<Animation | null>(null);
  const height = React.useRef(0);
  React.useLayoutEffect(() => {
    if (!rememberHeight || !open || !box.current || atOnce()) return;
    const observer = new ResizeObserver(([entry]) => { height.current = entry.contentRect.height; });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [open, rememberHeight]);
  const opened = React.useRef(onOpened);
  opened.current = onOpened;
  const stop = () => { moving.current?.cancel(); moving.current = null; if (box.current) box.current.style.overflow = ''; };

  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || was.current === open) return;
    was.current = open;
    const full = el.scrollHeight || (open ? 0 : height.current);
    const from = moving.current ? el.offsetHeight : open ? 0 : full;
    stop();
    if (atOnce() || !full) { if (open) opened.current?.(); else setThere(false); return; }
    el.style.overflow = 'clip';
    const run = el.animate([{ height: `${from}px`, opacity: from / full }, { height: `${open ? full : 0}px`, opacity: open ? 1 : 0 }], { duration: timeOf(Math.abs((open ? full : 0) - from)), easing: EASE, fill: 'forwards' });
    moving.current = run;
    run.onfinish = () => {
      if (moving.current !== run) return;
      if (open) { stop(); opened.current?.(); } else setThere(false);
    };
  }, [open]);
  /* folded: held shut until what was in it is gone, then nothing holds it */
  React.useLayoutEffect(() => { if (!there) stop(); }, [there]);
  return <div {...rest} ref={box}>{there ? children : null}</div>;
}
