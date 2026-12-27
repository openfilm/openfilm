/**
 * What the Library stands beside: the film, the workbench that shows it, and what can be done there with a thing. The
 * page that draws both gives it (shell/library); every part of the room reads it here.
 */
import * as React from 'react';
import type { FilmHand } from '@/lib/film-hand';
import type { GenerationActions, GenerationCategory } from '@/lib/asset-generation';
import type { SpeakVoice } from '@/lib/library-voices';
import type { Reference } from '@/lib/references';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import type { Recorder } from '../RecordPane';
import { cell } from '../library-page/cell';

export interface Side {
  projectId: string;
  /** the project's folder on the disk */
  folder: string;
  /** the film held out, while the workbench that has it is the one shown */
  hand: FilmHand | null;
  /** the project was just opened, and its film is not there yet: what is put into it waits for it */
  coming: boolean;
  /** another workbench is shown that takes files (the canvas): one put there, of the library by its `saved/` or `openfilm/` path */
  give: ((path: string) => Promise<unknown>) | null;
  /** another workbench is shown: the film in its place */
  showFilm: (() => void) | null;
  /** what a file is said to the AI by, once it is in the project (null: it could not be, which was said); `note`: more of it, for the AI */
  refOf: ((file: WorkspaceResource, more?: { part?: { start: number; end: number }; note?: string }) => Promise<Reference | null>) | null;
  /** the project's own files, and those of the person's other projects */
  files: { of: string; choose: (of: string) => void; /** the editor shown has a viewer of its own for them */ viewed: boolean };
  /** in the film's editor: words spoken in a voice, a voice recorded, captions, a thing made by a model */
  speak?: SpeakVoice | undefined;
  recorder?: Recorder | undefined;
  captions?: unknown;
  generation?: GenerationActions | undefined;
  onServices: () => void;
}

export const SideContext = React.createContext<Side | null>(null);
export function useSide(): Side {
  const side = React.useContext(SideContext);
  if (!side) throw new Error('outside the Library beside a film');
  return side;
}

/** Those files in their pane, drawn anew whenever anything of them is: read only where the pane stands. */
export const FilesContext = React.createContext<React.ReactNode>(null);

/** What stands in the place of a kind's page: something is made there, or it is a plugin's own. */
export type Pane =
  | { as: 'captions'; from: 'speech' | 'file' | 'hand' }
  | { as: 'record' }
  | { as: 'make'; kind: GenerationCategory }
  | { as: 'plugin'; id: string };
export const paneCell = cell<Pane | null>(null);
