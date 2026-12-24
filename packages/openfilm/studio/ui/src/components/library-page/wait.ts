import * as React from 'react';

/** True once `on` has been so for `ms`: what begins under a pointer that rests, not one passing over. */
export function useWait(on: boolean, ms: number): boolean {
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => {
    if (!on) { setWaited(false); return undefined; }
    const timer = setTimeout(() => setWaited(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && waited;
}
