/**
 * An article's default covers: Notion's cover gallery, drawn here on a canvas rather than shipped as pictures. Each is
 * drawn at any size from a seed: gradients (soft colour fields, as a mesh gradient's), film looks (a light leak, a strip
 * of film, a letterboxed sky, a storyboard sheet) and plain colours, each with a little grain. Add cover puts one of
 * the gradients on at random (as Notion's does); an article published with none gets its own, one of the gradients laid
 * out by its name, so no two look quite alike. All are 16:9, as every cover in the Community is shown.
 */

export type CoverGroup = 'gradient' | 'film' | 'solid';
export interface CoverStyle { id: string; group: CoverGroup }

/** The size a cover is kept at (Studio makes a JPEG of it, as of any picture). */
export const COVER_SIZE = { width: 1600, height: 900 } as const;

type Paint = CanvasRenderingContext2D;
type Rand = () => number;

/* a seeded random (mulberry32): the same seed, the same cover */
function seeded(seed: number): Rand {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number from words (FNV-1a), for an article's own cover. */
function hashOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

const rgba = (hex: string, alpha: number): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

/* --------------------------------------------------------------------------------------------- the gradients */

const GRADIENTS: Record<string, { base: string; blobs: string[] }> = {
  dusk: { base: '#1d1036', blobs: ['#ff6a3d', '#c2337a', '#5b2a9a', '#ffb067'] },
  lagoon: { base: '#03202d', blobs: ['#00b3a4', '#0a6fd6', '#7ae7c7', '#0b4a80'] },
  neon: { base: '#0b0b1a', blobs: ['#ff2fa0', '#4d5cff', '#00d5ff', '#8a2be2'] },
  forest: { base: '#06170f', blobs: ['#2f8f5b', '#c3d96b', '#0f5c4a', '#e8c66a'] },
  ember: { base: '#1a0805', blobs: ['#ff4b2b', '#ffb347', '#8a1f0f', '#ff7a1a'] },
  dawn: { base: '#f5d3c4', blobs: ['#ffa98f', '#ff7eb3', '#ffe29a', '#c3a6ff'] },
  arctic: { base: '#d9e5f2', blobs: ['#8fb8fb', '#bfe6fb', '#ffffff', '#a9ecdc'] },
  graphite: { base: '#0e0e11', blobs: ['#3a3a46', '#71717f', '#1f1f27', '#a3a3b3'] },
};

/* soft fields of colour over the base, each fading out the way light does */
function mesh(ctx: Paint, w: number, h: number, { base, blobs }: { base: string; blobs: string[] }, r: Rand) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const span = Math.hypot(w, h);
  for (const color of blobs) {
    const x = (r() * 1.2 - 0.1) * w;
    const y = (r() * 1.2 - 0.1) * h;
    const radius = (0.32 + r() * 0.38) * span;
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, rgba(color, 0.95));
    g.addColorStop(0.45, rgba(color, 0.42));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

/* --------------------------------------------------------------------------------------------- film looks */

/* warm light spilling in from an edge of the frame, as on film that saw the sun */
function leak(ctx: Paint, w: number, h: number, r: Rand) {
  ctx.fillStyle = '#140b07';
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const edge = r() < 0.5 ? w * 1.02 : -w * 0.02;
  for (const [color, size] of [['#ff3d1f', 0.75], ['#ffae00', 0.5], ['#ff2d55', 0.42], ['#ffd76a', 0.26]] as const) {
    const y = (0.15 + r() * 0.7) * h;
    const radius = size * h * (1 + r() * 0.5);
    const g = ctx.createRadialGradient(edge, y, 0, edge, y, radius * 1.6);
    g.addColorStop(0, rgba(color, 0.95));
    g.addColorStop(0.5, rgba(color, 0.35));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

/* a strip of film: its sprocket holes along the top and the bottom, a frame of colour between */
function strip(ctx: Paint, w: number, h: number, r: Rand) {
  mesh(ctx, w, h, { base: '#2a1d17', blobs: ['#b5643a', '#5a3a6b', '#d9a066'] }, r);
  const band = h * 0.13;
  ctx.fillStyle = '#0b0908';
  ctx.fillRect(0, 0, w, band);
  ctx.fillRect(0, h - band, w, band);
  const hole = { w: band * 0.62, h: band * 0.44 };
  const step = hole.w * 1.75;
  ctx.fillStyle = 'rgba(236, 228, 214, 0.88)';
  for (let x = step * 0.35; x < w; x += step) {
    for (const y of [(band - hole.h) / 2, h - band + (band - hole.h) / 2]) {
      ctx.beginPath();
      ctx.roundRect(x, y, hole.w, hole.h, hole.h * 0.22);
      ctx.fill();
    }
  }
  /* the frames' edges */
  ctx.fillStyle = '#0b0908';
  const frame = (h - band * 2) * (16 / 9);
  for (let x = (w - frame) / 2 - frame; x < w; x += frame) ctx.fillRect(x - band * 0.08, band, band * 0.16, h - band * 2);
}

/* a sky at its last light, letterboxed as a wide film is */
function letterbox(ctx: Paint, w: number, h: number, r: Rand) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#1a1236');
  sky.addColorStop(0.45, '#7a3f8f');
  sky.addColorStop(0.68, '#ff8a5c');
  sky.addColorStop(0.72, '#ffc48a');
  sky.addColorStop(0.74, '#2a1630');
  sky.addColorStop(1, '#120a1c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const sun = { x: (0.3 + r() * 0.4) * w, y: 0.69 * h };
  const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, h * 0.5);
  glow.addColorStop(0, 'rgba(255, 214, 150, 0.95)');
  glow.addColorStop(0.08, 'rgba(255, 170, 110, 0.6)');
  glow.addColorStop(1, 'rgba(255, 120, 90, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h * 0.735);
  const bar = (h - w / 2.39) / 2;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, bar);
  ctx.fillRect(0, h - bar, w, bar);
}

/* a storyboard's sheet: a faint grid, three panels drawn on it */
function storyboard(ctx: Paint, w: number, h: number, r: Rand) {
  ctx.fillStyle = '#0f1b33';
  ctx.fillRect(0, 0, w, h);
  const cell = w / 24;
  ctx.strokeStyle = 'rgba(160, 190, 255, 0.1)';
  ctx.lineWidth = Math.max(1, w / 1600);
  ctx.beginPath();
  for (let x = cell; x < w; x += cell) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = cell; y < h; y += cell) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  const pw = w * 0.24;
  const ph = pw * (9 / 16);
  const gap = w * 0.04;
  const left = (w - pw * 3 - gap * 2) / 2;
  const top = (h - ph) / 2 + (r() - 0.5) * h * 0.06;
  ctx.lineWidth = Math.max(1.5, w / 640);
  for (let i = 0; i < 3; i += 1) {
    const x = left + i * (pw + gap);
    ctx.fillStyle = 'rgba(122, 162, 255, 0.08)';
    ctx.strokeStyle = 'rgba(150, 185, 255, 0.55)';
    ctx.beginPath();
    ctx.roundRect(x, top, pw, ph, pw * 0.03);
    ctx.fill();
    ctx.stroke();
    /* in each, a horizon and a shape on it */
    ctx.strokeStyle = 'rgba(150, 185, 255, 0.35)';
    ctx.beginPath();
    ctx.moveTo(x + pw * 0.08, top + ph * (0.6 + (r() - 0.5) * 0.2));
    ctx.lineTo(x + pw * 0.92, top + ph * (0.6 + (r() - 0.5) * 0.2));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + pw * (0.3 + r() * 0.4), top + ph * 0.42, ph * (0.1 + r() * 0.08), 0, Math.PI * 2);
    ctx.stroke();
  }
}

