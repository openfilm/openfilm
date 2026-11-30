/**
 * The backgrounds a profile's page has at its top: drawn here, not uploaded. Each is a style (soft colour, aurora, waves,
 * contour lines, halftone, bokeh, low poly, a retro grid, film frames) in a palette, drawn as an SVG from its own seed,
 * so the same name draws the same picture everywhere, crisp at any size. A page that chose none has the one its @name
 * picks. The Community keeps only the chosen name (`banner`).
 */

const W = 1500;
const H = 500;

interface Palette { base: string; colors: readonly [string, string, string]; ink: string }
const PALETTES = {
  violet: { base: '#100c20', colors: ['#7b5cff', '#c04cff', '#3d5afe'], ink: '#e6e0ff' },
  ember: { base: '#170a06', colors: ['#ff7a3d', '#ff3d5a', '#ffb347'], ink: '#ffe6d1' },
  forest: { base: '#07120c', colors: ['#2fbf71', '#0f8a5f', '#b5e655'], ink: '#dcf7e6' },
  ocean: { base: '#06101b', colors: ['#1fb6ff', '#2f5bff', '#2de2e6'], ink: '#d8f2ff' },
  sand: { base: '#151009', colors: ['#e8b45a', '#c9783a', '#f4d58d'], ink: '#fff2d9' },
  rose: { base: '#180912', colors: ['#ff5fa2', '#c2185b', '#ff9a8b'], ink: '#ffe3ee' },
  slate: { base: '#0c1016', colors: ['#6b7f9e', '#9fb3cf', '#3a4864'], ink: '#e8eef7' },
  aurora: { base: '#061218', colors: ['#2de2b1', '#7c4dff', '#00b4d8'], ink: '#dcfff5' },
  neon: { base: '#0a0613', colors: ['#00e5ff', '#ff2bd6', '#7a5cff'], ink: '#f1eaff' },
  sunset: { base: '#150914', colors: ['#ff8a3d', '#ff4f7b', '#8c4dff'], ink: '#ffe9d9' },
  mono: { base: '#0d0d0f', colors: ['#6e6e78', '#a2a2ad', '#3a3a42'], ink: '#f3f3f6' },
} as const satisfies Record<string, Palette>;
type PaletteName = keyof typeof PALETTES;

/** every background there is, in the order they are offered */
export const BACKGROUNDS = [
  'mesh-violet', 'mesh-ember', 'mesh-ocean', 'mesh-rose', 'mesh-aurora', 'mesh-sunset',
  'aurora-aurora', 'aurora-forest', 'aurora-neon', 'aurora-violet',
  'waves-ocean', 'waves-sunset', 'waves-sand', 'waves-violet',
  'contour-slate', 'contour-forest', 'contour-ember', 'contour-ocean',
  'bokeh-sunset', 'bokeh-violet', 'bokeh-sand', 'bokeh-ocean',
  'halftone-neon', 'halftone-rose', 'halftone-mono',
  'lowpoly-ocean', 'lowpoly-violet', 'lowpoly-sunset',
  'grid-neon', 'grid-sunset',
  'film-mono', 'film-sand',
] as const;
export type Background = (typeof BACKGROUNDS)[number];

/* the eight bands pages could choose before, drawn as the backgrounds most like them */
const BEFORE: Record<string, Background> = {
  dusk: 'mesh-violet', ember: 'mesh-ember', forest: 'aurora-forest', ocean: 'mesh-ocean',
  sand: 'waves-sand', rose: 'mesh-rose', slate: 'contour-slate', aurora: 'aurora-aurora',
};

const isBackground = (name: string): name is Background => (BACKGROUNDS as readonly string[]).includes(name);

/** The background a page shows: the one chosen, else the one its @name picks (the same every time). */
export function backgroundOf(name: string, chosen?: string | null): Background {
  if (chosen && isBackground(chosen)) return chosen;
  if (chosen && BEFORE[chosen]) return BEFORE[chosen]!;
  return BACKGROUNDS[hash(name.toLowerCase()) % BACKGROUNDS.length]!;
}

