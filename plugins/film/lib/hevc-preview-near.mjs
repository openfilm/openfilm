// The native burst carries one target and up to seven other pictures. A
// one-frame step can ask for adjacent pictures in verified decode order.
// Bound additional compressed input independently for every camera.
const MAX_EXTRA = 4;
const MAX_SPAN = 12 * 1024 ** 2;
const MAX_AHEAD_US = 250000;

// Return the display rank, not the decode id. Searching order.indexOf
// for each camera made a one-frame step cost more near the end of a film.
export function displayPosition(index, time) {
  const { order, packets } = index;
  let lo = 0,
    hi = order.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (packets[order[mid]].pts <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

// A CRA may already have been decoded for the previous GOP's leading
// B pictures. Only the immediately following, self-contained RAP qualifies.
export function nextAccess(packets, start, key) {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(key) ||
    start < 0 ||
    key <= start ||
    key - start > 120 ||
    !packets[key]?.key ||
    packets[key].seek?.length !== 1 ||
    packets[key].seek[0] !== key
  )
    return false;
  for (let i = start + 1; i < key; i++)
    if (!packets[i] || packets[i].key) return false;
  return true;
}

function include(row, id, pts, forward) {
  const { packets } = row.index;
  const p = packets[id];
  if (
    !p ||
    p.pts !== pts ||
    !p.seek?.length ||
    p.seek.at(-1) !== id ||
    p.seek.length > row.budget
  )
    return false;
  const key = p.seek[0];
  if (key !== (row.boundary ?? row.rap)) {
    if (!forward || row.boundary != null || !nextAccess(packets, row.rap, key))
      return false;
    row.boundary = key;
  }
  const start = packets[row.rap].offset;
  let previous = -1,
    end = start;
  for (const k of p.seek) {
    const sample = packets[k];
    if (
      !sample ||
      !Number.isInteger(k) ||
      k <= previous ||
      !Number.isSafeInteger(sample.offset) ||
      sample.offset < end ||
      !Number.isSafeInteger(sample.size) ||
      sample.size <= 0 ||
      sample.offset - start + sample.size > MAX_SPAN
    )
      return false;
    row.used.add(k);
    if (row.used.size > row.budget) return false;
    previous = k;
    end = sample.offset + sample.size;
  }
  return true;
}

export function nearFrames(batch, goal, from, packetFor, allow, fallback) {
  const distance = Math.abs(goal - from);
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(goal) ||
    from < 0 ||
    goal < 0 ||
    !distance ||
    distance >= 100000 ||
    batch.length < 3 ||
    batch.length > 6 ||
    typeof allow !== "function" ||
    !allow(from) ||
    !allow(goal)
  )
    return fallback;
  const direction = Math.sign(goal - from);
  const rows = [];
  for (const [{ index }] of batch) {
    const id = packetFor(index, goal);
    const p = index.packets[id];
    if (id < 0 || !p?.seek?.length || p.seek.length > 120) return fallback;
    const at = displayPosition(index, goal);
    // Use actual presentation neighbours, including on a reversal. A jump
    // across multiple pictures must not trigger a dense speculative burst.
    if (
      at < 0 ||
      index.order[at] !== id ||
      index.packets[index.order[at - direction]]?.pts !== from
    )
      return fallback;
    const rap = p.seek[0];
    const row = {
      index,
      at,
      rap,
      used: new Set(),
      budget: Math.min(120, p.seek.length + MAX_EXTRA),
    };
    if (!(index.packets[rap]?.offset >= 0) || !include(row, id, goal))
      return fallback;
    rows.push(row);
  }
  const first = rows[0];
  const keep = [];
  for (let step = 1; step <= 7; step++) {
    const offset = step * direction;
    const id = first.index.order[first.at + offset];
    const pts = first.index.packets[id]?.pts;
    if (
      !Number.isSafeInteger(pts) ||
      pts < 0 ||
      (pts - (keep.at(-1) ?? goal)) * direction <= 0 ||
      Math.abs(pts - goal) > MAX_AHEAD_US ||
      !allow(pts) ||
      !rows.every((row) => {
        const next = row.index.order[row.at + offset];
        return (
          next >= 0 &&
          next === packetFor(row.index, pts) &&
          include(row, next, pts, direction > 0)
        );
      })
    )
      break;
    keep.push(pts);
  }
  // Smaller requests use the ordinary two-chain path. Its endpoint must
  // contain both references, which a general burst union cannot guarantee.
  return keep.length >= 3 ? keep : fallback;
}
