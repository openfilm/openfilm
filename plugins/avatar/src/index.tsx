import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { addPluginWords } from 'openfilm/studio';
import { ConversationScope, usePageInFront, useProject } from 'openfilm/studio/react';

// Keep the editor, its styles and its portraits out of Studio's initial page load.
const Editor = React.lazy(() => import('./Editor').then(m => ({ default: m.Editor })));

addPluginWords('avatar', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));

function Avatar({ projectId }: { projectId: string }) {
  const state = useProject(projectId);
  const front = usePageInFront(projectId);
  // A kept workbench can be preloaded in every project. Wait to read the voice library until the first visit.
  const active = front && state?.shown === 'avatar';
  const [visited, setVisited] = React.useState(false);
  React.useEffect(() => { if (active) setVisited(true); }, [active]);
  return state && (active || visited) ? <React.Suspense fallback={null}>
    <Editor key={projectId} state={state} active={active} />
  </React.Suspense> : null;
}

/** Studio keeps one workbench per conversation. Moving it between panes must preserve the take in progress. */
export default class AvatarWorkbench extends HTMLElement {
  #root: Root | null = null;

  connectedCallback() {
    const projectId = this.getAttribute('project-id');
    if (!projectId || this.#root) return;
    this.style.display = 'contents';
    this.#root = createRoot(this, { identifierPrefix: 'avatar-' });
    this.#root.render(
      <React.StrictMode>
        <ConversationScope.Provider value={this.getAttribute('conversation')}>
          <Avatar projectId={projectId} />
        </ConversationScope.Provider>
      </React.StrictMode>,
    );
  }

  disconnectedCallback() {
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.#root?.unmount();
      this.#root = null;
    });
  }
}
