/**
 * What words are painted with, as the inspector's fields hold it: a fill of several colors, an edge, a box behind, a
 * shadow, a glow. Each is read from the CSS of the text's variables (lib/text-look) and written back to it. A look made
 * elsewhere may say more than the fields do (three shadows one under another): a change then moves all of it, so the
 * look stays what it is.
 *
 * Lengths are in em of the words, so a look is the same on words of any size. Pure: no React, no DOM.
 */

type Vars = Readonly<Record<string, string>>;

const round = (n: number, by = 1000) => Math.round(n * by) / by || 0;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const em = (n: number) => (round(n, 10000) ? `${round(n, 10000)}em` : '0');

/** `text` cut at `sep` where no bracket is open. */
function cut(text: string, sep: ',' | ' '): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (!depth && (sep === ' ' ? /\s/.test(ch!) : ch === sep)) { out.push(text.slice(from, i)); from = i + 1; }
  }
  out.push(text.slice(from));
  return out.map((part) => part.trim()).filter(Boolean);
}

/** A length in em (`0.2em`, `0`; a px of words about 100 px large); null for anything else. */
function emOf(value: string | undefined): number | null {
  const m = /^(-?(?:\d+\.?\d*|\.\d+))(em|px)?$/i.exec(value?.trim() ?? '');
  if (!m) return null;
  const n = Number(m[1]);
  return m[2]?.toLowerCase() === 'px' ? n / 100 : m[2] || !n ? n : null;
}

/* ── colors ─────────────────────────────────────────────────────────────── */

const NAMED: Vars = { white: '#ffffff', black: '#000000', red: '#ff0000', yellow: '#ffff00', blue: '#0000ff', green: '#008000', orange: '#ffa500', gold: '#ffd700', transparent: '#00000000' };
const two = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');

