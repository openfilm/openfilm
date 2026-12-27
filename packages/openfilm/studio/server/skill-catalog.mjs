// @ts-check
/**
 * The skills Discover shows: the Community's index, read from OpenFilm's service (community-index.mjs). The index names
 * each skill: one shared from OpenFilm by its account and its files, one listed from a repository by that repository,
 * its folder there and the commit it is pinned to;
 * each skill at that commit is kept here so Discover shows its picture and words without asking again, and works
 * offline with what it last read. Discover is empty until the index has been read once: OpenFilm comes with no copy.
 *
 * Installing one copies it, at the commit Discover shows, among the installed skills (src/skills.mjs officialSkillsDir),
 * with where it came from (`.source.json`): it stays that commit, offline too, until the person updates it. When the
 * index pins a newer commit, it says so (`update`, with what changed and the oldest OpenFilm it works in), and it updates
 * by itself unless the person turned that off for it, went back to an earlier version of it, or the update would take
 * more than it has (`adds`: then it asks) or needs a newer OpenFilm (autoUpdateSkills). The versions it had are kept
 * beside it (skills-previous/), and any version the Community keeps can be put back (rollbackSkill). One the index no longer has
 * stays installed and works, said to be retired (`retired`); one not installed is gone from Discover. One the index
 * withdraws (its `revoked`: malware, impersonation, rights…) stops, wherever a copy of it is (src/skills.mjs revocationOf).
 * One retired that the index says another took the place of (its `replaced`) is moved to that one: by itself when it
 * would update by itself (its author's, nothing more taken, signed, this OpenFilm enough), else when the person says
 * (`replacedBy`, replaceSkill); the old one to the trash, once (a copy put back stays).
 *
 *   ~/.openfilm/skill-catalog/index.json                       what the index said, and when it was read
 *   ~/.openfilm/skill-catalog/<owner>/<name>@<commit>/         a skill at the commit it named
 *   ~/.openfilm/skills-installed/<owner>-<name>/               an installed one, its `.source.json` beside it
 *   ~/.openfilm/skills-previous/<owner>-<name>/<version>-<commit>/   the versions it had before, the newest three
 *
 * OPENFILM_SKILLS_INDEX names another index: an https address, or a file on this computer.
 *
 * Discover waits REFRESH_TIMEOUT_MS for the index and the skills it names; a skill still downloading then goes on behind,
 * on a clock of its own (fetchEntry: while bytes keep coming), and is in Discover once it is whole. Installing one not
 * fetched yet fetches it first, for as long as that takes. Before, a skill that could not be fetched in Discover's
 * 15 s, all of it at once (video-remake, 3.8 MB, on a connection from China of a few hundred KB a second), was begun
 * again from nothing at every reading and refused when installed ("could not be refreshed"), for good: on 2026-12-03 to
 * 12-08 an address asked OpenFilm's service for it three times or more in a day, and for the small ones once at most,
 * 653 times.
 */
import { VERSION } from '../../src/plugin-rules.mjs';
import { assertInstallable } from '../../src/plugin-check.mjs';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setSharedPref, setSharedPrefs, sharedHome, sharedPref } from '../../src/locations.mjs';
import { REVOKED_FILE, SKILL_NAME, SKILL_UID, SOURCE_FILE, TRUSTED_FILE, discoverDir, discoverFolder, hostedRepo, keeps, officialSkillsDir, readSkill, revocationOf, revocations, setSkillOn, skillSource, skillUid, skillsIn, skillsOff, trustedUids } from '../../src/skills.mjs';
import { communityService, fetchCommunityIndex, deletedHere } from './community-index.mjs';
import { approvedByOpenFilm, trustedSigned } from '../../src/trust.mjs';
import { downloadFiles, listFiles } from './fetch-github.mjs';
import { moveToTrash } from './trash.mjs';
import { recycle } from './recycle-bin.mjs';
import { countInstall } from './community-stats.mjs';
import { serviceFetch } from './service-fetch.mjs';
import { PLUGINS, tookPlaceOf } from '../../src/plugins.mjs';

/**
 * OpenFilm's own index, the one Discover reads, from OpenFilm's service (community-index.mjs). This word names it where
 * the other indexes a person adds are named by their addresses.
 */
export const OWN_INDEX = 'openfilm';
/** How long what the index said is fresh enough not to read it again when Discover opens. */
export const FRESH_MS = 10 * 60 * 1000;
/** The largest skill fetched for the catalog. */
const MAX_BYTES = 20 * 1024 * 1024;
export const REFRESH_TIMEOUT_MS = 15_000;
/** A skill's download ends when no byte came for this long, or after FETCH_MAX_MS in all (fetchEntry). */
export const FETCH_IDLE_MS = 30_000;
const FETCH_MAX_MS = 15 * 60_000;

/** @typedef {{ path: string, size: number, sha256: string }} CatalogFile */
/** @typedef {{ name: string, repo: string, path: string, version: string, commit: string, files?: CatalogFile[], from?: string, via?: 'openfilm', owner?: string, by?: string, notes?: string, minOpenFilm?: string, approval?: { signature: string } }} IndexEntry
 *  `notes`: what changed in this version, in its author's words; `minOpenFilm`: the oldest OpenFilm it works in
 *  `from`: the address of the other community index it came from (none: OpenFilm's own). `via`: shared
 *  from OpenFilm, its files OpenFilm's service serves; `owner` its account in the Community, `repo` that account's page,
 *  `commit` the digest of its files (hostedCommit). `by`: one from GitHub shared by an account of the Community other
 *  than its repository's owner, that account (its maker as the Community shows it; its uid stays the repository's) */
/** @typedef {{ uid: string, successor: string, date?: string }} Replaced a skill no longer listed, and the listed one OpenFilm's Community says takes its place */
/** @typedef {{ read: string, entries: IndexEntry[], listed?: IndexEntry[], incomplete?: string[], replaced?: Replaced[] }} Catalog usable entries, the current index, failed downloads, and what took the place of what */

export const catalogDir = discoverDir;

/** This OpenFilm's version: a skill whose `minOpenFilm` is above it is not installed nor updated here. */
export const OPENFILM_VERSION = /** @type {string} */ (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version);
/** A version as a skill gives it: `1.2.0`, maybe with a prerelease or build after it. */
/* a version, as every version is (src/plugin-rules.mjs) */
const SEMVER = VERSION;

/** a against b, as versions: negative when a is older; a prerelease is older than its release, a build is ignored.
 * @param {string} a @param {string} b */
export function compareVersions(a, b) {
  const split = (/** @type {string} */ v) => { const [core = '', pre = ''] = (v.split('+')[0] ?? '').split(/-(.*)/s); return { core: core.split('.').map(Number), pre }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < 3; i += 1) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return (x.core[i] ?? 0) - (y.core[i] ?? 0);
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true });
}

/** Whether this OpenFilm is new enough for what needs `min` (none: any). @param {string | undefined} min */
export const openFilmMeets = (min, version = OPENFILM_VERSION) => !min || compareVersions(version, min) >= 0;
const indexFile = () => join(catalogDir(), 'index.json');