const drawn = new Map<Background, string>();
/** The background as CSS draws it: its picture (an SVG) over its darkest colour. */
export function backgroundCss(background: Background): { backgroundColor: string; backgroundImage: string; backgroundSize: string; backgroundPosition: string } {
  let url = drawn.get(background);
  if (!url) {
    url = `url("data:image/svg+xml,${encodeURIComponent(backgroundSvg(background))}")`;
    drawn.set(background, url);
  }
  return { backgroundColor: paletteOf(background).base, backgroundImage: url, backgroundSize: 'cover', backgroundPosition: 'center' };
}

const paletteOf = (background: Background): Palette => PALETTES[background.split('-')[1] as PaletteName];

/** The background's picture: an SVG three wide by one high, filling whatever it is shown in. */
export function backgroundSvg(background: Background): string {
  const [style] = background.split('-') as [string];
  const p = paletteOf(background);
  const r = seeded(background);
  switch (style) {
    case 'mesh': return mesh(r, p);
    case 'aurora': return aurora(r, p);
    case 'waves': return waves(r, p);
    case 'contour': return contour(r, p);
    case 'bokeh': return bokeh(r, p);
    case 'halftone': return halftone(r, p);
    case 'lowpoly': return lowpoly(r, p);
    case 'grid': return retroGrid(r, p);
    default: return film(r, p);
  }
}

/* —— the styles —— */

type Random = () => number;

/* soft colour: a few large blurred lights over the palette's darkest, with grain */
function mesh(r: Random, p: Palette): string {
  const lights = Array.from({ length: 5 }, (_, i) => {
    const c = mix(p.colors[i % 3], p.base, 0.25 + r() * 0.25);
    return `<ellipse cx="${n(r() * W)}" cy="${n(r() * H)}" rx="${n(W * (0.12 + r() * 0.18))}" ry="${n(H * (0.35 + r() * 0.4))}" fill="${c}" opacity="${f2(0.5 + r() * 0.4)}"/>`;
  }).join('');
  return svg(`${rect(p.base)}<g filter="url(#b)">${lights}</g>${GRAIN}${VIGNETTE}`, `${blur('b', 85)}${GRAIN_DEF}${VIGNETTE_DEF}`);
}

/* aurora: bands of light across a night sky, and its stars */
function aurora(r: Random, p: Palette): string {
  const stars = Array.from({ length: 80 }, () => `<circle cx="${n(r() * W)}" cy="${n(r() * H * 0.8)}" r="${f2(0.5 + r() * 1.2)}" fill="${p.ink}" opacity="${f2(0.15 + r() * 0.55)}"/>`).join('');
  const bands = p.colors.map((c, i) => {
    const y0 = H * (0.25 + i * 0.16 + r() * 0.12);
    const amp = H * (0.1 + r() * 0.14);
    const ph = r() * Math.PI * 2;
    const k = ((1 + r() * 1.3) * Math.PI * 2) / W;
    let d = '';
    for (let x = -120; x <= W + 120; x += 40) d += `${d ? 'L' : 'M'}${x} ${n(y0 + amp * Math.sin(x * k + ph) + amp * 0.35 * Math.sin(x * k * 2.4 + ph * 1.7))}`;
    return `<path d="${d}" fill="none" stroke="${c}" stroke-width="${n(80 + r() * 90)}" stroke-linecap="round" opacity=".5" filter="url(#a)"/>`
      + `<path d="${d}" fill="none" stroke="${mix(c, p.ink, 0.45)}" stroke-width="4" opacity=".35" filter="url(#c)"/>`;
  }).join('');
  const sky = `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.base}"/><stop offset="1" stop-color="${mix(p.base, p.colors[2], 0.2)}"/></linearGradient>`;
  return svg(`${rect('url(#s)')}${stars}${bands}${GRAIN}${VIGNETTE}`, `${sky}${blur('a', 30)}${blur('c', 3)}${GRAIN_DEF}${VIGNETTE_DEF}`);
}

