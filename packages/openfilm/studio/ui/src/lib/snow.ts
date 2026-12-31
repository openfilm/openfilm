/**
 * Snow that lies on things. Small flakes fall through air that moves: slow eddies, a gust that comes across now and
 * then, the wake of a hand going by; a larger one falls faster, and each sways as it does. Where a ledge (the upper edge
 * of something on the page) is in their way they come to rest on it. A flake takes up its own size there and no more;
 * where it is steep it rolls to where it is lower, or off the end and falls on. What lies thick gives way where it is too
 * steep, in small slides, and slowly grows smooth; it thaws, and slips off a small thing that is full. Sweeping or
 * shaking sends lumps, powder and a little dust into the air.
 * It is made to cost next to nothing: a ledge where nothing happens is not looked at, and `version` says when what lies
 * has changed. Nothing of the page is known here (components/chat-home/HomeSnow measures and draws it); snow.test.ts runs it.
 */
export type Point = readonly [x: number, y: number];
/** Something that stands on a ledge: snow has drifted against it, so high and so far. */
export type Drift = readonly [x: number, high: number, wide: number];
export interface Ledge {
  name: string;
  /** A slice of a curved surface, from the back (0) to the front (1). Flat ledges span all depths. */
  depth?: readonly [from: number, to: number];
  /** its left end; it is told of at every pixel from there */
  x: number;
  /** at each: how high the ledge is (down the page), and how high snow lies on it */
  top: Float32Array; snow: Float32Array;
  /** how high it lies at most */
  most: number;
  /** the part of its snow that thaws in a second */
  thaw: number;
  drifts: readonly Drift[];
  /** for how many seconds yet it is looked at, and for how many it slides; how much has gone over its two ends */
  awake: number; loose: number; over: [number, number];
  /** from 0 to 1: how much of what lies there is seen, for what has just come onto the page */
  shown: number;
}
export interface Flake {
  x: number; y: number; r: number; vx: number; vy: number;
  /** Stays in the same depth plane while falling and rolling. */
  depth: number;
  /** how fast it falls in still air, and how soon it goes as the air does */
  fall: number; drag: number;
  /** how it sways */
  sway: number; pace: number; phase: number;
  /** falls in front of the small things, and lies only on the broad ones */
  near: boolean;
  /** came off a ledge: it is gone once it lies again or has left; `front`: it falls down before everything */
  grain: boolean; front: boolean;
  /** where it rolls, and for how long it has */
  on: Ledge | null; rolls: number;
}
/** Dust: it spreads and is gone. */
export interface Dust { x: number; y: number; r: number; vx: number; vy: number; age: number; lasts: number }
interface Puff { x: number; y: number; ux: number; uy: number; speed: number; age: number }
interface Gust { x: number; way: number; strength: number; wide: number }

/* how much one flake is, taken together */
const FLAKE = 4.2;
const GRAINS = 320, DUST = 60, PUFFS = 10, FASTEST = 190, SWEPT = 11, BROAD = 270;
/* how steep snow may lie on what is level for a flake to stay (on a slope a part of the slope more), in pixels to a pixel */
const STEEP = 0.5, SLOPE = 0.45;
/* what lies gives way over so many pixels where it is steeper than the first, until it is no steeper than the second:
 * a flake by itself is never so high */
const REACH = 3, GIVES = 1.16, HOLDS = 0.8;
/* what lies is looked at ten times a second */
const LOOK = 0.1;
const mix = (from: number, to: number, share: number) => from + (to - from) * share;
const within = (value: number, from = 0, to = 1) => Math.min(to, Math.max(from, value));