/** The account and repository of a GitHub address. @param {string} repo */
const repoOf = (repo) => {
  const [, owner, name] = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/.exec(repo) ?? [];
  return { owner, repo: name };
};
/** Where a skill of the index is kept in the catalog. */
const catalogFolder = discoverFolder;
const uidOf = (/** @type {IndexEntry} */ e) => skillUid('official', e.name, { from: 'link', address: e.repo });

/** The list of the plugins OpenFilm trusts last taken, signed (src/trust.mjs), beside trusted.json. */
const TRUST_SIGNED_FILE = 'trusted-signed.json';
/** That list as it was kept, still OpenFilm's signature, or null. */
function readTrustSigned() {
  try { return trustedSigned(JSON.parse(readFileSync(join(catalogDir(), TRUST_SIGNED_FILE), 'utf8'))); } catch { return null; }
}

/** A pinned file manifest avoids GitHub's anonymous tree API and detects incomplete downloads. @param {unknown} value @returns {CatalogFile[] | null} */
export function manifestFiles(value) {
  if (!Array.isArray(value) || !value.length || value.length > 512) return null;
  const seen = new Set();
  let total = 0;
  for (const file of value) {
    if (typeof file?.path !== 'string' || file.path.includes('\\') || file.path.split('/').some((/** @type {string} */ p) => !p || p === '.' || p === '..')
      || seen.has(file.path) || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256 ?? '')) return null;
    seen.add(file.path);
    total += file.size;
  }
  /* a skill's SKILL.md, or a plugin's manifest (src/plugin-manifest.mjs) */
  if (!(seen.has('SKILL.md') || seen.has('plugin.json')) || total > MAX_BYTES) return null;
  return value.map(({ path, size, sha256 }) => ({ path, size, sha256 }));
}

const KNOWN_KINDS = new Set(['skill', 'workbench']);
/* a folder of a repository: names joined by slashes, none of them `.` or `..`; or the repository's top */
const REPO_PATH = /^(?:[\w.-]+(?:\/[\w.-]+)*)?$/;
const ACCOUNT = /^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/;

/**
 * A skill shared from OpenFilm stands at the digest of its files, as one from GitHub stands at a commit: the SHA-256 of
 * the JSON of `[path, size, sha256]` for each file in the order of their paths, its first 40 hex digits.
 * @param {CatalogFile[]} files
 */
export function hostedCommit(files) {
  const rows = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f) => [f.path, f.size, f.sha256]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 40);
}

/**
 * The entries of an index that are well formed (as openfilm/community checks them); the rest are left out. A skill
 * shared from OpenFilm (`via: openfilm`: its account, its version and every file) is one too.
 * @param {unknown} index @returns {IndexEntry[]}
 */
export function indexEntries(index) {
  const skills = /** @type {any} */ (index)?.version === 1 && Array.isArray(/** @type {any} */ (index).skills) ? /** @type {any[]} */ (/** @type {any} */ (index).skills) : [];
  /* the kinds this app adds (a workbench is a skill with a page); a kind listed later (a connector…) waits for an app that knows it */
  const known = (/** @type {any} */ e) => (e?.kind === undefined || KNOWN_KINDS.has(e.kind)) && typeof e?.name === 'string' && SKILL_NAME.test(e.name)
    && typeof e.version === 'string' && SEMVER.test(e.version);
  const from = (/** @type {any} */ e) => ({
    ...(typeof e.from === 'string' && SOURCE_ADDRESS.test(e.from) ? { from: e.from } : {}),
    ...(typeof e.notes === 'string' && e.notes.trim() ? { notes: e.notes.trim().slice(0, 500) } : {}),
    ...(typeof e.minOpenFilm === 'string' && /^\d+\.\d+\.\d+$/.test(e.minOpenFilm) ? { minOpenFilm: e.minOpenFilm } : {}),
    /* OpenFilm's signature on this version, for one that runs outside a page's sandbox (src/trust.mjs) */
    ...(typeof e.approval?.signature === 'string' ? { approval: { signature: e.approval.signature } } : {}),
  });
  return skills.flatMap(/** @returns {IndexEntry[]} */ (e) => {
    if (!known(e)) return [];
    if (e.via === 'openfilm') {
      const files = typeof e.owner === 'string' && ACCOUNT.test(e.owner) ? manifestFiles(e.files) : null;
      return files ? [{ name: e.name, repo: hostedRepo(e.owner), path: '', version: e.version, commit: hostedCommit(files), files, via: /** @type {const} */ ('openfilm'), owner: e.owner, ...from(e) }] : [];
    }
    if (typeof e.repo !== 'string' || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(e.repo) || typeof e.path !== 'string' || !REPO_PATH.test(e.path)
      || e.path.split('/').some((/** @type {string} */ p) => p === '.' || p === '..') || typeof e.commit !== 'string' || !/^[0-9a-f]{40}$/.test(e.commit)
      || (e.files !== undefined && !manifestFiles(e.files))) return [];
    return [{ name: e.name, repo: e.repo, path: e.path, version: e.version, commit: e.commit, ...(e.files ? { files: /** @type {CatalogFile[]} */ (manifestFiles(e.files)) } : {}),
      ...(typeof e.by === 'string' && ACCOUNT.test(e.by) ? { by: e.by } : {}), ...from(e) }];
  });
}

/**
 * A skill shared from OpenFilm, its files fetched from OpenFilm's service into `dir`, each the size and SHA-256 its
 * entry says; `onBytes` hears each piece as it comes. @param {IndexEntry} e @param {string} dir
 * @param {{ signal: AbortSignal, get: typeof fetch, onBytes?: (n: number) => void }} options
 */
