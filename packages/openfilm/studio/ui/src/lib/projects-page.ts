/**
 * Small rules of the Projects page: how long its list is waited for, and when a card asks again for a poster that is
 * still being drawn.
 */
import type { Project } from '@/api';

/** How long the list is waited for before the page says it could not load it (and offers to try again). */
export const LIST_WAIT_MS = 15_000;

/**
 * The picture on a project's card: the cover the person chose in Cut › Covers; else the film's first frame, drawn by
 * Studio (River, 2026-12-02: the first frame by default, until the person picks a cover). A film with nothing in it has none: the card
 * shows its own face. `openedAt` in the address: a film changed while it was open is asked for again.
 */
export function posterUrl(project: { id: string; coverVersion?: string; openedAt?: number }): string | undefined {
  const at = `/api/projects/${encodeURIComponent(project.id)}/poster`;
  if (project.coverVersion) return `${at}?design=${encodeURIComponent(project.coverVersion)}`;
  return `${at}?v=${encodeURIComponent(String(project.openedAt ?? 0))}`;
}

const COVER_EVENT = 'openfilm:project-cover';

export function notifyProjectCoverChanged(projectId: string): void {
  window.dispatchEvent(new CustomEvent(COVER_EVENT, { detail: projectId }));
}

export function onProjectCoverChange(notify: (projectId: string) => void): () => void {
  const change = (event: Event) => notify((event as CustomEvent<string>).detail);
  window.addEventListener(COVER_EVENT, change);
  return () => window.removeEventListener(COVER_EVENT, change);
}

const RENAMED_EVENT = 'openfilm:project-renamed';

/** A project was renamed on this page, for the lists that show its name. */
export function notifyProjectRenamed(project: Project): void {
  window.dispatchEvent(new CustomEvent(RENAMED_EVENT, { detail: project }));
}

export function onProjectRenamed(notify: (project: Project) => void): () => void {
  const change = (event: Event) => notify((event as CustomEvent<Project>).detail);
  window.addEventListener(RENAMED_EVENT, change);
  return () => window.removeEventListener(RENAMED_EVENT, change);
}

/** What `promise` gives, or a failure once `ms` have passed without it. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`no answer within ${ms / 1000} s`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); done(value); },
      (error: unknown) => { clearTimeout(timer); fail(error); },
    );
  });
}

/**
 * A card's poster that did not come (still being drawn, which Studio answers at once rather than hold the browser's
 * connection): asked for again after this many ms, `tried` times so far; null: given up (the card keeps its face).
 */
export function posterRetryDelay(tried: number): number | null {
  return tried < 4 ? 4000 * 2 ** tried : null;
}

/** The poster's address for try `n` (0: the first), so the browser asks Studio again rather than its cache. */
export function posterTry(url: string, n: number): string {
  return n ? `${url}${url.includes('?') ? '&' : '?'}try=${n}` : url;
}

/**
 * Whether a click on a card opens it: not the second click of a double-click (`detail` 2 or more). The first click
 * opened something already, a folder say, and what stands under the pointer now was not aimed at. A key press (Enter,
 * Space: `detail` 0) opens.
 */
export function opensOnClick(event: { detail: number }): boolean {
  return event.detail < 2;
}
