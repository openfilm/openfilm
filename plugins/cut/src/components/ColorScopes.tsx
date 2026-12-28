/**
 * The scopes of the color tab: what the picture in hand is, measured, over the sliders it is graded with, and there
 * while they are scrolled. They read the picture as it is on screen (the film page's stage.scope), so they move with a
 * slider as it is dragged and with the film as it plays; folded away they read nothing.
 */
import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import type { useT } from 'openfilm/studio/react';
import type { ColorHost } from '../lib/color-files';
import { SCOPES, histogramOf, leanOf, vectorOf, waveOf, type ScopeKind, type ScopePicture, type Trace } from '../lib/scopes';
import { Segmented } from './inspector-fields';
import styles from './ColorScopes.module.css';

const OPEN = 'openfilm.inspector.scopes', KIND = 'openfilm.inspector.scope';
const kept = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* this time only */ } };

/** The least there is between two looks at the picture, ms; one that takes longer is given twice what it takes. */
const PACE = 40;
/** How often it is read though nothing says it changed, ms: what is worked on over it is done when it is. */
const AGAIN = 1000;

export function ColorScopes({ ids, host, t }: { ids: readonly string[]; host: ColorHost; t: ReturnType<typeof useT> }) {
  const [open, setOpen] = React.useState(() => kept(OPEN) === 'open');
  const [kind, setKind] = React.useState<ScopeKind>(() => SCOPES.find((k) => k === kept(KIND)) ?? 'waveform');
  const title = t('plugin.cut.inspector.scopes.title');
  /* open, the row that opened them is where one is picked: the sliders keep the room */
  return (
    <div className={styles.scopes} data-color-scopes={open ? kind : ''}>
      <div className={styles.head}>
        {open ? (
          <Segmented label={title} value={kind}
            options={SCOPES.map((k) => ({ value: k, label: t(`plugin.cut.inspector.scopes.${k}`), hint: t(`plugin.cut.inspector.scopes.${k}Tip`) }))}
            onChange={(next) => { keep(KIND, next); setKind(next as ScopeKind); }} />
        ) : null}
        <button type="button" className={open ? styles.fold : styles.unfold} aria-label={title} aria-expanded={open} onClick={() => { keep(OPEN, open ? 'folded' : 'open'); setOpen(!open); }}>
          {open ? null : <span>{title}</span>}
          <ChevronDown size={14} aria-hidden />
        </button>
      </div>
      {open ? <Scope kind={kind} ids={ids} host={host} t={t} /> : null}
    </div>
  );
}

function Scope({ kind, ids, host, t }: { kind: ScopeKind; ids: readonly string[]; host: ColorHost; t: ReturnType<typeof useT> }) {
  const screen = React.useRef<HTMLCanvasElement>(null);
  const picture = React.useRef<ScopePicture | null>(null);
  const [why, setWhy] = React.useState<'away' | 'unread' | null>(null);
  const draw = React.useCallback(() => { if (screen.current) drawScope(screen.current, kind, picture.current); }, [kind]);
  React.useLayoutEffect(() => {
    draw();
    const el = screen.current;
    if (!el) return;
    const sized = new ResizeObserver(draw);
    sized.observe(el);
    return () => sized.disconnect();
  }, [draw]);
  const drawing = React.useRef(draw);
  drawing.current = draw;
  const hand = ids.join('\n');
  React.useEffect(() => {
    let gone = false, timer = 0, of = '', seen: string | null = null, read = 0;
    const clear = () => { seen = null; if (picture.current) { picture.current = null; drawing.current(); } };
    const look = async () => {
      const began = performance.now(), all = hand.split('\n');
      /* of several, the one under the playhead */
      const id = all.find((one) => host.at?.(one) != null);
      if (id !== of) { clear(); of = id ?? ''; }
      if (!id) setWhy('away');
      else if (!document.hidden) {
        const said = await host.scope?.(id, began - read > AGAIN ? null : seen).catch(() => null);
        if (gone) return;
        if (said && 'data' in said) { seen = said.seen; read = began; picture.current = said; setWhy(null); drawing.current(); }
        else if (said && 'unread' in said) { clear(); setWhy('unread'); }
        /* none just now (it is being sought): the last stays */
        else if (picture.current) setWhy(null);
      }
      timer = window.setTimeout(() => { void look(); }, Math.max(PACE, 2 * (performance.now() - began)));
    };
    void look();
    return () => { gone = true; window.clearTimeout(timer); };
  }, [hand, host]);
  return (
    <div className={styles.screen} data-scope={kind}>
      <canvas ref={screen} role="img" aria-label={t(`plugin.cut.inspector.scopes.${kind}`)} />
      {why ? <p role="status">{t(`plugin.cut.inspector.scopes.${why}`)}</p> : null}
    </div>
  );
}

