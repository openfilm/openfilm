/** One listener per Studio page. The current sign-in (never a remembered local profile) bounds every async receipt. */
import { Book, type Offer } from './keepsake-book.ts';
import { FilmKeepsakes, type Turn } from './keepsakes.ts';
import type { ExportJob } from './export-jobs.ts';

type Access = { scope: () => string | null; offer: Offer; watch: (onChange: () => void) => () => void };
let active: Book | undefined;
let access: Access | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const films = new Map<string, FilmKeepsakes>();
let delay = 1000;
let sending: Book | undefined;

function sendLater(ms = 700) {
  if (timer != null || !active || sending === active) return;
  timer = setTimeout(async () => {
    timer = undefined;
    const book = active;
    if (!book || !access || book.scope !== access.scope()) return;
    sending = book;
    try {
      delay = await book.sync(access.offer) ? 1000 : Math.min(delay * 2, 120000);
    } catch { delay = Math.min(delay * 2, 120000); }
    if (sending === book) sending = undefined;
    if (book === active && book.pending()) sendLater(delay);
  }, ms);
}

function switched() {
  clearTimeout(timer);
  timer = undefined;
  active = undefined;
  films.clear();
  delay = 1000;
  const scope = access?.scope();
  if (!scope) return;
  try {
    active = new Book(scope, crypto.randomUUID(), localStorage, sendLater);
    if (active.pending()) sendLater();
  } catch { /* storage unavailable: no effect on editing */ }
}

/** A delayed write must never count for a new sign-in. */
export function receipt(project: string) {
  const owner = active;
  if (!owner || owner.scope !== access?.scope()) return undefined;
  return (record: (film: FilmKeepsakes) => void) => {
    if (active !== owner) return;
    try {
      let film = films.get(project);
      if (!film) {
        film = new FilmKeepsakes(project, owner);
        if (films.size >= 24) films.delete(films.keys().next().value!);
        films.set(project, film);
      }
      record(film);
    } catch { /* uncertain evidence: skip it, never fail the edit */ }
  };
}

export function filmProgress(project: string, record: (film: FilmKeepsakes) => void) {
  receipt(project)?.(record);
}

export function listenForKeepsakes(api: Access) {
  if (typeof window === 'undefined' || access) return;
  access = api;
  api.watch(switched);
  switched();
  window.addEventListener('online', () => { if (active?.pending()) sendLater(); });
  window.addEventListener('blur', () => { for (const film of films.values()) film.stop(); });
  window.addEventListener('openfilm:assistant-reference', (event) => {
    const turn = (event as CustomEvent<Turn & { projectId: string }>).detail;
    if (turn?.projectId && Array.isArray(turn.refs)) filmProgress(turn.projectId, (film) => film.agent(turn));
  });
  window.addEventListener('openfilm:version', (event) => {
    const { projectId, kind } = (event as CustomEvent<{ projectId: string; kind: string }>).detail ?? {};
    if (projectId) filmProgress(projectId, (film) => film.history(kind));
  });
  window.addEventListener('openfilm:character', (event) => {
    if (!active) return;
    const { projectId, id, paths } = (event as CustomEvent<{ projectId: string; id: string; paths?: string[] }>).detail ?? {};
    if (!id || !projectId) return;
    const key = 'person:' + id;
    filmProgress(projectId, ({ book, work }) => {
      if (!paths) { book.remember(key, projectId); return; }
      const from = book.source(key);
      if (from && from !== work) for (const path of paths) book.remember('cast:' + projectId + '/' + path, 'character');
    });
  });
}

/** Never seed from a list of historical jobs. Only an export queued by this same signed-in session can resolve. */
export function finishedJobs(jobs: readonly ExportJob[]) {
  if (!active) return;
  for (const job of jobs) if (films.has(job.project) && job.status !== 'running' && job.status !== 'waiting') {
    filmProgress(job.project, (film) => film.delivery(job));
  }
}
