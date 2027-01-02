/**
 * The composition root of the plan workbench: the board (PlanFlow), the chrome around it (the dock, the corner bars,
 * the legend, the outline, the shortcuts sheet), and every panel of the store's panel set, mounted unconditionally: each
 * one draws itself when its entry in the store's panels is set and returns null otherwise, so nobody wires anybody.
 * It owns the element's side of the contract with Studio: what the workbench takes from others (`useProvide`: the
 * links to `.openfilm/plan.json` it shows), the store's project (re-set when the element is told another), the
 * plugin's words for the store's own toasts, the shortcuts, and hearing the plugin's server after a write.
 */
import * as React from 'react';
import { parseLink, type Workbench } from 'openfilm/studio';
import { usePageInFront, useProvide } from 'openfilm/studio/react';
import { planStore, usePlanChanges, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { installShortcuts } from '../lib/shortcuts';
import PlanFlow from './PlanFlow';
import { EmptyState } from './EmptyState';
/* the chrome */
import { Corners } from './Corners';
import { Dock } from './Dock';
import { Legend } from './Legend';
import { Outline } from './Outline';
import { Shortcuts } from './Shortcuts';
/* the edit dialogs */
import { CollapsedChrome } from './Collapsed';
import { NewPlanDialogs } from './NewPlan';
import { PlanContextMenu } from './ContextMenu';
import { PlanSwitcher } from './Switcher';
/* content */
import { ExportDialog } from './ExportDialog';
import { ImportDialog } from './ImportDialog';
import { TemplatePicker } from './TemplatePicker';
/* the task panels */
import { CategoryMenu } from './CategoryMenu';
import { DepsDialog } from './DepsDialog';
import { LinkPicker } from './LinkPicker';
import { RejectPopover } from './RejectPopover';
import { TaskDetail } from './Detail';
import { TaskForm } from './TaskForm';
/* the run */
import { AutonomyDialog } from './AutonomyDialog';
import { Presence } from './Presence';
import { Retro } from './Retro';
import { RunPanel } from './RunPanel';
import { RunStates } from './RunStates';
/* the inbox and notices */
import { HistoryDialog } from './History';
import { Inbox } from './Inbox';
import { NoticeBar } from './Notice';
import { NotifyMenu } from './NotifyMenu';

/** What the workbench takes from others, while it is in the page (the shell asks through `useProvide`). */
function Provide({ plugin, workbench }: { plugin: string; workbench: Workbench }) {
  useProvide(plugin, workbench);
  return null;
}

/** A link to `.openfilm/plan.json` names a task after `#`: select it and open its detail. */
const PLAN_FILE = '.openfilm/plan.json';

export function Workbench({ projectId, plugin }: { projectId: string; plugin: string }) {
  const words = useWords();
  const front = usePageInFront(projectId);
  const file = usePlanStore((store) => store.file);
  const plan = usePlanStore((store) => store.plan);
  const loading = usePlanStore((store) => store.loading);
  const error = usePlanStore((store) => store.error);

  /* the store follows the element's project and the words before the first paint (no empty-state flash while the
     first read is in flight), the keys, and the plugin's server. Studio keeps up to four project pages alive at
     once, and the plan store is a module singleton: a hidden page must not write (it would land in whatever plan
     the store currently holds — another project's file), so the store is told it is not the page in front — with
     the project, so only the page that IS the front can release the front — and the project is (re-)set only while
     in front; coming back to a kept page re-grounds the store in this project. */
  React.useLayoutEffect(() => {
    planStore.setFront(front, projectId);
  }, [front, projectId]);
  React.useLayoutEffect(() => {
    if (front) planStore.setProject(projectId);
  }, [front, projectId]);
  React.useLayoutEffect(() => {
    planStore.setWords(words);
  }, [words]);
  React.useEffect(() => {
    /* the shortcuts take the store once; what it gives back (when it does) takes them off again */
    const off: unknown = installShortcuts(planStore);
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);
  usePlanChanges(projectId);

  const workbench = React.useMemo((): Workbench => {
    return {
      opens: [PLAN_FILE],
      /* Studio is about to save a version or put files back: write how the board is looked at before it does */
      settle: () => {
        planStore.flushView();
      },
      /* a version was restored (the plan file among it): read it again */
      restored: () => {
        void planStore.reload();
      },
      show: (link) => {
        const read = parseLink(link);
        if (!read || read.path !== PLAN_FILE || !read.fragment) return;
        planStore.select(read.fragment);
        planStore.open('detail', { id: read.fragment });
      },
    };
  }, []);

  const dead = plan === null && !loading;
  return (
    /* `data-plan-workbench`: how the shortcuts find the workbench they act within. A right-side panel (the run,
       who is online, the inbox) sets `--plan-right` on this element while it is open: the board is the one in-flow
       child, so padding the root by it is the board stepping aside; PlanFlow fits the room left */
    <div
      data-plan-workbench=""
      className="relative h-full min-h-0 w-full overflow-hidden bg-[var(--bg-panel)] text-[var(--text)] outline-none"
      style={{ paddingRight: 'var(--plan-right, 0px)' }}
    >
      {front ? <Provide plugin={plugin} workbench={workbench} /> : null}
      <PlanFlow />
      {dead ? (
        error ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
            <p className="text-[13px] text-[var(--err)]">{words('shell.loadFailed')}</p>
            <p className="max-w-[540px] text-[12.5px] text-[var(--text-muted)]">{error}</p>
            <button
              type="button"
              onClick={() => void planStore.reload()}
              className="h-8 rounded-lg px-4 text-[13px] font-medium shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-pressed)]"
            >
              {words('shell.retry')}
            </button>
          </div>
        ) : (
          <EmptyState />
        )
      ) : null}
      {loading && !file ? (
        <div className="absolute inset-0 flex items-center justify-center text-[13px] text-[var(--text-muted)]">{words('common.loading')}</div>
      ) : null}
      {plan ? (
        <>
          <Dock />
          <Corners />
          <Legend />
          <Outline />
          <Shortcuts />
          <PlanSwitcher />
          <CollapsedChrome />
          <NoticeBar />
        </>
      ) : null}
      {/* every panel, mounted whatever the plan: each draws itself when its panels entry is set */}
      <PlanContextMenu />
      <NewPlanDialogs />
      <TemplatePicker />
      <ExportDialog />
      <ImportDialog />
      <TaskDetail />
      <TaskForm />
      <DepsDialog />
      <LinkPicker />
      <CategoryMenu />
      <RejectPopover />
      <RunPanel />
      <RunStates />
      <Presence />
      <Retro />
      <AutonomyDialog />
      <Inbox />
      <HistoryDialog />
      <NotifyMenu />
    </div>
  );
}
