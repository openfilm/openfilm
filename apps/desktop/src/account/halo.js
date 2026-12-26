/* The light round the person's picture, which tells their plan as an eclipse does: it comes out from behind the picture
   on one side, a thin crescent that opens further with each plan up to Creator, and from Studio on stands all round, with
   a bead where it is strongest, then a flare across it, then rays. On a light page it is ink: the line alone, broader with
   each level. Its colours are the picture's own at its edge; plain where the picture is grey, or cannot be read. */
const TURN = Math.PI * 2;
/** How far out the light goes, in the picture's radius; the canvas is that much wider than the picture. */
export const EXTENT = 1.5;
/** How many places round the picture its colour is given for. */
export const EDGE = 60;
/* where it is strongest: up on the right */
const FROM = -Math.PI * .27;
/* a thin gap keeps it clear of a bright picture */
const GAP = 1.05;
/* open: how far round, each way (none: all round); line: how thick; glow: how far it goes out */
const PHASES = {
  Starter: [{ open: .7, line: .017, glow: .02 }],
  Creator: [{ open: 1.1, line: .034, glow: .03 }, { open: 1.75, line: .044, glow: .036 }, { open: 2.55, line: .052, glow: .042 }],
  Studio: [{ line: .032, glow: .045 }, { line: .036, glow: .085, bead: .6 }, { line: .04, glow: .135, bead: .95, rays: .45 }, { line: .044, glow: .19, bead: 1.25, rays: 1 }],
};
export const phaseOf = (plan, step) => PHASES[plan]?.[step - 1] ?? null;

const clamp = x => Math.min(1, Math.max(0, x));
const smooth = (from, to, x) => { const t = clamp((x - from) / (to - from)); return t * t * (3 - 2 * t); };

/** The light's colours round the picture, from the picture's own at its edge (`edge`: r, g, b by place, or none). */
function coloursOf(edge, light) {
  const plain = light ? [38, 38, 41] : [250, 250, 252];
  if (!edge) return Array.from({ length: EDGE }, () => plain);
  const even = Array.from({ length: EDGE }, (_, i) => {
    const sum = [0, 0, 0];
    for (let j = -10; j <= 10; j++) for (let c = 0; c < 3; c++) sum[c] += edge[(i + j + EDGE) % EDGE * 3 + c] * Math.exp(-j * j / 29);
    const top = Math.max(...sum, 1);
    return sum.map(v => v / top * 255);
  });
  if (even.reduce((sum, colour) => sum + 255 - Math.min(...colour), 0) / EDGE < 34) return even.map(() => plain);
  return even.map(colour => {
    const middle = (255 + Math.min(...colour)) / 2;
    const fuller = colour.map(v => Math.max(0, middle + (v - middle) * (light ? 1.6 : 1.2)));
    const top = Math.max(...fuller);
    return fuller.map(v => v * (light ? 172 : 255) / top);
  });
}

/** Draws `phase` on the canvas, `size` across. `open`: how much of it has come out, 0 to 1. */
export function drawHalo(canvas, phase, { size, light, edge, open = 1 }) {
  const n = Math.round(size * Math.max(1, devicePixelRatio));
  if (canvas.width !== n) canvas.width = canvas.height = n;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, n, n);
  if (!phase) return;
  const ring = !phase.open;
  const level = ring ? PHASES.Studio.indexOf(phase) + 1 : 0;
  const line = ring && light ? .012 + .02 * level : phase.line;
  const glow = light ? .03 + phase.glow * .25 : phase.glow;
  const shine = light ? .3 : 1;
  const bead = light ? 0 : (phase.bead ?? 0) * open;
  const rays = light ? 0 : (phase.rays ?? 0) * open;
  const reach = (phase.open ?? Math.PI) * open + 1e-3;
  const radius = n / 2 / EXTENT;
  const soft = 1.1 / radius;
  const beadX = Math.cos(FROM) * (GAP + line / 2);
  const beadY = Math.sin(FROM) * (GAP + line / 2);
  const colours = coloursOf(edge, light);
  const image = context.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const px = (x + .5 - n / 2) / radius, py = (y + .5 - n / 2) / radius;
    const r = Math.hypot(px, py);
    if (r > EXTENT || (r < GAP - soft && !bead)) continue;
    const angle = Math.atan2(py, px);
    const off = Math.abs(((angle - FROM + Math.PI * 3) % TURN + TURN) % TURN - Math.PI);
    let v = 0;
    const outside = clamp((r - GAP) / soft + .5);
    if (outside > 0 && off < reach) {
      const near = Math.exp(-off * off / 1.5);
      const along = off / reach;
      const strength = ring ? .3 + .7 * near : Math.sqrt(1 - along);
      const thick = line * (ring ? .4 + .6 * near : Math.cos(along * Math.PI / 2) ** .8);
      const past = Math.max(0, r - GAP - thick);
      const ray = rays ? 1 + rays * .42 * (Math.sin(angle * 3 + .9) * .34 + Math.sin(angle * 13 + .4 + Math.sin(angle * 5)) * .34 + Math.sin(angle * 29 + 2 + Math.sin(angle * 7)) * .32) : 1;
      const far = glow * (ring ? .7 + .6 * near : 1) * ray;
      v = outside * strength * (3.4 * clamp((GAP + thick - r) / soft + .5) + shine * (.95 * Math.exp(-past / (far * .22)) + .36 * Math.exp(-past / far)));
    }
    if (bead) {
      const from = Math.hypot(px - beadX, py - beadY);
      v += bead * (3 * Math.exp(-((from / .046) ** 2)) + .55 * Math.exp(-from / .055) + .15 * Math.exp(-from / .17));
      if (rays) v += rays * .95 * Math.exp(-Math.abs(py - beadY) / .009) * Math.exp(-Math.abs(px - beadX) / .2);
    }
    if (v < .004) continue;
    const place = (angle / TURN + 1) % 1 * EDGE;
    const at = Math.floor(place) % EDGE, part = place - Math.floor(place);
    const hot = light ? 0 : clamp((v - .7) / 2.4) * .9;
    const o = (y * n + x) * 4;
    for (let c = 0; c < 3; c++) {
      const colour = colours[at][c] * (1 - part) + colours[(at + 1) % EDGE][c] * part;
      image.data[o + c] = colour + (255 - colour) * hot;
    }
    /* a little noise, so a soft glow has no steps in it */
    image.data[o + 3] = 255 * (1 - Math.exp(-v * 1.15)) * smooth(EXTENT, 1.1, r) + (Math.random() - .5) * 1.5;
  }
  context.putImageData(image, 0, 0);
}
