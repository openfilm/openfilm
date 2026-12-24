/**
 * A text style of the library drawn the way the text component draws it (its CSS variables on a few words), as large
 * as its card lets them be, in the app's language: what picking it gives, not a small picture of English words.
 */
import type { Language } from 'openfilm/studio';
import * as React from 'react';
import { BUILT_IN, TEXT_COMPONENT, builtInItem, libraryUrl, pageUrl, sampleWords } from 'openfilm/studio';
import { TEXT_DEFAULTS } from '../lib/text-look.ts';

/* the display fonts the text component comes with (library/text/text/files/fonts), on Studio's page under names of
   their own, so that no font menu here takes them for fonts this computer has */
const FONTS = [['Smiley Sans', 'SmileySans.woff2', 'woff2'], ['ZCOOL KuaiLe', 'ZCOOLKuaiLe.ttf', 'truetype']] as const;
const OWN = 'OpenFilm Text ';
let fontsIn = false;
function putFontsIn(): void {
  if (fontsIn || typeof document === 'undefined') return;
  fontsIn = true;
  const style = document.createElement('style');
  style.textContent = FONTS.map(([family, file, format]) =>
    `@font-face { font-family: '${OWN}${family}'; src: url('${libraryUrl(`${TEXT_COMPONENT}/files/fonts/${file}`)}') format('${format}'); font-display: swap; }`).join('\n');
  document.head.append(style);
}
const fontOf = (font: string) => FONTS.reduce((f, [family]) => f.replaceAll(`'${family}'`, `'${OWN}${family}'`), font);

const CARD = 'radial-gradient(120% 95% at 50% 30%, #3b3c40 0%, #222326 75%)';

/* how many em a length of the box's padding is (a share of the words' size; anything else counts as none) */
const em = (v: string | undefined) => (v?.trim().endsWith('em') ? Number.parseFloat(v) || 0 : 0);
/** The box's padding at its sides and at its top and bottom, in em (`0.22em 0.6em`: 0.6 a side, 0.22 above and below). */
function padOf(pad: string): { x: number; y: number } {
  const [top, right = top, bottom = top, left = right] = pad.trim().split(/\s+/);
  return { x: em(right) + em(left), y: em(top) + em(bottom) };
}
/* how wide the words are, in em: a CJK character a whole one, a Latin letter about 0.62 */
const wordsEm = (words: string, spacing: number) => [...words].reduce((n, c) => n + (c.codePointAt(0)! >= 0x2e80 ? 1 : 0.62) + spacing, 0);

/* a motion played under the pointer again and again: in, a while shown, out */
const ROUND = 2.2;

/* the text component's own motions, read from its page once, for the cards that stand still: named `of-words-…`, their
   moves larger and their blurs smaller, so that a card this small shows which it is */