const GRID = 'rgba(255, 255, 255, .1)', LABEL = 'rgba(255, 255, 255, .42)';
const FONT = '9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
/** The colors a vectorscope marks, at three quarters of what a screen has of them. */
const TARGETS: readonly [string, number, number, number][] = [['R', 1, 0, 0], ['Yl', 1, 1, 0], ['G', 0, 1, 0], ['Cy', 0, 1, 1], ['B', 0, 0, 1], ['Mg', 1, 0, 1]];
/** Where skin lies on it, whoever's it is: a color between red and yellow. */
const SKIN = leanOf(0.8, 0.55, 0.45);

let sheet: HTMLCanvasElement | null = null;
/** A trace laid over what is drawn, in a box. */
function lay(g: CanvasRenderingContext2D, trace: Trace, x: number, y: number, w: number, h: number) {
  sheet ??= document.createElement('canvas');
  sheet.width = trace.w; sheet.height = trace.h;
  sheet.getContext('2d')?.putImageData(new ImageData(trace.data, trace.w, trace.h), 0, 0);
  g.imageSmoothingQuality = 'high';
  g.globalCompositeOperation = 'lighter';
  g.drawImage(sheet, x, y, w, h);
  g.globalCompositeOperation = 'source-over';
}

function drawScope(canvas: HTMLCanvasElement, kind: ScopeKind, picture: ScopePicture | null) {
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1, g = canvas.getContext('2d');
  if (!w || !h || !g) return;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.lineWidth = 1; g.strokeStyle = GRID; g.fillStyle = LABEL; g.font = FONT; g.textBaseline = 'middle';
  const line = (x0: number, y0: number, x1: number, y1: number) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  const sharp = (v: number) => Math.round(v) + 0.5;
  if (kind === 'vector') {
    const s = Math.min(w, h) - 12, cx = w / 2, cy = h / 2;
    for (const r of [s / 2, s / 4]) { g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.stroke(); }
    line(cx - s / 2, sharp(cy), cx + s / 2, sharp(cy)); line(sharp(cx), cy - s / 2, sharp(cx), cy + s / 2);
    const far = Math.hypot(...SKIN);
    g.strokeStyle = 'rgba(255, 200, 150, .45)';
    line(cx, cy, cx + (SKIN[0] / far) * (s / 2), cy - (SKIN[1] / far) * (s / 2));
    if (picture) lay(g, vectorOf(picture, s * dpr), cx - s / 2, cy - s / 2, s, s);
    g.strokeStyle = LABEL; g.textAlign = 'center';
    for (const [name, ...rgb] of TARGETS) {
      const [blue, red] = leanOf(...rgb), x = cx + 0.75 * blue * s, y = cy - 0.75 * red * s;
      g.strokeRect(x - 3, y - 3, 6, 6);
      g.fillText(name, x + (blue > 0 ? 12 : -12), y);
    }
    return;
  }
  if (kind === 'histogram') {
    const x0 = 8, y0 = 8, iw = w - 16, ih = h - 16;
    for (const k of [0, 0.25, 0.5, 0.75, 1]) line(sharp(x0 + iw * k), y0, sharp(x0 + iw * k), y0 + ih);
    if (!picture) return;
    const inks = ['rgba(255, 80, 70, .55)', 'rgba(80, 220, 110, .55)', 'rgba(90, 140, 255, .55)', 'rgba(235, 235, 235, .3)'];
    g.globalCompositeOperation = 'lighter';
    histogramOf(picture).forEach((of, i) => {
      g.fillStyle = inks[i]!;
      g.beginPath(); g.moveTo(x0, y0 + ih);
      of.forEach((v, level) => g.lineTo(x0 + (iw * level) / 255, y0 + ih * (1 - v)));
      g.lineTo(x0 + iw, y0 + ih); g.closePath(); g.fill();
    });
    g.globalCompositeOperation = 'source-over';
    return;
  }
  const x0 = 26, y0 = 9, iw = w - x0 - 8, ih = h - 18;
  g.textAlign = 'right';
  for (const level of [0, 25, 50, 75, 100]) { const y = sharp(y0 + ih * (1 - level / 100)); line(x0, y, x0 + iw, y); g.fillText(String(level), x0 - 5, y); }
  if (kind === 'parade') for (const k of [1, 2]) line(sharp(x0 + (iw * k) / 3), y0, sharp(x0 + (iw * k) / 3), y0 + ih);
  if (picture) lay(g, waveOf(picture, kind === 'parade', ih * dpr), x0, y0, iw, ih);
}