async function downloadHosted(e, dir, { signal, get, onBytes = () => {} }) {
  const res = await get(`${communityService()}/v1/community/skills/${e.owner}/${e.name}`, { signal, headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`OpenFilm's service answered ${res.status} for ${e.owner}/${e.name}.`);
  const served = /** @type {{ skill?: { files?: Array<{ path: string, sha256: string, url: string }> } }} */ (await res.json()).skill?.files ?? [];
  onBytes(0);
  /** @param {CatalogFile} file */
  const take = async (file) => {
    const at = served.find((f) => f.path === file.path && f.sha256 === file.sha256)?.url;
    if (typeof at !== 'string' || !/^https?:\/\//.test(at)) throw new Error(`${file.path} is not served.`);
    const got = await get(at, { signal });
    if (!got.ok || !got.body) throw new Error(`${file.path}: ${got.status}`);
    /* read as it comes, so a slow file that is still coming is told from one that stopped */
    /** @type {Uint8Array[]} */
    const pieces = [];
    let size = 0;
    for await (const piece of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (got.body))) {
      size += piece.length;
      if (size > file.size) break;
      pieces.push(piece);
      onBytes(piece.length);
    }
    const bytes = Buffer.concat(pieces);
    if (size !== file.size || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`${file.path} is not the file it should be.`);
    const parts = file.path.split('/');
    await mkdir(join(dir, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(dir, ...parts), bytes);
  };
  /* a few at a time: a plugin of many files, one after another, ran past Discover's whole time on a slow connection
     and was left out until it was read again; the first that fails stops the rest from starting, and every one under
     way ends before this does, so nothing is written into the folder after it is let go */
  const queue = [...(e.files ?? [])];
  /** @type {unknown} */
  let failed = null;
  const worker = async () => {
    for (let file = queue.shift(); file && !failed; file = queue.shift()) {
      try { await take(file); } catch (error) { failed ??= error; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(HOSTED_AT_ONCE, queue.length) }, worker));
  if (failed) throw failed;
}
/** how many of a hosted skill's files are downloaded at once */
const HOSTED_AT_ONCE = 4;

/**
 * Other community indexes the person added (as Blender's third-party repositories are): read after OpenFilm's own,
 * each an https address or a file on this computer, at most ten. What they list is shown as not OpenFilm's, not
 * reviewed by it, and always asks before it is installed; it never takes the place of one of OpenFilm's (its uid), and
 * only OpenFilm's own index withdraws anything (`revoked`).
 */
const SOURCE_ADDRESS = /^(https:\/\/\S{4,500}|\/\S{1,500}|[A-Za-z]:[\\/]\S{1,500})$/;
export function communitySources(/** @type {string} */ home = sharedHome()) {
  const kept = sharedPref('communitySources', home);
  return Array.isArray(kept) ? [...new Set(kept.filter((a) => typeof a === 'string' && SOURCE_ADDRESS.test(a)))].slice(0, 10) : [];
}
/** @param {string[]} list @param {string} [home] */
export function setCommunitySources(list, home = sharedHome()) {
  const bad = list.find((a) => typeof a !== 'string' || !SOURCE_ADDRESS.test(a));
  if (bad !== undefined) throw new Error(`Not an index address: ${String(bad)} (an https address, or a file on this computer).`);
  if (list.some((a) => a.replace(/\/+$/, '') === `${communityService()}/v1/community/index`)) throw new Error('OpenFilm\'s own community is always read.');
  setSharedPref('communitySources', [...new Set(list)].slice(0, 10), home);
}
/** Where each listed skill came from, by uid: the other index's address (none: OpenFilm's own). @param {Catalog | null} [catalog] */
export function entrySources(catalog = readCatalog()) {
  return new Map((catalog?.listed ?? catalog?.entries ?? []).flatMap((e) => (e.from ? [[uidOf(e), e.from]] : [])));
}
/** Who shared each one read from GitHub, by uid, when the Community says it was another account than its repository's owner (IndexEntry `by`). */
export function entrySharers(catalog = readCatalog()) {
  return new Map((catalog?.listed ?? catalog?.entries ?? []).flatMap((e) => (e.by && !e.from ? [[uidOf(e), e.by]] : [])));
}

/* one the person deleted from here a moment ago (community-index.mjs forgetEntries): no longer offered, even while
   what was read before still names it */
const stillListed = (/** @type {IndexEntry} */ e) => !deletedHere(entryIdOf(e));

/**
 * The well-formed entries of an index's `replaced`, each old skill once (the first said); the rest are left out.
 * @param {unknown} list @returns {Replaced[]}
 */
export function replacements(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).flatMap((r) => {
    if (!r || typeof r !== 'object' || typeof r.uid !== 'string' || typeof r.successor !== 'string' || !SKILL_UID.test(r.uid) || !SKILL_UID.test(r.successor) || r.uid === r.successor || seen.has(r.uid)) return [];
    seen.add(r.uid);
    return [{ uid: r.uid, successor: r.successor, ...(typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? { date: r.date } : {}) }];
  });
}

/** What the index said when last read, or null when it never was. @returns {Catalog | null} */
export function readCatalog() {
  try {
    const raw = JSON.parse(readFileSync(indexFile(), 'utf8'));
    return typeof raw?.read === 'string' && Number.isFinite(Date.parse(raw.read)) && Array.isArray(raw.entries) ? {
      read: raw.read, entries: indexEntries({ version: 1, skills: raw.entries }).filter(stillListed),
      ...(Array.isArray(raw.listed) ? { listed: indexEntries({ version: 1, skills: raw.listed }).filter(stillListed) } : {}),
      ...(Array.isArray(raw.incomplete) ? { incomplete: raw.incomplete.filter((/** @type {unknown} */ v) => typeof v === 'string') } : {}),
      ...(Array.isArray(raw.replaced) ? { replaced: replacements(raw.replaced) } : {}),
    } : null;
  } catch { return null; }
}

/**
 * Read the index again, and fetch each skill it names at its commit that is not kept yet; those it no longer names are
 * let go. → what it says now, or throws when it cannot be read (what was read before stays).
 * `idleMs`: how long a skill's download may go without a byte (fetchEntry).
 * @param {{ signal?: AbortSignal, timeoutMs?: number, idleMs?: number, hosts?: import('./fetch-github.mjs').GitHubHosts, fetch?: typeof fetch }} [options]
 * @returns {Promise<Catalog>}
 */
export async function refreshCatalog({ signal: caller, timeoutMs = REFRESH_TIMEOUT_MS, idleMs = FETCH_IDLE_MS, hosts, fetch: get = serviceFetch } = {}) {
  const control = new AbortController();
  const abort = () => control.abort(caller?.reason);
  caller?.addEventListener('abort', abort, { once: true });
  if (caller?.aborted) abort();
  const timer = setTimeout(() => control.abort(new Error('Discover timed out.')), timeoutMs);
  try { return await refresh({ signal: control.signal, idleMs, hosts, get }); }
  finally { clearTimeout(timer); caller?.removeEventListener('abort', abort); }
}

/** @param {{ signal: AbortSignal, idleMs: number, hosts?: import('./fetch-github.mjs').GitHubHosts, get: typeof fetch }} options @returns {Promise<Catalog>} */
async function refresh({ signal, idleMs, hosts, get }) {
  const before = readCatalog();
  const from = process.env.OPENFILM_SKILLS_INDEX || OWN_INDEX;
  /** @param {string} at */
  const readIndex = async (at) => {
    /* OpenFilm's own: its service */
    if (at === OWN_INDEX) return (await fetchCommunityIndex(get, { signal })).raw;
    let read;
    if (/^https:\/\//.test(at)) {
      /* asked past any cache between (a file host may keep one for minutes): what the index says now */
      const url = new URL(at);
      url.searchParams.set('read', String(Date.now()));
      const res = await get(url, { signal, headers: { accept: 'application/json' }, cache: 'no-store' });
      if (!res.ok) throw new Error(`The skills index answered ${res.status}.`);
      read = await res.json();
    } else read = JSON.parse(await readFile(at, 'utf8'));
    if (read?.version !== 1 || !Array.isArray(read.skills)) throw new Error('The skills index is not valid.');
    return read;
  };
  const index = await readIndex(from);
  const listed = indexEntries(index);
  if (index.skills.length && !listed.length) throw new Error('The skills index has no valid entries.');
  /* the other indexes the person added, after OpenFilm's own: never in place of one of its uids, nor of an earlier one's;
     one that cannot be read now is left out, the rest go on */
  const taken = new Set(listed.map(uidOf));
  for (const other of communitySources()) {
    try {
      for (const e of indexEntries(await readIndex(other))) {
        if (taken.has(uidOf(e))) continue;
        taken.add(uidOf(e));
        listed.push({ ...e, from: other });
      }
    } catch { /* unreadable now: its skills are not offered until it is */ }
  }
  /** @type {IndexEntry[]} */
  const entries = [];
  /** @type {string[]} */
  const incomplete = [];
  const queue = [...listed];
  const one = async (/** @type {IndexEntry} */ e) => {
    /* Discover waits for it until its own time is up; a download under way goes on behind (fetchEntry) */
    try {
      await fetchEntry(e, { signal, idleMs, hosts, get });
      entries.push(e);
    } catch {
      incomplete.push(uidOf(e));
      const old = before?.entries.find((k) => uidOf(k) === uidOf(e));
      if (old && complete(old, catalogFolder(old))) entries.push(old);
    }
  };
  const worker = async () => { for (let e = queue.shift(); e; e = queue.shift()) await one(e); };
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  entries.sort((a, b) => listed.findIndex((e) => uidOf(e) === uidOf(a)) - listed.findIndex((e) => uidOf(e) === uidOf(b)));
  /* what the index no longer names: the catalog's own copies, never anything installed; what it names now stays (one
     fetched behind since), and so does a download under way, here or in another Studio (one older than any can be
     was left by one that stopped) */
  const kept = new Set([...entries, ...listed].map((e) => catalogFolder(e)));
  for (const owner of safeList(catalogDir())) {
    const dir = join(catalogDir(), owner);
    if (owner === 'index.json' || !existsSync(dir)) continue;
    for (const one of safeList(dir)) {
      if (kept.has(join(dir, one))) continue;
      if (one.includes('.fetching-') && Date.now() - ((await stat(join(dir, one)).catch(() => null))?.mtimeMs ?? 0) < FETCH_MAX_MS + 60_000) continue;
      await rm(join(dir, one), { recursive: true, force: true });
    }
  }
  /* what took the place of what, as OpenFilm's own index says (another index never moves anyone) */
  const replaced = replacements(/** @type {any} */ (index).replaced);
  const catalog = { read: new Date().toISOString(), entries, listed, incomplete, ...(replaced.length ? { replaced } : {}) };
  await mkdir(catalogDir(), { recursive: true });
  /* what OpenFilm withdrew, kept as the index said it, so it holds offline (src/skills.mjs revocationOf) */
  const withdrawn = `${join(catalogDir(), REVOKED_FILE)}.${randomUUID()}.tmp`;
  await writeFile(withdrawn, `${JSON.stringify(revocations(index.revoked), null, 2)}\n`);
  await rename(withdrawn, join(catalogDir(), REVOKED_FILE));
  /* what OpenFilm trusts (src/skills.mjs pluginTrusted: one installed runs from the start), as its index carries it
     signed with OpenFilm's key (src/trust.mjs): a list not signed so is not taken, and one older than the list taken
     before leaves that one as it was, so an old list sent again cannot trust again a plugin OpenFilm no longer trusts */
  const trustKept = readTrustSigned();
  const signed = trustedSigned(/** @type {any} */ (index).trustedSigned, { after: trustKept?.at ?? null });
  const stale = !signed && trustKept && trustedSigned(/** @type {any} */ (index).trustedSigned);
  const trustedList = signed ? trustedUids(signed.trusted) : stale && trustKept ? trustedUids(trustKept.trusted) : [];
  if (signed) {
    const signing = `${join(catalogDir(), TRUST_SIGNED_FILE)}.${randomUUID()}.tmp`;
    await writeFile(signing, `${JSON.stringify(signed, null, 2)}\n`);
    await rename(signing, join(catalogDir(), TRUST_SIGNED_FILE));
  }
  const trusting = `${join(catalogDir(), TRUSTED_FILE)}.${randomUUID()}.tmp`;
  await writeFile(trusting, `${JSON.stringify(trustedList, null, 2)}\n`);
  await rename(trusting, join(catalogDir(), TRUSTED_FILE));
  const temporary = `${indexFile()}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`);
  await rename(temporary, indexFile());
  return catalog;
}

