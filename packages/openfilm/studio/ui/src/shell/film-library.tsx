/**
 * The Library beside the film where the app has its chat's column (components/film-library): what it stands beside, as
 * the page knows it. The film held out by the workbench shown (`Wiring.hand`, Cut's and Chat's player's); another
 * workbench that takes files; the project's own files, in their pane; and what the film's editor makes in the Library.
 */
import * as React from 'react';
import { api, type MediaMade } from '@/api';
import { FilmLibrary } from '@/components/film-library/FilmLibrary';
import { openWhole, useSentHere } from '@/components/film-library/sent';
import type { Side } from '@/components/film-library/side';
import { BUILT_IN } from '@/lib/library';
import { referenceOf } from '@/lib/own-references';
import { SAVED } from '@/lib/saved';
import { useSidePageShown } from '@/lib/side-page';
import { chat } from '@/studio';
import type { useProjectFrame } from './ProjectFrame';
import { useWiring, useWiringsOf } from './frame';

/** So long the film of a project just opened is waited for: one that can not be read never comes. */
const PATIENCE_MS = 8000;
/** Whether something still is `so`, as long as it may be. */
function useStill(so: boolean, of: string): boolean {
  const [past, setPast] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!so) { setPast(null); return undefined; }
    const timer = window.setTimeout(() => setPast(of), PATIENCE_MS);
    return () => window.clearTimeout(timer);
  }, [so, of]);
  return so && past !== of;
}

export function FilmLibraryPlace({ frame, front, open, files }: {
  frame: ReturnType<typeof useProjectFrame>;
  /** this project's page is the one in front */
  front: boolean;
  open: boolean;
  /** the project's files, or another project's, in their pane */
  files: React.ReactNode;
}) {
  const { projectId, loaded, showing, filesTo, requestFiles, refOfFile, mediaScope, switchMedia, revealMedia, toast, showWorkbench, setSettingsOpen, libraryPane: pane, openLibrary, libraryHere } = frame;
  const library = useWiring('library')?.library;
  const hands = useWiringsOf('hand');
  const [owner] = hands.keys();
  const hand = (showing == null ? hands.values().next().value : hands.get(showing)) ?? null;
  /* a project just opened: its film is still being read, and no workbench has it yet */
  const coming = useStill(!filesTo && ![...hands.values()].some((one) => one.ready), projectId);
  const covered = useSidePageShown();

  const refOf = React.useCallback<NonNullable<Side['refOf']>>(async (file, { part, note } = {}) => {
    try {
      const taken = file.path.startsWith(`${SAVED}/`) ? await api.takeSaved(projectId, file.path) : { path: file.path };
      const path = 'path' in taken ? taken.path : ('clip' in taken ? taken.clip.src : taken.clips[0]?.clip.src)?.split('#')[0];
      if (!path) return null;
      const made = (await api.mediaMade(projectId).catch(() => ({} as Record<string, MediaMade>)))[path];
      const { bundle: _bundle, ...rest } = file;
      const reference = referenceOf({ ...refOfFile({ ...rest, path }, made), ...part });
      return note ? { ...reference, facts: `${reference.facts} · ${note}`.slice(0, 2000) } : reference;
    } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); return null; }
  }, [projectId, refOfFile, toast]);

  /* what it shows of a project's files is this one's, or another project's: a folder of the person's own is a place of the Library */
  const of = mediaScope.startsWith('other:') ? mediaScope : 'project';
  React.useEffect(() => { if (of !== mediaScope) switchMedia(of); }, [of, mediaScope, switchMedia]);
  useSentHere(projectId, front, revealMedia?.seq);

  const folder = loaded?.project.path ?? '';
  const side = React.useMemo<Side>(() => ({
    projectId, folder, hand, coming,
    give: !hand && filesTo ? (path) => requestFiles(filesTo, path, path.startsWith(`${SAVED}/`) || path.startsWith(`${BUILT_IN}/`)) : null,
    showFilm: !hand && !coming && owner !== undefined ? () => showWorkbench(owner) : null,
    refOf: chat.refer ? refOf : null,
    files: { of, choose: switchMedia, viewed: libraryHere },
    speak: library?.speak, recorder: library?.recorder, captions: library?.captions, generation: library?.actions.generation,
    onServices: () => setSettingsOpen('models'),
  }), [projectId, folder, hand, coming, filesTo, requestFiles, owner, showWorkbench, refOf, of, switchMedia, library, libraryHere, setSettingsOpen]);
  const close = React.useCallback(() => openLibrary(false), [openLibrary]);
  return <FilmLibrary side={side} open={open && !covered} under={pane.under} beside={pane.beside} headed={pane.dock === 'top'} files={files} onClose={close} onWhole={openWhole} />;
}
