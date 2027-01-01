/**
 * A little snow over Chat's home about the New Year (lib/snow, lib/season). It lies on what is there, as if it had
 * snowed all night: the composer or the canvas's cards, the switch over them, and the New Year scene's branch, lanterns
 * and sheep. The pointer draws the flakes along in its wake and sweeps the edges it goes over. Sending brings a breath
 * of wind, and going between writing and the canvas shakes the snow off. Typing leaves the snow alone.
 * It is drawn over the page, where nothing can press it, as long as it is in sight, whichever
 * window is in use; for who asked for less motion it only lies there. What lies has a picture of its own under that of
 * the flakes, drawn anew only when it has changed.
 */
import * as React from 'react';
import { boxTop, ledgeOf, type Drift, type Ledge, type Point, type Snow } from '@/lib/snow';
import { wishRoof } from '@/lib/wish-snow';
import { watchRest } from './HomeAir';
import { useHomeMode, type HomeMode } from './home-mode';
import { DRIFTS, LAMPS, SCENE_LEDGES, SCENE_WIDTH } from './NewYear';
import styles from './HomeSnow.module.css';

/* how far the picture goes below the composer's upper edge, for its round corners and for what falls beside it */
const BELOW = 52;
/* how long the canvas's cards take to draw in (ChatHome.module.css --swap) */
const SWAP_MS = 430;
/* one soft round for all that flies, in a color of its own */
const SOFT = 32;
const softly = (color: string): HTMLCanvasElement => {
  const round = document.createElement('canvas'), pen = round.getContext('2d')!, fade = pen.createRadialGradient(SOFT, SOFT, 0, SOFT, SOFT, SOFT);
  round.width = round.height = SOFT * 2;
  for (const [at, much] of [[0, 1], [0.5, 1], [0.72, 0.62], [0.88, 0.16], [1, 0]] as const) fade.addColorStop(at, `rgb(${color} / ${much})`);
  pen.fillStyle = fade; pen.fillRect(0, 0, SOFT * 2, SOFT * 2);
  return round;
};
/* a glint on the snow: how many at once, and for how long */
const GLINTS = 5, GLINT_MS = 1700;
const motion = () => window.matchMedia('(prefers-reduced-motion: reduce)');