let motionsIn = false;
function putMotionsIn(page: string): void {
  if (motionsIn || typeof document === 'undefined') return;
  motionsIn = true;
  void fetch(page).then((r) => (r.ok ? r.text() : ''), () => '').then((html) => {
    if (!html) { motionsIn = false; return; }
    const style = document.createElement('style');
    style.textContent = (html.match(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g) ?? []).join('\n')
      .replace(/@keyframes\s+/g, '@keyframes of-words-')
      .replace(/(translate[XY]\(-?)([\d.]+)em/g, (_, move: string, n: string) => `${move}${(Number(n) * 2.6).toFixed(2)}em`)
      .replace(/(rotate\(-?)([\d.]+)deg/g, (_, turn: string, n: string) => `${turn}${Number(n) * 3}deg`)
      .replace(/blur\(([\d.]+)px\)/g, (_, n: string) => `blur(${(Number(n) * 0.28).toFixed(1)}px)`);
    document.head.append(style);
  });
}
/* where in each of them a card stands: on its way in, at a loop's widest, on its way out */
const POSES = [['--in', 0.45], ['--loop', 0.25], ['--out', 0.55]] as const;
function poseOf(moving: Record<string, string>): { 'data-posed': string; style: React.CSSProperties } | null {
  for (const [key, at] of POSES) {
    const name = moving[key];
    if (name && name !== 'none') return { 'data-posed': '', style: { '--posed': '1s', animation: `of-words-${name} 1s linear ${-at}s both paused` } as React.CSSProperties };
  }
  return null;
}

/**
 * Words in a look (`vars`: the text's variables, the page's own where it says none), as large as the type around them:
 * its edge, shadow and glow are in em of them. A fill of several colors lies over the edge and the shadow, as the
 * component and the captions draw it. The box behind is its caller's.
 */
function StyledWords({ vars, words, style }: { vars?: Readonly<Record<string, string>> | undefined; words: string; style?: React.CSSProperties }) {
  putFontsIn();
  const v = { ...TEXT_DEFAULTS, ...vars };
  const says = (key: string) => Boolean(v[key] && v[key] !== 'none');
  const fill: React.CSSProperties = says('--fill') ? { background: v['--fill'], WebkitBackgroundClip: 'text', backgroundClip: 'text' } : {};
  const over = says('--fill') && (Number.parseFloat(v['--stroke']!) > 0 || says('--shadow'));
  return (
    <span style={{
      display: 'inline-block', position: 'relative', whiteSpace: 'pre', lineHeight: 1.15,
      fontFamily: fontOf(v['--font']!), fontWeight: v['--weight'], fontStyle: v['--italic'], letterSpacing: v['--spacing'],
      textDecoration: v['text-decoration'], textTransform: v['text-transform'] as React.CSSProperties['textTransform'], writingMode: v['writing-mode'] as React.CSSProperties['writingMode'],
      color: v['--color'], ...(over ? {} : fill),
      WebkitTextStroke: `${v['--stroke']} ${v['--stroke-color']}`, paintOrder: 'stroke fill',
      textShadow: v['--shadow'], filter: v['--glow'], ...style,
    }}>
      {words}
      {over ? <span style={{ position: 'absolute', inset: 0, color: 'transparent', WebkitTextStroke: '0', textShadow: 'none', textDecoration: 'inherit', ...fill }}>{words}</span> : null}
    </span>
  );
}

/**
 * A text style (`vars`: its variables, none for the page's own) on a dark card, the words filling it; a motion
 * (`moving`: its variables) played on them by the text component itself while `playing`, and standing in the middle of it
 * otherwise where asked (`posed`). Fills its parent.
 * On a picture (`on`) it is seen as captions are: along its foot, as large as they are read there.
 */
export function TextStyleSample({ vars, lang, moving, playing, posed = false, words = sampleWords(lang), on }: {
  vars?: Record<string, string> | undefined; lang: Language; moving?: Record<string, string> | undefined; playing?: boolean;
  posed?: boolean;
  /** what it says (the style's sample words by default) */
  words?: string;
  /** the picture it is read on (none: the dark card) */
  on?: string | undefined;
}) {
  const v = { ...TEXT_DEFAULTS, ...vars };
  const pad = padOf(v['--box-pad']!);
  /* the words as large as the card's height and width let them be, with their box and a little room for an edge, a
     shadow or a glow */
  const long = wordsEm(words, em(v['--spacing'])), down = v['writing-mode'] !== TEXT_DEFAULTS['writing-mode'];
  const wide = (down ? 1.15 : long) + pad.x + 0.3;
  const tall = (down ? long : 1.15) + pad.y + 0.25;
  const own = moving && (playing || posed) ? builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`) : null;
  const component = playing ? own : null;
  if (posed && own) putMotionsIn(pageUrl(own));
  const { style: pose, ...stands } = (posed && moving && poseOf(moving)) || { style: undefined };
  /* the motion's page shown once its font is in and its motion started again (the drawn words stay under it till
     then, so nothing goes blank), and played from its start again each round in the same page */
  const page = React.useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = React.useState(false);
  const replay = React.useCallback(() => {
    try { for (const a of page.current?.contentDocument?.getAnimations() ?? []) a.currentTime = 0; } catch { /* not ours to reach */ }
  }, []);
  React.useEffect(() => {
    setShown(false);
    if (!component) return undefined;
    const timer = window.setInterval(replay, (ROUND + 0.5) * 1000);
    return () => window.clearInterval(timer);
  }, [component, replay]);
  const ready = () => {
    const doc = page.current?.contentDocument;
    void (doc?.fonts?.ready ?? Promise.resolve()).then(() => { replay(); setShown(true); });
  };
  const src = component
    ? `${pageUrl(component)}?vars=${encodeURIComponent(JSON.stringify({ ...vars, ...moving, '--clip-length': `${ROUND}s` }))}&words=${encodeURIComponent(words)}`
    : null;
  return (
    <span aria-hidden className={`pointer-events-none absolute inset-0 grid justify-items-center overflow-hidden [container-type:size] ${on ? 'items-end' : 'items-center'}`}
      style={{ background: CARD, ...(on ? { paddingBottom: '7%' } : {}) }}>
      {on ? <img src={on} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" /> : null}
      {src ? <iframe ref={page} title="" src={src} tabIndex={-1} onLoad={ready} className="absolute inset-0 z-[1] h-full w-full border-0"
        style={{ colorScheme: 'normal', background: CARD, opacity: shown ? 1 : 0 }} /> : null}
      <span {...stands} style={{
        position: 'relative', fontSize: `min(${(on ? 12.5 : 78 / tall).toFixed(2)}cqh, ${(88 / wide).toFixed(2)}cqw)`, lineHeight: 1,
        background: v['--box'], padding: v['--box-pad'], borderRadius: v['--box-radius'], ...pose,
      }}>
        <StyledWords vars={vars} words={words} />
      </span>
    </span>
  );
}