/** @param {IndexEntry} entry @param {string} folder */
function complete(entry, folder) {
  if (!readSkill(folder, 'official') || skillSource(folder)?.commit !== entry.commit) return false;
  return !entry.files || entry.files.every((file) => {
    try { const bytes = readFileSync(join(folder, ...file.path.split('/'))); return bytes.length === file.size && createHash('sha256').update(bytes).digest('hex') === file.sha256; }
    catch { return false; }
  });
}

/** the downloads under way, by the catalog folder each fills: one asked for again is waited for, not begun twice */
/** @type {Map<string, Promise<void>>} */
const fetching = new Map();

/**
 * A skill of the index fetched at its commit into the catalog, unless it is there whole already. The download keeps a
 * clock of its own, not its asker's: it ends when no byte came for FETCH_IDLE_MS, or after FETCH_MAX_MS. An asker that
 * stops waiting (`signal`: Discover's REFRESH_TIMEOUT_MS) leaves it going on behind, and Discover has it once it is
 * whole (noteFetched); an asker whose time was up before it began begins none. → when it is there.
 * @param {IndexEntry} e
 * @param {{ signal?: AbortSignal, idleMs?: number, hosts?: import('./fetch-github.mjs').GitHubHosts, get?: typeof fetch }} [options]
 * @returns {Promise<void>}
 */
export function fetchEntry(e, { signal, idleMs = FETCH_IDLE_MS, hosts, get = serviceFetch } = {}) {
  const folder = catalogFolder(e);
  if (complete(e, folder)) return Promise.resolve();
  let run = fetching.get(folder);
  if (!run) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const clock = downloadClock(idleMs);
    run = download(e, folder, { signal: clock.signal, hosts, get, onBytes: clock.alive })
      .then(() => noteFetched(e).catch(() => { /* Discover says so at its next reading */ }))
      .finally(() => { clock.done(); fetching.delete(folder); });
    fetching.set(folder, run);
    /* why it was left out, in Studio's log */
    run.catch((error) => { console.warn(`skill ${uidOf(e)} ${e.version} not fetched: ${error instanceof Error ? error.message : String(error)}`); });
  }
  return signal ? until(run, signal) : run;
}

