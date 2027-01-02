/**
 * The plan, as the element its plugin brings (plugins/plan: its package.json's `browser`): Studio's shell puts one in
 * the plan's box (its manifest says `kept`, so it stays in the page, hidden, while another workbench is shown, and
 * showing it never loads it again). It is told the project by its `project-id` and its workbench name by `plugin` (a
 * plugin someone made is named by its uid), and it reaches Studio only through its public modules (`openfilm/studio`,
 * `openfilm/studio/react`), as a plugin someone made does. What it shows is the project's `.openfilm/plan.json`: a
 * link to a task in it (`#<taskId>`) opens the workbench with that task selected, and the file's own words are the
 * plugin's i18n, said as `plugin.plan.…`.
 */
import { StrictMode } from 'react';
import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { addPluginWords } from 'openfilm/studio';
import { ConversationScope } from 'openfilm/studio/react';
/* the plan's stylesheet (plan-theme.css, with the palette as `--plan-cat-*` variables) is imported by
   components/plan-nodes.ts, which this element always draws; one import in the plugin */
import { useWords } from './lib/words';
import { Workbench } from './components/Workbench';

/* the plan's own words (i18n/), said as `plugin.plan.…` */
addPluginWords('plan', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));

/* Catches a render error anywhere in the workbench: without it React unmounts the whole element, the plugin's box
   goes blank with no way back, and a kept element is never re-rendered on its own. Says what happened in the
   person's language and offers a retry that renders the workbench again from scratch. */
class WorkbenchBoundary extends React.Component<
  { words: (key: string, vars?: Record<string, string | number>) => string; children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error('plan: the workbench failed to render', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full min-h-[80px] flex-col items-center justify-center gap-3 text-center text-[var(--text-muted)]">
        <p className="text-[13px] text-[var(--err)]">{this.props.words('shell.renderFailed')}</p>
        <button
          type="button"
          onClick={() => this.setState({ error: null })}
          className="h-8 rounded-lg px-4 text-[13px] font-medium shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-pressed)]"
        >
          {this.props.words('shell.retry')}
        </button>
      </div>
    );
  }
}

/** The workbench of the project `projectId`, in its conversation's scope. */
function Plan({ projectId, plugin }: { projectId: string; plugin: string }) {
  const words = useWords();
  return (
    <WorkbenchBoundary words={words}>
      <Workbench projectId={projectId} plugin={plugin} />
    </WorkbenchBoundary>
  );
}

export default class PlanWorkbench extends HTMLElement {
  #root: Root | null = null;

  connectedCallback(): void {
    const projectId = this.getAttribute('project-id');
    if (!projectId || this.#root) return;
    /* the conversation of the app's chat it is for (the shell tells it; the board itself is the project's) */
    const conversation = this.getAttribute('conversation');
    /* its workbench's name, which others put files into it by: Studio's own, or the uid of one someone made */
    const plugin = this.getAttribute('plugin') || 'plan';
    /* the board fills the plan's box: the element itself takes no room */
    this.style.display = 'contents';
    /* ids made in this root are told apart from the shell's (React's useId counts from the start in each root) */
    this.#root = createRoot(this, { identifierPrefix: 'plan-' });
    this.#root.render(
      <StrictMode>
        <ConversationScope.Provider value={conversation}>
          <Plan projectId={projectId} plugin={plugin} />
        </ConversationScope.Provider>
      </StrictMode>,
    );
  }

  disconnectedCallback(): void {
    /* after the render that took the element out (a root is not unmounted while another is rendering), and only if
       it was not put back meanwhile: an element moved keeps what it holds */
    queueMicrotask(() => {
      if (this.isConnected || !this.#root) return;
      const root = this.#root;
      this.#root = null;
      root.unmount();
    });
  }
}