/** A color and how much of it covers what is under it (0–1); null for what is not one color. */
export interface Ink { color: string; alpha: number }
export function inkOf(css: string | undefined): Ink | null {
  const v = (css ?? '').trim().toLowerCase();
  const hex = NAMED[v] ?? v;
  if (/^#[\da-f]{3,4}$/.test(hex)) return inkOf(`#${[...hex.slice(1)].map((c) => c + c).join('')}`);
  if (/^#[\da-f]{6}$/.test(hex)) return { color: hex, alpha: 1 };
  if (/^#[\da-f]{8}$/.test(hex)) return { color: hex.slice(0, 7), alpha: round(Number.parseInt(hex.slice(7), 16) / 255, 100) };
  const m = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(v);
  const parts = m?.[2]!.split(/[\s,/]+/).filter(Boolean) ?? [];
  if (!m || parts.length < 3 || parts.length > 4) return null;
  const part = (s: string, of: number) => Number.parseFloat(s) * (s.endsWith('%') ? of / 100 : 1);
  const alpha = parts[3] == null ? 1 : clamp(part(parts[3], 1), 0, 1);
  const [a, b, c] = m[1] === 'rgb' ? parts.slice(0, 3).map((s) => part(s, 255)) : hsl(Number.parseFloat(parts[0]!), part(parts[1]!, 1), part(parts[2]!, 1));
  return [a, b, c, alpha].every(Number.isFinite) ? { color: `#${two(a!)}${two(b!)}${two(c!)}`, alpha: round(alpha, 100) } : null;
}
function hsl(h: number, s: number, l: number): number[] {
  const f = (n: number) => { const k = (n + h / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [f(0), f(8), f(4)];
}

/** An ink as CSS: `#rrggbb`, with its share as two more digits when it does not cover. */
export const inkCss = ({ color, alpha }: Ink): string => (alpha >= 1 ? color : `${color}${two(clamp(alpha, 0, 1) * 255)}`);
/** Nothing is seen of it: no color, or none of it left. */
const clear = (css: string | undefined) => !css || css === 'none' || inkOf(css)?.alpha === 0;

/* ── a fill of several colors ───────────────────────────────────────────── */

/** Colors one after another along a line: `angle` as CSS counts it (0 up, 90 to the right), each at its place (0–100). */
export interface Gradient { angle: number; stops: { color: string; at: number }[] }
/** How many colors one may have. */
export const GRADIENT_COLORS = 5;

const SIDES: Readonly<Record<string, number>> = {
  'to top': 0, 'to top right': 45, 'to right top': 45, 'to right': 90, 'to bottom right': 135, 'to right bottom': 135, 'to bottom': 180, 'to bottom left': 225, 'to left bottom': 225, 'to left': 270, 'to top left': 315, 'to left top': 315,
};

/** The fill's colors (`--fill`); null when it is one color. A fill the fields cannot make (a round one) gives its colors from top to bottom. */
export function gradientOf(fill: string | undefined): Gradient | null {
  const first = cut(fill ?? '', ',')[0] ?? '';
  const m = /^(?:repeating-)?(linear|radial|conic)-gradient\((.*)\)$/is.exec(first);
  if (!m) return null;
  const parts = cut(m[2]!, ',');
  let angle = 180;
  const turn = /^(-?[\d.]+)(deg|turn|rad)$/i.exec(parts[0] ?? '');
  if (turn) angle = Number(turn[1]) * { deg: 1, turn: 360, rad: 180 / Math.PI }[turn[2]!.toLowerCase() as 'deg' | 'turn' | 'rad'];
  else angle = SIDES[(parts[0] ?? '').toLowerCase().replace(/\s+/g, ' ')] ?? angle;
  const stops: { color: string; at: number | null }[] = [];
  for (const part of parts) {
    const [color, ...places] = cut(part, ' ');
    const ink = inkOf(color);
    if (!ink) continue;
    const at = places.filter((p) => /^-?[\d.]+%$/.test(p)).map((p) => clamp(Number.parseFloat(p), 0, 100));
    for (const one of at.length ? at : [null]) stops.push({ color: inkCss(ink), at: one });
  }
  if (stops.length < 2) return null;
  /* a color with no place of its own: evenly between its neighbours */
  stops[0]!.at ??= 0;
  stops[stops.length - 1]!.at ??= 100;
  for (let i = 1; i < stops.length; i++) {
    if (stops[i]!.at != null) { stops[i]!.at = Math.max(stops[i]!.at!, stops[i - 1]!.at!); continue; }
    let to = i;
    while (stops[to]!.at == null) to++;
    const from = stops[i - 1]!.at!;
    stops[i]!.at = from + (stops[to]!.at! - from) / (to - i + 1);
  }
  return { angle: round(((angle % 360) + 360) % 360, 10), stops: stops.map((s) => ({ color: s.color, at: round(s.at!, 10) })) };
}

export function gradientCss({ angle, stops }: Gradient): string {
  const sorted = [...stops].sort((a, b) => a.at - b.at);
  return `linear-gradient(${round(((angle % 360) + 360) % 360, 10)}deg, ${sorted.map((s) => `${s.color} ${round(clamp(s.at, 0, 100), 10)}%`).join(', ')})`;
}

/** The color the fill has at `at` (0–100), between the two it lies between. */
export function gradientAt({ stops }: Gradient, at: number): string {
  const sorted = [...stops].sort((a, b) => a.at - b.at);
  const after = sorted.findIndex((s) => s.at >= at);
  if (after <= 0) return (after ? sorted[sorted.length - 1]! : sorted[0]!).color;
  const a = sorted[after - 1]!, b = sorted[after]!;
  const k = (at - a.at) / (b.at - a.at || 1), p = inkOf(a.color)!, q = inkOf(b.color)!;
  const mix = (i: number) => { const of = (c: string) => Number.parseInt(c.slice(i, i + 2), 16); return two(of(p.color) + (of(q.color) - of(p.color)) * k); };
  return inkCss({ color: `#${mix(1)}${mix(3)}${mix(5)}`, alpha: round(p.alpha + (q.alpha - p.alpha) * k, 100) });
}

/** The words in several colors: under a fill they have none of their own. */
export const gradientVars = (g: Gradient): Record<string, string> => ({ '--fill': gradientCss(g), '--color': 'transparent' });
/** The words in one color. */
export const colorVars = (color: string): Record<string, string> => ({ '--color': color, '--fill': 'none' });
/** A second color picked for words of one: from it down to a warm one (white and light words), or up to a light one. */
export function gradientFrom(color: string | undefined): Gradient {
  const ink = inkOf(color);
  const from = ink && ink.alpha > 0 ? ink.color : '#ffffff';
  const light = [1, 3, 5].reduce((n, i) => n + Number.parseInt(from.slice(i, i + 2), 16), 0) / 765;
  return { angle: 180, stops: light > 0.75 ? [{ color: from, at: 0 }, { color: '#ffc93d', at: 100 }] : [{ color: '#ffffff', at: 0 }, { color: from, at: 100 }] };
}

/* ── an edge ────────────────────────────────────────────────────────────── */

/** The line around the letters: how thick (em), its ink. Null: none. */
export interface Edge extends Ink { width: number }
export const EDGE: Edge = { width: 0.06, color: '#000000', alpha: 1 };
export function edgeOf(vars: Vars): Edge | null {
  const width = emOf(vars['--stroke']) ?? 0;
  return width > 0 ? { width, ...(inkOf(vars['--stroke-color']) ?? { color: '#000000', alpha: 1 }) } : null;
}
export const edgeVars = (edge: Edge | null): Record<string, string> => ({ '--stroke': edge ? em(edge.width) : '0', '--stroke-color': edge ? inkCss(edge) : '#000000' });

/* ── a box behind ───────────────────────────────────────────────────────── */

/** The box behind the words: its ink, its room beside them (`across`) and over and under them (`down`), its corners (em). */
export interface Plate extends Ink { across: number; down: number; radius: number }
export const PLATE: Plate = { color: '#000000', alpha: 0.6, across: 0.55, down: 0.25, radius: 0.18 };
export function plateOf(vars: Vars): Plate | null {
  const box = vars['--box'];
  if (clear(box)) return null;
  const pads = cut(vars['--box-pad'] ?? '0', ' ').map((p) => emOf(p) ?? 0);
  return {
    /* a box of several colors: its first, until one is picked for it */
    ...(inkOf(box) ?? inkOf(gradientOf(box)?.stops[0]!.color) ?? { color: '#000000', alpha: 1 }),
    down: pads[0] ?? 0, across: pads[1] ?? pads[0] ?? 0, radius: emOf(cut(vars['--box-radius'] ?? '0', ' ')[0]) ?? 0,
  };
}
/** `from`: what the box is now. Its ink is written only when it is another (a box of several colors keeps them as its room changes). */
export function plateVars(plate: Plate | null, from?: Vars): Record<string, string> {
  if (!plate) return { '--box': 'transparent', '--box-pad': '0', '--box-radius': '0' };
  const was = from ? plateOf(from) : null;
  const same = was && was.color === plate.color && was.alpha === plate.alpha;
  const pads = [em(plate.down), em(plate.across)];
  return { '--box': same ? from!['--box']! : inkCss(plate), '--box-pad': pads[0] === pads[1] ? pads[0]! : pads.join(' '), '--box-radius': em(plate.radius) };
}

/* ── a shadow ───────────────────────────────────────────────────────────── */

/** The words' shadow: how far from them and which way (degrees, clockwise from the right: 45 is down to the right), how soft (em). */
export interface Shadow extends Ink { blur: number; distance: number; angle: number }
export const SHADOW: Shadow = { color: '#000000', alpha: 0.6, blur: 0.12, distance: 0.08, angle: 45 };

interface Cast extends Ink { x: number; y: number; blur: number }
function castsOf(css: string | undefined): Cast[] {
  if (!css || css === 'none') return [];
  return cut(css, ',').flatMap((one) => {
    const parts = cut(one, ' ');
    const lengths = parts.map(emOf).filter((n): n is number => n != null);
    if (lengths.length < 2) return [];
    const ink = parts.map(inkOf).find(Boolean) ?? { color: '#000000', alpha: 1 };
    return [{ x: lengths[0]!, y: lengths[1]!, blur: lengths[2] ?? 0, ...ink }];
  });
}
const far = (c: Cast) => Math.hypot(c.x, c.y);
/** The one of several the fields show: the farthest from the words. */
const main = (casts: readonly Cast[]) => casts.reduce((a, c) => (far(c) > far(a) ? c : a));

/** Null: none, or none that is seen. */
export function shadowOf(vars: Vars): Shadow | null {
  const casts = castsOf(vars['--shadow']).filter((c) => c.alpha > 0);
  if (!casts.length) return null;
  const one = main(casts);
  const angle = far(one) > 0.0005 ? (Math.atan2(one.y, one.x) * 180) / Math.PI : SHADOW.angle;
  return { color: one.color, alpha: one.alpha, blur: round(one.blur), distance: round(far(one)), angle: Math.round(angle) };
}
/** `from`: what the shadow is now. Several shadows change together: farther, turned, softer by as much; those of the shown one's color take the new color. */
export function shadowVars(shadow: Shadow | null, from?: Vars): Record<string, string> {
  if (!shadow) return { '--shadow': 'none' };
  const was = from ? shadowOf(from) : null;
  const casts = was ? castsOf(from!['--shadow']).filter((c) => c.alpha > 0) : [];
  const one: Cast = casts.length ? main(casts) : { x: 0, y: 0, blur: shadow.blur, color: shadow.color, alpha: shadow.alpha };
  const reach = far(one), turn = ((shadow.angle - (was?.angle ?? shadow.angle)) * Math.PI) / 180;
  /* right under the words it still knows which way it went */
  const distance = shadow.distance || (shadow.angle === SHADOW.angle ? 0 : 0.001);
  const place = (c: Cast): [number, number] => {
    /* one that was right under the words goes out by itself, the others stay where they are */
    if (reach < 0.0005) return c === one ? [distance * Math.cos((shadow.angle * Math.PI) / 180), distance * Math.sin((shadow.angle * Math.PI) / 180)] : [c.x, c.y];
    const k = distance / reach;
    return [(c.x * Math.cos(turn) - c.y * Math.sin(turn)) * k, (c.x * Math.sin(turn) + c.y * Math.cos(turn)) * k];
  };
  const css = (casts.length ? casts : [one]).map((c) => {
    const [x, y] = place(c);
    const theirs = c.color === one.color && c.alpha === one.alpha;
    return `${em(x)} ${em(y)} ${em(Math.max(0, c.blur + shadow.blur - one.blur))} ${inkCss(theirs ? shadow : c.color === one.color ? { ...c, color: shadow.color } : c)}`;
  });
  return { '--shadow': css.join(', ') };
}

/* ── a glow ─────────────────────────────────────────────────────────────── */

/** Light around the words: its color, how far it goes (em), how strong (0–100: from 50 on it is laid twice). */
export interface Glow { color: string; range: number; strength: number }
export const GLOW: Glow = { color: '#ffd54a', range: 0.2, strength: 60 };
export function glowOf(vars: Vars): Glow | null {
  const lights = [...(vars['--glow'] ?? '').matchAll(/drop-shadow\(((?:[^()]|\([^()]*\))*)\)/gi)].flatMap((m) => castsOf(m[1])).filter((c) => c.alpha > 0);
  if (!lights.length) return null;
  const [first, second] = lights;
  return { color: first!.color, range: round(Math.max(...lights.map((l) => l.blur))), strength: Math.round(second ? 50 + second.alpha * 50 : first!.alpha * 50) };
}
export function glowVars(glow: Glow | null): Record<string, string> {
  if (!glow || glow.strength <= 0) return { '--glow': 'none' };
  const light = (alpha: number) => `drop-shadow(0 0 ${em(glow.range)} ${inkCss({ color: glow.color, alpha: clamp(alpha, 0, 1) })})`;
  return { '--glow': glow.strength > 50 ? `${light(1)} ${light((glow.strength - 50) / 50)}` : light(glow.strength / 50) };
}