/* waves: layers of hills or sea under a low sun, the nearest darkest */
function waves(r: Random, p: Palette): string {
  const sun = { x: W * (0.2 + r() * 0.6), y: H * (0.3 + r() * 0.1) };
  let layers = '';
  const count = 6;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const y0 = H * (0.44 + t * 0.48);
    const a1 = 12 + r() * 22 - t * 4;
    const k1 = ((1 + r() * 2) * Math.PI * 2) / W;
    const p1 = r() * 6.28;
    const a2 = 4 + r() * 8;
    const k2 = k1 * (2.4 + r());
    const p2 = r() * 6.28;
    let d = `M0 ${H}`;
    for (let x = 0; x <= W; x += 25) d += `L${x} ${n(y0 + a1 * Math.sin(x * k1 + p1) + a2 * Math.sin(x * k2 + p2))}`;
    layers += `<path d="${d}L${W} ${H}Z" fill="${mix(mix(p.colors[i % 2 ? 2 : 0], p.colors[1], t), p.base, 0.3 + t * 0.55)}"/>`;
  }
  const defs = `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(p.colors[1], p.base, 0.72)}"/><stop offset=".6" stop-color="${mix(p.colors[0], p.base, 0.4)}"/></linearGradient>`
    + `<radialGradient id="l"><stop offset="0" stop-color="${p.colors[0]}" stop-opacity=".55"/><stop offset="1" stop-color="${p.colors[0]}" stop-opacity="0"/></radialGradient>`;
  return svg(`${rect('url(#s)')}<circle cx="${n(sun.x)}" cy="${n(sun.y)}" r="${n(H * 0.45)}" fill="url(#l)"/><circle cx="${n(sun.x)}" cy="${n(sun.y)}" r="${n(H * 0.12)}" fill="${mix(p.ink, p.colors[0], 0.35)}" opacity=".92"/>${layers}${GRAIN}`,
    `${defs}${GRAIN_DEF}`);
}