/** An upper edge given by its points, from the left. */
export function ledgeOf(name: string, points: readonly Point[], most: number, thaw = 0.005, drifts: readonly Drift[] = []): Ledge | null {
  const first = points[0], last = points.at(-1);
  if (!first || !last || last[0] - first[0] < 3) return null;
  const wide = Math.floor(last[0] - first[0]) + 1;
  const ledge: Ledge = { name, x: first[0], top: new Float32Array(wide), snow: new Float32Array(wide), most, thaw, drifts, awake: 0, loose: 0, over: [0, 0], shown: 1 };
  for (let n = 0, at = 0; n < wide; n += 1) {
    const x = first[0] + n;
    while (at < points.length - 2 && points[at + 1]![0] < x) at += 1;
    const [ax, ay] = points[at]!, [bx, by] = points[at + 1]!;
    ledge.top[n] = mix(ay, by, bx === ax ? 0 : Math.min(1, Math.max(0, (x - ax) / (bx - ax))));
  }
  return ledge;
}
/** The upper edge of a box with round corners. */
export function boxTop(left: number, right: number, top: number, corner: number): Point[] {
  const round = Array.from({ length: 13 }, (_, n) => { const d = corner * (n / 12) ** 2; return [d, top + corner - Math.sqrt(Math.max(0, corner * corner - (corner - d) * (corner - d)))] as const; });
  return [...round.map(([d, y]) => [left + d, y] as const), ...round.map(([d, y]) => [right - d, y] as const).reverse()];
}
/** The upper edge of several rounds that overlap. */
export function roundsTop(rounds: readonly (readonly [x: number, y: number, r: number])[], step = 1): Point[] {
  const from = Math.min(...rounds.map(([x, , r]) => x - r)), to = Math.max(...rounds.map(([x, , r]) => x + r)), points: Point[] = [];
  for (let x = from; x <= to; x += step) {
    const tops = rounds.filter(([cx, , r]) => Math.abs(x - cx) <= r).map(([cx, cy, r]) => cy - Math.sqrt(r * r - (x - cx) * (x - cx)));
    if (tops.length) points.push([x, Math.min(...tops)]);
  }
  return points;
}

const placeOf = (ledge: Ledge, x: number) => Math.round(x - ledge.x);
const surfaceOf = (ledge: Ledge, n: number) => ledge.top[n]! - ledge.snow[n]!;
/** The way a flake at `n` rolls: -1, 1, or 0 where it stays. Past the end of a ledge there is nothing under it. */
export function leans(ledge: Ledge, n: number, r: number, was = 0): number {
  const by = Math.max(1, Math.round(r)), here = surfaceOf(ledge, n), deep = (at: number) => (at < 0 || at >= ledge.top.length ? 99 : surfaceOf(ledge, at) - here);
  const holds = (at: number) => STEEP * by + SLOPE * Math.max(0, (ledge.top[at] ?? ledge.top[n]!) - ledge.top[n]!);
  const left = deep(n - by), right = deep(n + by);
  if (left <= holds(n - by) && right <= holds(n + by)) return 0;
  return Math.abs(left - right) < 0.4 && was ? was : left > right ? -1 : 1;
}
/* how much of a round of `r` is to the left of `t` from its middle */
const part = (r: number, t: number) => { const at = within(t, -r, r); return at * Math.sqrt(Math.max(0, r * r - at * at)) + r * r * Math.asin(at / r); };
/** Lays a flake down at `x`, as wide and as much as it is (a lump goes flat: so much wider); `much` -1 takes one away. */
export function rest(ledge: Ledge, x: number, r: number, much = 1, flat = 1): void {
  const at = x - ledge.x, wide = r * flat;
  for (let n = Math.max(0, Math.round(at - wide)); n <= Math.min(ledge.snow.length - 1, Math.round(at + wide)); n += 1) {
    ledge.snow[n] = within(ledge.snow[n]! + ((part(wide, n + 0.5 - at) - part(wide, n - 0.5 - at)) / flat ** 2) * much, 0, ledge.most);
  }
  ledge.awake = 25;
}
/** What time does to what lies there. Tells whether any of it has slid. */
export function settle(ledge: Ledge, seconds: number): boolean {
  const { snow, top } = ledge, thaw = Math.exp(-ledge.thaw * seconds), last = snow.length - 1;
  let slid = false;
  ledge.loose = Math.max(0, ledge.loose - seconds);
  for (let n = 0; n <= last; n += 1) {
    snow[n]! *= thaw;
    if (!n) continue;
    /* thick snow grows smooth; a flake by itself, and the edge of what lies, stay as they are */
    const both = Math.min(snow[n]!, snow[n - 1]!) - 0.9;
    if (both > 0) { const goes = (snow[n]! - snow[n - 1]!) * Math.min(0.2, 0.3 * seconds) * Math.min(1, both); snow[n]! -= goes; snow[n - 1]! += goes; }
    if (n < REACH) continue;
    const over = snow[n]! - top[n]! - snow[n - REACH]! + top[n - REACH]!, from = over > 0 ? n : n - REACH, to = over > 0 ? n - REACH : n, steep = Math.abs(over);
    if (snow[from]! < 0.3 || steep <= REACH * (ledge.loose && snow[from]! > 2 ? HOLDS : GIVES)) continue;
    const goes = Math.min(snow[from]!, (steep - REACH * HOLDS) * Math.min(0.24, seconds * 2.4));
    snow[from]! -= goes; snow[to]! += goes;
    if (steep > REACH * GIVES) ledge.loose = 0.7;
    slid = true;
  }
  /* what stands at an end has nothing to lean on, and where the end is steep it goes over it */
  for (let k = 0; k < REACH; k += 1) for (const [side, n, inner] of [[0, k, k + REACH], [1, last - k, last - k - REACH]] as const) {
    const goes = Math.max(0, snow[n]! - (top[n]! - (top[inner] ?? top[n]!) > REACH * GIVES ? 0 : 1.3 + k * 0.5)) * Math.min(0.5, seconds * 4);
    if (goes > 0) { snow[n]! -= goes; ledge.over[side]! += goes; }
  }
  return slid;
}

