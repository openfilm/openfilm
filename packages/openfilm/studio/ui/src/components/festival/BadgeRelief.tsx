import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './FestivalBadge.module.css';

/** What stands on the stage: the front's photograph while the medal is read, the medal, or the flat coin without 3D. */
export type Drawn = 'photo' | 'relief' | 'coin';
type View = { turn: number; tilt: number; zoom: number };
type Viewer = { present(yaw: number, pitch: number, size: number): void; destroy(): void };
type Props = { badge: string; model: string; front: string; back: string; view: View; held: boolean; onDrawn(drawn: Drawn): void };

// The canvas is wider than the coin, so that a raised or enlarged edge is never cut. The photographs keep their size.
const SIZE = 1.0666 / 1.3;
const radians = Math.PI / 180;

async function unzipped(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('No relief');
  const file = await response.blob();
  // Some servers have opened it on the way already.
  const [first, second] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (first !== 0x1f || second !== 0x8b) return file;
  return new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).blob();
}
async function photograph(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

/**
 * The medal with its own relief, a thinned copy of the original. FestivalBadge
 * shows the photograph until it is drawn, and its flat coin where it cannot be.
 */
export function BadgeRelief({ badge, model, front, back, view, held, onDrawn }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const drawn = useRef(view);
  const told = useRef(onDrawn);
  told.current = onDrawn;

  useEffect(() => {
    const node = canvas.current!;
    const stop = new AbortController();
    let made: Viewer | undefined;
    const lost = () => { setViewer(null); told.current('coin'); };
    node.addEventListener('webglcontextlost', lost, { signal: stop.signal });
    void (async () => {
      const [{ mountBadge }, mesh, ...portraits] = await Promise.all([
        import('../library/badges/viewer.js'), unzipped(model, stop.signal), photograph(front), photograph(back),
      ]);
      stop.signal.throwIfAborted();
      made = await mountBadge(node, mesh, { badgeId: badge, portraits, signal: stop.signal }) as Viewer;
      stop.signal.throwIfAborted();
      setViewer(made);
    })().catch(() => { if (!stop.signal.aborted) told.current('coin'); });
    return () => { stop.abort(); made?.destroy(); };
  }, [badge, model, front, back]);

  const { turn, tilt, zoom } = view;
  useLayoutEffect(() => {
    if (!viewer) return;
    const from = drawn.current;
    const draw = (part: number) => {
      const between = (a: number, b: number) => a + (b - a) * part;
      const at = drawn.current = { turn: between(from.turn, turn), tilt: between(from.tilt, tilt), zoom: between(from.zoom, zoom) };
      viewer.present(at.turn * radians, -at.tilt * radians, SIZE * at.zoom);
    };
    told.current('relief');
    if (held || matchMedia('(prefers-reduced-motion: reduce)').matches) { draw(1); return; }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 480));
      draw(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    step(start);
    return () => cancelAnimationFrame(frame);
  }, [viewer, turn, tilt, zoom, held]);

  return <canvas ref={canvas} className={styles.relief} />;
}
