/**
 * Starting from an existing film, on the Projects page: a folder opened (the web editor's own folder browser, or the
 * app's native dialog), a film got from GitHub, an example, and a moved project located again. The calls and what
 * the dialogs work out from their answers (studio/server/browse.mjs, fetch-repo.mjs, examples.mjs).
 *
 *   GET  /api/browse?path=          → a folder's folders (only under the home folder), and places to start
 *   POST /api/projects { path, create: false } → { project }, or 409 code 'not-a-project' (ask before starting one there)
 *   POST /api/projects/fetch { url } → { job }; GET / DELETE /api/projects/fetch/:id
 *   GET  /api/examples              → { examples } (none when the index cannot be read)
 *   GET  /api/community/featured    → { featured } (the shelves the Community opens on; none when it has none)
 *   GET  /api/skills?project=<id>   → { skills } (the project's, the person's own, the official ones)
 *   POST /api/projects/:id/locate { path } → { project }
 */
import { refreshPlugins, type PluginExample, type PluginTab, type Profile } from './plugins.ts';
import type { Featured } from './community-featured.ts';
import type { BlockDecl } from '../../../../src/plugin-blocks.mjs';
import { heardTotals, withExtra } from './community-feed.ts';
import { communityIndexEra } from './community-live.ts';
import { preconnect, touchOrigin } from './film-stream.ts';

/** A file a plugin keeps of an example (its board…): the plugin, its workbench, its path in the example, what it holds. */
export interface ExampleKept { plugin: string; workbench: string; path: string; content: unknown }

/** A folder under the home folder, and whether it is a project (one Studio has, or one holding a film: src/project-folder.mjs). */
export type BrowseFolder = { name: string; path: string; project: boolean };
export type BrowseListing = {
  path: string;
  root: string;
  parent: string | null;
  name: string;
  project: boolean;
  folders: BrowseFolder[];
  more: boolean;
  places: { id: string; path: string }[];
  recent: string[];
};
export type FetchPhase = 'lookup' | 'download' | 'checkout' | 'verify' | 'copy';
export type FetchJob = {
  videoOnly?: boolean;
  id: string;
  url: string;
  label: string;
  state: 'running' | 'done' | 'failed';
  phase: FetchPhase;
  percent: number | null;
  bytes: number;
  /** the size of the whole, when it is known before it downloads (GitHub over https); null through git */
  total: number | null;
  error?: string;
  code?: string;
  project?: { id: string };
};
/** Whose a skill is: its uid's owner (`openfilm` for OpenFilm's own, else the account its repository is under). */
export const ownerOf = (skill: { uid: string }) => skill.uid.split('/')[0] ?? '';
/**
 * Whose work it is in the Community, the account its page and their page are under: who shared it (`by`, one from
 * GitHub shared by another account than its repository's owner), else its uid's owner.
 */
export const authorOf = (skill: { uid: string; by?: string | undefined }) => skill.by ?? ownerOf(skill);
/** Who made it, as they write their name: its repository's account (GitHub keeps its case there), else its uid's owner. */
export const makerOf = (skill: { uid: string; repository?: string }) => /^https:\/\/github\.com\/([\w.-]+)\//i.exec(skill.repository ?? '')?.[1] ?? ownerOf(skill);
/** One of Discover's, installed or not, made by someone other than OpenFilm: the community's, under its owner's name. */
export const communityOf = (skill: { uid: string; source: string; core?: true }) => skill.source === 'official' && !skill.core && ownerOf(skill) !== 'openfilm';
/**
 * The person's own copy of one of Discover's they published themselves (`isMine`: a name in the Community is theirs,
 * now or before a rename), not installed from there: their own of the same name (made here, or added from a folder) is that work. The Community says
 * it is here and does what is done with it (turn off, open, remove) to that copy, so the Library and the Community never
 * disagree on it, and it is never got a second time. None when it is someone else's, or installed from Discover.
 */
export const ownCopyOf = (skill: SkillEntry, skills: readonly SkillEntry[], isMine: (name: string) => boolean): SkillEntry | undefined =>
  (skill.source === 'official' && !skill.core && skill.installed === false && isMine(authorOf(skill))
    ? skills.find((k) => k.source === 'mine' && k.name === skill.name)
    : undefined);

/** One of the person's own read as the community's review will (src/publish-cli.mjs publishCheck). */
export type PublishCheck = {
  name: string; kind: 'skill' | 'workbench'; version: string | null; network: string[]; scripts: number; program: boolean; element: boolean;
  missing: Array<'description' | 'title' | 'version' | 'license'>;
  findings: Array<{ severity: 'high' | 'medium' | 'low'; rule: string; file: string; line?: number; quote: string }>;
  ready: boolean;
};

