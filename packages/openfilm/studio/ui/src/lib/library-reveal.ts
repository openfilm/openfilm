/**
 * Showing one of the library's categories from elsewhere (the Community's page of a thing that is in the library): the
 * drawer opens on that category. Asked before the drawer is drawn, it is taken as the drawer opens.
 */
import { sideHistory } from './side-history.ts';

/**
 * A category, and a group of it when one is asked for; or a line of its side bar (`line`: the text's 个人预设
 * `presets`, a pack of one's own `library:ownpack:<pack>`), shown as a click on it would.
 */
export interface Revealed {
  category: string;
  group?: string;
  line?: string;
  /** One thing of it: what the Library knows it by (an item's id, a voice's key). */
  one?: string;
  /** The model chosen in Tools for this voice alone, without its provider prefix. */
  voiceModel?: string;
}
const listeners = new Set<(asked: Revealed) => void>();
let asked: Revealed | null = null;
/** The same for the Library beside a film (components/film-library), which takes a moment to be there the first time: whoever opens it may have taken what was asked for by then. */
let sent: { asked: Revealed; at: number } | null = null;

/** Open the library on a category (its id: `sound`, `transition`…), on one of its groups (or its lines) when given. */
export function revealInLibrary(category: string, group?: string, line?: string, one?: string, voiceModel?: string): void {
  const now: Revealed = { category, ...(group ? { group } : {}), ...(line ? { line } : {}), ...(one ? { one } : {}), ...(voiceModel ? { voiceModel } : {}) };
  asked = now;
  sent = { asked: now, at: Date.now() };
  for (const l of listeners) l(now);
}

/** The Assets opened on this kind (a pack of it), the page put away: where it is put in the film. */
export function openInAssets(cat: string, group?: string, kind?: string, one?: string, voiceModel?: string): void {
  sideHistory.leave();
  const at = !group ? undefined : cat === 'text' ? `${kind === 'page' ? 'tpl' : 'art'}:${group}` : group;
  revealInLibrary(cat, at, undefined, one, voiceModel);
}

/* ── in another project ──
   Each project is a page of its own: what is asked for in another one waits in this browser's storage for its page,
   which takes it as it comes to the front (or is first drawn), puts away the page it had over the film, and shows it. */
const NOTE = 'openfilm.library.reveal';
const NOTE_MS = 20_000;
const projectHere = (): string | null => (typeof location === 'undefined' ? null : /^\/projects\/([^/?#]+)/.exec(location.pathname)?.[1] ?? null);

/** Leave word for a project's page to open its library on a category. */
export function revealInProject(project: string, revealed: Revealed): void {
  try { localStorage.setItem(NOTE, JSON.stringify({ project, revealed, at: Date.now() })); } catch { /* its library stays as it is */ }
}

function takeNote(): void {
  try {
    const note = JSON.parse(localStorage.getItem(NOTE) ?? 'null') as { project?: string; revealed?: Revealed; at?: number } | null;
    if (!note?.revealed || note.project !== projectHere()) return;
    localStorage.removeItem(NOTE);
    if (Date.now() - (note.at ?? 0) > NOTE_MS) return;
    sideHistory.leave();
    revealInLibrary(note.revealed.category, note.revealed.group, note.revealed.line, note.revealed.one, note.revealed.voiceModel);
  } catch { /* nothing asked */ }
}
if (typeof window !== 'undefined') window.addEventListener('storage', (event) => { if (event.key === NOTE && event.newValue) takeNote(); });

/** Listen for a category asked for. → stop listening. */
export function onRevealInLibrary(listener: (asked: Revealed) => void): () => void {
  if (!listeners.size) queueMicrotask(takeNote);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The category asked for and not yet shown, taken (none: null). */
export function takeRevealed(): Revealed | null {
  const was = asked;
  asked = null;
  return was;
}
/** What the Library beside a film is to show, taken: asked for just now. */
export function takeSent(): Revealed | null {
  const was = sent;
  sent = null;
  asked = null;
  return was && Date.now() - was.at < NOTE_MS ? was.asked : null;
}
