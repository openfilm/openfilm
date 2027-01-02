/**
 * The film being edited: film.html as the server last wrote it, plus the edits made here since, already applied.
 *
 * An edit shows at once: it is applied here with the server's own code (server/ops.mjs), the picture is told, and the
 * edit is sent to be written, one request at a time, each against the revision the last one produced. When the
 * server answers that the film moved on without it (the agent removed the clip), the film here becomes the server's;
 * so it does when the folder's film, once every edit here is written, is not the one here (the agent wrote it a moment
 * before, and the server applied the edit on top). A film.html that cannot be read (the agent is halfway through
 * writing it, or wrote it wrong) is `broken`: the film here stays as it last was, and edits wait for it to be whole.
 *
 * Undo and redo are edits too, worked out by clip id from the film before and after (`inverse`), so undoing a move
 * puts that clip back without putting back what the agent changed meanwhile.
 *
 * A project need not have a film (src/project-folder.mjs). While it has none yet (`noFilmYet`: film.html was not there
 * as the project opened, and has not been since), the film here is an empty one, edited as any: the first edit written
 * starts the film (the server writes film.html). One that goes missing once it was there is waited for, as a film that
 * does not read is.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { receipt } from './keepsake-live.ts';
import { applyOps, EditError } from '../../server/ops.mjs';
import { DEFAULT_STAGE, filmHead } from '../../lib/film-doc.mjs';
import { filmApi } from '../index.ts';
import { FILM } from './film-links.ts';
import { inverse, type OutsideStep } from './undo.ts';
import type { Film, Op, ProjectFilm } from './records.ts';
import { dropStep, inTurn, moveStep, nextStep, pushStep, type Steps } from './steps.ts';
import { rebaseChainStyleOps } from './lut-undo-merge.ts';
import { ApiError, projectEvents } from 'openfilm/studio';

export type FilmState = { value: Film; rev: string };

/** The film of a project with none yet: empty, at the stage's first size (plugins/film/lib/film-doc.mjs DEFAULT_STAGE). */
export const emptyFilm = (): Film => ({ stage: { ...DEFAULT_STAGE }, tracks: [] });

/**
 * How long a film written on disk waits for the preview to draw it before the timeline shows it anyway, ms: drawn in
 * that time (most are, in half a second), the timeline and the picture change together; else the timeline changes and
 * the picture follows once it has drawn. The together bench (2026-12-07) saw the timeline hold an agent's film back for
 * 17 and 24 s while its picture drew, and the person delete a clip of the film before it.
 */
export const PRESENT_WITHIN_MS = 1000;
type FilmCandidate = FilmState & { head?: string; before: FilmState | null };

/**
 * One edit a person made here, undoable: what undoes it, what makes it again, and what to call it in the history (none: an edit).
 * `outside`: an edit of another file than film.html (a subtitle's times, in its transcript), undone and made again by
 * its own calls, which resolve to null or why they could not; its `undo` and `redo` are empty, unless the edit changed
 * film.html too (a layer pasted into a page of its own): then the other file is undone or made again first, and
 * film.html only once it is.
 */
export type Step = { undo: Op[]; redo: Op[]; label?: string; at: number; outside?: OutsideStep & { hasApplied?: () => boolean } };

// A new edit discards future redos, but a batch may already have rewritten
// part of the film. Keep that part below the new edit so it can be undone.
function beforeNewEdit(s: Steps<Step>): Steps<Step> {
  const batch = nextStep(s, 'redo');
  return batch?.outside?.hasApplied?.() ? moveStep(s, batch, 'redo') : s;
}

/**
 * The film of a project, editable. With `presentOnDraw` the workbench calls `present` once the candidate has drawn.
 * `onChange` then receives `presented` along with the committed film. Each edit is written against the film shown here
 * (its revision); one Studio refuses as what it changes was changed since (409: an agent wrote it) says
 * `changedMeanwhile`, the film as it is then shown.
 */
