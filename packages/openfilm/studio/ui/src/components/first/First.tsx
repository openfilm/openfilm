/**
 * The app shown round (lib/first-time), mounted once in App: the scene, what its list points at and is ticked by. The
 * list itself stands in the sidebar (StartList).
 */
import * as React from 'react';
import { useFirstTime, type FirstTime } from '@/lib/first-time';
import { studioHost } from '@/lib/host';
import { useDeeds } from './deeds';
import { Scene } from './Scene';
import { Tips } from './Tips';

export function First({ projectId, after }: { projectId: string | null; after: React.ReactNode }) {
  const now = useFirstTime();
  const on = now.step !== null;
  const [shown, setShown] = React.useState(now.step);
  const scene = React.useRef<HTMLDivElement>(null);
  const resized = React.useRef<Promise<void> | null>(null);
  React.useLayoutEffect(() => {
    resized.current = Promise.resolve(studioHost?.firstTime?.window?.(on, scene.current)).catch(() => {});
  }, [on]);
  React.useLayoutEffect(() => {
    if (now.step) { setShown(now.step); return; }
    const layer = scene.current;
    if (!layer) return;

    // Hold the last page at full opacity until the workspace has its final size
    // and useWindowSize has had a frame to lay out the sidebar and composer.
    let frame = 0, cancelled = false;
    const finish = () => { if (!cancelled) setShown(null); };
    const reveal = () => {
      layer.dataset.firstRevealing = '';
      const [fade] = layer.getAnimations();
      if (!fade) return finish(); // Reduced motion.
      void fade.finished.then(finish, finish);
    };
    const timeout = window.setTimeout(finish, 1000); // A hidden view may get no frames.
    void resized.current?.then(() => {
      if (!cancelled) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(reveal); });
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      delete layer.dataset.firstRevealing;
      delete layer.dataset.firstExpanding;
      delete layer.dataset.firstCentered;
    };
  }, [now.step, shown]);
  const step = now.step ?? shown;
  return <>
    {now.done ? <Along now={now} projectId={projectId} /> : null}
    {step ? <Scene step={step} scene={scene} leaving={!on} /> : after}
  </>;
}
function Along({ now, projectId }: { now: FirstTime; projectId: string | null }) {
  useDeeds(now, projectId);
  return now.step ? null : <Tips now={now} />;
}