/** a skill a project can be made with (openfilm/src/skills.mjs): the project's own, the person's, or official */
export type SkillEntry = {
  /** whose it is and its name, `owner/name` (openfilm/src/skills.mjs SKILL_UID): how it is told apart, shared and searched */
  uid: string;
  name: string; description: string; source: 'project' | 'mine' | 'official'; scripts: number;
  /** the name agents are given it by: its own, or `owner-name` beside another of that name (none: turned off) */
  as?: string;
  /** OpenFilm's own (how a film is made, its media, its canvas): in every agent's hands, and only turned off */
  core?: true;
  /** how people see it (its openfilm.json): a title and a one-line summary, by language */
  shown?: { title: Record<string, string>; summary: Record<string, string>; details?: Record<string, string> };
  /** its openfilm.json's (else its front matter's) */
  version?: string;
  /** a way of working (a kind of job) or a look; its place among its kind; its mark */
  kind?: 'workflow' | 'style'; order?: number; icon?: string;
  /** how it is listed and rated for people: its category, difficulty, ease, audience and cost (src/plugins.mjs profileOf) */
  profile?: Profile;
  /** addresses of its cover picture and preview video, when it has them */
  cover?: string; preview?: string;
  /** its page as a plugin's (openfilm.json `examples`, `showcase`): what to say to use it, its highlights by language, and
   *  the addresses of a recording of it at work and of that recording's first picture */
  examples?: Record<string, PluginExample[]>;
  highlights?: Record<string, Array<{ icon: string; title: string; text: string }>>;
  video?: { src: string; poster?: string };
  /** the address of its app icon (components/AppIcon), when its folder brings one */
  appIcon?: string;
  /** it has a surface (a page of its own), which makes it a plugin (lib/project-plugins): the page's address; listed
   *  for a project, where that project's files are for the page; and whether the person lets it change them */
  surface?: string; files?: string; writes?: true;
  /** one of Discover's not installed yet that has a page of its own (its `surface` once installed): a plugin too */
  page?: true;
  /** the commands it brings (`openfilm <its name> <command>`), which make it a plugin too */
  commands?: string[];
  /** it brings code of its own that runs on this computer (its server.mjs, in the plugin host); `runs`: the person lets it run */
  program?: true; runs?: true;
  /** it brings an element put in the editor's own page (`inApp`); `element`: where its module is, once the person lets it run */
  inApp?: true; element?: string;
  /** OpenFilm trusts it (its index's `trusted`): installed, it runs from the start, as OpenFilm's own do, until the person turns it off */
  trusted?: true;
  /** its surface is a tab of the library instead of a workbench: its name and mark, its own where left out */
  tab?: PluginTab;
  /** the blocks its workbench is laid out in among the page's panels (lib/blocks), as its openfilm.json declares them */
  blocks?: string | readonly (BlockDecl | string)[];
  /** where the page has its workbench (src/plugins.mjs placingOf; lib/work-modes): the one a project opens on, a view of another's, one kept in a box of its own, one Studio in a browser offers too */
  start?: true; view?: string; kept?: true; web?: true; fixedLayout?: true; history?: true; extends?: readonly string[];
  /** it brings a service its server code runs (Settings › Services lists it) */
  service?: true;
  /**
   * it is a connector (openfilm/src/connector-list.mjs): its id at the app's door, where the person signs in to it, and
   * its server; listed with the connectors, not as a workbench
   */
  connector?: string;
  mcpServers?: Record<string, { type: 'http'; url: string }>;
  /** where its source can be read (a repository's address; one from GitHub, that repository's when it names none) */
  repository?: string;
  /** one from GitHub that an account of the Community shared, not its repository's owner: that account (authorOf) */
  by?: string;
  /** what it needs beyond OpenFilm, by language; the computers it runs on (none: every one), and whether this one is not among them */
  needs?: Record<string, string>; platforms?: Array<'macos' | 'windows' | 'linux'>; elsewhere?: true;
  /** the person's own: where it came from (a link, a folder), or made where it is */
  origin?: { from: 'link' | 'folder'; address: string } | { from: 'made' };
  /** one of Discover's: installed to be used (the person's own and a project's are installed already) */
  installed?: boolean;
  /** an installed one of Discover's: a newer version there, or no longer there at all (it still works here) */
  update?: { version: string; commit: string; adds?: { scripts?: number; network?: string[]; page?: true; program?: true; element?: true };
    /** what changed, as its maker says; the OpenFilm it needs, when this one is older (it cannot go in until then) */
    notes?: string; needsOpenFilm?: string }; retired?: true;
  /** retired, and the Community says this listed one takes its place: what moving to it takes (each of these waits for
   *  the person: it brings more, is not signed, needs a newer OpenFilm, is another maker's, or this one was withdrawn),
   *  and whether the person has it already */
  replacedBy?: { uid: string; version: string; installed?: true; adds?: { scripts?: number; network?: string[]; page?: true; program?: true; element?: true };
    unsigned?: true; needsOpenFilm?: string; otherAuthor?: true; revoked?: true };
  /** turned off: offered to no agent until it is turned on again */
  off?: true;
  /** the hosts its page may reach (openfilm.json `permissions.network`), and why; none: it reaches none */
  network?: { domains: string[]; why?: Record<string, string> };
  /** the files of a project its page writes, as patterns (`permissions.files`), and why; none: any the person lets it */
  filesWritten?: { patterns: string[]; why?: Record<string, string> };
  /** It may use paid services (`permissions.spend`). Its reason is shown before the person enables it. */
  spend?: { why?: Record<string, string> };
  /** OpenFilm withdrew it (its index's `revoked`): given to no agent, nothing of it runs; why, and where to read more */
  revoked?: { reason: 'malware' | 'impersonation' | 'rights' | 'broken' | 'policy'; note?: string; advisory?: string };
  /** listed by another community index the person added, not OpenFilm's (its address): not reviewed by OpenFilm */
  from?: string;
  /** a project's own the person has not allowed in it yet: offered to no agent, nothing of it shown or run (src/skills.mjs projectSkillAllowed) */
  waits?: true;
  /** one of OpenFilm's own, off because the plugin it goes with is off (lib/plugins): turned on, its plugin is too */
  plugin?: string;
};
/** an example film's part, as its index names it (`S2-Hook`), from and to in seconds */
export type ExampleSegment = { title: string; from: number; to: number };
export type Example = {
  /** False when the Community has no complete editable project for this version. */
  remixable?: boolean;
  /** Playback only. No project, source files or remix URL. */
  videoOnly?: true;
  id: string; title: string; description: string; poster: string | null; video: string | null; duration: number | null; url: string;
  /** what it is sorted by (lib/film-kinds): its kinds, the main one first, and its styles; `category`, its main kind in the word of 0.6.0 and before */
  category: string | null; categories?: string[]; styles?: string[]; segments: ExampleSegment[]; at?: string;
  /** its publisher in the Community (`openfilm`: OpenFilm's own) */
  owner?: string;
  /** someone shared it from OpenFilm: `owner` is their name in the Community, not a GitHub login */
  shared?: true;
  /** its title and description in every language, as the Community translated them (lib/community-words) */
  words?: import('./community-words').Words;
};
/** The Community's news (studio/server/examples.mjs readNews): its words by language, English always there. */
export type News = {
  id: string; title: Record<string, string>; text: Record<string, string>; image: string | null;
  popup?: 'corner' | 'modal';
  /** an https address, or `openfilm://community/<line>` */
  link: string | null; from: string; until: string | null;
  /** what one takes part in: it leads to its page (lib/activities) */
  activity?: true;
};