/* --------------------------------------------------------------------------------------------- plain colours */

const SOLIDS: Record<string, string> = { charcoal: '#1d1d22', indigo: '#2b3a8f', teal: '#0f6e66', paper: '#ebe6dc' };

/* --------------------------------------------------------------------------------------------- the gallery */

export const COVER_STYLES: readonly CoverStyle[] = [
  ...Object.keys(GRADIENTS).map((id) => ({ id, group: 'gradient' as const })),
  ...['leak', 'strip', 'letterbox', 'storyboard'].map((id) => ({ id, group: 'film' as const })),
  ...Object.keys(SOLIDS).map((id) => ({ id, group: 'solid' as const })),
];
const GRAIN: Record<CoverGroup, number> = { gradient: 0.09, film: 0.14, solid: 0.05 };

/* film's grain over it all: it also keeps the gradients from banding */
function grain(ctx: Paint, w: number, h: number, r: Rand, amount: number) {
  const tile = document.createElement('canvas');
  tile.width = 128;
  tile.height = 128;
  const t = tile.getContext('2d');
  if (!t) return;
  const image = t.createImageData(128, 128);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = Math.round(r() * 255);
    image.data[i] = v; image.data[i + 1] = v; image.data[i + 2] = v; image.data[i + 3] = 255;
  }
  t.putImageData(image, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = amount;
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** The seed a gallery cover is always drawn with (the same cover each time it is picked). */
const gallerySeed = (id: string) => hashOf(`openfilm.cover.${id}`);

/** Draws one of the covers on a canvas of this size (`seed`: the gallery's own when none is given). */
export function drawCover(id: string, width: number, height: number, seed = gallerySeed(id)): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const r = seeded(seed);
  const style = COVER_STYLES.find((s) => s.id === id) ?? COVER_STYLES[0]!;
  if (style.group === 'gradient') mesh(ctx, width, height, GRADIENTS[style.id]!, r);
  else if (style.group === 'solid') { ctx.fillStyle = SOLIDS[style.id]!; ctx.fillRect(0, 0, width, height); }
  else if (style.id === 'leak') leak(ctx, width, height, r);
  else if (style.id === 'strip') strip(ctx, width, height, r);
  else if (style.id === 'letterbox') letterbox(ctx, width, height, r);
  else storyboard(ctx, width, height, r);
  grain(ctx, width, height, r, GRAIN[style.group]);
  return canvas;
}

/** A picture of a cover to show (a data: address): small for the gallery, or as wide as `width`. */
export function coverThumb(id: string, seed?: number, width = 320): string {
  return drawCover(id, width, Math.round((width * 9) / 16), seed).toDataURL('image/jpeg', 0.86);
}

/** A cover as a picture to keep (JPEG, at COVER_SIZE). */
export function coverFile(id: string, seed?: number): Promise<File> {
  const canvas = drawCover(id, COVER_SIZE.width, COVER_SIZE.height, seed);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(new File([blob], `cover-${id}.jpg`, { type: 'image/jpeg' })) : reject(new Error('cover'))), 'image/jpeg', 0.9);
  });
}

/** One of the gradients at random, as Add cover puts on. */
export function randomGradient(): string {
  const gradients = COVER_STYLES.filter((s) => s.group === 'gradient');
  return gradients[Math.floor(Math.random() * gradients.length)]!.id;
}

/** An article's own cover, for one published with none: one of the gradients, laid out by its name. */
export function ownCover(key: string): { id: string; seed: number } {
  const hash = hashOf(key || 'article');
  const gradients = COVER_STYLES.filter((s) => s.group === 'gradient');
  return { id: gradients[hash % gradients.length]!.id, seed: hash };
}