/** `p`, or `signal`'s reason once it is aborted first (`p` goes on). @param {Promise<void>} p @param {AbortSignal} signal @returns {Promise<void>} */
function until(p, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** A download's clock: aborted when `alive` was not called for `idleMs`, or after FETCH_MAX_MS in all. @param {number} idleMs */
function downloadClock(idleMs) {
  const control = new AbortController();
  const stalled = () => control.abort(new Error(`No data came for ${idleMs / 1000} s.`));
  const total = setTimeout(() => control.abort(new Error('The download took too long.')), FETCH_MAX_MS);
  let idle = setTimeout(stalled, idleMs);
  total.unref?.(); idle.unref?.();
  return {
    signal: control.signal,
    alive: () => { clearTimeout(idle); idle = setTimeout(stalled, idleMs); idle.unref?.(); },
    done: () => { clearTimeout(total); clearTimeout(idle); },
  };
}

/**
 * Download a skill of the index into a folder of its own beside `folder`, check every file, then put it in place.
 * @param {IndexEntry} e @param {string} folder
 * @param {{ signal: AbortSignal, hosts?: import('./fetch-github.mjs').GitHubHosts, get: typeof fetch, onBytes: (n: number) => void }} options
 */
async function download(e, folder, { signal, hosts, get, onBytes }) {
  const work = `${folder}.fetching-${process.pid}-${randomUUID()}`;
  try {
    if (e.via === 'openfilm') {
      await mkdir(work, { recursive: true });
      await downloadHosted(e, work, { signal, get, onBytes });
      await writeFile(join(work, SOURCE_FILE), `${JSON.stringify({ via: 'openfilm', owner: e.owner, commit: e.commit, version: e.version }, null, 2)}\n`);
    } else {
      const at = repoOf(e.repo);
      const files = e.files ?? await listFiles(at, e.commit, e.path ? e.path.split('/') : [], { signal, hosts });
      if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) throw new Error('The skill is too large.');
      await mkdir(work, { recursive: true });
      await downloadFiles(at, e.commit, e.path ? e.path.split('/') : [], files, { dir: work, signal, hosts, onBytes });
      await writeFile(join(work, SOURCE_FILE), `${JSON.stringify({ repo: e.repo, path: e.path, commit: e.commit, version: e.version }, null, 2)}\n`);
    }
    if (!complete(e, work)) throw new Error('The skill download is incomplete.');
    /* another Studio may have put it in place meanwhile */
    if (complete(e, folder)) return;
    await rm(folder, { recursive: true, force: true });
    await rename(work, folder);
  } catch (error) {
    /* why its clock stopped it, when it did, rather than how the downloader put it */
    if (!complete(e, folder)) throw signal.aborted ? signal.reason : error;
  } finally { await rm(work, { recursive: true, force: true }); }
}

/**
 * A skill fetched after the index was read (behind Discover, or to be installed): Discover has it from now on, in
 * place of the version it showed before, no longer said not fetched. Nothing when the index read last no longer lists
 * that version of it; one at a time, so two fetched together are both said. @param {IndexEntry} e
 */
function noteFetched(e) {
  noting = noting.then(() => noteOne(e), () => noteOne(e));
  return noting;
}
/** @type {Promise<void>} */
let noting = Promise.resolve();
/** @param {IndexEntry} e */
async function noteOne(e) {
  /** @type {any} */
  let raw;
  try { raw = JSON.parse(readFileSync(indexFile(), 'utf8')); } catch { return; }
  if (!Array.isArray(raw?.entries) || !Array.isArray(raw.listed)) return;
  const parse = (/** @type {unknown} */ x) => indexEntries({ version: 1, skills: [x] })[0];
  const uid = uidOf(e);
  const said = raw.listed.find((/** @type {unknown} */ x) => { const k = parse(x); return k && uidOf(k) === uid && k.commit === e.commit; });
  if (!said) return;
  const place = (/** @type {unknown} */ x) => { const k = parse(x); return k ? raw.listed.findIndex((/** @type {unknown} */ l) => { const m = parse(l); return m && uidOf(m) === uidOf(k); }) : -1; };
  raw.entries = [...raw.entries.filter((/** @type {unknown} */ x) => { const k = parse(x); return !k || uidOf(k) !== uid; }), said].sort((a, b) => place(a) - place(b));
  if (Array.isArray(raw.incomplete)) raw.incomplete = raw.incomplete.filter((/** @type {unknown} */ v) => v !== uid);
  const temporary = `${indexFile()}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(raw, null, 2)}\n`);
  await rename(temporary, indexFile());
}

/** the reading under way, which every asker waits for */
/** @type {Promise<Catalog> | null} */
let reading = null;

/**
 * Discover read again, unless it was read less than `fresh` ms ago (then what it said then), one reading at a time
 * however many ask: Studio as it starts, Discover as it opens, an empty conversation's first cards. `again`: what the
 * index says from now on (a work was just deleted), so a reading begun before is waited for, then it is read once more.
 * @param {{ fresh?: number, again?: boolean }} [options] @returns {Promise<Catalog>}
 */
export async function readDiscover({ fresh = 0, again = false } = {}) {
  if (again && reading) await reading.catch(() => {});
  const now = readCatalog();
  if (now && !now.incomplete?.length && Date.now() - Date.parse(now.read) < fresh) return Promise.resolve(now);
  reading ??= refreshCatalog().finally(() => { reading = null; });
  return reading;
}

/** A folder's entries, none when it is not there. @param {string} dir */
function safeList(dir) {
  try { return readdirSync(dir); } catch { return []; }
}

/**
 * Discover's skills: each the index names, as kept at its commit, with its entry. @param {Catalog | null} [catalog]
 * @returns {Array<import('../../src/skills.mjs').Skill & { entry: IndexEntry }>}
 */
export function catalogSkills(catalog = readCatalog()) {
  return (catalog?.entries ?? []).flatMap((entry) => {
    /* one OpenFilm brings itself now is not offered beside it (src/plugins.mjs tookPlaceOf) */
    const skill = tookPlaceOf(uidOf(entry)) ? null : readSkill(catalogFolder(entry), 'official');
    return skill ? [{ ...skill, entry }] : [];
  });
}

/**
 * What a newer version brings that the installed one did not: more scripts, hosts its page may reach, a page, a
 * program, an element in the editor. Said before the update, so more is never taken without asking (none: nothing more).
 * @param {import('../../src/skills.mjs').Skill} now @param {import('../../src/skills.mjs').Skill | null} next
 * @returns {{ scripts?: number, network?: string[], page?: true, program?: true, element?: true } | undefined}
 */
export function updateAdds(now, next) {
  if (!next) return undefined;
  const hosts = (next.network?.domains ?? []).filter((d) => !(now.network?.domains ?? []).includes(d));
  const adds = {
    ...(next.scripts.length > now.scripts.length ? { scripts: next.scripts.length - now.scripts.length } : {}),
    ...(hosts.length ? { network: hosts } : {}),
    ...(next.page && !now.page ? { page: /** @type {const} */ (true) } : {}),
    ...(next.program && !now.program ? { program: /** @type {const} */ (true) } : {}),
    ...(next.element && !now.element ? { element: /** @type {const} */ (true) } : {}),
  };
  return Object.keys(adds).length ? adds : undefined;
}

/**
 * How each installed skill stands against the index, by uid: a newer commit there (`update`, with what it brings
 * more: updateAdds), or none at all (`retired`). Nothing is said before the index was ever read. @param {Catalog | null} [catalog]
 * `notes`: what changed, as its author said; `needsOpenFilm`: the newer OpenFilm it needs, which this one is not.
 * `unsigned`: it runs outside a page's sandbox and OpenFilm did not sign its approval, so it waits for the person.
 * `replacedBy`: retired, and OpenFilm's Community says this listed one takes its place (Replacement).
 * @returns {Map<string, { update?: { version: string, commit: string, adds?: ReturnType<typeof updateAdds>, unsigned?: true, notes?: string, needsOpenFilm?: string }, retired?: true, replacedBy?: Replacement }>}
 */