export class SourceError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** what Studio said beside its code (`needsOpenFilm`…) */
  readonly detail: Record<string, unknown>;
  constructor(message: string, status: number, code: string | null, detail: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

async function call<T>(path: string, method = 'GET', json?: unknown, timeout?: number): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
    ...(json === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }),
  });
  const body = await res.json().catch((error) => { if (timeout && res.ok) throw error; return {}; });
  if (!res.ok) throw new SourceError(String(body.error ?? `Studio answered ${res.status}`), res.status, typeof body.code === 'string' ? body.code : null, body && typeof body === 'object' ? body : {});
  return body as T;
}

/*
 * What the Community's first page is made of (its films, its shelves, the plugins and skills, how many use each), kept
 * on this computer too: a new start shows the page as it was left, every card in its place, and what changed is put in
 * place as each is read again, rather than the cards coming in one read at a time and moving as the next comes.
 */
const HOME_KEPT = 'openfilm.community.home';
interface HomeKept { examples?: Example[]; featured?: Featured; skills?: SkillEntry[]; catalog?: string; stats?: Record<string, { installs: number }> }
const homeKept: HomeKept = (() => {
  try { return typeof localStorage === 'undefined' ? {} : (JSON.parse(localStorage.getItem(HOME_KEPT) ?? 'null') as HomeKept | null) ?? {}; } catch { return {}; }
})();
let keeping = 0;
function keepHome(part: HomeKept): void {
  Object.assign(homeKept, part);
  if (keeping || typeof window === 'undefined') return;
  keeping = window.setTimeout(() => {
    keeping = 0;
    try { localStorage.setItem(HOME_KEPT, JSON.stringify(homeKept)); } catch { /* full: kept for this run */ }
  }, 1000);
}

/* what the galleries read last: shown at once when one opens, and asked for again behind it */
const seen: { examples: Example[] | null; featured: Featured | null; skills: Map<string, SkillEntry[]>; catalog: string | null; replaced: Record<string, string>; stats: Record<string, { installs: number }> | null } = {
  examples: homeKept.examples ?? null, featured: homeKept.featured ?? null, skills: new Map(homeKept.skills ? [['', homeKept.skills]] : []),
  catalog: homeKept.catalog ?? null, replaced: {}, stats: homeKept.stats ?? null,
};
/*
 * The Community's films and shelves read once for all who ask at the same time (its page, its tabs, the window's
 * menu open together), and that read's answer kept a while after: Studio reads them as it opens, and the Community
 * opened a moment later shows them without asking again. What the Community lists changing (its index era) is read
 * anew at once; a read that failed is not kept.
 */
