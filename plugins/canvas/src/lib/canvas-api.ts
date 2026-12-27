/**
 * The canvas plugin's routes, for its board in the page (plugins/canvas/server.mjs, in the plugin host, under `/api/plugins/canvas/`): a
 * project's boards, what its nodes made, the person's characters and templates, an example's board laid down on the
 * project's, and what its server code tells the page (an agent changed the board shown). Studio's own routes it uses
 * (the project's files, the agent's writing) are `openfilm/studio`'s.
 */
import { pluginApi, type ProjectFile } from 'openfilm/studio';

const canvas = pluginApi('canvas');
const p = (id: string) => `projects/${encodeURIComponent(id)}`;
const one = (id: string) => encodeURIComponent(id);

/** one of a project's canvases: the first is `main`; `nodes`, how many it has */
export interface CanvasBoard { id: string; name?: string; nodes: number }
/** a subject kept to reuse: a character, an object or a place */
export type SubjectKind = 'person' | 'object' | 'place';
/** one of the person's characters: its pictures by what they show */
export interface CanvasCharacter { id: string; name: string; kind: SubjectKind; about?: string; created: number; pictures: Array<{ role: 'face' | 'body' | 'expressions' | 'turnaround' | 'other'; url: string }> }
/** one thing a canvas made: in this project, or (`project`) another */
export interface CanvasMade { path: string; make: 'image' | 'video' | 'sfx' | 'music'; prompt?: string; via?: string; model?: string; at: number; project?: string; projectName?: string }

/** a board written (`rev`, its revision now), or not, because it changed since the revision it was written over */
export type BoardPut = { nodes: unknown; edges: unknown; rev?: string; stale?: undefined } | { stale: true; canvas: { nodes: unknown; edges: unknown }; rev: string };

export const canvasApi = {
  /** a board (`.openfilm/canvas.json` the first, `main`), read and written whole; `rev`, the revision read or written */
  canvas: (id: string, board = 'main') => canvas.get<{ nodes: unknown; edges: unknown; rev?: string }>(`${p(id)}/boards/${one(board)}`),
  /** written over `base`, the revision it was read as: changed since, it is not written, and what is there comes back
      (`stale`) to be merged with (boards.mjs) */
  putCanvas: (id: string, doc: { nodes: unknown[]; edges: unknown[] }, board = 'main', base?: string) =>
    canvas.put<BoardPut>(`${p(id)}/boards/${one(board)}`, base === undefined ? doc : { ...doc, base }),
  /** one signal to the host: register ({board,viewerId}), leave (leave:true; beacon survives page unload), or flush ack ({token,ok}) */
  boardSignal: (id: string, body: Record<string, unknown>, beacon = false): void => {
    const path = `${p(id)}/board-page`;
    if (beacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(`/api/plugins/canvas/${path}`, JSON.stringify(body))) return;
    void canvas.post<{ ok: boolean }>(path, body).catch(() => {});
  },
  /** a project's boards: listed (and `home`, the id of the project they are kept in: the same from each of its
      timelines, which are projects of their own to Studio), made (empty or a copy), renamed, deleted into the trash */
  canvasBoards: (id: string) => canvas.get<{ boards: CanvasBoard[]; home?: string }>(`${p(id)}/boards`),
  newCanvasBoard: (id: string, body: { name?: string; from?: string }) => canvas.post<{ id: string; name?: string }>(`${p(id)}/boards`, body),
  renameCanvasBoard: (id: string, board: string, name: string) => canvas.patch<{ id: string; name?: string }>(`${p(id)}/boards/${one(board)}`, { name }),
  removeCanvasBoard: (id: string, board: string) => canvas.delete<{ boards: CanvasBoard[] }>(`${p(id)}/boards/${one(board)}`).then((r) => r.boards),
  /** what the project's canvases made, or every project's; one's file; one brought over from another */
  canvasMade: (id: string, all = false) => canvas.get<{ made: CanvasMade[] }>(`${p(id)}/made${all ? '?all=1' : ''}`).then((r) => r.made),
  canvasMadeFile: (id: string, made: CanvasMade) => `/api/plugins/canvas/${p(id)}/made/file?path=${encodeURIComponent(made.path)}${made.project ? `&project=${encodeURIComponent(made.project)}` : ''}`,
  bringMade: (id: string, made: CanvasMade) => canvas.post<{ path: string }>(`${p(id)}/made/bring`, { project: made.project, path: made.path }).then((r) => r.path),
  /** the project's pictures, clips and sounds at `paths` that the page's own list of files has not (another timeline's
      own, as the boards are the same from every timeline), described as Studio lists a file; the rest left out */
  canvasFiles: (id: string, paths: readonly string[]) =>
    canvas.get<{ files: ProjectFile[] }>(`${p(id)}/files?${paths.map((path) => `path=${encodeURIComponent(path)}`).join('&')}`).then((r) => r.files),
  /** the person's characters: listed, kept from a project's pictures, changed, removed, brought into a project */
  canvasCharacters: () => canvas.get<{ characters: CanvasCharacter[] }>('characters').then((r) => r.characters),
  saveCanvasCharacter: (id: string, body: { name: string; kind?: SubjectKind; about?: string; pictures: Array<{ role: string; path: string }> }) =>
    canvas.post<{ character: CanvasCharacter }>(`${p(id)}/characters`, body).then((r) => r.character),
  updateCanvasCharacter: (id: string, body: { name?: string; kind?: SubjectKind; about?: string }) => canvas.patch<{ character: CanvasCharacter }>(`characters/${one(id)}`, body),
  removeCanvasCharacter: (id: string) => canvas.delete<Record<string, never>>(`characters/${one(id)}`),
  useCanvasCharacter: (project: string, id: string) => canvas.post<{ name: string; kind: SubjectKind; about?: string; pictures: Array<{ role: string; path: string }> }>(`${p(project)}/characters/${one(id)}`),
  /** the person's templates: listed, kept from a project's board, laid down on one, removed */
  canvasTemplates: () => canvas.get<{ templates: Array<{ id: string; name: string; nodes: number; created: number }> }>('templates').then((r) => r.templates),
  saveCanvasTemplate: (id: string, name: string, board: { nodes: unknown[]; edges: unknown[] }) =>
    canvas.post<{ template: { id: string; name: string; nodes: number } }>(`${p(id)}/templates`, { name, ...board }).then((r) => r.template),
  useCanvasTemplate: (id: string, template: string) => canvas.post<{ nodes: unknown; edges: unknown }>(`${p(id)}/templates/${one(template)}`),
  removeCanvasTemplate: (template: string) => canvas.delete<Record<string, never>>(`templates/${one(template)}`),
  /** a finished template's board, its files copied into assets/samples/, its board naming them there */
  samplesInto: (id: string, board: { nodes: unknown[]; edges: unknown[] }) => canvas.post<{ nodes: unknown; edges: unknown }>(`${p(id)}/samples`, board),
  /** an example's board laid down on this project's: its files copied into assets/examples/<id>/, its board naming them */
  exampleCanvasInto: (id: string, example: string) => canvas.post<{ nodes: unknown; edges: unknown }>(`${p(id)}/examples/${one(example)}`),
  /** what its server code tells the project's pages: `{ changed: true }`, an agent changed the board shown */
  events: (projectId: string, on: (data: unknown) => void) => canvas.events(projectId, on),
};