/* contour lines: a map's heights, every fourth line stronger */
function contour(r: Random, p: Palette): string {
  const bumps = Array.from({ length: 6 }, () => ({ x: r() * W, y: r() * H, s: H * (0.22 + r() * 0.45), a: (r() < 0.4 ? -1 : 1) * (0.6 + r() * 0.8) }));
  const ph = r() * 6.28;
  const height = (x: number, y: number) => bumps.reduce((v, b) => v + b.a * Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.s * b.s)), 0) + 0.16 * Math.sin(x / 170 + ph) * Math.cos(y / 120 - ph);
  const GX = 75;
  const GY = 25;
  const cw = W / GX;
  const ch = H / GY;
  const v: number[] = [];
  for (let j = 0; j <= GY; j++) for (let i = 0; i <= GX; i++) v.push(height(i * cw, j * ch));
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const levels = 14;
  let lines = '';
  for (let k = 0; k < levels; k++) {
    const th = lo + ((k + 0.5) / levels) * (hi - lo);
    let d = '';
    for (let j = 0; j < GY; j++) {
      for (let i = 0; i < GX; i++) {
        const a = v[j * (GX + 1) + i]!;
        const b = v[j * (GX + 1) + i + 1]!;
        const c = v[(j + 1) * (GX + 1) + i + 1]!;
        const e = v[(j + 1) * (GX + 1) + i]!;
        const x = i * cw;
        const y = j * ch;
        /* where the level crosses each edge of the cell: top, right, bottom, left */
        const cross: Array<[number, number]> = [];
        if ((a < th) !== (b < th)) cross.push([x + ((th - a) / (b - a)) * cw, y]);
        if ((b < th) !== (c < th)) cross.push([x + cw, y + ((th - b) / (c - b)) * ch]);
        if ((e < th) !== (c < th)) cross.push([x + ((th - e) / (c - e)) * cw, y + ch]);
        if ((a < th) !== (e < th)) cross.push([x, y + ((th - a) / (e - a)) * ch]);
        for (let q = 0; q + 1 < cross.length; q += 2) d += `M${Math.round(cross[q]![0])} ${Math.round(cross[q]![1])}L${Math.round(cross[q + 1]![0])} ${Math.round(cross[q + 1]![1])}`;
      }
    }
    const strong = k % 4 === 3;
    if (d) lines += `<path d="${d}" stroke="${mix(p.colors[0], p.ink, (k / levels) * 0.55)}" stroke-width="${strong ? 2.2 : 1.2}" opacity="${f2(0.22 + (k / levels) * 0.45 + (strong ? 0.12 : 0))}"/>`;
  }
  const top = bumps.reduce((best, b) => (b.a > best.a ? b : best), bumps[0]!);
  const glow = `<radialGradient id="l"><stop offset="0" stop-color="${p.colors[2]}" stop-opacity=".45"/><stop offset="1" stop-color="${p.colors[2]}" stop-opacity="0"/></radialGradient>`;
  return svg(`${rect(p.base)}<ellipse cx="${n(top.x)}" cy="${n(top.y)}" rx="${n(W * 0.4)}" ry="${n(H * 0.8)}" fill="url(#l)"/><g fill="none" stroke-linecap="round">${lines}</g>${VIGNETTE}`, `${glow}${VIGNETTE_DEF}`);
}

/* bokeh: lights out of focus, the large ones softer, some with their bright rims */
function bokeh(r: Random, p: Palette): string {
  const at = { x: r(), y: r() };
  let soft = '';
  let sharp = '';
  for (let i = 0; i < 52; i++) {
    const size = 6 + 86 * r() ** 2.2;
    const c = mix(p.colors[Math.floor(r() * 3)]!, p.ink, 0.12);
    const ring = r() < 0.35;
    const shape = `<circle cx="${n(r() * W)}" cy="${n(r() * H)}" r="${n(size)}" fill="${c}" fill-opacity="${f2(ring ? 0.18 : 0.12 + r() * 0.3)}"${ring ? ` stroke="${c}" stroke-opacity=".45" stroke-width="1.6"` : ''}/>`;
    if (size > 34) soft += shape; else sharp += shape;
  }
  const bg = `<radialGradient id="s" cx="${f2(at.x)}" cy="${f2(at.y)}" r="1"><stop offset="0" stop-color="${mix(p.colors[0], p.base, 0.62)}"/><stop offset=".7" stop-color="${p.base}"/></radialGradient>`;
  return svg(`${rect('url(#s)')}<g filter="url(#a)">${soft}</g><g filter="url(#c)">${sharp}</g>${GRAIN}${VIGNETTE}`, `${bg}${blur('a', 7)}${blur('c', 1.4)}${GRAIN_DEF}${VIGNETTE_DEF}`);
}

/* halftone: printed dots, larger where the light is, their colour moving across */
function halftone(r: Random, p: Palette): string {
  const centre = { x: W * (0.15 + r() * 0.7), y: H * (0.2 + r() * 0.6) };
  const ph = r() * 6.28;
  const step = 22;
  let dots = '';
  for (let j = 0, y = step / 2; y < H + step; j++, y += step * 0.866) {
    for (let x = (j % 2 ? step / 2 : 0); x < W + step; x += step) {
      const d = Math.hypot((x - centre.x) / W, (y - centre.y) / H);
      const light = Math.max(0, Math.min(1, 1 - d * 1.35 + 0.12 * Math.sin(x / 90 + ph) * Math.cos(y / 70)));
      const size = 0.6 + light ** 1.3 * 9.4;
      if (size > 1.1) dots += `<circle cx="${n(x)}" cy="${n(y)}" r="${f2(size)}"/>`;
    }
  }
  const defs = `<linearGradient id="h" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="${H}"><stop offset="0" stop-color="${p.colors[0]}"/><stop offset=".55" stop-color="${p.colors[2]}"/><stop offset="1" stop-color="${p.colors[1]}"/></linearGradient>`;
  return svg(`${rect(p.base)}<g fill="url(#h)" opacity=".82">${dots}</g>${VIGNETTE}`, `${defs}${VIGNETTE_DEF}`);
}

