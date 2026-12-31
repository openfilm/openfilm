/**
 * The canvas, as the element its plugin brings (plugins/canvas: its package.json's `browser`): Studio's shell puts one
 * in the canvas's box once it is warmed or shown, and what is drawn in it is the canvas's own. It
 * is told the project by its `project-id`, and reaches Studio only through its public interface (`openfilm/studio`,
 * studio/index), as a plugin someone made does: what it shows of the project, the files it brings in, the toast,
 * Settings, the app's chat; files put in the film are the edit's `add`, and what is asked of the canvas (files put
 * on it, a node to show, a board to lay down: an example's, which its page in the Community copied into the project)
 * comes to its own. It shows itself (`open`, a link to the board shown) when an agent changes its board or a board is
 * laid down.
 *
 * Its boards are the project's, whichever of its timelines is shown (each a project of its own to Studio, with a page
 * of its own kept behind the one in front: server home.mjs). Only the one in the page in front (and its conversation's)
 * takes what others give the canvas (the library's files, links), as the edit's does: the paths it is given are that
 * page's.
 */
import * as React from 'react';
import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ConversationScope, usePageInFront, useProject, useProvide, useT } from 'openfilm/studio/react';
import { addPluginWords, addTo, chat, open, openSettings, parseLink, project, toast, type Workbench } from 'openfilm/studio';
import { readCanvasDoc, type CanvasDoc } from './lib/canvas';
import { nodeReference } from './lib/node-reference';
import { canvasApi } from './lib/canvas-api';
import CanvasView, { CanvasPreview } from './components/CanvasView';
import { CanvasLoading } from './components/CanvasLoading';
import { LoadBoundary } from './components/LoadBoundary';

/* the canvas's own words (i18n/), said as `plugin.canvas.…` */
addPluginWords('canvas', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));

/** The files of the project its boards are kept in, as its manifest's `opens` says: the first board, then the others. */
const BOARD_FILES = ['.openfilm/canvas.json', '.openfilm/canvases/*.json'] as const;
/** The board a file of the project holds: `.openfilm/canvas.json` the first, `.openfilm/canvases/<id>.json` another; null: none. */
const boardOfFile = (path: string) => (path === BOARD_FILES[0] ? 'main' : /^\.openfilm\/canvases\/([^/]+)\.json$/.exec(path)?.[1] ?? null);
/** The file that holds a board. */
const fileOfBoard = (board: string) => (board === 'main' ? BOARD_FILES[0]! : `.openfilm/canvases/${board}.json`);

/** Said in the toast: an error, or a notice. */
const showError = (message: string) => toast(message, { error: true });
const notice = (message: string) => toast(message);

/** What the canvas takes from others, said while it is there. */
function Provide({ workbench }: { workbench: Workbench }) {
  useProvide('canvas', workbench);
  return null;
}

