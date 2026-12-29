/**
 * The tools of Chat's home (components/chat-home/tools): skills, connectors and voices. Which of OpenFilm's own are
 * installed, what each is starred as, which were used last, and in what order a search finds them. All of it is pure but
 * for the lists kept in this browser; home-tools.test.ts runs it.
 */
import { COMMON_SCENES, homePage, isThing, type ThingId } from './home-page.ts';
import { kept } from './sidebar-state.ts';

export const TOOL_KINDS = ['skills', 'connectors', 'voices'] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];

/**
 * What a tool is starred as, the same wherever it is starred (the Library's lists, the Community's pages): a skill by its
 * uid, one of OpenFilm's own by its place among them, a voice and a connector by their own ids, a voice the person made
 * by its identity.
 */
export const starOf = (id: ThingId): string => (id.startsWith('scene:') ? `skill:chat/${id.slice(6).toLowerCase()}` : id.replace(/^voice:[^/]+\/my:/, 'own-voice:'));

/* ── installed ── */
/**
 * What is installed of OpenFilm's own skills, which came with the app and leave nothing on the disk. Everything else is
 * told by its files or its sign-in (tools/use-tools `mine`). `off`: installed, and turned off; `gone`: uninstalled, which
 * one that comes installed has to be told of.
 */
export type Standing = 'on' | 'off' | 'gone';
export type Standings = Readonly<Partial<Record<ThingId, Standing>>>;
const STANDINGS: ReadonlySet<unknown> = new Set(['on', 'off', 'gone']);
export function parseStandings(raw: string | null): Standings {
  try {
    const said: unknown = raw ? JSON.parse(raw) : null;
    if (typeof said === 'object' && said && !Array.isArray(said)) return Object.fromEntries(Object.entries(said).filter(([id, how]) => isThing(id) && STANDINGS.has(how)));
  } catch { /* as if nothing was kept */ }
  return {};
}
const STANDINGS_KEY = 'openfilm.installed-tools';
export const ownTools = kept<Standings>(STANDINGS_KEY, parseStandings, JSON.stringify);
/** One of OpenFilm's own skills as it stands; those most come for are installed from the start. */
export const standingOf = (all: Standings, id: ThingId): Standing => all[id] ?? (COMMON_SCENES.includes(id) ? 'on' : 'gone');
export const standAs = (id: ThingId, how: Standing): void => ownTools.set({ ...ownTools.get(), [id]: how });
/** From before there was anything to install: what one used or put on the home is installed. Once. */
export const installedBefore = (used: readonly ThingId[], pinned: readonly ThingId[]): Standings => Object.fromEntries([...used, ...pinned].filter((id) => id.startsWith('scene:')).map((id) => [id, 'on' as const]));
export function beginOwnTools(): void {
  try { if (localStorage.getItem(STANDINGS_KEY) === null) ownTools.set(installedBefore(recentTools.get(), homePage.get().things ?? [])); } catch { /* nothing is kept here */ }
}

/* ── used last ── */
const MOST = 12;
const listOf = (raw: string | null): readonly string[] => {
  try { const said: unknown = raw ? JSON.parse(raw) : []; return Array.isArray(said) ? said.filter((id): id is string => typeof id === 'string').slice(0, MOST) : []; } catch { return []; }
};
export const parseRecent = (raw: string | null): readonly ThingId[] => listOf(raw).filter(isThing);
export const withRecent = <T extends string>(now: readonly T[], id: T): readonly T[] => [id, ...now.filter((one) => one !== id)].slice(0, MOST);
export const recentTools = kept<readonly ThingId[]>('openfilm.recent-tools', parseRecent, JSON.stringify);
/** Assets by their keys on the card of assets (components/chat-home/tools/assets). */
export const recentAssets = kept<readonly string[]>('openfilm.recent-assets', listOf, JSON.stringify);
export const usedTool = (id: ThingId): void => recentTools.set(withRecent(recentTools.get(), id));
export const forgetRecentTool = (id: ThingId): void => recentTools.set(recentTools.get().filter((one) => one !== id));
export const usedAsset = (key: string): void => recentAssets.set(withRecent(recentAssets.get(), key));

/* ── looked for ── */
export const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, '');
/** Those that say `asked` anywhere, named so before those only told of so; what begins with it first of all. */
export function found<T>(all: readonly T[], asked: string, says: (one: T) => { name: string; more: string }): T[] {
  const words = plain(asked);
  if (!words) return [...all];
  return all.flatMap((one, at) => {
    const { name, more } = says(one), called = plain(name), where = called.indexOf(words);
    return where >= 0 || plain(more).includes(words) ? [{ one, at, by: where === 0 ? 0 : where > 0 ? 1 : 2 }] : [];
  }).sort((a, b) => a.by - b.by || a.at - b.at).map(({ one }) => one);
}

/**
 * Where the card beside the list stands: its top with the list's, and only as much lower as the row it tells of needs to
 * be beside it. `low`: the foot of that row, from the top of the list.
 */
export const besideTop = (low: number, list: number, card: number): number => Math.max(0, Math.min(low + 10 - card, list - card));

/** Whether the pointer, going from `from` to `to`, is on its way to a card that begins at `edge` and stands from `top` to `bottom`. */
export function headingFor(from: { x: number; y: number }, to: { x: number; y: number }, card: { edge: number; top: number; bottom: number; left?: boolean }): boolean {
  const way = card.left ? -1 : 1, dx = (to.x - from.x) * way, far = (card.edge - to.x) * way;
  if (dx <= 4 || far <= 0) return false;
  const at = to.y + ((to.y - from.y) / dx) * far;
  return at > card.top - 10 && at < card.bottom + 10;
}
