import { boxTop, ledgeOf, type Drift, type Ledge, type Point } from './snow.ts';

const SECTIONS = 7;
const midpoint = ([x, y]: Point, [a, b]: Point) => `${(x + a) / 2} ${(y + b) / 2}`;

// Join the crest to the visible underside, smoothing the joints between
// cross sections along the lip. A sweep can split the cap into several patches.
function outline(sky: Point[], lip: Point[]) {
  const soft = lip.map(([x, y], i): Point => {
    const at = (n: number) => lip[i + n]?.[1] ?? y;
    return [x, Math.round((at(-2) + 2 * at(-1) + 3 * y + 2 * at(1) + at(2)) / 9)];
  });
  const ring = sky.concat(soft.reverse());
  let d = `M${midpoint(ring.at(-1)!, ring[0]!)}`;
  for (const [i, point] of ring.entries()) {
    d += `Q${point[0]} ${point[1]} ${midpoint(point, ring[(i + 1) % ring.length]!)}`;
  }
  return d + 'Z';
}

/** The barrel in WishPost's 112 × 104 viewBox. Its axis runs towards the
 * viewer and to the right. Each section holds its own layer of snow. */
export function wishRoof(left: number, top: number, width: number) {
  const scale = width / 112;
  const ledges: Ledge[] = [];
  const drift: Drift = [left + 47 * scale, 3 * scale, 12 * scale];
  // Work out the projection once, in local coordinates. The simulation
  // uses page pixels, so a resize only needs to resample the original ledges.
  type Sample = { section: Ledge; n: number; uphill: number; y: number; slope: number; visible: boolean };
  const columns = Array.from({ length: 43 }, (_, i) => ({ x: 10 + i * 2, samples: [] as Sample[] }));
  for (let i = 0; i < SECTIONS; i++) {
    const z = i / (SECTIONS - 1), cx = 34 + 37 * z, r = 23 - z;
    const arc = boxTop(left + (cx - r) * scale, left + (cx + r) * scale, top + (45 - r) * scale, r * scale);
    const section = ledgeOf(`post ${i}`, arc, 14 * scale, 0.002);
    if (!section) continue;
    section.depth = [i / SECTIONS, (i + 1) / SECTIONS];
    ledges.push(section);
    for (const { x, samples } of columns) {
      const dx = x - cx;
      if (Math.abs(dx) > r + 1) continue;
      const y = 45 - Math.sqrt(Math.max(0, r * r - dx * dx));
      const n = Math.round((r + dx) * scale), uphill = Math.round((r + 0.35 * dx) * scale);
      samples.push({ section, n, uphill, y, slope: (dx / r) ** 2, visible: dx <= 0 || i === SECTIONS - 1 });
    }
  }

  function path() {
    let d = '';
    const sky: Point[] = [], lip: Point[] = [];
    for (const { x, samples } of columns) {
      let high = Infinity, low = -Infinity;
      for (const { section, n, uphill, y, slope, visible } of samples) {
        const { snow, shown } = section;
        const h = (snow[n] ?? 0) * shown / scale;
        // A continuous layer uphill supports a little overhang on the
        // steep sides. An isolated flake only contributes its own height.
        const support = Math.min(snow[uphill - 2] ?? 0, snow[uphill - 1] ?? 0, snow[uphill] ?? 0, snow[uphill + 1] ?? 0, snow[uphill + 2] ?? 0);
        const over = slope * support * shown / scale;
        if (Math.max(h, over) < 0.55) continue;
        high = Math.min(high, y - h - over * 1.6);
        low = Math.max(low, visible ? y + h * 0.7 + over * 1.8 : 23);
      }
      if (high < low) {
        sky.push([x, Math.round(high)]);
        lip.push([x, Math.round(Math.min(44, low))]);
      } else if (sky.length) {
        d += outline(sky, lip);
        sky.length = lip.length = 0;
      }
    }
    return sky.length ? d + outline(sky, lip) : d;
  }
  // The front end hides flakes which roll down the far side or fall
  // behind the door. Flakes in front of the scene bypass this test.
  function hides(x: number, y: number, depth: number) {
    const u = (x - left) / scale, v = (y - top) / scale;
    if (u < 34 + 37 * depth || u > 93 || v > 74 || v < 22) return false;
    return u <= 71 || v >= 45 - Math.sqrt(22 ** 2 - (u - 71) ** 2);
  }
  return { ledges, drift, path, hides };
}
