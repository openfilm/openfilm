/** An effect, a transition or a template of one's own, drawn by its own page behind the guard (src/own-page.mjs): still at its fullest moment, playing under the pointer. */
import * as React from 'react';
import { Blocks } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { materialWords } from '@/i18n/materials';
import type { OwnFile } from '@/lib/library-wall';
import { ownPageText, tellPageFacts } from '@/lib/own-page';
import { packKindOf } from '@/lib/own-packs';
import { PLAIN } from '@/lib/plain-picture';
import { handedPage } from '../../../../../src/own-page.mjs';
import { useSeenOn } from './seen-on';
import css from './tiles.module.css';

/** Of its length: where a title is whole, and a transition covers the picture without hiding it. */
const fullest = (file: OwnFile): number => (packKindOf(file.path) === 'transition' ? 0.36 : 0.5);

export function OwnPage({ file, playing }: { file: OwnFile; playing: boolean }) {
  const words = materialWords(useLanguage());
  const on = useSeenOn() ?? PLAIN;
  const holder = React.useRef<HTMLSpanElement>(null), frame = React.useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = React.useState<string | null | undefined>(undefined);
  const [size, setSize] = React.useState<{ w: number; h: number } | null>(null);
  const [room, setRoom] = React.useState<readonly [number, number]>([0, 0]);
  React.useEffect(() => { let live = true; setSize(null); setHtml(undefined); ownPageText(file).then((text) => { if (live) setHtml(handedPage(text)); }, () => { if (live) setHtml(null); }); return () => { live = false; }; }, [file]);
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
    const hear = ({ source, data }: MessageEvent<{ page?: { seconds: number; w: number; h: number } | null } | null>) => {
      if (!frame.current || source !== frame.current.contentWindow || !data || !('page' in data)) return;
      if (!data.page) { setHtml(null); return; }
      tellPageFacts(file, data.page);
      setSize({ w: data.page.w || 1920, h: data.page.h || 1080 });
      frame.current.contentWindow?.postMessage({ at: fullest(file) }, '*');
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, [file]);
  React.useEffect(() => { if (size) frame.current?.contentWindow?.postMessage({ play: playing }, '*'); }, [playing, size]);
  const { w, h } = size ?? { w: 1920, h: 1080 };
  const less = Math.min(room[0] / w, room[1] / h) || 0.1;
  if (html === null) return <span className={css.unread} title={words.notThis}><Blocks size={24} strokeWidth={1.4} aria-hidden /><small>{words.notThis}</small></span>;
  return (
    <span ref={holder} className={css.page} aria-hidden>
      <img src={on} alt="" draggable={false} />
      {html ? <iframe ref={frame} title="" tabIndex={-1} sandbox="allow-scripts" srcDoc={html} style={{ width: w, height: h, opacity: size ? 1 : 0, transform: `translate(-50%, -50%) scale(${less.toFixed(4)})` }} /> : null}
    </span>
  );
}
