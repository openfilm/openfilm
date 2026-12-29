/**
 * Export, for another workbench the film is played in (Screening): the very window Cut opens (ExportCenter), told of
 * the film what Cut tells it, from the film as that workbench has it. What only the edit has open is read here: the
 * project's frame rate, its markers, the files of it that are gone. It opens once those are read, or could not be.
 */
import React from 'react';
import { useFrame } from 'openfilm/studio/react';
import {
  filmApi, filmShape, layoutTracks, withCueBlocks,
  type ClipSpan, type CoverInfo, type ExportJob, type Film, type FilmDoc, type Vtt,
} from '@openfilm/film/page';
import { exportMediaBlocks, exportMgBlocks, exportMissingClips, exportTextFaces, mediaFactsOf } from '../../lib/export-film';
import { parseMarkers, placeMarkers, type Marker } from '../../lib/markers';
import { ExportCenter } from './ExportCenter';

export interface FilmExportProps {
  projectId: string;
  title: string;
  film: Film;
  /** Where each clip plays, as the picture placed it. */
  spans: readonly ClipSpan[];
  /** The film's length, ms, and where its playhead is. */
  durationMs: number;
  playheadMs: number;
  /** A caption track's file, read. */
  vttOf: (src: string) => Vtt | null;
  /** The rate its footage has: the film's, unless the project keeps one of its own. */
  footageFps: number;
  /** The revision shown, what saves the edits still on their way, and what reads the film again (the film library's useFilm). */
  revision: string | null;
  savedRevision: () => Promise<string | undefined>;
  refresh: () => void;
  /** How often a file the film's pages may be drawn from was written. */
  pagesRevision: number;
  covers: { list: readonly CoverInfo[]; main: string | null };
  /** The project's timelines while there are two or more, else []. */
  timelines: ReadonlyArray<{ id: string; label: string }>;
  onClose: () => void;
  onQueued: (jobs: ExportJob[]) => void;
}

/** What is read of the project as the window is asked for. */
interface Read { fps: number | null; markers: readonly Marker[]; gone: ReadonlyArray<{ path: string; folder: boolean }> }

export function FilmExport({ projectId, film, spans, vttOf, footageFps, covers, ...props }: FilmExportProps) {
  const { facts } = useFrame(projectId);
  const [read, setRead] = React.useState<Read | null>(null);
  React.useEffect(() => {
    let live = true;
    setRead(null);
    void Promise.all([
      filmApi.settings(projectId).then((settings) => settings.fps ?? null, () => null),
      filmApi.markers(projectId).then(parseMarkers, () => []),
      filmApi.missingMedia(projectId).catch(() => []),
    ]).then(([fps, markers, gone]) => { if (live) setRead({ fps, markers, gone }); });
    return () => { live = false; };
  }, [projectId]);
  const media = React.useMemo(() => mediaFactsOf(facts), [facts]);
  const shape = React.useMemo(() => filmShape(film as unknown as FilmDoc, spans, media), [film, spans, media]);
  const tracks = React.useMemo(() => withCueBlocks(layoutTracks(shape), vttOf), [shape, vttOf]);
  const gone = read?.gone;
  const told = React.useMemo(() => ({
    mediaBlocks: exportMediaBlocks(tracks), mgBlocks: exportMgBlocks(tracks), textFaces: exportTextFaces(film, tracks),
    missingMediaClips: gone?.length ? exportMissingClips(film, tracks, (src) => gone.some(({ path, folder }) => src === path || (folder && src.startsWith(`${path}/`)))) : [],
  }), [film, tracks, gone]);
  const markers = read?.markers;
  const markersMs = React.useMemo(() => placeMarkers(markers ?? [], tracks).map((placed) => placed.ms), [markers, tracks]);
  return (
    <ExportCenter open={read != null} projectId={projectId} title={props.title || 'video'} onClose={props.onClose} onQueued={props.onQueued}
      displayedRevision={props.revision} savedRevision={props.savedRevision} refreshPreview={props.refresh}
      durationMs={props.durationMs} playheadMs={props.playheadMs} stage={film.stage ?? { w: 1920, h: 1080 }} frame="native"
      film={shape as never} visibleCaptionTracks={film.tracks.filter((track) => track.captions && !track.hidden).length}
      {...told} markersMs={markersMs} fontFilesRevision={props.pagesRevision} projectFps={read?.fps ?? footageFps}
      covers={{ projectId, ...covers }} timelines={props.timelines} />
  );
}
