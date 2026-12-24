/**
 * A title of the library as it is, drawn by its own page close up (lib/title-page): in words of the app's language as it
 * comes, and in one's own as they are typed. It stands still at its fullest moment, and is played from its beginning under
 * the pointer; what its page draws is brought up to fill the tile.
 */
import * as React from 'react';
import type { Language } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { ownLine, titleHold, titleLines, titlePage } from '@/lib/title-page';
import css from './tiles.module.css';

/** How much of the tile it fills, at the most. */
const WIDE = 0.84;
const HIGH = 0.56;

export function LiveTitle({ item, lang, own = '', playing = false, large = false }: { item: LibraryItem; lang: Language; own?: string | undefined; playing?: boolean; /** as large as the window */ large?: boolean }) {
  const holder = React.useRef<HTMLSpanElement>(null);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);
  const [drawn, setDrawn] = React.useState<readonly [number, number, number, number] | null>(null);
  const [across, setAcross] = React.useState(false);
  const [room, setRoom] = React.useState<readonly [number, number]>([0, 0]);
  React.useEffect(() => {
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    /* a page that did not come (a network that dropped it) is asked for again while its place is looked at */
    const read = () => { titlePage(item).then((text) => { if (live) setHtml(text); }, () => { if (live) again = setTimeout(read, 4000); }); };
    read();
    return () => { live = false; clearTimeout(again); };
  }, [item]);
  React.useLayoutEffect(() => {
    const el = holder.current;
    if (!el) return undefined;
    const tell = () => setRoom([el.clientWidth, el.clientHeight]);
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  React.useEffect(() => {
    const hear = ({ source, data }: MessageEvent<{ ready?: true; bar?: boolean; drawn?: [number, number, number, number] } | null>) => {
      if (!frame.current || source !== frame.current.contentWindow || !data) return;
      if (data.ready) setReady(true);
      if (data.drawn) { setDrawn(data.drawn); setAcross(Boolean(data.bar)); }
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, []);
  /* its own size: as it is made (w × h), no larger than it is ever seen here */
  const [w, h] = [item.w ?? 1920, item.h ?? 1080];
  const less = Math.min(1, 720 / w, 420 / h);
  const lines = React.useMemo(() => titleLines(item, lang, own), [item, lang, own]);
  React.useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ lines, main: ownLine(item), typed: Boolean(own), hold: titleHold(item) }, '*');
  }, [ready, lines, own, item]);
  React.useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage({ play: playing }, '*'); }, [ready, playing]);
  const [l, t, r, b] = drawn ?? [0, 0, w * less, h * less];
  const whole = Math.min((room[0] * WIDE) / Math.max(1, r - l), (room[1] * HIGH) / Math.max(1, b - t), large ? 8 : 4);
  /* a bar across the whole of a film would be a thread: its beginning is shown, large enough to be read, and it runs on */
  const bar = !large && across && (r - l) / Math.max(1, b - t) > 6 && whole * (b - t) < room[1] * 0.2;
  const near = bar ? Math.min(whole * 1.9, (room[1] * 0.3) / Math.max(1, b - t)) : whole;
  const middle = bar ? l + (room[0] * (WIDE / 2)) / near : (l + r) / 2;
  return (
    <span ref={holder} className={css.title} aria-hidden>
      {html ? <iframe ref={frame} title="" tabIndex={-1} sandbox="allow-scripts" srcDoc={html} style={{ width: w * less, height: h * less, opacity: drawn ? 1 : 0, transform: `scale(${near.toFixed(4)}) translate(${(-middle).toFixed(1)}px, ${(-(t + b) / 2).toFixed(1)}px)` }} /> : null}
    </span>
  );
}
