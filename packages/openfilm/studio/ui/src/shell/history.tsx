/**
 * The project's version history is opened from Cut and versions the whole project. What a workbench must do
 * around it, it gives with its `provide`
 * (openfilm/studio): `settle` when the window opens and before a version is saved or files are put back (playing
 * stopped, edits still waiting written), `restored` once a version's files are put back, here or in another window
 * (its undo steps forgotten, the files read again).
 */
import * as React from 'react';
import { projectEvents } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { openProject } from '@/lib/navigate';
import { autoFailedText, historyMoved } from '@/lib/project-history';
import { ProjectHistoryButton, ProjectHistoryControls } from '@/components/ProjectHistoryControls';
import { useProjectHistory } from '@/components/use-project-history';
import { settleWorkbenches, tellRestored, tellRestoredOf } from '@/studio/hub';

/** The version history of the project `projectId`: `button`, for the top bar, and `over`, its window over the page. */
export function useHistoryWindow(projectId: string, { available, projectName, onError, className }: {
  available: boolean;
  projectName: string;
  /** A failed action, in a sentence for the person. */
  onError: (message: string) => void;
  /** The look of the top bar's buttons. */
  className: string;
}) {
  const t = useT();
  const language = useLanguage();
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => { if (!available) setOpen(false); }, [available]);
  const history = useProjectHistory(projectId, { onError, beforeChange: settleWorkbenches });
  const refresh = React.useRef(history.refresh);
  refresh.current = history.refresh;
  const openRef = React.useRef(open);
  openRef.current = open;
  const autoFailed = React.useRef((_code: string) => {});
  autoFailed.current = (code) => onError(autoFailedText(t, language, code));
  React.useEffect(() => {
    /* a history action, at once; the folder changing (an edit, the agent's writes) while the window shows its
       uncommitted changes, once the burst settles. A version put back, here or in another window: every workbench
       there is told, before the list is read again */
    let later: ReturnType<typeof setTimeout> | null = null;
    const stop = projectEvents(projectId, (e) => {
      if (historyMoved(e)) tellRestored();
      /* an agent's turn undone put plugins' state back (a canvas's boards): the workbenches that show it read it again */
      if (e.type === 'restored') tellRestoredOf(e.paths);
      if (e.type === 'history') { void refresh.current(); return; }
      /* versions cannot be saved on their own any more: said once, and beside the switch until one can (autoFailed) */
      if (e.type === 'history-auto') { if (!e.ok) autoFailed.current(e.code ?? ''); void refresh.current(); return; }
      if ((e.type === 'followed' || e.type === 'files') && openRef.current) {
        if (later) clearTimeout(later);
        later = setTimeout(() => { later = null; void refresh.current(); }, 400);
      }
    });
    return () => { if (later) clearTimeout(later); stop(); };
  }, [projectId]);
  const toggle = React.useCallback(() => {
    void settleWorkbenches();
    setOpen((v) => !v);
  }, []);
  const button = available ? <ProjectHistoryButton open={open} onClick={toggle} className={className} /> : null;
  const over = (
    <ProjectHistoryControls projectId={projectId} projectName={projectName} history={history} open={open && available}
      onClose={() => setOpen(false)}
      onOpenProject={(id) => { setOpen(false); if (studioHost?.tabs) studioHost.tabs.open(id); else openProject(id); }} />
  );
  return { button, over };
}