/* low poly: a gradient cut into facets, each a little lighter or darker */
function lowpoly(r: Random, p: Palette): string {
  const nx = 15;
  const ny = 5;
  const cw = W / nx;
  const ch = H / ny;
  const pt: Array<[number, number]> = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const edgeX = i === 0 || i === nx;
      const edgeY = j === 0 || j === ny;
      pt.push([i * cw + (edgeX ? 0 : (r() - 0.5) * cw * 0.75), j * ch + (edgeY ? 0 : (r() - 0.5) * ch * 0.75)]);
    }
  }
  const at = (i: number, j: number) => pt[j * (nx + 1) + i]!;
  const colour = (x: number, y: number) => {
    const t = Math.max(0, Math.min(1, (x / W) * 0.75 + (y / H) * 0.25));
    const c = t < 0.5 ? mix(p.colors[0], p.colors[2], t * 2) : mix(p.colors[2], p.colors[1], t * 2 - 1);
    const shade = r();
    return mix(shade < 0.5 ? mix(c, p.ink, shade * 0.16) : mix(c, p.base, (shade - 0.5) * 0.3), p.base, 0.38 + (y / H) * 0.28);
  };
  let facets = '';
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      const tris = r() < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
      for (const tri of tris) {
        const cx = (tri[0]![0] + tri[1]![0] + tri[2]![0]) / 3;
        const cy = (tri[0]![1] + tri[1]![1] + tri[2]![1]) / 3;
        const fill = colour(cx, cy);
        facets += `<path d="M${tri.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z" fill="${fill}" stroke="${fill}" stroke-width=".8"/>`;
      }
    }
  }
  return svg(`${rect(p.base)}${facets}${VIGNETTE}`, VIGNETTE_DEF);
}

/* a retro grid: a striped sun on the horizon over a floor of lines running away */
function retroGrid(r: Random, p: Palette): string {
  const hz = H * 0.6;
  const sun = { x: W * (0.3 + r() * 0.4), r: H * 0.3 };
  const stars = Array.from({ length: 50 }, () => `<circle cx="${n(r() * W)}" cy="${n(r() * hz * 0.85)}" r="${f2(0.5 + r() * 1.1)}" fill="${p.ink}" opacity="${f2(0.2 + r() * 0.5)}"/>`).join('');
  let cuts = '';
  for (let k = 0; k < 7; k++) {
    const y = hz - sun.r * 0.62 + k * k * 2.6 + k * 9;
    cuts += `<rect x="0" y="${n(y)}" width="${W}" height="${n(2 + k * 1.6)}" fill="#000"/>`;
  }
  let lines = '';
  for (let i = -22; i <= 22; i++) lines += `M${n(W / 2)} ${n(hz)}L${n(W / 2 + i * 150)} ${H}`;
  for (let j = 1; j <= 11; j++) { const y = hz + (H - hz) * (j / 11) ** 2.1; lines += `M0 ${n(y)}L${W} ${n(y)}`; }
  const defs = `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.base}"/><stop offset="1" stop-color="${mix(p.colors[1], p.base, 0.5)}"/></linearGradient>`
    + `<linearGradient id="u" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(p.colors[2], p.ink, 0.25)}"/><stop offset="1" stop-color="${p.colors[1]}"/></linearGradient>`
    + `<mask id="m"><rect width="${W}" height="${n(hz)}" fill="#fff"/>${cuts}</mask>${blur('a', 5)}`;
  return svg(`<rect width="${W}" height="${n(hz)}" fill="url(#s)"/>${stars}<circle cx="${n(sun.x)}" cy="${n(hz)}" r="${n(sun.r)}" fill="url(#u)" mask="url(#m)"/>`
    + `<rect y="${n(hz)}" width="${W}" height="${n(H - hz)}" fill="${mix(p.base, p.colors[1], 0.1)}"/>`
    + `<path d="${lines}" stroke="${p.colors[0]}" stroke-width="4" opacity=".45" filter="url(#a)"/><path d="${lines}" stroke="${p.colors[0]}" stroke-width="1.4" opacity=".8"/>`
    + `<rect y="${n(hz - 1)}" width="${W}" height="3" fill="${mix(p.colors[0], p.ink, 0.4)}" filter="url(#a)"/>${VIGNETTE}`, `${defs}${VIGNETTE_DEF}`);
}

