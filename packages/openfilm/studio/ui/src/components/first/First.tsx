/**
 * The app shown round (lib/first-time), mounted once in App: the scene, what its list points at and is ticked by. The
 * list itself stands in the sidebar (StartList).
 */
import { useFirstTime, type FirstTime } from '@/lib/first-time';
import { useDeeds } from './deeds';
import { Scene } from './Scene';
import { Tips } from './Tips';

export function First({ projectId }: { projectId: string | null }) {
  const now = useFirstTime();
  return <>
    {now.done ? <Along now={now} projectId={projectId} /> : null}
    {now.step ? <Scene step={now.step} /> : null}
  </>;
}
function Along({ now, projectId }: { now: FirstTime; projectId: string | null }) {
  useDeeds(now, projectId);
  return now.step ? null : <Tips now={now} />;
}