export const LIST_FRESH_MS = 30_000;
const listReads = new Map<string, { era: number; done: number | null; read: Promise<unknown> }>();
function sharedList<T>(name: string, anew: boolean, read: (current: () => boolean) => Promise<T>, failed: () => T): Promise<T> {
  const era = communityIndexEra(), was = listReads.get(name);
  if (!anew && was && was.era === era && (was.done === null || Date.now() - was.done < LIST_FRESH_MS)) return was.read as Promise<T>;
  const entry: { era: number; done: number | null; read: Promise<unknown> } = { era, done: null, read: Promise.resolve() };
  const reading = read(() => listReads.get(name) === entry && era === communityIndexEra()).then(
    (value) => { entry.done = Date.now(); return value; },
    () => { if (listReads.get(name) === entry) listReads.delete(name); return failed(); },
  );
  entry.read = reading;
  listReads.set(name, entry);
  return reading;
}
/** What was read of the Community's lists is let go (tests). */
export const forgetListReads = (): void => { listReads.clear(); };

const skillReads = new Map<string, number>();
/* the read of each list started last: one overtaken by a later read answers with that one's, never with what was seen before */
const skillReading = new Map<string, Promise<SkillEntry[]>>();
/* those whose last read did not come: what is shown of them is what was seen before, or nothing */
const skillsMissed = new Set<string>();
/** The examples read last, or null. */
export const seenExamples = (): Example[] | null => seen.examples;
/** What took the place of a retired skill, by its uid, as the skills read last say (none: nothing). */
export const replacedWith = (uid: string): string | null => seen.replaced[uid] ?? seen.replaced[uid.toLowerCase()] ?? null;
/** The Community's shelves read last, or null. */
export const seenFeatured = (): Featured | null => seen.featured;
/** How many use each community item, as read last (null: never). */
export const seenStats = (): Record<string, { installs: number }> | null => seen.stats;
/** When Discover's index was last read (ISO time), as the skills read last say; null: never. */
export const seenCatalog = (): string | null => seen.catalog;
/** The skills read last for a project (else for no project: the official ones and the person's own), or null. */
/** What was last seen of the skills is let go: a plugin turned on or off changes which are on. */
export const forgetSeenSkills = (): void => { seen.skills.clear(); };
export const seenSkills = (projectId?: string | null): SkillEntry[] | null => seen.skills.get(projectId ?? '') ?? seen.skills.get('') ?? null;

/** The desktop's add dialog and Studio's gallery share the window. */
export const SKILLS_CHANGED = 'openfilm:skills-changed';

/** Read an open gallery's skills again after an addition; a stale request must not replace the newer list. A read that
 * did not come (a busy computer as it starts) is made again a little later, and later still each time after. */
export function watchSkills(projectId: string | null | undefined, changed: (skills: SkillEntry[]) => void, events: EventTarget = window): () => void {
  let revision = 0, later: ReturnType<typeof setTimeout> | undefined;
  const refresh = (_event?: Event, wait = 2000) => {
    const request = ++revision;
    clearTimeout(later);
    void sourcesApi.skills(projectId).then((skills) => {
      if (request !== revision) return;
      changed(skills);
      if (skillsMissed.has(projectId ?? '')) later = setTimeout(() => refresh(undefined, Math.min(wait * 2, 60_000)), wait);
    });
  };
  events.addEventListener(SKILLS_CHANGED, refresh);
  refresh();
  return () => { ++revision; clearTimeout(later); events.removeEventListener(SKILLS_CHANGED, refresh); };
}

/** An installed one's versions the Community keeps (newest first), and how it updates here. */
export interface SkillVersions {
  /** the version here (null: none) */
  installed: string | null;
  /** whether it updates by itself */
  auto: boolean;
  /** the version gone back to: it stays there, not updating by itself */
  pinned: string | null;
  versions: Array<{ version: string; at: string; notes?: string; minOpenFilm?: string; here: boolean; meets: boolean }>;
}
/** One that updated by itself: to which version, what changed, when; `replaced`: it took the place of this one, retired. */
export interface SelfUpdate { uid: string; version: string; notes?: string; at: string; replaced?: { uid: string; version: string | null } }