export interface Snow {
  readonly flakes: readonly Flake[];
  readonly dust: readonly Dust[];
  readonly ledges: readonly Ledge[];
  /** another number once what lies there is no longer as it was */
  readonly version: number;
  /** The field and what stands in it now. A ledge that was there keeps its snow; a new one looks as if it had long snowed, up to `strewn` of what it holds. */
  lay: (width: number, height: number, ledges: readonly Ledge[], strewn?: number) => void;
  /** how much it snows, 1 as it does by itself */
  fall: (much: number) => void;
  step: (seconds: number) => void;
  /** a hand that has gone from one place to another in so many seconds */
  hand: (from: Point, to: Point, seconds: number) => void;
  /** throws `share` of what lies on the ledges whose name begins so */
  shake: (name: string, share?: number) => void;
  /** a breath of wind, to the right */
  gust: (strength?: number) => void;
  /** how full a ledge is, from 0 to 1 */
  laden: (name: string) => number;
}

export function createSnow(random: () => number = Math.random): Snow {
  let width = 0, height = 0, time = 0, looked = 0, version = 0, floor: Ledge | null = null;
  let flakes: Flake[] = [], ledges: Ledge[] = [], dust: Dust[] = [], puffs: Puff[] = [], gusts: Gust[] = [];
  const between = (from: number, to: number) => mix(from, to, random());
  // Keep the existing foreground share. The rest of that same random
  // interval locates a flake from back to front over the small objects.
  const plane = (foreground: number) => {
    const p = random();
    return { near: p < foreground, depth: Math.max(0, (p - foreground) / (1 - foreground)) };
  };
  let calm = between(5, 12);
  const born = (y: number): Flake => {
    const large = random() ** 1.4;
    return { x: between(0, width), y, r: 0.7 + large, vx: 0, vy: 15 + large * 20, fall: 15 + large * 20, drag: 3.6, sway: between(4, 13), pace: between(1.1, 2.3), phase: between(0, 6.3), ...plane(0.35), grain: false, front: false, on: null, rolls: 0 };
  };
  let much = 1;
  const fill = () => {
    const many = Math.round(Math.min(76, width / 19) * much), falling = flakes.filter((one) => !one.grain);
    while (falling.length < many) falling.push(born(between(-10, height)));
    flakes = [...falling.slice(0, many), ...flakes.filter((one) => one.grain)];
  };
  const grains = () => flakes.reduce((many, one) => many + Number(one.grain), 0);
  const flies = (ledge: Ledge, x: number, y: number, r: number, vx: number, vy: number, front: boolean) => {
    /* a lump drops, powder goes with the air */
    const heavy = r > 1;
    const phase = between(0, 6.3);
    const layer = ledge.depth ? { near: false, depth: between(...ledge.depth) } : plane(0.5);
    flakes.push({ x: ledge.x + x, y, r, vx, vy, fall: heavy ? 150 + r * 34 : 24, drag: heavy ? 2.4 : 5.5, sway: heavy ? 0 : 5, pace: 2, phase, ...layer, grain: true, front, on: null, rolls: 0 });
  };
  const smokes = (x: number, y: number, vx: number, vy: number, r = between(2, 4)) => { if (dust.length < DUST) dust.push({ x, y, r, vx, vy, age: 0, lasts: between(0.9, 1.8) }); };
  /* as if it had snowed all night: deep where it is level, thin to the ends and where it is steep, in long soft waves,
   * and drifted against what stands there, further on the side away from the wind */
  const blanket = (ledge: Ledge, share: number) => {
    const { snow, top, most } = ledge, last = snow.length - 1, long = Math.min(1, last / 220), [a, b, c] = [between(0, 6.3), between(0, 6.3), between(0, 6.3)];
    for (let n = 0; n <= last; n += 1) {
      const waves = 1 + 0.24 * Math.sin(n / (74 * long + 4) + a) + 0.15 * Math.sin(n / (31 * long + 3) + b) + 0.06 * Math.sin(n / (12.5 * long + 2) + c);
      const steep = Math.abs(top[Math.min(last, n + 2)]! - top[Math.max(0, n - 2)]!) / 4, end = 1 - Math.exp(-(Math.min(n, last - n) + 0.6) / (2 + most * 1.1));
      let high = most * share * waves;
      for (const [x, much, wide] of ledge.drifts) { const off = ledge.x + n - x; high += much * Math.exp(-((Math.abs(off) / (off > 0 ? wide * 1.5 : wide)) ** 1.6)); }
      snow[n] = within(high * end * within(1.15 - steep * steep), 0, most);
    }
    for (let k = 0; k < 40; k += 1) settle(ledge, 0.05);
    ledge.over = [0, 0]; ledge.loose = 0;
  };
  /* what comes off is what flies: mostly lumps, larger where it is much, some of it powder, and dust about them */
  const throwOff = (ledge: Ledge, first: number, last: number, share: number, vx: number, vy: number) => {
    let off = 0;
    for (const one of flakes) if (one.on === ledge) one.on = null;
    const from: number[] = [];
    for (let n = first; n <= last; n += 1) { const take = ledge.snow[n]! * share; if (take > 0.2) from.push(n); off += take; }
    if (!from.length) return;
    const room = Math.max(0, GRAINS - grains()), powder = Math.min(Math.round((off * 0.2) / 1.5), Math.floor(room * 0.4)), lumps = Math.min(Math.max(1, Math.round((off - powder * 1.5) / 7)), room - powder);
    const r = Math.sqrt(Math.max(0, off - powder * 1.5) / Math.max(1, lumps) / Math.PI);
    const goes = (size: number, light: number) => {
      const n = from[Math.floor(between(0, from.length))]!;
      const y = ledge.top[n]! - ledge.snow[n]! * between(0.2, 1) - size;
      // Some powder lifts out of the shelter of a curved surface with
      // little sideways speed. It can settle back in the same depth plane.
      const lifted = ledge.depth && random() < (light > 1 ? 0.75 : 0.25);
      const across = vx * (lifted ? 0.1 : between(0.4, 1.1)) + between(-14, 14);
      flies(ledge, n, y, size, across, vy * between(0.35, 1.1) * light, !lifted && random() < 0.7);
    };
    for (let k = 0; k < lumps; k += 1) goes(r * between(0.5, 1.42), 1);
    for (let k = 0; k < powder; k += 1) goes(between(0.5, 0.85), 1.5);
    for (let k = 0; k < Math.min(16, off / 14); k += 1) { const n = from[Math.floor(between(0, from.length))]!; smokes(ledge.x + n, surfaceOf(ledge, n), vx * between(0.2, 0.6), vy * between(0.1, 0.5)); }
    for (let n = first; n <= last; n += 1) ledge.snow[n]! *= 1 - share;
    ledge.awake = 25; version += 1;
  };
  /* the middle of a stretch that holds hardly any more */
  const fullest = ({ snow, most }: Ledge) => {
    let lies = 0;
    for (let n = 0; n < snow.length; n += 1) { lies += snow[n]!; if (n >= 11) lies -= snow[n - 11]!; if (n >= 10 && lies > most * 11 * 0.86) return n - 5; }
    return -1;
  };
  const named = (name: string) => ledges.filter((ledge) => ledge.name.startsWith(name));
  /* the air at a place: eddies that drift by (what comes in goes out: none gathers or thins the flakes), the gusts, and
   * the wake of the hand, along it in the middle and back at both sides. Over the floor it can only go along it */
  let u = 0, v = 0;
  const air = (x: number, y: number) => {
    const a = Math.cos(0.011 * x + 0.007 * y + time * 0.35), b = Math.cos(-0.006 * x + 0.015 * y - time * 0.28), c = Math.cos(0.023 * x + 0.019 * y + time * 0.6);
    u = 3.5 * a + 6.6 * b + 2.6 * c + 4 * Math.sin(time * 0.13); v = -5.5 * a + 2.7 * b - 3.1 * c;
    for (const one of gusts) { const off = (x - one.x) / one.wide; if (off * off < 6) { const blows = one.strength * Math.exp(-off * off); u += one.way * blows; v -= blows * 0.16 * Math.sin(off * 3); } }
    for (const one of puffs) {
      const r = 32 + 28 * one.age, dx = x - one.x, dy = y - one.y, far = (dx * dx + dy * dy) / (r * r);
      if (far > 5) continue;
      const along = dx * one.ux + dy * one.uy, aside = dy * one.ux - dx * one.uy, blows = one.speed * 0.6 * Math.exp(-far - one.age * 2.4);
      const ahead = blows * (1 - (2 * aside * aside) / (r * r)), across = (blows * 2 * along * aside) / (r * r);
      u += ahead * one.ux - across * one.uy; v += ahead * one.uy + across * one.ux;
    }
    if (floor) { const n = placeOf(floor, x), over = n >= 0 && n < floor.top.length ? surfaceOf(floor, n) - y : 99; if (over >= 0 && over < 26) v *= over / 26; }
  };
  return {
    get flakes() { return flakes; },
    get dust() { return dust; },
    get ledges() { return ledges; },
    get version() { return version; },
    lay(wide, high, given, strewn = 0) {
      const were = new Map(ledges.map((ledge) => [ledge.name, ledge])), before = width;
      for (const ledge of given) {
        const was = were.get(ledge.name);
        if (!was) { if (strewn) { blanket(ledge, strewn); ledge.shown = before ? 0 : 1; } continue; }
        const last = Math.max(1, ledge.snow.length - 1);
        for (let n = 0; n < ledge.snow.length; n += 1) ledge.snow[n] = Math.min(ledge.most, was.snow[Math.round((n / last) * (was.snow.length - 1))]!);
        ledge.shown = was.shown; ledge.awake = 25;
      }
      ledges = [...given]; version += 1;
      floor = ledges.reduce<Ledge | null>((most, ledge) => (ledge.top.length >= BROAD && ledge.top.length > (most?.top.length ?? 0) ? ledge : most), null);
      width = wide; height = high;
      for (const one of flakes) { one.on = null; if (before && !one.grain) one.x *= wide / before; }
      fill();
    },
    fall(now) { if (now !== much) { much = now; fill(); } },
    step(seconds) {
      const dt = Math.min(0.05, seconds);
      time += dt;
      for (const one of gusts) one.x += one.way * 270 * dt;
      gusts = gusts.filter((one) => (one.way > 0 ? one.x < width + one.wide * 2 : one.x > -one.wide * 2));
      for (const one of puffs) { one.age += dt; one.x += one.ux * one.speed * 0.25 * dt; one.y += one.uy * one.speed * 0.25 * dt; }
      puffs = puffs.filter((one) => one.age < 1.6);
      calm -= dt;
      if (calm < 0) { calm = between(11, 23); const way = random() < 0.75 ? 1 : -1, wide = between(150, 260); gusts.push({ x: way > 0 ? -wide * 2 : width + wide * 2, way, strength: between(24, 46), wide }); }
      const stay: Flake[] = [];
      for (const one of flakes) {
        let lies = false;
        if (one.on) {
          const ledge = one.on, n = placeOf(ledge, one.x);
          if (n < 0 || n >= ledge.top.length) one.on = null;
          else {
            const way = leans(ledge, n, one.r, Math.sign(one.vx));
            one.rolls += dt;
            if (!way || one.rolls > 4) { rest(ledge, one.x, one.r); version += 1; lies = true; }
            else { one.vx += (way * 44 - one.vx) * Math.min(1, dt * 7); one.vy = 0; one.x += one.vx * dt; one.y = surfaceOf(ledge, within(placeOf(ledge, one.x), 0, ledge.top.length - 1)) - one.r; }
          }
        }
        if (!one.on && !lies) {
          const from = one.y + one.r, swings = Math.cos(time * one.pace + one.phase), goes = Math.min(1, dt * one.drag);
          air(one.x, one.y);
          /* it falls faster in the middle of its swing than at the ends */
          one.vx += (u + swings * one.sway - one.vx) * goes;
          one.vy += (v + one.fall * (one.sway ? 0.78 + 0.44 * swings * swings : 1) - one.vy) * goes;
          one.x += one.vx * dt; one.y += one.vy * dt;
          if (one.vy > 0 && !one.front) for (const ledge of ledges) {
            const n = placeOf(ledge, one.x);
            if (n < 0 || n >= ledge.top.length || (one.near && ledge.top.length < BROAD)) continue;
            if (ledge.depth && (one.depth < ledge.depth[0] || one.depth >= ledge.depth[1])) continue;
            const surface = surfaceOf(ledge, n);
            if (from > surface + 1 || one.y + one.r < surface) continue;
            if (one.r > 1.8) { rest(ledge, one.x, one.r, 1, 1.5); version += 1; lies = true; if (one.vy > 90) smokes(one.x, surface, one.vx * 0.2, -8, 2.5); }
            else { one.on = ledge; one.rolls = 0; one.y = surface - one.r; one.vx *= 0.3; }
            break;
          }
        }
        const gone = lies || one.y > height + 4 || one.y < -60;
        if (gone && one.grain) continue;
        if (gone) Object.assign(one, born(between(-14, -3)));
        else if (one.x < -8) one.x += width + 16;
        else if (one.x > width + 8) one.x -= width + 16;
        stay.push(one);
      }
      flakes = stay;
      for (const one of dust) { air(one.x, one.y); one.age += dt; one.r += 7 * dt; one.vx += (u - one.vx) * dt * 3; one.vy += (v + 7 - one.vy) * dt * 3; one.x += one.vx * dt; one.y += one.vy * dt; }
      dust = dust.filter((one) => one.age < one.lasts);
      for (const ledge of ledges) if (ledge.shown < 1) { ledge.shown = Math.min(1, ledge.shown + dt / 0.7); version += 1; }
      /* a gust takes powder from the crest */
      if (floor && gusts.length && random() < dt * 16) {
        const n = Math.floor(between(6, floor.top.length - 6)), y = surfaceOf(floor, n);
        air(floor.x + n, y - 8);
        if (Math.abs(u) > 20 && floor.snow[n]! > 2.4) { rest(floor, floor.x + n, 0.6, -1); flies(floor, n, y - 1, 0.6, u * 1.2, -between(8, 20), false); version += 1; }
      }
      looked += dt;
      if (looked < LOOK) return;
      for (const ledge of ledges) {
        ledge.awake -= looked;
        /* where nothing has come for a while it only thaws, and that is looked at now and then */
        if (ledge.awake < 0) { if (ledge.awake < -2) { for (let n = 0; n < ledge.snow.length; n += 1) ledge.snow[n]! *= Math.exp(ledge.thaw * ledge.awake); ledge.awake = 0; version += 1; } continue; }
        if (settle(ledge, looked)) version += 1;
        for (const side of [0, 1] as const) if (ledge.over[side] > FLAKE) { const n = side ? ledge.snow.length : -1; flies(ledge, n, ledge.top[side ? n - 1 : 0]! - 1, Math.sqrt(ledge.over[side] / Math.PI), side ? 9 : -9, 0, false); ledge.over[side] = 0; }
        /* a small thing that is full lets a piece of it go */
        if (ledge.top.length < BROAD) { const full = fullest(ledge); if (full >= 0) throwOff(ledge, Math.max(0, full - 9), Math.min(ledge.snow.length - 1, full + 9), 0.75, 0, 0); }
      }
      looked = 0;
    },
    hand([ax, ay], [bx, by], seconds) {
      const dx = bx - ax, dy = by - ay, far = Math.hypot(dx, dy), speed = far / Math.max(seconds, 0.001);
      if (speed < 12) return;
      const ux = dx / far, uy = dy / far, pace = Math.min(speed, FASTEST), vx = ux * pace, vy = uy * pace;
      /* it is told of now and then only: all that lies on its way is met. Its wake is one puff after the other */
      for (let k = 0, many = Math.min(PUFFS, Math.ceil(far / 34)); k < many; k += 1) {
        const x = mix(bx, ax, k / many), y = mix(by, ay, k / many), last = puffs.at(-1);
        if (last && Math.hypot(last.x - x, last.y - y) < 20) Object.assign(last, { x, y, ux, uy, speed: Math.max(pace, last.speed * 0.8), age: 0 });
        else puffs.push({ x, y, ux, uy, speed: pace, age: 0 });
      }
      puffs = puffs.slice(-PUFFS);
      for (const ledge of ledges) {
        const meets = (n: number) => {
          const x = within(ledge.x + n, Math.min(ax, bx), Math.max(ax, bx)), y = dx ? ay + (dy * (x - ax)) / dx : by;
          return Math.abs(y - ledge.top[n]! + 3) < SWEPT;
        };
        const from = Math.max(0, placeOf(ledge, Math.min(ax, bx)) - SWEPT), to = Math.min(ledge.snow.length - 1, placeOf(ledge, Math.max(ax, bx)) + SWEPT);
        for (let n = from; n <= to; n += 1) if (meets(n)) {
          const first = n;
          while (n < to && meets(n + 1)) n += 1;
          throwOff(ledge, first, n, 0.96, vx * 0.6, Math.min(0, vy * 0.3) - 52);
        }
      }
    },
    shake(name, share = 0.9) {
      for (const ledge of named(name)) throwOff(ledge, 0, ledge.snow.length - 1, share, 0, -30);
    },
    gust(strength = 130) { gusts.push({ x: -260, way: 1, strength, wide: 320 }); },
    laden(name) {
      let lies = 0, most = 0;
      for (const ledge of named(name)) { lies += ledge.snow.reduce((sum, one) => sum + one, 0); most += ledge.most * ledge.snow.length; }
      return most ? lies / most : 0;
    },
  };
}
