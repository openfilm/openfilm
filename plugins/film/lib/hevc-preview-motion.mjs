// Retain only input timestamps from the live gesture. Never use a projected
// position for display. Hints may choose packets, not the destination frame.
// Film can freeze performance.now() for effects or move it backwards.
export const wallNow = () => globalThis.filmHost?.now?.() ?? performance.now();

export function motionClock(now = wallNow, onReverse) {
  let last,
    step,
    period,
    run = 0,
    lastTurn,
    oscillating = false,
    follow,
    stamp;
  function reset() {
    last = step = period = stamp = undefined;
    lastTurn = follow = undefined;
    oscillating = false;
    run = 0;
  }
  function sample(t) {
    if (!Number.isFinite(t)) return reset();
    const at = now();
    // A coalesced pending draw is a duplicate, including after a stall.
    // It cannot make an old event fresh or restart a steady run.
    if (last === t) return;
    if (at - stamp > 80) reset();
    if (last != null) {
      // A coalesced event can arrive with the same wall-clock timestamp.
      // Only independent samples should move the cadence estimate.
      const elapsed = at - stamp;
      if (elapsed >= 2)
        period = period == null ? elapsed : period * 0.75 + elapsed * 0.25;
      const delta = t - last;
      if (step != null && Math.sign(delta) !== Math.sign(step)) {
        // Keep the first new sweep productive. Only repeated turns within
        // one decode window make a whole predictive burst unlikely to land.
        oscillating = lastTurn != null && at >= lastTurn && at - lastTurn < 100;
        lastTurn = at;
        follow = onReverse?.(t, Math.sign(delta));
      } else if (typeof follow === "function") {
        // The turn can start inside the old burst. Check that same burst
        // until the pointer clears it, even if the writer is still busy.
        if (!follow(t)) follow = undefined;
      }
      if (
        step == null ||
        Math.sign(delta) !== Math.sign(step) ||
        Math.abs(delta - step) > Math.max(0.0005, Math.abs(step) * 0.2)
      ) {
        step = delta;
        run = 1;
      } else {
        step = step * 0.75 + delta * 0.25;
        run++;
      }
    }
    last = t;
    stamp = at;
  }
  function current() {
    if (stamp == null) return;
    const age = now() - stamp;
    if (age <= 80) return {
      time: last, step, period, run, steady: run >= 3, age,
      turning: oscillating && run < 3 && stamp - lastTurn < 50,
    };
  }
  return { sample, reset, current };
}

// Only rank already eligible pictures. A discontinuity, a reversal, or
// a stale sample must never extend the dependency or random-access window.
export function priorities(index, packetFor, time, goal, from, hint) {
  if (!hint?.steady || Math.sign(hint.step) !== Math.sign(goal - from)) return;
  const targets = new Set();
  for (let i = 1; i <= 12; i++) {
    const next = Math.round((time + i * hint.step) * 1e6);
    if (next < 0 || Math.abs(next - goal) > 500000) break;
    const stamp = index.packets[packetFor(index, next)]?.pts;
    if (stamp != null && stamp !== goal) targets.add(stamp);
  }
  return targets;
}
// Only sharedCut permits intermediate pictures. Its inputs have unit
// speed and a common offset. Use the actual VFR index, even on reversal.
export function crossed({ index, c }, live, from, pts, nudge, packetFor) {
  const t = Math.round((live.time + c.span.from - c.at + nudge) * 1e6);
  const target = index.packets[packetFor(index, t)]?.pts;
  return target != null && (pts > from ? pts <= target : pts >= target);
}
