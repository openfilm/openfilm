/**
 * The home card and website share a public snapshot of OpenFilm's GitHub stats.
 * Fetch on hover or open. Use GitHub directly if the snapshot is unavailable.
 */
const SNAPSHOT = 'https://openfilm.dev/github/stats.json';
const REPOSITORY = 'https://api.github.com/repos/openfilm/openfilm';
const KEPT = 'openfilm.open-source';
const FRESH_MS = 10 * 60_000;
const RETRY_MS = 30_000;

export interface Contributor { login: string; avatar_url: string; html_url: string }
export interface Standing { stars: number; contributors: Contributor[]; at: number }
/** Keep the avatar rotation and the star preference across refreshes. */
export interface OpenSource { standing: Standing | null; turn: number; starred: boolean }

const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Keep every named account, including apps and co-authors. A missing avatar never changes the count. */
export function contributorsOf(rows: unknown): Contributor[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  const contributors: Contributor[] = [];
  for (const row of rows) {
    const login = row?.login;
    if (typeof login !== 'string' || !/^[\w-]+(?:\[bot\])?$/i.test(login) || seen.has(login.toLowerCase())) continue;
    seen.add(login.toLowerCase());
    const app = row.html_url;
    const html_url = typeof app === 'string' && /^https:\/\/github\.com\/apps\/[\w-]+$/.test(app)
      ? app : `https://github.com/${encodeURIComponent(login)}`;
    let avatar_url = '';
    if (typeof row.avatar_url === 'string' && row.avatar_url.startsWith('https://avatars.githubusercontent.com/')) {
      const url = new URL(row.avatar_url);
      url.searchParams.set('s', '80');
      avatar_url = url.href;
    }
    contributors.push({ login, avatar_url, html_url });
  }
  return contributors;
}

/** Rotate through the list each time the card opens. */
export function facesAt(faces: readonly Contributor[], turn: number, many: number): Contributor[] {
  if (faces.length <= many) return [...faces];
  return Array.from({ length: many }, (_, i) => faces[(turn * many + i) % faces.length]);
}

function standingOf(stars: unknown, rows: unknown, at: unknown): Standing | null {
  if (!count(stars) || !count(at)) return null;
  const contributors = contributorsOf(rows);
  return contributors.length ? { stars, contributors, at } : null;
}

/** Old snapshots only counted the first page of non-bot authors. Keep the preferences but discard those counts. */
export function parseOpenSource(raw: string | null): OpenSource {
  let kept: Partial<OpenSource> | null = null;
  try { kept = JSON.parse(raw ?? 'null'); } catch { /* no saved state */ }
  const was = kept?.standing;
  return {
    standing: standingOf(was?.stars, was?.contributors, was?.at),
    turn: count(kept?.turn) ? kept.turn : 0,
    starred: kept?.starred === true,
  };
}

/** GitHub returns 202 while it rebuilds the contributor statistics. Keep the last good list during that time. */
export async function readStanding(before: Standing | null, get: typeof fetch = fetch, now = Date.now()): Promise<Standing | null> {
  const read = async (url: string, timeout: number) => {
    try {
      const response = await get(url, { signal: AbortSignal.timeout(timeout), credentials: 'omit', referrerPolicy: 'no-referrer' });
      return response.status === 200 ? await response.json() : null;
    } catch { return null; }
  };
  const snapshot = await read(SNAPSHOT, 3000);
  const shared = standingOf(snapshot?.stars, snapshot?.contributors, now);
  if (shared) return shared;

  const [repo, stats] = await Promise.all([read(REPOSITORY, 8000), read(`${REPOSITORY}/stats/contributors`, 8000)]);
  const stars = count(repo?.stargazers_count) ? repo.stargazers_count : before?.stars;
  // GitHub lists the highest commit totals last. Use the same order as the repository sidebar.
  const authors = Array.isArray(stats) ? stats.map((row) => row?.author).reverse() : [];
  return standingOf(stars, authors, now) ?? (before && stars ? { ...before, stars } : null);
}

/* ── one for the page ── */
const read = () => { try { return parseOpenSource(localStorage.getItem(KEPT)); } catch { return parseOpenSource(null); } };
let held: OpenSource | null = null, asking = false, lastAttempt = 0;
const told = new Set<() => void>();
const set = (next: Partial<OpenSource>) => {
  held = { ...openSource.get(), ...next };
  try { localStorage.setItem(KEPT, JSON.stringify(held)); } catch { /* for as long as the page is open */ }
  for (const tell of told) tell();
};
export const openSource = {
  get: (): OpenSource => (held ??= read()),
  subscribe: (tell: () => void) => { told.add(tell); return () => { told.delete(tell); }; },
  /** Have the figures ready: nothing is asked while they are fresh or on their way. */
  ask: () => {
    const { standing } = openSource.get();
    const now = Date.now();
    if (asking || Math.abs(now - lastAttempt) < RETRY_MS || (standing && Math.abs(now - standing.at) < FRESH_MS)) return;
    lastAttempt = now;
    asking = true;
    void readStanding(standing).then((next) => { if (next) set({ standing: next }); }).finally(() => { asking = false; });
  },
  turn: () => set({ turn: openSource.get().turn + 1 }),
  star: () => set({ starred: true }),
};