export const sourcesApi = {
  browse: (path?: string | null) => call<BrowseListing>(`browse${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  /** opens the folder only when it holds a film: else a SourceError with code 'not-a-project' (or 'not-found') */
  openExisting: (path: string) => call<{ project: { id: string } }>('projects', 'POST', { path, create: false }).then((r) => r.project),
  startFetch: (url: string, videoOnly = false) => call<{ job: FetchJob }>('projects/fetch', 'POST', { url, ...(videoOnly ? { videoOnly } : {}) }).then((r) => r.job),
  fetchJob: (id: string) => call<{ job: FetchJob }>(`projects/fetch/${encodeURIComponent(id)}`).then((r) => r.job),
  cancelFetch: (id: string) => call<object>(`projects/fetch/${encodeURIComponent(id)}`, 'DELETE'),
  news: () => call<{ news: News[] }>('news').then((r) => r.news, () => [] as News[]),
  events: () => call<{ events: import('../../../../src/community-event.mjs').CommunityEvent[] }>('news/events', 'GET', undefined, 12_000),
  eventActive: (id: string) => call<{ active: boolean }>(`news/events/${encodeURIComponent(id)}`, 'GET', undefined, 12_000),
  claimEvent: (id: string) => call<{ claimed: boolean }>(`news/events/${encodeURIComponent(id)}`, 'POST', undefined, 2000),
  /** the films the Community lists, with those read past what its index carries (lib/community-feed); the read just
   *  made shared (sharedList), unless `anew` (one of the person's own deleted here) */
  examples: ({ anew = false }: { anew?: boolean } = {}) => sharedList('examples', anew,
    (current) => call<{ examples: Example[]; more?: { films?: number; head?: number } }>('examples').then((r) => {
      if (!current()) return seen.examples ?? [];
      heardTotals('films', r.more);
      seen.examples = withExtra('films', r.examples);
      keepHome({ examples: r.examples });
      return seen.examples;
    }),
    () => seen.examples ?? []),
  /** the shelves the Community opens on and the makers it puts forward (studio/server/examples.mjs listFeatured), the read just made shared */
  featured: () => sharedList('featured', false,
    (current) => call<{ featured: Featured }>('community/featured').then((r) => {
      if (!current()) return seen.featured ?? { shelves: [], makers: [] };
      keepHome({ featured: r.featured });
      return (seen.featured = r.featured);
    }),
    () => seen.featured ?? { shelves: [], makers: [] }),
  /** an example's folder on this computer, fetched when needed (for an agent to read how it is made) */
  exampleFolder: (id: string) => call<{ folder: string }>(`examples/${encodeURIComponent(id)}/folder`, 'POST').then((r) => r.folder),
  /** an example's canvas, the steps it was made with (null: it has none), fetched with its folder */
  /** what plugins keep of an example beside its pages (a board…): each plugin's file of it, as the file holds it */
  exampleKept: (id: string) => call<{ kept: ExampleKept[] }>(`examples/${encodeURIComponent(id)}/kept`).then((r) => r.kept),
  /** the film an example renders to, to play on its page: its address here, or null when it has none (fetched with its folder) */
  exampleVideo: (id: string) => call<{ path: string | null }>(`examples/${encodeURIComponent(id)}/video`)
    .then((r) => (r.path ? `/api/examples/${encodeURIComponent(id)}/files/${r.path.split('/').map(encodeURIComponent).join('/')}` : null)),
  /** an example's description, the README.md at its top (null: it has none), fetched with its folder; its pictures are its files */
  exampleReadme: (id: string) => call<{ readme: { path: string; text: string } | null }>(`examples/${encodeURIComponent(id)}/readme`).then((r) => r.readme),
  /** its 说明 in `language` when it was written in it too (README.zh-CN.md), else its own; which languages it was written in */
  exampleReadmeIn: (id: string, language: string | null) => call<{ readme: { path: string; text: string; language?: string } | null; languages?: string[] }>(
    `examples/${encodeURIComponent(id)}/readme${language ? `?lang=${encodeURIComponent(language)}` : ''}`,
  ),
  /** where an example's file is fetched from here (a picture its description shows) */
  exampleFileUrl: (id: string, path: string) => `/api/examples/${encodeURIComponent(id)}/files/${path.split('/').map(encodeURIComponent).join('/')}`,
  skills: (projectId?: string | null) => {
    const key = projectId ?? '', revision = (skillReads.get(key) ?? 0) + 1;
    skillReads.set(key, revision);
    const read: Promise<SkillEntry[]> = call<{ skills: SkillEntry[]; catalog?: { read: string } | null; replaced?: Record<string, string> }>(`skills${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`, 'GET', undefined, 10_000)
      .then((r) => {
        seen.replaced = r.replaced ?? {};
        if (r.catalog?.read && Number.isFinite(Date.parse(r.catalog.read)) && (!seen.catalog || Date.parse(r.catalog.read) >= Date.parse(seen.catalog))) seen.catalog = r.catalog.read;
        if (revision !== skillReads.get(key)) return skillReading.get(key) ?? r.skills;
        skillsMissed.delete(key);
        seen.skills.set(key, r.skills);
        if (!key) keepHome({ skills: r.skills, ...(seen.catalog ? { catalog: seen.catalog } : {}) });
        return r.skills;
      }, () => { if (revision === skillReads.get(key)) skillsMissed.add(key); return seenSkills(projectId) ?? []; });
    skillReading.set(key, read);
    return read;
  },
  /** Discover's index read again from GitHub, unless read less than `fresh` ms ago (the skills it names fetched): → when,
   *  or throws when it cannot be read */
  readDiscover: async (fresh = 0): Promise<string> => {
    const r = await call<{ catalog: { read: string; incomplete?: number } }>('skills/catalog', 'POST', { fresh }, 20_000);
    if (!seen.catalog || Date.parse(r.catalog.read) >= Date.parse(seen.catalog)) seen.catalog = r.catalog.read;
    window.dispatchEvent(new Event(SKILLS_CHANGED));
    if (r.catalog.incomplete) throw new SourceError('Some skills could not be refreshed.', 502, 'partial');
    return r.catalog.read;
  },
  /** an installed one's versions and how it updates (502: the Community could not be read) */
  skillVersions: (uid: string): Promise<SkillVersions> => call<SkillVersions>(`skills/${encodeURIComponent(uid)}/versions`),
  /** an earlier version put back: it stays there, not updating by itself (409: it needs a newer OpenFilm) */
  rollbackSkill: async (uid: string, version: string): Promise<void> => {
    await call<object>(`skills/${encodeURIComponent(uid)}/rollback`, 'POST', { version });
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  /** whether it updates by itself (on again: no longer held at a version gone back to) */
  setAutoUpdate: async (uid: string, on: boolean): Promise<void> => { await call<object>(`skills/${encodeURIComponent(uid)}/auto-update`, 'PUT', { on }); },
  /** the plugins and skills that updated by themselves, the newest first */
  selfUpdates: async (): Promise<SelfUpdate[]> => (await call<{ updates: SelfUpdate[] }>('skills/updated')).updates,
  /** a retired one moved to the one that takes its place (installed, the old one to the trash); whoever lists skills reads them again */
  replaceSkill: async (uid: string): Promise<{ uid: string; version: string }> => {
    const done = await call<{ uid: string; version: string }>(`skills/${encodeURIComponent(uid)}/replace`, 'POST');
    window.dispatchEvent(new Event(SKILLS_CHANGED));
    return done;
  },
  /** an installed skill updated to the version Discover has; whoever lists skills reads them again */
  updateSkill: async (uid: string): Promise<void> => {
    await call<object>(`skills/${encodeURIComponent(uid)}/update`, 'POST');
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  setSkillCover: async (uid: string, cover: string | null, projectId?: string | null): Promise<string | null> => {
    const path = `skills/${encodeURIComponent(uid)}/cover${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`;
    const result = await call<{ cover: string | null }>(path, cover === null ? 'DELETE' : 'PUT', cover === null ? undefined : { cover });
    for (const [key, skills] of seen.skills) seen.skills.set(key, skills.map((skill) => skill.uid === uid ? { ...skill, cover: result.cover ?? undefined } : skill));
    return result.cover;
  },
  /** a skill turned on or off for every project; whoever lists skills (the gallery, the desktop's chat) reads them again */
  setSkillOn: async (uid: string, on: boolean): Promise<void> => {
    const said = await call<{ on: boolean; plugin?: string }>(`skills/${encodeURIComponent(uid)}/on`, 'PUT', { on });
    /* its plugin was off and is on with it now: the workbench shows */
    if (said.plugin) refreshPlugins();
    for (const [key, skills] of seen.skills) seen.skills.set(key, skills.map((skill) => {
      if (skill.uid !== uid) return skill;
      const { off: _was, plugin: _plugin, ...rest } = skill;
      return on ? rest : { ...rest, off: true as const };
    }));
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  /** a plugin someone made let change projects' files, or no longer (one a project brings: in that project); whoever lists skills reads them again */
  setPluginWrites: async (uid: string, on: boolean, projectId?: string | null): Promise<void> => {
    await call<{ writes: boolean }>(`skills/${encodeURIComponent(uid)}/writes${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`, 'PUT', { on });
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  /** a plugin with code of its own let run it on this computer, or no longer (kept as `writes` is); whoever lists skills reads them again */
  setPluginRuns: async (uid: string, on: boolean, projectId?: string | null): Promise<void> => {
    await call<{ runs: boolean }>(`skills/${encodeURIComponent(uid)}/runs${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`, 'PUT', { on });
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  /** one of Discover's installed (downloaded, at the version it shows) or uninstalled; whoever lists skills reads them again */
  /** the other community indexes the person added, read after OpenFilm's own (Discover is read again after a change) */
  communitySources: () => call<{ sources: string[] }>('community/sources').then((r) => r.sources),
  setCommunitySources: (sources: string[]) => call<{ sources: string[] }>('community/sources', 'PUT', { sources }).then((r) => r.sources),
  /** how many use each community item, by uid (none when unknown) */
  communityStats: () => call<{ stats: Record<string, { installs: number }> }>('community/stats').then((r) => { seen.stats = r.stats; keepHome({ stats: r.stats }); return r.stats; }, () => seen.stats ?? ({} as Record<string, { installs: number }>)),
  /** one of the person's own read as the community's review will */
  publishCheck: (uid: string) => call<PublishCheck>(`skills/${encodeURIComponent(uid)}/publish`, 'POST', {}),
  /** it read in their repository, compared with theirs here, and its listing made */
  /** a skill's long description, the README.md at the top of its folder (null: it has none), in `language` when it was
   *  written in it too (README.zh-CN.md), else its own; which languages it was written in */
  skillReadmeIn: (uid: string, language: string | null, projectId?: string | null) => {
    const asked = new URLSearchParams({ ...(language ? { lang: language } : {}), ...(projectId ? { project: projectId } : {}) }).toString();
    return call<{ readme: { path: string; text: string; language?: string } | null; languages?: string[] }>(`skills/${encodeURIComponent(uid)}/readme${asked ? `?${asked}` : ''}`);
  },
  /** where a picture or recording a skill's README shows is fetched from here (a path in its folder) */
  skillFileUrl: (uid: string, path: string, projectId?: string | null) =>
    `/api/skills/${encodeURIComponent(uid)}/files/${path.split('/').map(encodeURIComponent).join('/')}${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`,
  /** a skill as a person reviews it before letting it in: its SKILL.md whole and its files */
  skillText: (uid: string, projectId?: string | null) =>
    call<{ text: string; files: Array<{ path: string; size: number }>; more: number }>(`skills/${encodeURIComponent(uid)}/text${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`),
  /** a project's own skill allowed in that project, as its files are now, or no longer (src/skills.mjs allowProjectSkill) */
  allowProjectSkill: async (uid: string, projectId: string, on: boolean): Promise<void> => {
    await call<{ on: boolean }>(`skills/${encodeURIComponent(uid)}/allow?project=${encodeURIComponent(projectId)}`, 'PUT', { on });
    seen.skills.delete(projectId);
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  /** a project's own skill made the person's, there in every project (its folder moved to their skills folder,
   *  src/skills.mjs moveToMine): the uid it has now. One of theirs it would replace refuses it (SourceError, code
   *  `replaces`) unless `replace`; whoever lists skills, for any project, reads them again */
  moveSkillToMine: async (uid: string, projectId: string, replace = false): Promise<string> => {
    const moved = await call<{ uid: string }>(`skills/${encodeURIComponent(uid)}/mine?project=${encodeURIComponent(projectId)}`, 'POST', { replace });
    seen.skills.clear();
    window.dispatchEvent(new Event(SKILLS_CHANGED));
    return moved.uid;
  },
  setSkillInstalled: async (uid: string, installed: boolean): Promise<void> => {
    await call<{ installed: boolean }>(`skills/${encodeURIComponent(uid)}/installed`, 'PUT', { installed });
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  /** one of the person's own skills, or a project's, moved to the trash */
  removeSkill: async (uid: string, projectId?: string | null): Promise<void> => {
    await call<object>(`skills/${encodeURIComponent(uid)}${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`, 'DELETE');
    window.dispatchEvent(new Event(SKILLS_CHANGED));
  },
  /** asked as Studio opens, so a gallery opened later shows its examples and skills at once; the connection to where
   *  their posters and streams come from opened then too (warmCommunityMedia) */
  preload: () => { warmCommunityMedia(); void sourcesApi.examples().then(() => warmCommunityMedia()); void sourcesApi.featured(); void sourcesApi.skills(null); },
  locate: (id: string, path: string) => call<{ project: { id: string } }>(`projects/${encodeURIComponent(id)}/locate`, 'POST', { path }).then((r) => r.project),
};

/**
 * The connections to where the Community's films' posters, previews and streams come from (its CDN), opened now, both
 * ways they are asked (a picture's, hls.js's), so the first poster a card shows does not wait for one: as Studio opens
 * (from the films kept from the last run, then those read) and as the pointer comes to the Community's place. The one
 * pictures use is used too (a film's master playlist, a few hundred bytes: touchOrigin), so it is still there when the
 * Community is opened later. Opened only as the Community opened, its first posters waited 1.1–1.5 s more behind a
 * proxy (2026-12-11).
 */
export function warmCommunityMedia(): void {
  const master = (seen.examples ?? []).map((e) => (e as { playback?: { master?: string } }).playback?.master).find(Boolean);
  touchOrigin(master);
  preconnect(master, { pictures: true });
  preconnect(master);
}

/** Whether what was pasted looks like a repository's address (the server checks it for real). */
export function looksLikeRepoUrl(text: string): boolean {
  return /^(https:\/\/)?(www\.)?(github|gitlab)\.com\/[^/\s]+\/[^/\s]+/i.test(text.trim());
}

/** A size as people read it: "820 KB", "12.4 MB", "1.2 GB". */
export function formatBytes(bytes: number): string {
  // Pick the unit from the rounded value, so 1,048,063 bytes is "1.0 MB" and not "1024 KB"
  const kb = Math.max(0, Math.round((Number.isFinite(bytes) ? bytes || 0 : 0) / 1024));
  if (kb < 1024) return `${kb} KB`;
  const mb = (bytes / 1024 ** 2).toFixed(1);
  if (Number(mb) < 1024) return `${mb} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * How fast a download goes, in bytes a second: what came over the last few seconds (`windowMs`), so a stall shows
 * soon and a burst does not jump it. Null until it has a second to go on.
 */
export function createSpeedMeter(windowMs = 5000): (bytes: number, at: number) => number | null {
  const samples: { at: number; bytes: number }[] = [];
  return (bytes, at) => {
    /* fewer bytes than before: a new download, measured afresh */
    if (samples.length && bytes < samples[samples.length - 1].bytes) samples.length = 0;
    samples.push({ at, bytes });
    while (samples.length > 2 && at - samples[1].at >= windowMs) samples.shift();
    const span = (at - samples[0].at) / 1000;
    return span >= 1 ? Math.max(0, (bytes - samples[0].bytes) / span) : null;
  };
}

/** Seconds a download has left at `speed`; null when that cannot be told (no total, or nothing coming). */
export function secondsLeft(bytes: number, total: number | null, speed: number | null): number | null {
  if (!total || !speed || speed <= 0) return null;
  return Math.max(0, (total - bytes) / speed);
}

/** A length in seconds as m:ss. */
export function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * The breadcrumbs from `root` (the home folder, shown by `rootName`) to `path`: each a name and the folder it opens.
 * Paths with / or \ alike; a path not under `root` is one crumb.
 */
export function pathCrumbs(path: string, root: string, rootName = '~'): { name: string; path: string }[] {
  const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/';
  const trim = (p: string) => (p.length > 1 && (p.endsWith('/') || p.endsWith('\\')) ? p.slice(0, -1) : p);
  const at = trim(path);
  const top = trim(root);
  const inside = at === top || at.startsWith(top === sep ? top : `${top}${sep}`);
  if (!inside) return [{ name: at, path: at }];
  const crumbs = [{ name: rootName, path: top }];
  let walked = top;
  for (const part of at.slice(top.length).split(sep).filter(Boolean)) {
    walked = `${walked}${sep}${part}`;
    crumbs.push({ name: part, path: walked });
  }
  return crumbs;
}

/** The words for a failed fetch, by its code (i18n keys under projects.fetch); null: say the server's own message. */
export function fetchErrorKey(code: string | null | undefined): string | null {
  switch (code) {
    case 'community-network': return 'projects.fetch.error.communityNetwork';
    case 'community-access': return 'projects.fetch.error.communityAccess';
    case 'remix-incomplete': return 'projects.fetch.error.incomplete';
    case 'remix-video': return 'projects.fetch.error.videoOnly';
    case 'disk-full': return 'projects.fetch.error.diskFull';
    case 'url':
    case 'host':
    case 'access':
    case 'network':
    case 'ref':
    case 'no-folder':
    case 'not-a-project':
    case 'too-big':
    case 'timeout':
    case 'git':
      return `projects.fetch.error.${code === 'no-folder' ? 'noFolder' : code === 'not-a-project' ? 'notAProject' : code === 'too-big' ? 'tooBig' : code}`;
    default:
      return null;
  }
}

/** The words for where a fetch is (i18n key under projects.fetch). */
export function fetchPhaseKey(phase: FetchPhase): string {
  return `projects.fetch.phase.${phase}`;
}

/**
 * Wait on a fetch job until it is done or failed, telling each state on the way. `stop` ends the waiting (the job runs
 * on unless cancelled). `get` and `wait` are the API's and a timer, so a test can drive it.
 */
export function followFetch(
  first: FetchJob,
  onJob: (job: FetchJob) => void,
  { get = sourcesApi.fetchJob, every = 400, wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)) }: {
    get?: (id: string) => Promise<FetchJob>;
    every?: number;
    wait?: (ms: number) => Promise<void>;
  } = {},
): { stop: () => void; done: Promise<FetchJob | null> } {
  let stopped = false;
  const done = (async () => {
    let job = first;
    onJob(job);
    let misses = 0;
    while (!stopped && job.state === 'running') {
      await wait(every);
      if (stopped) break;
      try {
        job = await get(job.id);
        misses = 0;
      } catch (e) {
        /* Studio restarting: a few misses are waited out; a job it no longer knows has ended */
        if (++misses < 10 && !(e instanceof SourceError && e.status === 404)) continue;
        job = { ...job, state: 'failed', error: e instanceof Error ? e.message : String(e), code: 'lost' };
      }
      if (!stopped) onJob(job);
    }
    return stopped ? null : job;
  })();
  return { stop: () => { stopped = true; }, done };
}

const COLLAPSE_KEY = 'openfilm.projects.examplesCollapsed';
/** Whether the person folded the examples away (kept in this browser). */
export function examplesCollapsed(storage: Pick<Storage, 'getItem'> | null): boolean {
  try { return storage?.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
}
export function setExamplesCollapsed(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, collapsed: boolean): void {
  try {
    if (collapsed) storage?.setItem(COLLAPSE_KEY, '1');
    else storage?.removeItem(COLLAPSE_KEY);
  } catch { /* not kept */ }
}