export const HomeSnow = React.memo(function HomeSnow({ snow, mode, leaving, much, stands }: {
  snow: Snow; mode: HomeMode; leaving: boolean;
  /** how much it snows, 1 as it does by itself */
  much: number;
  /** where the place to write stands and how large it is, in words: others, and all is measured again */
  stands: string;
}) {
  const canvas = React.useRef<HTMLCanvasElement>(null), under = React.useRef<HTMLCanvasElement>(null);
  const now = useHomeMode(mode);
  const measure = React.useRef<(strewn?: number) => void>(() => {});
  const [still, setStill] = React.useState(() => motion().matches);
  React.useEffect(() => {
    const media = motion(), changed = () => setStill(media.matches);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);

  React.useEffect(() => {
    const picture = canvas.current!, home = picture.parentElement!, pen = picture.getContext('2d');
    if (!pen) return undefined;
    let width = 0, height = 0, scale = 1, lamps: Point[] = [], beside: [number, number] = [0, 0], known = '';
    const lain = under.current!, laying = lain.getContext('2d')!;
    let post: SVGPathElement | null = null, roof: ReturnType<typeof wishRoof> | null = null;
    let color = { flake: '', body: '', shade: '', glow: '', glint: '' }, flake = picture, warm = picture, seen = -1;
    const dress = () => {
      const style = getComputedStyle(picture), of = (name: string) => style.getPropertyValue(name).trim();
      color = { flake: `rgb(${of('--flake')})`, body: `rgb(${of('--body')})`, shade: `rgb(${of('--shade')})`, glow: of('--glow'), glint: `rgb(${of('--glint')})` };
      flake = softly(of('--flake')); warm = softly(of('--warm')); seen = -1;
    };

    measure.current = (strewn = 0) => {
      const page = home.getBoundingClientRect(), at = (node: Element | null) => { const box = node?.getBoundingClientRect(); return box?.width ? { left: box.left - page.left, right: box.right - page.left, top: box.top - page.top, wide: box.width } : null; };
      const place = at(home.querySelector('[data-chat-home-composer]'));
      if (!place) return;
      const ledges: (Ledge | null)[] = [], card = home.querySelector('[data-home-composer]'), corner = (card && parseFloat(getComputedStyle(card).borderTopLeftRadius)) || 24;
      const scene = home.querySelector('[data-new-year] > div'), stands = at(scene), by = stands ? stands.wide / SCENE_WIDTH : 1;
      const box = (name: string, node: ReturnType<typeof at>, round: number, most: number, thaw?: number, drifts?: Drift[]) => { if (node) ledges.push(ledgeOf(name, boxTop(node.left, node.right, node.top, round), most, thaw, drifts)); };
      if (stands) for (const { name, points, most, thaw } of SCENE_LEDGES) {
        /* the sheep are there once they have come in */
        if (name.startsWith('sheep') && scene!.parentElement!.hasAttribute('data-arriving')) continue;
        ledges.push(ledgeOf(name, points.map(([x, y]) => [stands.left + x * by, stands.top + y * by]), most * by, thaw));
      }
      box('tabs', at(home.querySelector('[role="tablist"]')), 20, 5);
      const canvasMode = home.querySelector('[data-stage="canvas"]');
      const cap = canvasMode ? null : home.querySelector<SVGPathElement>('[data-post-snow]');
      const bounds = at(cap?.ownerSVGElement ?? null);
      const barrel = bounds && wishRoof(bounds.left, bounds.top, bounds.wide);
      if (canvasMode) [...home.querySelectorAll('[data-home-canvas] > button')].forEach((card, n) => box(`composer ${n}`, at(card), corner, 9, 0.002));
      else {
        const drifts: Drift[] = stands ? DRIFTS.map(([x, high, wide]) => [stands.left + x * by, high * by, wide * by]) : [];
        if (barrel) { ledges.push(...barrel.ledges); drifts.push(barrel.drift); }
        box('composer', place, corner, 9, 0.002, drifts);
      }
      const given = ledges.filter((ledge) => ledge !== null), key = JSON.stringify([page.width, place.top, corner, ...given.map((ledge) => [ledge.name, Math.round(ledge.x), Math.round(ledge.top[ledge.top.length >> 1]!), ledge.top.length])]);
      if (key === known && post === cap) return;
      if (post !== cap) post?.removeAttribute('d');
      post = cap; roof = barrel;
      known = key;
      lamps = stands ? LAMPS.map(([x, y]) => [stands.left + x * by, stands.top + y * by] as const) : [];
      beside = [place.left, place.right];
      width = page.width; height = place.top + BELOW; scale = Math.min(2, window.devicePixelRatio || 1);
      for (const one of [picture, lain]) {
        one.width = Math.round(width * scale); one.height = Math.round(height * scale);
        one.style.width = `${width}px`; one.style.height = `${height}px`;
      }
      seen = -1;
      snow.lay(width, height, given, strewn);
      if (still) for (const ledge of given) ledge.shown = 1;
      draw();
    };

    /* how high a ledge is seen to lie, and how thick all about: one flake as it fell, and rounder the thicker they lie; a
     * flake by itself has no inside */
    let high = new Float32Array(0), inside = high;
    const smooth = ({ snow: lies }: Ledge) => {
      const many = lies.length;
      if (high.length < many) { high = new Float32Array(many); inside = new Float32Array(many); }
      for (let n = 0; n < many; n += 1) {
        const a = n > 1 ? lies[n - 2]! : 0, b = n ? lies[n - 1]! : 0, c = lies[n]!, d = n + 1 < many ? lies[n + 1]! : 0, e = n + 2 < many ? lies[n + 2]! : 0;
        const thick = Math.min(1, a / 1.2, b / 1.2, c / 1.2, d / 1.2, e / 1.2);
        high[n] = c + ((a + 2 * b + 3 * c + 2 * d + e) / 9 - c) * thick;
        inside[n] = high[n]! - 4 * (1 - thick);
      }
    };
    /* what lies there, from a hair below the edge, that nothing shows between the two */
    const pile = ({ x, top }: Ledge) => {
      const many = top.length;
      laying.beginPath();
      for (let n = 0; n < many; n += 1) {
        if (high[n]! <= 0.05) continue;
        const first = n;
        laying.moveTo(x + n - 0.5, top[n]! + 0.6);
        for (let next = high[n]!; next > 0.05; n += 1) {
          const y = top[n]! - next;
          next = n + 1 < many ? high[n + 1]! : 0;
          laying.quadraticCurveTo(x + n, y, x + n + 0.5, next > 0.05 ? (y + top[n + 1]! - next) / 2 : top[n]! + 0.6);
        }
        for (let back = n - 1; back > first; back -= 3) laying.lineTo(x + back, top[back]! + 0.6);
        laying.closePath();
      }
      laying.fill();
    };
    /* and down to `under` its surface: smooth as it is there, fewer points do */
    const deep = ({ x, top }: Ledge, under: number) => {
      const many = top.length;
      laying.beginPath();
      for (let n = 0; n < many; n += 2) {
        if (inside[n]! <= under) continue;
        const first = n;
        laying.moveTo(x + n, top[n]! + 0.6);
        for (; n < many && inside[n]! > under; n += 2) laying.lineTo(x + n, top[n]! - inside[n]! + under);
        for (let back = n - 2; back > first; back -= 4) laying.lineTo(x + back, top[back]! + 0.6);
        laying.closePath();
      }
      laying.fill();
    };
    /* what lies: light above, where the sky is, and softly darker below, so that it has a body; the lanterns shine on it */
    const lay = () => {
      seen = snow.version;
      if (post && roof) {
        const d = roof.path();
        if (post.getAttribute('d') !== d) post.setAttribute('d', d);
      }
      laying.setTransform(scale, 0, 0, scale, 0, 0);
      laying.globalCompositeOperation = 'source-over';
      laying.clearRect(0, 0, width, height);
      for (const ledge of snow.ledges) {
        if (ledge.depth) continue;
        smooth(ledge);
        laying.globalAlpha = ledge.shown; laying.fillStyle = color.flake; pile(ledge);
        /* a thin edge, white within, and the shade at its foot */
        laying.fillStyle = color.body;
        for (const under of [0.6, 1.1]) { laying.globalAlpha = 0.62 * ledge.shown; deep(ledge, under); }
        laying.globalAlpha = 0.3 * ledge.shown; laying.fillStyle = color.shade;
        for (const under of [2, 2.9, 3.9]) if (ledge.most > under + 1) deep(ledge, under);
      }
      laying.globalCompositeOperation = 'source-atop'; laying.globalAlpha = 1;
      for (const [x, y] of lamps) {
        const light = laying.createRadialGradient(x, y, 4, x, y, 44);
        light.addColorStop(0, `rgb(${color.glow})`); light.addColorStop(1, `rgb(${color.glow.replace(/[\d.]+$/, '0')})`);
        laying.fillStyle = light; laying.fillRect(x - 44, y - 44, 88, 88);
      }
    };
    const glints: { ledge: Ledge; n: number; since: number }[] = [];
    const draw = (time = 0) => {
      if (seen !== snow.version) lay();
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, picture.width, picture.height);
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      const round = (of: HTMLCanvasElement, x: number, y: number, r: number) => pen.drawImage(of, x - r, y - r, r * 2, r * 2);
      /* what falls before the composer, or beside it, is out of sight before the picture ends */
      const open = (x: number, y: number, front: boolean) => (front || x < beside[0] || x > beside[1] ? Math.min(1, Math.max(0, (height - y) / (front ? BELOW : 60))) : 1);
      for (const one of snow.dust) { pen.globalAlpha = 0.1 * open(one.x, one.y, true) * (1 - one.age / one.lasts); round(flake, one.x, one.y, one.r * 1.6); }
      for (const one of snow.flakes) {
        if (roof && !one.front && !one.near && roof.hides(one.x, one.y, one.depth)) continue;
        const shows = open(one.x, one.y, one.front), r = one.r * 1.3;
        /* the small ones are farther off */
        pen.globalAlpha = shows * (one.on || one.grain ? 1 : Math.min(1, 0.5 + (one.r - 0.7) * 0.7));
        round(flake, one.x, one.y, r);
        /* a lantern's light on what falls by it */
        let light = 0;
        for (const [x, y] of lamps) light = Math.max(light, 1 - Math.hypot(one.x - x, one.y - y) / 42);
        if (light > 0) { pen.globalAlpha = shows * Math.min(1, light * 1.5); round(warm, one.x, one.y, r); }
      }
      if (time) {
        while (glints.length < GLINTS) glints.push({ ledge: snow.ledges[0]!, n: -1, since: time - GLINT_MS * (1 + Math.random()) });
        pen.strokeStyle = color.glint; pen.lineWidth = 0.6; pen.lineCap = 'round';
        for (const one of glints) {
          const age = (time - one.since) / GLINT_MS;
          if (age > 1) {
            if (age < 1.6) continue;
            /* on one of the broad ones, where it lies thick */
            const broad = snow.ledges.filter(({ top }) => top.length > 150), ledge = broad[Math.floor(Math.random() * broad.length)];
            one.since = time;
            if (ledge) Object.assign(one, { ledge, n: Math.floor(Math.random() * ledge.top.length) });
          }
          const lies = one.ledge?.snow[one.n] ?? 0;
          if (lies < 2 || !snow.ledges.includes(one.ledge)) continue;
          const shine = Math.sin(Math.PI * Math.min(1, age)) ** 3, x = one.ledge.x + one.n, y = one.ledge.top[one.n]! - lies + 0.9, long = 2.6 * shine;
          pen.globalAlpha = shine; pen.beginPath(); pen.moveTo(x - long, y); pen.lineTo(x + long, y); pen.moveTo(x, y - long); pen.lineTo(x, y + long); pen.stroke();
        }
      }
      pen.globalAlpha = 1;
    };

    dress();
    measure.current(0.5);
    const sized = new ResizeObserver(() => measure.current(0.5));
    sized.observe(home);
    const composer = home.querySelector('[data-chat-home-composer]');
    if (composer) sized.observe(composer);
    const themed = new MutationObserver(() => { dress(); draw(); });
    themed.observe(home.closest('[data-tone]')!, { attributes: true, attributeFilter: ['data-tone'] });
    const over = () => { sized.disconnect(); themed.disconnect(); post?.removeAttribute('d'); };
    if (still) return over;

    let hand: { x: number; y: number; time: number } | null = null;
    let frame = 0, last = 0;
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      /* thirty a second are enough for what only drifts down, sixty while something drops */
      if (time - last < (snow.flakes.some((one) => one.fall > 100) || (hand && time - hand.time < 400) ? 12 : 28)) return;
      snow.step((time - last) / 1000); last = time;
      draw(time);
    };
    const unwatch = watchRest(picture, (resting) => { cancelAnimationFrame(frame); if (!resting) { last = performance.now(); frame = requestAnimationFrame(tick); } });

    const moved = (event: PointerEvent) => {
      const page = picture.getBoundingClientRect(), x = event.clientX - page.left, y = event.clientY - page.top, time = event.timeStamp;
      if (hand && time > hand.time && Math.min(y, hand.y) < height + 20) snow.hand([hand.x, hand.y], [x, y], (time - hand.time) / 1000);
      hand = { x, y, time };
    };
    const left = () => { hand = null; };
    const tapped = (event: MouseEvent) => {
      if (post?.closest('button')?.contains(event.target as Node)) snow.shake('post ', 0.6);
    };
    home.addEventListener('pointermove', moved, { passive: true });
    home.addEventListener('pointerleave', left);
    home.addEventListener('click', tapped, true);
    return () => { over(); unwatch(); cancelAnimationFrame(frame); home.removeEventListener('pointermove', moved); home.removeEventListener('pointerleave', left); home.removeEventListener('click', tapped, true); };
  }, [snow, still]);

  /* what lay there is shaken off, and falls on what comes */
  const was = React.useRef(now);
  React.useEffect(() => {
    if (was.current === now) return undefined;
    was.current = now;
    if (still) { measure.current(0.5); return; }
    if (now === 'canvas') snow.shake('post ', 0.65);
    snow.shake('composer', 1);
    const drawn = setTimeout(() => measure.current(0.4), SWAP_MS);
    return () => clearTimeout(drawn);
  }, [now, snow, still]);
  React.useEffect(() => { if (leaving) { snow.gust(); snow.shake('composer', 0.8); } }, [leaving, snow]);
  React.useEffect(() => { snow.fall(much); }, [snow, much]);
  React.useEffect(() => {
    /* once it stands there */
    const next = requestAnimationFrame(() => measure.current(0.5));
    return () => cancelAnimationFrame(next);
  }, [stands]);
  /* the sheep are there now */
  React.useEffect(() => {
    const scene = canvas.current!.parentElement!.querySelector('[data-new-year]');
    if (!scene) return undefined;
    const come = new MutationObserver(() => measure.current());
    come.observe(scene, { attributes: true, attributeFilter: ['data-arriving'] });
    return () => come.disconnect();
  }, []);
  return <>
    <canvas ref={under} className={styles.snow} aria-hidden data-home-snow="lies" />
    <canvas ref={canvas} className={styles.snow} aria-hidden data-home-snow="falls" />
  </>;
});