/* film: two strips of frames crossing, each frame a shot's colours */
function film(r: Random, p: Palette): string {
  const shots: Array<[string, string]> = [['#e8b45a', '#c9783a'], ['#1fb6ff', '#2f5bff'], ['#ff5fa2', '#8c4dff'], ['#2fbf71', '#0f8a5f'], ['#ff8a3d', '#ff4f7b'], ['#9fb3cf', '#3a4864']];
  const defs = shots.map(([a, b], i) => `<linearGradient id="f${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${mix(a, p.base, 0.25)}"/><stop offset="1" stop-color="${mix(b, p.base, 0.55)}"/></linearGradient>`).join('');
  const strip = (y: number, turn: number) => {
    let holes = '';
    for (let x = -260; x < W + 260; x += 34) holes += `<rect x="${x}" y="${n(y + 7)}" width="18" height="11" rx="2.5"/><rect x="${x}" y="${n(y + 172)}" width="18" height="11" rx="2.5"/>`;
    let frames = '';
    for (let x = -240; x < W + 240; x += 232) frames += `<rect x="${x}" y="${n(y + 27)}" width="216" height="136" rx="5" fill="url(#f${Math.floor(r() * shots.length)})"/>`;
    return `<g transform="rotate(${turn} ${W / 2} ${n(y + 95)})"><rect x="-300" y="${n(y)}" width="${W + 600}" height="190" fill="#050506" opacity=".92"/><g fill="${mix(p.base, p.ink, 0.12)}">${holes}</g>${frames}</g>`;
  };
  return svg(`${rect(mix(p.base, p.colors[2], 0.25))}${strip(H * 0.04, -7)}${strip(H * 0.52, -7)}${GRAIN}${VIGNETTE}`, `${defs}${GRAIN_DEF}${VIGNETTE_DEF}`);
}

/* —— drawing —— */

const svg = (body: string, defs: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs>${defs}</defs>${body}</svg>`;
const rect = (fill: string) => `<rect width="${W}" height="${H}" fill="${fill}"/>`;
const blur = (id: string, by: number) => `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${by}"/></filter>`;
const GRAIN_DEF = `<filter id="g" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>`;
const GRAIN = `<rect width="${W}" height="${H}" filter="url(#g)" opacity=".1" style="mix-blend-mode:overlay"/>`;
const VIGNETTE_DEF = `<radialGradient id="v" cx=".5" cy=".45" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></radialGradient>`;
const VIGNETTE = `<rect width="${W}" height="${H}" fill="url(#v)"/>`;

const n = (v: number) => String(Math.round(v * 10) / 10);
const f2 = (v: number) => String(Math.round(v * 100) / 100);

function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`;
}
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function hash(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/* the same numbers from the same name, every time */
function seeded(text: string): Random {
  let s = hash(text);
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
