/** Seconds as `m:ss.s`. Rounds to tenths first, so 59.96 s reads 1:00.0 and not 0:60.0. */
export function tenthsClock(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}
