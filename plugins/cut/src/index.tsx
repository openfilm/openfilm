/**
 * Cut, as the element its plugin brings (plugins/cut: its package.json's `browser`): Studio's shell loads it as it does
 * a workbench anyone made (components/surfaces elementTag, src/skills.mjs elementIn) and puts one where the page's
 * panels are, and what is drawn in it is Cut's own. It is told the project by its `project-id`, and reaches Studio
 * through its public interface (`openfilm/studio`, its React layer and controls), as any workbench does.
 *
 * Its plug-in points are named here too (`cut`, `useCut`, extend/): another plugin's page module imports them as
 * `openfilm/workbench/cut`, the page's import map's name for this module.
 */
import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ProjectView } from './components/ProjectView';
import { addPluginWords, openProject } from 'openfilm/studio';
import { ConversationScope } from 'openfilm/studio/react';

/* Cut's own words (i18n/), said as `plugin.cut.…` */
addPluginWords('cut', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));

export { cut, useCut, type CutChange, type CutClip, type CutAudioClip, type CutState, type CutWords, type ClipLane, type InspectorSection, type Registry } from './extend';

/* the inspector's own rows and controls, for what a plugin adds inside one of its sections (extend/ `within`) */
export { Fold, Note, Progress, Segmented, SliderField, ToggleRow, fieldStyles } from './components/inspector-fields';

/* the cover design, for another workbench the film is played in (Screening): given the film's own player there (the film
   library's use-film-cover) */
export { CoverDesigner } from './components/cover/CoverDesigner';

/* its export, for the same: the window, told of the film as it is there, and how far the exports have got */
export { FilmExport, type FilmExportProps } from './components/export/FilmExport';
export { ExportTray, type ExportTrayHandle } from './components/export/ExportTray';

export default class CutWorkbench extends HTMLElement {
  #root: Root | null = null;

  connectedCallback(): void {
    const projectId = this.getAttribute('project-id');
    if (!projectId || this.#root) return;
    /* the conversation of the app's chat it is for: one element for each, those shown last kept behind the one in front
       (studio/ui shell/workbenches AmongPanes) */
    const conversation = this.getAttribute('conversation');
    /* its panes lay themselves out in the window: the element itself takes no room */
    this.style.display = 'contents';
    /* ids made in this root are told apart from the shell's (React's useId counts from the start in each root) */
    this.#root = createRoot(this, { identifierPrefix: 'cut-' });
    /* in its conversation's scope: kept behind another conversation's, it is no more in front than a page behind is
       (usePageInFront), and takes no keys or commands */
    this.#root.render(<StrictMode><ConversationScope.Provider value={conversation}><ProjectView projectId={projectId} conversation={conversation} onProject={openProject} /></ConversationScope.Provider></StrictMode>);
  }

  disconnectedCallback(): void {
    /* after the render that took the element out (a root is not unmounted while another is rendering), and only if it
       was not put back meanwhile: an element moved keeps what it holds */
    queueMicrotask(() => {
      if (this.isConnected || !this.#root) return;
      const root = this.#root;
      this.#root = null;
      root.unmount();
    });
  }
}