export function installedStanding(catalog = readCatalog()) {
  const out = new Map();
  if (!catalog) return out;
  const offered = new Map((catalog.listed ?? catalog.entries).map((entry) => [uidOf(entry), entry]));
  const installed = skillsIn(officialSkillsDir(), 'official');
  for (const skill of installed) {
    const source = skillSource(skill.folder);
    if (!source) continue;
    const entry = offered.get(skill.uid);
    if (!entry) {
      const by = replacementOf(skill, catalog, installed);
      out.set(skill.uid, { retired: true, ...(by ? { replacedBy: by } : {}) });
    } else if (entry.commit !== source.commit) {
      const next = readSkill(catalogFolder(entry), 'official');
      const adds = updateAdds(skill, next);
      out.set(skill.uid, { update: { version: entry.version, commit: entry.commit, ...(adds ? { adds } : {}), ...(unsignedOutside(skill.uid, entry, next) ? { unsigned: /** @type {const} */ (true) } : {}), ...(entry.notes ? { notes: entry.notes } : {}),
        ...(openFilmMeets(entry.minOpenFilm) ? {} : { needsOpenFilm: /** @type {string} */ (entry.minOpenFilm) }) } });
    }
  }
  return out;
}

/* a version that runs outside a page's sandbox (a program, an element in the editor, scripts an agent runs) is put in
   by itself only when OpenFilm signed its approval (src/trust.mjs); one not signed waits for the person */
const unsignedOutside = (/** @type {string} */ uid, /** @type {IndexEntry} */ entry, /** @type {import('../../src/skills.mjs').Skill | null} */ next) =>
  Boolean(next && (next.program || next.element || next.scripts.length)) && !approvedByOpenFilm(uid, entry.version, entry.commit, entry.approval);

/**
 * The listed skill OpenFilm's Community says takes a retired one's place, and what moving to it takes: the person's
 * say (`adds`, `unsigned`, `needsOpenFilm`, `otherAuthor`, `revoked`: then it waits for them), or nothing more.
 * `installed`: the person has it already (moving is only the old one going).
 * @typedef {{ uid: string, version: string, installed?: true, adds?: ReturnType<typeof updateAdds>, unsigned?: true, needsOpenFilm?: string, otherAuthor?: true, revoked?: true }} Replacement
 */
/** @param {import('../../src/skills.mjs').Skill} skill @param {Catalog} catalog @param {import('../../src/skills.mjs').Skill[]} installed @returns {Replacement | null} */
function replacementOf(skill, catalog, installed) {
  const said = catalog.replaced?.find((r) => r.uid === skill.uid);
  if (!said) return null;
  /* OpenFilm's own index's, fetched whole here (catalogSkills) */
  const next = catalogSkills(catalog).find((k) => k.uid === said.successor && !k.entry.from);
  if (!next) return null;
  const has = installed.some((k) => k.uid === next.uid);
  const adds = has ? undefined : updateAdds(skill, next);
  return {
    uid: next.uid, version: next.entry.version, ...(has ? { installed: /** @type {const} */ (true) } : {}), ...(adds ? { adds } : {}),
    ...(!has && unsignedOutside(next.uid, next.entry, next) ? { unsigned: /** @type {const} */ (true) } : {}),
    ...(!has && !openFilmMeets(next.entry.minOpenFilm) ? { needsOpenFilm: /** @type {string} */ (next.entry.minOpenFilm) } : {}),
    ...(next.uid.split('/')[0] !== skill.uid.split('/')[0] ? { otherAuthor: /** @type {const} */ (true) } : {}),
    ...(revocationOf(skill) ? { revoked: /** @type {const} */ (true) } : {}),
  };
}

/** An installed skill by uid, or null. @param {string} uid */
const installedOne = (uid) => skillsIn(officialSkillsDir(), 'official').find((k) => k.uid === uid) ?? null;

/**
 * Install a skill Discover shows, at its commit there (or put that commit in place of one installed: an update, the
 * old one to the trash). → the skill installed. Refused with a `code` the page says in the person's language:
 * `not-listed`, `needs-openfilm`, `not-fetched` (its download failed: offline, or no byte came for FETCH_IDLE_MS).
 * @param {string} uid @param {{ get?: typeof fetch, hosts?: import('./fetch-github.mjs').GitHubHosts }} [options]
 */
export async function installSkill(uid, { get = serviceFetch, hosts } = {}) {
  /* the version the index lists now (else the one Discover shows), fetched first when Discover could not fetch it in
     its time: installing waits for as long as bytes keep coming (fetchEntry) */
  const catalog = readCatalog();
  const entry = (catalog?.listed ?? catalog?.entries ?? []).find((e) => uidOf(e) === uid) ?? catalogSkills(catalog).find((k) => k.uid === uid)?.entry;
  if (!entry) throw Object.assign(new Error('Discover has no such skill: read the index again.'), { status: 404, code: 'not-listed' });
  if (!openFilmMeets(entry.minOpenFilm)) throw Object.assign(new Error(`This version needs OpenFilm ${entry.minOpenFilm} or later: update OpenFilm first.`), { status: 409, code: 'needs-openfilm', needsOpenFilm: entry.minOpenFilm });
  try { await fetchEntry(entry, { get, hosts }); }
  catch (error) {
    throw Object.assign(new Error(`This skill could not be downloaded: ${error instanceof Error ? error.message : String(error)}`), { status: 503, code: 'not-fetched' });
  }
  const at = readSkill(catalogFolder(entry), 'official');
  if (!at) throw Object.assign(new Error('Discover has no such skill: read the index again.'), { status: 404, code: 'not-listed' });
  const from = { ...at, entry };
  /* checked by the one standard before it is put in place (src/plugin-check.mjs) */
  assertInstallable(from.folder, uid);
  const dir = officialSkillsDir();
  await mkdir(dir, { recursive: true });
  const there = installedOne(uid);
  const to = there?.folder ?? join(dir, uid.replace('/', '-'));
  const staging = `${to}.installing-${process.pid}`;
  await rm(staging, { recursive: true, force: true });
  await cp(from.folder, staging, { recursive: true });
  await keepPrevious(uid, to);
  await rename(staging, to);
  const made = readSkill(to, 'official');
  if (!made) throw new Error(`${basename(to)} is not a skill.`);
  return made;
}

/** Where the versions a skill had are kept, by uid. @param {string} uid */
const previousDir = (uid) => join(dirname(officialSkillsDir()), 'skills-previous', uid.replace('/', '-'));
/** How many earlier versions of a skill are kept on this computer. */
const PREVIOUS_KEPT = 3;

/**
 * The installed one put aside as an earlier version (`<version>-<commit>`), the newest three kept and older ones to
 * the trash; none installed, nothing. @param {string} uid @param {string} folder
 */
async function keepPrevious(uid, folder) {
  if (!existsSync(folder)) return;
  const source = skillSource(folder);
  if (!source) { await moveToTrash(folder); return; }
  const dir = previousDir(uid);
  await mkdir(dir, { recursive: true });
  const name = `${String(source.version ?? 'unknown').replace(/[^\w.+-]/g, '_')}-${source.commit.slice(0, 12)}`;
  if (existsSync(join(dir, name))) await moveToTrash(join(dir, name));
  await rename(folder, join(dir, name));
  const kept = await Promise.all(safeList(dir).map(async (n) => ({ n, at: (await stat(join(dir, n)).catch(() => null))?.mtimeMs ?? 0 })));
  for (const old of kept.sort((a, b) => b.at - a.at).slice(PREVIOUS_KEPT)) await moveToTrash(join(dir, old.n));
}