/** The board of the project `projectId`, with what Studio shows of it. */
function Canvas({ projectId, conversation }: { projectId: string; conversation: string | null }) {
  const t = useT();
  const state = useProject(projectId);
  const front = usePageInFront(projectId);
  /* what is asked of the canvas, each time anew (`n`): files put on it, a node to show (a link to its board,
     `.openfilm/canvas.json#<node>`), a board to lay down */
  const [addFiles, setAddFiles] = React.useState<{ paths: string[]; n: number } | null>(null);
  const [focus, setFocus] = React.useState<{ id: string | null; board: string; n: number } | null>(null);
  const [insert, setInsert] = React.useState<{ doc: CanvasDoc; n: number } | null>(null);
  /* how many times its boards were put back (a version restored, an agent's turn undone): each, read again */
  const [restored, setRestored] = React.useState(0);
  /* the board shown: a link to it shows the canvas as it is (the board kept, nothing selected) */
  const board = React.useRef('main');
  const showSelf = React.useCallback(() => open(fileOfBoard(board.current)), []);
  const workbench: Workbench = {
    add: (paths) => setAddFiles({ paths: [...paths], n: performance.now() }),
    command: (command) => {
      if (command.type !== 'take-example') return;
      /* an example's board (from its page in the Community) laid below what the board shown has, shown: copied into
         the project first by the canvas's own route */
      const lay = (board: unknown) => { showSelf(); setInsert({ doc: readCanvasDoc(board), n: Date.now() }); };
      const example = command.example;
      void canvasApi.exampleCanvasInto(projectId, example).then((board) => {
        lay(board);
        notice(t('plugin.canvas.canvas.exampleCopied').replace('{folder}', `assets/examples/${example}/`));
      }, (e: unknown) => showError(e instanceof Error ? e.message : String(e)));
    },
    opens: BOARD_FILES,
    restored: () => setRestored((n) => n + 1),
    show: (link) => {
      const read = parseLink(link);
      const board = read ? boardOfFile(read.path) : null;
      if (read && board) setFocus({ id: read.fragment, board, n: Date.now() });
    },
  };
  if (!state) return <>{front ? <Provide workbench={workbench} /> : null}<CanvasLoading /></>;
  const refer = chat.refer;
  return (
    <LoadBoundary title={t('plugin.canvas.canvas.loadFailed')} action={t('plugin.canvas.canvas.reload')}>
      {front ? <Provide workbench={workbench} /> : null}
      <React.Suspense fallback={<CanvasLoading />}>
        <CanvasView shown={state.shown === 'canvas'} front={front} projectId={projectId} conversation={conversation} folder={state.folder} files={state.files} sources={state.sources} onAddToFilm={(file) => { addTo('cut', [file.path], { fromCanvas: true }); }}
          onImportFiles={(dropped, progress = () => {}, into = 'assets') => project(projectId).importFiles(dropped, { into, onProgress: progress })} onOpenSettings={() => openSettings('models')}
          focus={focus} insert={insert} addFiles={addFiles} onRefer={refer ? (refs) => { for (const ref of refs) refer(nodeReference(ref, fileOfBoard(board.current))); } : undefined}
          onSendToFilm={(list) => { addTo('cut', list.map((file) => file.path), { show: true, fromCanvas: true }); }} onReveal={(path) => project(projectId).showFile(path)}
          {...(state.chat ? { chat: state.chat } : {})}
          onBoard={(id) => { board.current = id; }} onAgentChange={showSelf} restored={restored}
          onError={showError} onNotice={notice} />
      </React.Suspense>
    </LoadBoundary>
  );
}

export default class CanvasWorkbench extends HTMLElement {
  #root: Root | null = null;

  connectedCallback(): void {
    const projectId = this.getAttribute('project-id');
    if (!projectId || this.#root) return;
    /* the conversation of the app's chat it is for: one element for each (studio/ui shell/workbenches InPanesPlace) */
    const conversation = this.getAttribute('conversation');
    /* the board fills the canvas's box: the element itself takes no room */
    this.style.display = 'contents';
    /* ids made in this root are told apart from the shell's (React's useId counts from the start in each root) */
    this.#root = createRoot(this, { identifierPrefix: 'canvas-' });
    /* in its conversation's scope: kept behind another conversation's, it is no more in front than a page behind is
       (usePageInFront) */
    this.#root.render(<StrictMode><ConversationScope.Provider value={conversation}><Canvas projectId={projectId} conversation={conversation} /></ConversationScope.Provider></StrictMode>);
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

/**
 * A board drawn only to be looked at (an example's, on its page in the Community), as the shell's FilePreview puts it:
 * told the board as its file holds it (`content`) and where a file it names is read (`fileUrl`), each drawn again as
 * it is told anew.
 */
export class Preview extends HTMLElement {
  #root: Root | null = null;
  #content: unknown = null;
  #fileUrl: (path: string) => string = (path) => path;

  set content(value: unknown) { this.#content = value; this.#draw(); }
  get content(): unknown { return this.#content; }
  set fileUrl(value: (path: string) => string) { this.#fileUrl = value; this.#draw(); }
  get fileUrl(): (path: string) => string { return this.#fileUrl; }

  connectedCallback(): void {
    this.#root ??= createRoot(this, { identifierPrefix: 'canvas-preview-' });
    this.#draw();
  }

  disconnectedCallback(): void {
    queueMicrotask(() => {
      if (this.isConnected || !this.#root) return;
      const root = this.#root;
      this.#root = null;
      root.unmount();
    });
  }

  #draw(): void {
    this.#root?.render(<StrictMode><CanvasPreview doc={readCanvasDoc(this.#content)} fileUrl={this.#fileUrl} /></StrictMode>);
  }
}
