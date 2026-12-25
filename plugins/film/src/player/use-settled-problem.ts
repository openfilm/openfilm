import { useEffect, useRef, useState } from 'react';

/** Give an outside writer time to finish. A new failure or an agent at work restarts the grace period. */
const GRACE_MS = 2000;

export function useSettledProblem(problem: string | null, waiting: boolean): boolean {
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    setSettled(null);
    if (problem === null || waiting) return;
    const timer = setTimeout(() => setSettled(problem), GRACE_MS);
    return () => clearTimeout(timer);
  }, [problem, waiting]);
  return problem !== null && !waiting && settled === problem;
}

/** A film.html that cannot be read is said this long after it broke, an agent at work or not. */
const FILM_MAX_WAIT_MS = 10_000;

/**
 * The same for the film itself, which nothing can be edited without: an agent at work holds the notice back for
 * FILM_MAX_WAIT_MS at most, however many half-written revisions come meanwhile, and once shown it stays until the film
 * reads again.
 */
export function useFilmProblem(problem: string | null, waiting: boolean): boolean {
  const broken = problem !== null;
  const [shown, setShown] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (!broken) { since.current = 0; setShown(false); return; }
    if (shown) return;
    since.current ||= Date.now();
    const left = Math.max(0, FILM_MAX_WAIT_MS - (Date.now() - since.current));
    const timer = setTimeout(() => setShown(true), waiting ? left : Math.min(GRACE_MS, left));
    return () => clearTimeout(timer);
  }, [broken, waiting, shown]);
  return broken && shown;
}