/** An earlier version of a skill kept on this computer, by its version: its folder, or null. @param {string} uid @param {string} version */
function previousKept(uid, version) {
  const dir = previousDir(uid);
  for (const n of safeList(dir)) if (skillSource(join(dir, n))?.version === version && readSkill(join(dir, n), 'official')) return join(dir, n);
  return null;
}

/* the Community's id of a skill of OpenFilm's index (cloud community-catalog.ts uidOf): its account's, or its repository owner's */
const entryIdOf = (/** @type {IndexEntry} */ e) => `skill:${e.via === 'openfilm' ? e.owner : (repoOf(e.repo).owner ?? '').toLowerCase()}/${e.name}`;

/**
 * Every version of an installed skill the Community keeps, newest first, with what changed in each; and how it updates
 * here: by itself (`auto`), or held at the version the person went back to (`pinned`). Not asked of another index.
 * @param {string} uid @param {{ get?: typeof fetch }} [options]
 * @returns {Promise<{ installed: string | null, auto: boolean, pinned: string | null, versions: Array<{ version: string, at: string, notes?: string, minOpenFilm?: string, commit?: string, here: boolean, meets: boolean }> }>}
 */
export async function skillVersions(uid, { get = serviceFetch } = {}) {
  const there = installedOne(uid);
  const installed = there ? skillSource(there.folder)?.version ?? null : null;
  const pinned = /** @type {Record<string, string>} */ (sharedPref('skillPinned') ?? {})[uid] ?? null;
  const entry = (readCatalog()?.listed ?? readCatalog()?.entries ?? []).find((e) => uidOf(e) === uid);
  /** @type {Array<{ version: string, at: string, notes?: string, minOpenFilm?: string, commit?: string }>} */
  let versions = [];
  if (entry && !entry.from) {
    const res = await get(`${communityService()}/v1/community/versions?entry=${encodeURIComponent(entryIdOf(entry))}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) });
    if (res.ok) versions = (/** @type {{ versions?: any[] }} */ (await res.json()).versions ?? []).filter((v) => typeof v?.version === 'string' && typeof v?.at === 'string');
  }
  return {
    installed, auto: autoUpdates(uid), pinned,
    versions: versions.map((v) => ({ version: v.version, at: v.at, ...(v.notes ? { notes: v.notes } : {}), ...(v.minOpenFilm ? { minOpenFilm: v.minOpenFilm } : {}), ...(v.commit ? { commit: v.commit } : {}),
      here: Boolean(previousKept(uid, v.version)) || v.version === installed, meets: openFilmMeets(v.minOpenFilm) })),
  };
}

/** Whether a skill updates by itself: unless the person turned that off for it, or went back to an earlier version. @param {string} uid */
export const autoUpdates = (uid) => !(/** @type {Record<string, boolean>} */ (sharedPref('skillAutoUpdateOff') ?? {}))[uid] && !(/** @type {Record<string, string>} */ (sharedPref('skillPinned') ?? {}))[uid];

/** Turn a skill's updating by itself on or off; on again, it is no longer held at a version gone back to. @param {string} uid @param {boolean} on */
export function setAutoUpdate(uid, on) {
  const off = { .../** @type {Record<string, boolean>} */ (sharedPref('skillAutoUpdateOff') ?? {}) };
  const pinned = { .../** @type {Record<string, string>} */ (sharedPref('skillPinned') ?? {}) };
  if (on) { delete off[uid]; delete pinned[uid]; } else off[uid] = true;
  setSharedPrefs({ skillAutoUpdateOff: off, skillPinned: pinned });
}

/**
 * Put an earlier version of an installed skill back: the one kept here, else the Community's (OpenFilm's service for
 * one shared from OpenFilm, its repository at that version's commit for one from GitHub). The one installed is kept
 * as an earlier version; the skill then stays at this one, not updating by itself, until the person turns that on
 * again. → the skill as it is now. @param {string} uid @param {string} version
 * @param {{ get?: typeof fetch, hosts?: import('./fetch-github.mjs').GitHubHosts }} [options]
 */
export async function rollbackSkill(uid, version, { get = serviceFetch, hosts } = {}) {
  if (!SEMVER.test(version)) throw Object.assign(new Error('version: as the skill gives it, 1.2.0'), { status: 400 });
  const there = installedOne(uid);
  if (!there) throw Object.assign(new Error('That skill is not installed.'), { status: 404 });
  const to = there.folder;
  const staging = `${to}.installing-${process.pid}`;
  await rm(staging, { recursive: true, force: true });
  const kept = previousKept(uid, version);
  try {
    if (kept) await cp(kept, staging, { recursive: true });
    else {
      const entry = (readCatalog()?.listed ?? readCatalog()?.entries ?? []).find((e) => uidOf(e) === uid);
      if (!entry || entry.from) throw Object.assign(new Error('Only versions OpenFilm\'s Community keeps can be put back.'), { status: 404 });
      const { versions } = await skillVersions(uid, { get });
      const asked = versions.find((v) => v.version === version);
      if (!asked) throw Object.assign(new Error(`The Community keeps no version ${version} of it.`), { status: 404 });
      if (!asked.meets) throw Object.assign(new Error(`Version ${version} needs OpenFilm ${asked.minOpenFilm} or later.`), { status: 409 });
      await mkdir(staging, { recursive: true });
      if (entry.via === 'openfilm') {
        const res = await get(`${communityService()}/v1/community/skills/${entry.owner}/${entry.name}?version=${encodeURIComponent(version)}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw Object.assign(new Error(`OpenFilm's service has no version ${version} of it (${res.status}).`), { status: 404 });
        const served = /** @type {{ skill?: { files?: Array<{ path: string, bytes: number, sha256: string, url: string }> } }} */ (await res.json()).skill?.files ?? [];
        const files = served.map((f) => ({ path: f.path, size: f.bytes, sha256: f.sha256 }));
        if (!manifestFiles(files)) throw new Error('OpenFilm\'s service named files no skill holds.');
        for (const file of served) {
          const got = await get(file.url, { signal: AbortSignal.timeout(60_000) });
          const bytes = Buffer.from(await got.arrayBuffer());
          if (!got.ok || bytes.length !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`${file.path} is not the file it should be.`);
          const parts = file.path.split('/');
          await mkdir(join(staging, ...parts.slice(0, -1)), { recursive: true });
          await writeFile(join(staging, ...parts), bytes);
        }
        await writeFile(join(staging, SOURCE_FILE), `${JSON.stringify({ via: 'openfilm', owner: entry.owner, commit: hostedCommit(files), version }, null, 2)}\n`);
      } else {
        if (!asked.commit) throw Object.assign(new Error(`The Community does not say which commit version ${version} was.`), { status: 404 });
        const at = repoOf(entry.repo);
        const parts = entry.path ? entry.path.split('/') : [];
        const files = await listFiles(at, asked.commit, parts, { signal: AbortSignal.timeout(60_000), hosts });
        if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) throw new Error('The skill is too large.');
        await downloadFiles(at, asked.commit, parts, files, { dir: staging, signal: AbortSignal.timeout(120_000), hosts });
        await writeFile(join(staging, SOURCE_FILE), `${JSON.stringify({ repo: entry.repo, path: entry.path, commit: asked.commit, version }, null, 2)}\n`);
      }
    }
    if (!readSkill(staging, 'official')) throw new Error(`Version ${version} is not a skill.`);
    await keepPrevious(uid, to);
    await rename(staging, to);
  } finally { await rm(staging, { recursive: true, force: true }); }
  if (kept) await rm(kept, { recursive: true, force: true });
  setSharedPrefs({ skillPinned: { .../** @type {Record<string, string>} */ (sharedPref('skillPinned') ?? {}), [uid]: version } });
  const made = readSkill(to, 'official');
  if (!made) throw new Error(`${basename(to)} is not a skill.`);
  return made;
}