export function useFilm(projectId: string, initial: FilmState | null, onChange: (value: Film, kind: 'edit' | 'server', head?: string, presented?: boolean) => void, onRead: (latest: ProjectFilm) => void, { presentOnDraw = false, editUnavailable = 'film.html cannot be read right now.', changedMeanwhile = 'What this edit changes was changed in film.html meanwhile: try again.', noFilmYet = () => false }: { presentOnDraw?: boolean; editUnavailable?: string; changedMeanwhile?: string; noFilmYet?: () => boolean } = {}) {
  const noneYet = useRef(noFilmYet);
  noneYet.current = noFilmYet;
  const [state, setState] = useState<FilmState | null>(presentOnDraw ? null : initial);
  const [candidate, setCandidate] = useState<FilmCandidate | null>(null);
  const candidateRef = useRef(candidate);
  /** a candidate the timeline shows already, its picture still drawing (PRESENT_WITHIN_MS) */
  const early = useRef<FilmCandidate | null>(null);
  const requestLatest = useRef<(() => void) | null>(null);
  const refresh = useCallback(() => requestLatest.current?.(), []);
  const [error, setError] = useState<string | null>(null);
  /** The last unreadable revision, with diagnostics for the viewer's details. */
  const [broken, setBroken] = useState<{ rev: string; problems: string[]; lastGood?: { rev: string; savedAt: number } | null } | null>(null);
  const brokenRev = useRef<string | null>(null);
  /** edits applied here and not yet written */
  const pending = useRef(0);
  const [steps, setStepsState] = useState<Steps<Step>>({ done: [], undone: [] });
  /* the steps as they are now, ahead of the render: an undo pressed right after an edit (a nudge written the moment
     before it) undoes that edit, not the one before */
  const stepsRef = useRef(steps);
  const setSteps = useCallback((next: (s: Steps<Step>) => Steps<Step>) => {
    stepsRef.current = next(stepsRef.current);
    setStepsState(stepsRef.current);
  }, []);
  const ref = useRef(state);
  const queue = useRef(Promise.resolve());
  const savedRevision = useCallback(async () => {
    await queue.current;
    return ref.current?.rev;
  }, []);
  const changed = useRef(onChange);
  changed.current = onChange;
  const read = useRef(onRead);
  read.current = onRead;
  const prepare = useCallback((next: FilmCandidate | null) => {
    if (early.current !== next) early.current = null;
    candidateRef.current = next;
    setCandidate(next);
  }, []);
  useEffect(() => {
    if (!initial || ref.current || candidateRef.current || brokenRev.current) return;
    if (presentOnDraw) prepare({ ...initial, before: null });
    else { ref.current = initial; setState(initial); }
  }, [initial, prepare, presentOnDraw]);

  /** The preview has drawn this exact revision. Commit the edit and its picture in the same render. */
  const present = useCallback((next: FilmCandidate) => {
    if (candidateRef.current !== next) return false;
    /* shown on the timeline already, and not edited since (an edit lets go of the picture drawing behind, and the one
       shown takes it in place: run): its picture takes the place of the one before */
    if (early.current === next) {
      prepare(null);
      return true;
    }
    if (next.before !== ref.current || pending.current) return false;
    prepare(null);
    const current = { value: next.value, rev: next.rev };
    ref.current = current;
    setState(current);
    changed.current(current.value, 'server', next.head, true);
    return true;
  }, [prepare]);

  /** Show `next` on the timeline before its picture is drawn (it goes on drawing behind, and takes the place of the
      one shown when it has). False while an edit here is being written: it is waited for. */
  const showEarly = useCallback((next: FilmCandidate) => {
    if (candidateRef.current !== next || early.current === next || next.before !== ref.current) return true;
    if (pending.current) return false;
    early.current = next;
    const current = { value: next.value, rev: next.rev };
    ref.current = current;
    setState(current);
    /* the picture is drawing it already: not told it again */
    changed.current(current.value, 'server', next.head, true);
    return true;
  }, []);

  /* A film from disk the preview has not drawn within PRESENT_WITHIN_MS is shown on the timeline without waiting for
     its picture (the picture goes on drawing behind and takes the place of the one shown when it has): what the
     person edits is the film as it is. Not the first film (nothing is on the timeline yet, and it says it is being
     read), nor while an edit here is being written (it is waited for). */
  useEffect(() => {
    if (!presentOnDraw || !candidate || !candidate.before) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const show = () => { if (!showEarly(candidate)) timer = setTimeout(show, 250); };
    timer = setTimeout(show, PRESENT_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [candidate, presentOnDraw, showEarly]);

  /** The picture could not draw the film waiting for it (a page of it failed to load): the film is shown on the
      timeline all the same, the first film too, its clips where film.html puts them. Waited for, it was an empty
      timeline, as if the film had nothing in it. */
  const showUndrawn = useCallback(() => {
    const next = candidateRef.current;
    if (presentOnDraw && next) showEarly(next);
  }, [presentOnDraw, showEarly]);

  /** Accept a disk snapshot only while it still belongs to this view and no newer edit superseded it. */
  const fromServer = useCallback(async ({ signal, accept = () => true, force = false, recover = false }: { signal?: AbortSignal; accept?: () => boolean; force?: boolean; recover?: boolean } = {}) => {
    const read0 = await filmApi.film(projectId, signal);
    if (!accept()) return 'stale';
    read.current(read0);
    /* no film yet: an empty one, which the first edit written starts */
    const latest = read0.filmMissing && noneYet.current() ? { ...read0, value: emptyFilm(), doc: emptyFilm() } : read0;
    if ((latest.filmMissing && !noneYet.current()) || !latest.doc || !latest.value) {
      prepare(null);
      brokenRev.current = latest.rev;
      setBroken(latest.filmMissing ? null : { rev: latest.rev, problems: latest.problems, lastGood: latest.lastGood ?? null });
      return 'broken';
    }
    if (!force && !candidateRef.current && !brokenRev.current && latest.rev === ref.current?.rev) return 'current';
    if (!force && latest.rev === candidateRef.current?.rev) return 'current';
    if (brokenRev.current) { brokenRev.current = null; setBroken(null); setError(null); }
    const next = { value: latest.value, rev: latest.rev };
    if (presentOnDraw && !recover) {
      prepare({ ...next, head: filmHead(latest.text), before: ref.current });
      return 'current';
    }
    prepare(null);
    ref.current = next;
    setState(next);
    changed.current(next.value, 'server', filmHead(latest.text));
    return 'current';
  }, [projectId, prepare, presentOnDraw]);

  /* One refresh at a time. A transient read failure must not lose the folder's only change event. A read started
     before another change or an optimistic edit is rechecked after it, instead of painting an older timeline. */
  useEffect(() => {
    const life = new AbortController();
    let wanted: { rev?: string; force: boolean } | null = null;
    let reading = false, failures = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const sync = async () => {
      if (reading || retry || !wanted || life.signal.aborted) return;
      reading = true;
      try {
        await queue.current;
        if (life.signal.aborted || pending.current) return;
        const job = wanted;
        wanted = null;
        if (!job.force && job.rev && job.rev === ref.current?.rev && !brokenRev.current && !candidateRef.current) return;
        const before = ref.current;
        try {
          const result = await fromServer({
            signal: AbortSignal.any([life.signal, AbortSignal.timeout(8000)]), force: job.force,
            accept: () => !life.signal.aborted && !wanted && !pending.current && ref.current === before,
          });
          if (result === 'stale') wanted ??= job;
          failures = 0;
        } catch (error) {
          if (life.signal.aborted || wanted || (error instanceof ApiError && [401, 404, 410].includes(error.status))) return;
          if (failures < 4) {
            wanted = job;
            retry = setTimeout(() => { retry = null; void sync(); }, 250 * 2 ** failures++);
          }
        }
      } finally {
        reading = false;
        if (wanted) void sync();
      }
    };
    const request = (rev?: string, force = false) => {
      wanted = { rev, force: force || Boolean(wanted?.force) };
      failures = 0;
      if (retry) { clearTimeout(retry); retry = null; }
      void sync();
    };
    requestLatest.current = () => request(undefined, true);
    const stop = projectEvents(projectId, (event) => {
      const film = event.type === 'followed' && (event.file == null || event.file === FILM);
      /* gone once it was there: waited for (one never there is none yet: noFilmYet) */
      if (film && event.missing) { if (!noneYet.current()) brokenRev.current ??= 'missing'; request(); }
      else if (film) request(event.rev, !event.rev);
      /* The stream's initial project snapshot comes after the watcher is attached. Catch a write between the
         first HTTP read and that attachment, and recheck when a temporarily missing file is reported. */
      else if (event.type === 'project') request();
    });
    const visible = () => { if (document.visibilityState === 'visible') request(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    return () => {
      requestLatest.current = null;
      life.abort();
      if (retry) clearTimeout(retry);
      stop();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [projectId, fromServer]);

  /**
   * Apply `ops` here at once, then write them. Resolves once written: null, or why it was not (the film here is then
   * the folder's again). Resolves at once with the reason when the film here refuses them.
   */
  /* `quiet`: the caller says why it was refused itself (the inspector, beside its field), so `error` is not set.
     `one`: the step an undo or redo takes, moved to the other list once applied here */
  const run = useCallback((ops: Op[], record: 'do' | 'undo' | 'redo' = 'do', label?: string, quiet = false, one?: Step, outside?: OutsideStep): Promise<string | null> => {
    const current = ref.current;
    if (!ops.length) return Promise.resolve(null);
    /* Keep the last good film and pause edits while its source is being updated or cannot be read. */
    if (!current || brokenRev.current) {
      if (!quiet) setError(editUnavailable);
      return Promise.resolve(editUnavailable);
    }
    /* Undo/redo of an older step must not overwrite whole-chain `style` strings that wipe color filter (`looks/fx-*`)
       URLs added since by the agent: carry current fx URLs into the step's target style before applying or sending. */
    const writeOps = record === 'do' ? ops : rebaseChainStyleOps(current.value, ops);
    let after: Film;
    try { after = applyOps(structuredClone(current.value), writeOps) as Film; }
    catch (e) {
      const why = e instanceof EditError ? e.message : String(e);
      if (!quiet) setError(why);
      return Promise.resolve(why);
    }
    prepare(null);
    const before = current.value;
    const recordWrite = receipt(projectId);
    const next = { value: after, rev: current.rev };
    ref.current = next;
    setState(next);
    setError(null);
    changed.current(after, 'edit');
    pending.current += 1;
    const step: Step = { undo: inverse(before, after, writeOps), redo: writeOps, ...(label ? { label } : {}), at: Date.now(), ...(outside ? { outside } : {}) };
    const previous = stepsRef.current;
    const added = record === 'do' ? pushStep(beforeNewEdit(previous), step) : one ? moveStep(previous, one, record) : previous;
    setSteps(() => added);
    const written = queue.current.then(async (): Promise<string | null> => {
      let done;
      try {
        done = await filmApi.edit(projectId, ref.current?.rev ?? null, writeOps, record === 'undo');
        if (typeof done?.rev !== 'string' || !done.value) throw new Error('Studio did not return the saved film.');
      } catch (e) {
        pending.current -= 1;
        const why = e instanceof ApiError ? (e.status === 409 ? changedMeanwhile : e.message) : String(e);
        /* A refused grade also gives back the previous redo list, unless a later edit superseded it. */
        if (record === 'do') setSteps((s) => outside?.rollback && s === added ? previous : dropStep(s, step));
        const recovered = pending.current ? 'stale' : await fromServer({
          signal: AbortSignal.timeout(8000), accept: () => !pending.current, force: true, recover: true,
        }).catch(() => 'failed');
        if ((recovered === 'broken' || recovered === 'failed') && !pending.current) {
          /* the folder's film cannot be read: back to the film as it was before this edit (the note on the film says
             why, so it is not said again) */
          ref.current = current;
          setState(current);
          changed.current(current.value, 'server');
          if (recovered === 'broken') {
            if (one && record !== 'do') setSteps((s) => moveStep(s, one, record === 'undo' ? 'redo' : 'undo'));
            if (!quiet) setError(editUnavailable);
            return editUnavailable;
          }
        }
        if (!quiet) setError(why);
        return why;
      }
      pending.current -= 1;
      if (!done.rebased) recordWrite?.((session) => session.commit(before, done.value, ops, record, label));
      const here = ref.current;
      if (!here) return null;
      /* the film shown here now: the one it was with this edit done (the file's, unless another write came in under
         this one: then one Studio keeps), what the next edit is made against until the file's is shown */
      const shown = { ...here, rev: done.view ?? done.rev };
      /* Every edit here written: the folder's film is the truth (another write came in under this one). */
      const theirs = pending.current === 0 ? done.value : null;
      if (theirs && (done.rebased || JSON.stringify(theirs) !== JSON.stringify(here.value))) {
        const next = { value: theirs, rev: done.rev };
        const head = filmHead(done.text);
        if (presentOnDraw) {
          ref.current = shown;
          setState(shown);
          prepare({ ...next, head, before: shown });
        } else {
          ref.current = next;
          setState(next);
          changed.current(theirs, 'server', head);
        }
      } else {
        ref.current = shown;
        setState(shown);
      }
      return null;
    });
    queue.current = written.then(() => {}, () => {});
    return written;
  }, [projectId, fromServer, prepare, setSteps, editUnavailable, changedMeanwhile, presentOnDraw]);

  /* a step of another file: moved between the lists at once, its call made in turn with the film's writes; one that
     cannot be undone (the file changed since, elsewhere) leaves both lists, and says why. Resolves once made: true,
     or false when it could not be */
  const runOutside = useCallback((step: Step, kind: 'undo' | 'redo'): Promise<boolean> => {
    // A resumable batch stays on its original stack until the final request succeeds.
    const retry = step.outside?.retryOnFailure;
    if (!retry) setSteps((s) => moveStep(s, step, kind));
    const written = queue.current.then(async () => {
      const why = await step.outside![kind]().catch((e: unknown) => String(e instanceof Error ? e.message : e));
      if (why) {
        setError(why);
        if (!retry) setSteps((s) => dropStep(s, step));
      } else if (retry && !step[kind].length) setSteps((s) => moveStep(s, step, kind));
      return !why;
    });
    queue.current = written.then(() => {}, () => {});
    return written;
  }, [setSteps]);
  /* a step of the film: one whose ops cannot be applied or written now (the agent removed its clip since) leaves both
     lists, as one of another file does, so the next undo takes the step before it and the history ends at the oldest.
     Resolves once the next step can be taken: at once for film.html alone, once written for another file. */
  const step = useCallback((one: Step, kind: 'undo' | 'redo'): Promise<boolean> => {
    const ops = kind === 'undo' ? one.undo : one.redo;
    if (ops.length && brokenRev.current) { setError(editUnavailable); return Promise.resolve(false); }
    const drop = (why: string | null) => { if (why && why !== editUnavailable) setSteps((s) => dropStep(s, one)); };
    if (one.outside && !ops.length) return runOutside(one, kind);
    /* film.html and another file: the other file first, both ways (it can be refused: written since), film.html only
       once it is written, so the two never disagree */
    if (one.outside) return runOutside(one, kind).then(async (ok) => {
      if (!ok) return false;
      const outside = one.outside!;
      const why = await run(ops, kind, undefined, Boolean(outside.rollback));
      if (why) {
        if (outside.rollback) setError(await outside.rollback(why, kind === 'undo' ? 'redo' : 'undo'));
        else if (!outside.retryOnFailure) drop(why);
        return false;
      }
      if (outside.retryOnFailure) setSteps((s) => moveStep(s, one, kind));
      return true;
    });
    /* nothing to apply (an edit that changed nothing): it only moves */
    if (!ops.length) { setSteps((s) => moveStep(s, one, kind)); return Promise.resolve(true); }
    /* applied here at once: the next step can be taken now, its write queued after this one's */
    void run(ops, kind, undefined, false, one).then(drop);
    return Promise.resolve(true);
  }, [run, runOutside, setSteps, editUnavailable]);
  /** An edit that writes other files first, and is a step only then (a color's files): an undo pressed meanwhile waits for it, and takes that edit back. */
  const held = useRef<Promise<unknown>>(Promise.resolve());
  const hold = useCallback(<T,>(work: Promise<T>): Promise<T> => { held.current = Promise.allSettled([held.current, work]); return work; }, []);
  /* undo, redo and the history's jumps one at a time: the next step is looked for once the last one is taken */
  const turn = useRef(inTurn());
  const takeStep = useCallback((kind: 'undo' | 'redo') => {
    void turn.current(async () => { await held.current; const one = nextStep(stepsRef.current, kind); if (one) await step(one, kind); });
  }, [step]);
  const undo = useCallback(() => takeStep('undo'), [takeStep]);
  const redo = useCallback(() => takeStep('redo'), [takeStep]);
  /** Undo or redo until `done` steps are done (the edit history's rows: click one to go back or forward to it), one
      step after another, each once the one before is taken (a step of another file waits for its write) */
  const rollbackTo = useCallback((done: number) => {
    void turn.current(async () => {
      await held.current;
      let { done: d, undone: u } = stepsRef.current;
      const order: Array<[Step, 'undo' | 'redo']> = [];
      while (d.length > done && d.length) { const one = d[d.length - 1]!; order.push([one, 'undo']); u = [...u, one]; d = d.slice(0, -1); }
      while (d.length < done && u.length) { const one = u[u.length - 1]!; order.push([one, 'redo']); d = [...d, one]; u = u.slice(0, -1); }
      for (const [one, kind] of order) {
        if (!await step(one, kind) && one.outside?.retryOnFailure) break;
      }
    });
  }, [step]);
  /** `outside`: another file this edit changed too, made already; one undo takes both back (see Step). */
  const edit = useCallback((ops: Op[], label?: string, quiet?: boolean, outside?: OutsideStep) => run(ops, 'do', label, quiet, undefined, outside), [run]);
  /** An edit of another file, made already: kept as a step, so ⌘Z undoes it in turn with the film's. */
  const record = useCallback((label: string, outside: OutsideStep) => {
    setSteps((s) => pushStep(beforeNewEdit(s), { undo: [], redo: [], label, at: Date.now(), outside }));
  }, [setSteps]);
  /** Reserve the undo step at the gesture, before the file has finished saving. A quick undo
   * waits behind the save and must never write an inverse for a rejected edit. */
  const commitOutside = useCallback((label: string, outside: OutsideStep): Promise<string | null> => {
    const saved = queue.current.then(outside.redo).catch((e: unknown) => e instanceof Error ? e.message : String(e));
    const step: Step = {
      undo: [], redo: [], label, at: Date.now(),
      outside: { redo: outside.redo, undo: async () => (await saved) ?? outside.undo() },
    };
    const previous = beforeNewEdit(stepsRef.current);
    const added = pushStep(previous, step);
    setSteps(() => added);
    queue.current = saved.then((why) => {
      if (!why) return;
      setError(why);
      setSteps(s => s === added ? previous : dropStep(s, step));
    });
    return saved;
  }, [setSteps]);
  /** The step `undo` takes back, to be told from another (null: there is none). */
  const last = useCallback((): unknown => stepsRef.current.done.at(-1) ?? null, []);
  /** The film was replaced as a whole (an earlier version put back): the edits made before are not undone into it. */
  const forget = useCallback(() => setSteps(() => ({ done: [], undone: [] })), [setSteps]);

  return {
    film: state?.value ?? null, writing: pending.current > 0, rev: state?.rev ?? null, candidate, present, showUndrawn, refresh, savedRevision, error, broken, edit, record, hold, commitOutside, undo, redo, last, rollbackTo, forget, steps,
    canUndo: steps.done.length > 0, canRedo: steps.undone.length > 0, settled: () => queue.current,
  };
}
