/**
 * The film's picture as its folder changes, where a film is played (Cut, Screening): loaded again behind the one shown
 * (Preview) when what it is drawn from has changed. film.html itself is use-film's.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { projectEvents } from 'openfilm/studio';
import type { PreviewHandle } from '../player/Preview.tsx';
import { FILM } from './film-links.ts';
import { changesPicture, colorFiles } from './picture-files.ts';

/**
 * `failed`: the picture could not be drawn; `used`: the files the film's clips play; `prefsTick`: the settings the
 * preview reads the film with, changed. `onReconnected`: a disk came back, with how many of the project's files.
 */
export function useFilmFiles(projectId: string, preview: RefObject<PreviewHandle | null>, { failed, used, prefsTick, onReconnected }: {
  failed: () => boolean; used: () => ReadonlySet<string>; prefsTick: number; onReconnected?: (files: number) => void;
}): void {
  const at = useRef({ failed, used, onReconnected });
  at.current = { failed, used, onReconnected };
  useEffect(() => projectEvents(projectId, (event) => {
    /* a picture that could not be drawn is tried again whenever the folder changes: the missing file arrived, or
       the clip that named it is gone from film.html now that the edit is written */
    const film = event.type === 'followed' && (event.file == null || event.file === FILM);
    if (at.current.failed() && ((film && !event.missing) || event.type === 'files')) preview.current?.reload?.();
    if (event.type !== 'files') return;
    /* a page, or a file pages use, changed on disk: the picture is drawn from them again. So is a media file a clip
       plays, made again in place (a render written over the last one): its element would go on playing what it
       had loaded of the old file. Other media under assets/ are loaded as they are used, and what no page loads
       (an agent's notes and scripts) leaves the picture as it is (picture-files) */
    if (event.reconnected || changesPicture(event.paths, at.current.used())) preview.current?.reload?.();
    else {
      const graded = colorFiles(event.paths);
      if (graded.length) void preview.current?.stage?.('regraded', { paths: graded });
    }
    if (event.reconnected) at.current.onReconnected?.(event.reconnected);
  }), [projectId, preview]);
  /* Proxy settings changed: the shell asks for the new copies and the preview reads with those settings. */
  useEffect(() => { if (prefsTick) preview.current?.reload?.(); }, [prefsTick, preview]);
}

/**
 * The picture drawn again when the shell asks (`Wiring.reloadPicture`). A new preview reloads the film's metadata and
 * restarts its sound: the current decoder keeps playing, and ordinary proxies are picked up together once paused. A
 * missing picture still recovers immediately. `busy`: it plays right now, or is about to; `playing`: the same, as drawn.
 */
export function useReloadPicture(preview: RefObject<PreviewHandle | null>, busy: () => boolean, playing: boolean): (reason?: 'proxy') => void {
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const pending = useRef(false);
  const reload = useCallback((reason?: 'proxy') => {
    if (reason === 'proxy' && busyRef.current()) { pending.current = true; return; }
    pending.current = false;
    preview.current?.reload?.();
  }, [preview]);
  useEffect(() => {
    if (playing || !pending.current) return undefined;
    const timer = window.setTimeout(() => { if (pending.current) reload('proxy'); }, 500);
    return () => window.clearTimeout(timer);
  }, [playing, reload]);
  return reload;
}