/**
 * Each installed skill of OpenFilm's index with a newer version, put in place by itself: unless the person turned that
 * off for it or went back to an earlier version, the update takes more than it has (it asks: `adds`), or needs a
 * newer OpenFilm. Another index's are never updated by themselves (OpenFilm did not review them). What was updated is
 * kept for the person to see (`skillUpdatedByItself`, the newest twenty). → what was updated.
 * @param {Catalog | null} [catalog]
 */
export async function autoUpdateSkills(catalog = readCatalog(), { counted = countInstall } = {}) {
  /** @type {Array<{ uid: string, version: string, notes?: string, at: string, replaced?: { uid: string, version: string | null } }>} */
  const done = [];
  const others = entrySources(catalog);
  for (const [uid, standing] of installedStanding(catalog)) {
    const next = standing.update;
    if (!next || next.adds || next.unsigned || next.needsOpenFilm || others.has(uid) || !autoUpdates(uid)) continue;
    try {
      const made = await installSkill(uid);
      done.push({ uid, version: made.version ?? next.version, ...(next.notes ? { notes: next.notes } : {}), at: new Date().toISOString() });
    } catch { /* tried again the next time the index is read */ }
  }
  /* one retired that another takes the place of: moved to it as it would update, once (a copy put back stays) */
  const moved = /** @type {Record<string, string>} */ (sharedPref('skillsReplaced') ?? {});
  for (const [uid, standing] of installedStanding(catalog)) {
    const to = standing.replacedBy;
    if (!to || moved[uid] || to.otherAuthor || to.revoked || !autoUpdates(uid)) continue;
    if (!to.installed && (to.adds || to.unsigned || to.needsOpenFilm)) continue;
    try {
      const made = await replaceSkill(uid, { catalog, counted });
      done.push({ uid: made.uid, version: made.version, at: new Date().toISOString(), replaced: made.replaced });
    } catch { /* tried again the next time the index is read */ }
  }
  done.push(...await installMoved(catalog, { counted }));
  if (done.length) setSharedPref('skillUpdatedByItself', [...done, .../** @type {any[]} */ (sharedPref('skillUpdatedByItself') ?? [])].slice(0, 20));
  return done;
}

/**
 * A plugin OpenFilm shipped with the app and moved to its Community since (a connector, internal/plugin-spec.md §16),
 * which the person had on: installed from OpenFilm's entry of its name there (`openfilm/<id>`), so an update takes
 * nothing from them. Its id at the connectors' door is the same (src/connector-list.mjs connectorId), so its sign-in
 * stays. Once: the person's word for the shipped one is let go after, so one they remove later is not put back.
 * @param {Catalog | null} catalog @param {{ counted?: (uid: string) => void }} [options]
 */
async function installMoved(catalog, { counted = countInstall } = {}) {
  const chosen = /** @type {Record<string, unknown>} */ (sharedPref('plugins') ?? {});
  const shipped = new Set(PLUGINS.map((p) => p.id));
  const offered = new Set((catalog?.entries ?? []).map(uidOf));
  /** @type {Array<{ uid: string, version: string, at: string }>} */
  const done = [];
  const settled = /** @type {string[]} */ ([]);
  for (const [id, on] of Object.entries(chosen)) {
    if (shipped.has(id) || !SKILL_NAME.test(id)) continue;
    const uid = `openfilm/${id}`;
    if (on !== true) continue;
    if (installedOne(uid)) { settled.push(id); continue; }
    if (!offered.has(uid)) continue;
    try {
      const made = await installSkill(uid);
      counted(uid);
      done.push({ uid, version: made.version ?? '', at: new Date().toISOString() });
      settled.push(id);
    } catch { /* tried again the next time the index is read */ }
  }
  if (settled.length) {
    const now = { .../** @type {Record<string, unknown>} */ (sharedPref('plugins') ?? {}) };
    for (const id of settled) delete now[id];
    setSharedPref('plugins', now);
  }
  return done;
}

/**
 * Move from a retired skill to the one OpenFilm's Community says takes its place (installedStanding `replacedBy`): that
 * one installed (counted once: `counted`), on or off as the old one was, and the old one, with the versions kept
 * before it, to the trash; said done for the old one, so it is never moved again (a copy put back stays).
 * → the skill now, and the one it replaced. @param {string} uid the old one's
 * @param {{ catalog?: Catalog | null, counted?: (uid: string) => void }} [options]
 */
export async function replaceSkill(uid, { catalog = readCatalog(), counted = countInstall } = {}) {
  const to = installedStanding(catalog).get(uid)?.replacedBy;
  if (!to) throw Object.assign(new Error('Nothing in Discover takes the place of that skill.'), { status: 404 });
  const old = installedOne(uid);
  if (!old) throw Object.assign(new Error('That skill is not installed.'), { status: 404 });
  const version = skillSource(old.folder)?.version ?? old.version ?? null;
  if (!to.installed) {
    await installSkill(to.uid);
    if (!entrySources(catalog).has(to.uid)) counted(to.uid);
  }
  /* turned off, the one in its place is off too */
  if (keeps(new Set(skillsOff()), old)) setSkillOn(to.uid, false);
  await recycle(old.folder, 'skill');
  if (existsSync(previousDir(uid))) await moveToTrash(previousDir(uid));
  setSharedPref('skillsReplaced', { .../** @type {Record<string, string>} */ (sharedPref('skillsReplaced') ?? {}), [uid]: to.uid });
  const made = installedOne(to.uid);
  return { uid: to.uid, version: (made && skillSource(made.folder)?.version) ?? made?.version ?? to.version, replaced: { uid, version } };
}

/** What each skill the person had was moved to (replaceSkill), by the old one's uid. @returns {Record<string, string>} */
export const skillsReplaced = () => ({ .../** @type {Record<string, string>} */ (sharedPref('skillsReplaced') ?? {}) });

/** Uninstall a skill: its folder to the recycle bin. → whether it was installed. @param {string} uid */
export async function uninstallSkill(uid) {
  const there = installedOne(uid);
  if (!there) return false;
  await recycle(there.folder, 'skill');
  return true;
}
