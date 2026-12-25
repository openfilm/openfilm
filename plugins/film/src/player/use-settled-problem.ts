import { useEffect, useRef, useState } from 'react';

/** Give an outside writer time to finish: a short grace once it rests, and at most MAX_WAIT_MS while an agent keeps working. Once shown, a problem stays shown until it clears (a stream of half-written revisions never hides it again). */
const GRACE_MS = 2000;
export const FILM_PROBLEM_MAX_WAIT_MS = 10_000;

export function useSettledProblem(problem: string | null, waiting: boolean): boolean {
  const [shown, setShown] = useState(false);
  const shownRef = useRef(false);
  const since = useRef(0);
  useEffect(() => {
    if (problem === null) {
      shownRef.current = false;
      since.current = 0;
      setShown(false);
      return;
    }
    if (shownRef.current) return;
    const now = Date.now();
    since.current ||= now;
    const capLeft = FILM_PROBLEM_MAX_WAIT_MS - (now - since.current);
    const waitMs = waiting ? Math.max(0, capLeft) : Math.min(GRACE_MS, Math.max(0, capLeft));
    const timer = setTimeout(() => { shownRef.current = true; setShown(true); }, waitMs);
    return () => clearTimeout(timer);
  }, [problem === null, waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  return problem !== null && shown;
}
