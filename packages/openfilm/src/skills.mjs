// @ts-check
/**
 * Skills: ways of making a kind of film that an agent takes up when asked. A skill is a folder in the Agent Skills
 * format (agentskills.io): a `SKILL.md` whose front matter names it and says what it is for (`name`, `description`),
 * its body the way to work, and any files it brings (scripts, templates, libraries). A skill never changes OpenFilm
 * itself: what it makes is pages and media in the project, like anything else an agent writes.
 *
 * Each is told apart by its uid, whose it is and its name (`openfilm/keynote`, `river/keynote`, SKILL_UID), so two of a
 * name are both had; every agent is told each by its uid (skillCatalogue), and `openfilm skill` reads one by it, or by
 * its name alone while only one has that name.
 * Three places hold them, the first a uid is found in winning:
 *   project    `<project>/skills/<name>/`, kept with the project, so a film carries the ways it was made
 *   mine       `Skills/` beside the projects library (~/Movies/OpenFilm/Skills on macOS, OpenFilm\Skills in the
 *              Videos folder elsewhere; OPENFILM_SKILLS to name another): the person's own, and those they added. In sight beside
 *              their Projects and Exports, backed up with them, and never in Studio's own folder, which a reset clears.
 *              Skills kept in Studio's home before (~/.openfilm/skills) are moved there (migrateMySkills).
 *   official   `skills-installed/` in the shared home (~/.openfilm): those installed from the openfilm/community index
 *              (studio/server/skill-catalog.mjs), each the commit it was installed at, with where it came from in its
 *              `.source.json`. Every OpenFilm on this computer has the same ones.
 *
 * OpenFilm's own (coreSkills: its plugins', each in its plugin's folder: the film library's `film`, the media
 * library's `media`) are never installed or removed. None is given to every agent: as a package names the packages it depends on, a plugin (src/plugins.mjs) and
 * a skill name the skills they build on (`requires`: `film`, how a film is written; `media`), and an agent is given
 * those the plugins on bring and require, each once, a skill after those it builds on (ownSkills); with no plugin on,
 * none: it is an agent in a folder with the person. Every agent is told the skills it is given in one catalogue, the
 * same for all (catalogueLines: by full name, what each builds on and is for, every one in full however many there
 * are), in its conversation in the desktop app and after the system prompt where `openfilm` alone prints it
 * (promptSkills). A plugin, a skill or a connector that is off, and a skill not installed, no agent sees: in no list,
 * note or message, and no command reads it.
 *
 * Nothing here deletes a skill outright: one replaced or removed goes to the system's trash.
 *
 * `openfilm skills` lists them by uid and `openfilm skill <owner/name>…` prints those given, as `openfilm` prints the system prompt: that is how any agent reads a skill. The desktop
 * app's chat offers the same list (apps/desktop).
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cp, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { moveToTrash } from '../studio/server/trash.mjs';
import { recycle } from '../studio/server/recycle-bin.mjs';
import { pictureType } from '../studio/server/cover.mjs';
import { parseRepoUrl } from '../studio/server/fetch-repo.mjs';
import { libraryDefault, setSharedPref, sharedHome, sharedPref } from './locations.mjs';
import { examplesOf, extendsOf, hooksOf, opensOf, placingOf, PLUGINS, programIn, pluginSkillDir, pluginStates, profileOf, showcaseOf, skillNames, tabOf } from './plugins.mjs';
import { readBlocks } from './plugin-blocks.mjs';
import { NAME, UID, VERSION, nameFrom } from './plugin-rules.mjs';
import { assertInstallable } from './plugin-check.mjs';
import { parseSkillFile } from './skill-file.mjs';
import { actionsOf } from './actions.mjs';
import { forWhere } from './system-prompt.mjs';
import { isPluginFolder, readManifest, readMcpServers } from './plugin-manifest.mjs';
import { serviceOf } from './service-manifest.mjs';
import { localOf } from './local-connector.mjs';
import { signInOf, userConfigOf } from './user-config.mjs';

/** `text` without the runs at its ends of the characters `edge` takes, one pass each way (an end-anchored regex such as `-+$` scans every run again: quadratic on a long one) */
const trimEnds = (/** @type {string} */ text, /** @type {(c: string) => boolean} */ edge) => {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
};

const mkdirSyncSafe = (/** @type {string} */ dir) => mkdirSync(dir, { recursive: true });
/** a folder moved to another place: renamed, else (another disk) copied and then removed */
function renameSyncSafe(/** @type {string} */ from, /** @type {string} */ to) {
  try { renameSync(from, to); } catch (e) {
    if (/** @type {any} */ (e)?.code !== 'EXDEV') throw e;
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}

export const SKILL_FILE = 'SKILL.md';
/**
 * A skill's surface: a web page at its folder's root. A skill that has one is a plugin of someone's own making: what
 * it teaches an agent, and a workbench of its own in Studio where the person sees and adjusts the same thing (the
 * Community window lists it among the workbenches, and its switch is the skill's). Studio shows the page beside the library and the
 * chat, on an origin of the plugins' own (studio/server/plugin-pages.mjs): it reads the project's files, writes them
 * once the person lets it (pluginWrites), and reaches nothing of the editor.
 */
export const SKILL_PAGE = 'index.html';

/** A command's name, as a package.json names it. */
export const COMMAND_NAME = NAME;

/**
 * The commands a skill or a plugin brings: its package.json's `bin`, npm's own field, each a file in its folder. `openfilm <plugin>
 * <command>` runs one (src/plugin-commands.mjs), for an agent and for other plugins alike; a `bin` that is one file is
 * one command named after the plugin, run as `openfilm <plugin>`. A name that is none, or a file that is not there, is
 * left out. None: undefined.
 * @param {string} folder @param {string} name the plugin's
 * @returns {Record<string, string> | undefined} command → its file, in the folder
 */
export function commandsIn(folder, name) {
  let bin;
  try { bin = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))?.bin; } catch { return undefined; }
  const entries = typeof bin === 'string' ? [[name, bin]] : bin && typeof bin === 'object' && !Array.isArray(bin) ? Object.entries(bin) : [];
  /** @type {Record<string, string>} */
  const out = {};
  for (const [command, file] of entries) {
    const at = fileIn(folder, typeof file === 'string' ? file.replace(/^\.\//, '') : file);
    if (COMMAND_NAME.test(command) && at) out[command] = at;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Whether a skill is a plugin. A skill is what an agent is taught, with any scripts and commands it runs: it shows
 * nowhere but in the conversation. A plugin is a package that also shows outside it: a surface the person works in
 * (its page, its element in the app), or code of its own running on this computer (its server.mjs, in the plugin host).
 * Commands alone leave a skill a skill.
 * @param {{ page?: string, program?: string, element?: string }} skill
 */
export const isPlugin = (skill) => Boolean(skill.page || skill.program || skill.element);

/**
 * The element a plugin brings: its package.json's `browser`, npm's own field for what a browser loads, a JavaScript
 * module in its folder whose default export is a custom element (a class that extends HTMLElement). Studio loads it
 * into its own page and puts the element where the plugin's workbench is: in the app itself, not in a frame, so it
 * can do all that OpenFilm's own workbenches do, which are loaded the same way. For that it runs only once the
 * person lets this plugin run (pluginRuns). A file that is not there: undefined.
 * @param {string} folder @returns {string | undefined} the module, in the folder
 */
export function elementIn(folder) {
  try {
    const browser = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))?.browser;
    return typeof browser === 'string' ? fileIn(folder, browser.replace(/^\.\//, '')) ?? undefined : undefined;
  } catch { return undefined; }
}


/**
 * What the person's leave to change projects is kept by, for a plugin someone made: its uid; one a project brings is
 * let in that project alone (every project's `project/<name>` is another plugin).
 * @param {{ uid: string, source: string }} plugin @param {{ id: string } | null} [project]
 */
export const writesKey = (plugin, project) => (plugin.source === 'project' ? (project ? `${plugin.uid}@${project.id}` : null) : plugin.uid);

/**
 * Whether the person lets this plugin change the project's files (the shared prefs.json, `pluginWrites`): off until
 * they say.
 * @param {{ uid: string, source: string }} plugin @param {{ id: string } | null} [project] @param {string} [home]
 */
export function pluginWrites(plugin, project, home) {
  const key = writesKey(plugin, project), kept = sharedPref('pluginWrites', home);
  return key != null && Array.isArray(kept) && kept.includes(key);
}

/**
 * The person lets a plugin change projects, or no longer. Throws for a project's own plugin named without its project.
 * @param {{ uid: string, source: string }} plugin @param {{ id: string } | null} project @param {boolean} on @param {string} [home]
 */
export function setPluginWrites(plugin, project, on, home) {
  const key = writesKey(plugin, project);
  if (key == null) throw new Error('A plugin a project brings is allowed in that project: name the project.');
  const kept = sharedPref('pluginWrites', home);
  const keys = new Set(Array.isArray(kept) ? kept.filter((k) => typeof k === 'string') : []);
  if (on) keys.add(key); else keys.delete(key);
  setSharedPref('pluginWrites', [...keys].sort(), home);
}

/**
 * Whether the person lets this plugin run its code (programIn: its server.mjs, in the plugin host) on this computer (the shared prefs.json,
 * `pluginRuns`, kept as pluginWrites is): off until they say. One OpenFilm trusts (pluginTrusted) runs from the start,
 * as OpenFilm's own do: on until they turn it off (`pluginRunsOff`).
 * @param {{ uid: string, source: string }} plugin @param {{ id: string } | null} [project] @param {string} [home]
 */
export function pluginRuns(plugin, project, home) {
  const key = writesKey(plugin, project);
  if (key == null) return false;
  if (pluginTrusted(plugin)) { const off = sharedPref('pluginRunsOff', home); return !(Array.isArray(off) && off.includes(key)); }
  const kept = sharedPref('pluginRuns', home);
  return Array.isArray(kept) && kept.includes(key);
}

/**
 * The person lets a plugin run its code, or no longer. Throws for a project's own plugin named without its project.
 * @param {{ uid: string, source: string }} plugin @param {{ id: string } | null} project @param {boolean} on @param {string} [home]
 */
export function setPluginRuns(plugin, project, on, home) {
  const key = writesKey(plugin, project);
  if (key == null) throw new Error('A plugin a project brings is allowed in that project: name the project.');
  /* one OpenFilm trusts is kept by its being turned off (`pluginRunsOff`), any other by its being let (`pluginRuns`) */
  const trusted = pluginTrusted(plugin);
  const pref = trusted ? 'pluginRunsOff' : 'pluginRuns';
  const kept = sharedPref(pref, home);
  const keys = new Set(Array.isArray(kept) ? kept.filter((k) => typeof k === 'string') : []);
  if (on !== trusted) keys.add(key); else keys.delete(key);
  setSharedPref(pref, [...keys].sort(), home);
}
/** The project's own skills, beside film.html. */
export const PROJECT_SKILLS = 'skills';
/** The places skills are looked for, the first winning a name. */
export const SKILL_SOURCES = /** @type {const} */ (['mine', 'project', 'official']);
/** @typedef {typeof SKILL_SOURCES[number]} SkillSource */

/**
 * The skills installed from the openfilm/community index, each in a folder of its own (studio/server/skill-catalog.mjs).
 * OPENFILM_OFFICIAL_SKILLS names another folder of them.
 */
export const officialSkillsDir = () => process.env.OPENFILM_OFFICIAL_SKILLS || join(sharedHome(), 'skills-installed');
/** Where an installed skill came from, kept beside its files: its repository, its folder there, the commit and version. */
export const SOURCE_FILE = '.source.json';
/**
 * A skill shared from OpenFilm (`via: openfilm`) has no repository: it is named by its account in the Community, whose
 * page this is, and stands at the digest of its files (hostedCommit) as one from GitHub stands at a commit.
 * @param {string} owner
 */
export const hostedRepo = (owner) => `https://openfilm.dev/@${owner}`;
const HOSTED_REPO = /^https:\/\/openfilm\.dev\/@([a-z0-9][a-z0-9_-]{1,38}[a-z0-9])$/;
/**
 * Where an installed skill (or one in the catalog) came from, or null. @param {string} folder
 * @returns {{ repo: string, path: string, commit: string, version: string | null, via?: 'openfilm', owner?: string } | null}
 */
export function skillSource(folder) {
  try {
    const raw = JSON.parse(readFileSync(join(folder, SOURCE_FILE), 'utf8'));
    /* shared from OpenFilm: its account's, at the digest of its files */
    if (raw?.via === 'openfilm') {
      const repo = typeof raw.owner === 'string' ? hostedRepo(raw.owner) : '';
      if (!HOSTED_REPO.test(repo) || typeof raw.commit !== 'string' || !/^[0-9a-f]{40}$/.test(raw.commit)) return null;
      return { repo, path: '', commit: raw.commit, version: typeof raw.version === 'string' ? raw.version : null, via: 'openfilm', owner: raw.owner };
    }
    if (typeof raw?.repo !== 'string' || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(raw.repo)) return null;
    if (typeof raw.commit !== 'string' || !/^[0-9a-f]{40}$/.test(raw.commit) || typeof raw.path !== 'string') return null;
    return { repo: raw.repo, path: raw.path, commit: raw.commit, version: typeof raw.version === 'string' ? raw.version : null };
  } catch { return null; }
}
/** Where Discover keeps the skills the openfilm/community index names, each at its commit (studio/server/skill-catalog.mjs). */
export const discoverDir = () => join(sharedHome(), 'skill-catalog');
/** Where Discover keeps one skill of the index. @param {{ name: string, repo: string, commit: string }} entry */
export const discoverFolder = (entry) => join(discoverDir(), (/github\.com\/([\w.-]+)\//.exec(`${entry.repo}/`)?.[1] ?? HOSTED_REPO.exec(entry.repo)?.[1] ?? 'unknown').toLowerCase(), `${entry.name}@${entry.commit}`);
/**
 * Discover's skills as last read, installed or not: a person may try one in a conversation before installing it.
 * @returns {Skill[]}
 */
export function discoverSkills() {
  let entries = [];
  try { entries = JSON.parse(readFileSync(join(discoverDir(), 'index.json'), 'utf8'))?.entries ?? []; } catch { return []; }
  return (Array.isArray(entries) ? entries : []).flatMap((/** @type {any} */ e) => {
    if (typeof e?.name !== 'string' || !SKILL_NAME.test(e.name) || typeof e.commit !== 'string' || !/^[0-9a-f]{40}$/.test(e.commit) || typeof e.repo !== 'string') return [];
    const skill = readSkill(discoverFolder(e), 'official');
    return skill ? [skill] : [];
  });
}
/**
 * The person's own skills: OPENFILM_SKILLS, else `Skills/` beside the default projects library (OPENFILM_LIBRARY, else
 * ~/Movies/OpenFilm/Projects on macOS, OpenFilm/Projects in the Videos folder elsewhere: locations.mjs libraryDefault). They stay
 * there when new projects are set to go elsewhere.
 */
export const mySkillsDir = () => process.env.OPENFILM_SKILLS || join(dirname(libraryDefault()), 'Skills');
/** Where the person's own skills were kept before: `skills/` in Studio's home. */
export const oldSkillsDir = () => join(process.env.OPENFILM_HOME || join(homedir(), '.openfilm'), 'skills');

/** A note left where the skills were, saying where they went. */
const MOVED_NOTE = 'README.txt';

/**
 * Move the person's own skills from where they were kept before (Studio's home) to their place beside the projects.
 * Each skill whose name is free there goes; one whose name is taken stays, and the note left says so. Run whenever the
 * skills are listed; it does nothing once they have moved. → the names moved.
 * @param {{ from?: string, to?: string }} [where]
 */
export function migrateMySkills({ from = oldSkillsDir(), to = mySkillsDir() } = {}) {
  if (resolve(from) === resolve(to) || !existsSync(from)) return [];
  const waiting = skillsIn(from, 'mine');
  if (!waiting.length) return [];
  /** @type {string[]} */
  const moved = [];
  /** @type {string[]} */
  const kept = [];
  try { mkdirSyncSafe(to); } catch { return []; }
  for (const skill of waiting) {
    const target = join(to, basename(skill.folder));
    if (existsSync(target)) { kept.push(basename(skill.folder)); continue; }
    try { renameSyncSafe(skill.folder, target); moved.push(skill.name); } catch { kept.push(basename(skill.folder)); }
  }
  try {
    writeFileSync(join(from, MOVED_NOTE), `Your OpenFilm skills are kept in ${to} now.
${kept.length ? `These stayed here, as a skill of the same name is there: ${kept.join(', ')}.
` : ''}`);
  } catch { /* the note is only a courtesy */ }
  return moved;
}

/** a skill's name, as the format allows it: lowercase letters, digits and dashes */
export const SKILL_NAME = NAME;

/**
 * A skill's uid: whose it is and its name, `owner/name`, the one way OpenFilm tells skills apart (two of the same name
 * can be had side by side), and how one is shared and searched. The owner is read from where the skill came from,
 * never from what it says of itself, so none can pass for another's: `openfilm` for OpenFilm's (released with it), the
 * GitHub account one of the person's was added from (`gitlab-<group>` on GitLab), `local` for one made here or added
 * from a folder, `project` for a project's own.
 */
export const SKILL_UID = UID;

/**
 * Namespaces that are never a GitHub account's: `openfilm` (OpenFilm's own, github.com/openfilm), `local` (the
 * person's own, made or added from a folder here) and `project` (a project's). An account of one of those names is
 * `github-<name>`, so it is never taken for them.
 */
export const RESERVED_NAMESPACES = Object.freeze(['local', 'project']);
const accountSpace = (/** @type {string} */ account) => (RESERVED_NAMESPACES.includes(account) ? `github-${account}` : account);

/** A name as a uid holds it: lowercase letters, digits and dashes. @param {string} name */
const uidPart = (name) => nameFrom(name) || 'skill';
/** A maker's account as a uid holds it: as uidPart, keeping the underscores of a name in the Community (a GitHub account has none). @param {string} name */
const ownerPart = (name) => trimEnds(trimEnds(name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-'), (c) => c === '-' || c === '_').slice(0, 64), (c) => c === '-' || c === '_') || 'skill';

/**
 * Whose a skill is, for its uid (SKILL_UID). @param {SkillSource} source @param {SkillOrigin} [origin] where one of
 * the person's came from
 */
export function skillOwner(source, origin) {
  /* an installed one is its repository's account's (OpenFilm's own, openfilm); OpenFilm's own skills, openfilm */
  if (source === 'official') {
    /* a GitHub account's, or for one shared from OpenFilm, its account's in the Community (the two never share a name: the Community keeps it so) */
    const account = origin?.address ? /^https:\/\/github\.com\/([\w.-]+)\//.exec(`${origin.address}/`)?.[1] ?? HOSTED_REPO.exec(origin.address)?.[1] : null;
    return account ? accountSpace(ownerPart(account)) : 'openfilm';
  }
  if (source === 'project') return 'project';
  if (origin?.from === 'link') {
    try {
      const repo = parseRepoUrl(origin.address);
      const account = uidPart(new URL(repo.web).pathname.split('/')[1] ?? '');
      return repo.host === 'github' ? accountSpace(account) : `gitlab-${account}`.slice(0, 64);
    } catch { /* not an address: the person's alone */ }
  }
  return 'local';
}

/** A skill's uid from whose it is and its name. @param {SkillSource} source @param {string} name @param {SkillOrigin} [origin] */
export const skillUid = (source, name, origin) => `${skillOwner(source, origin)}/${uidPart(name)}`;

/** The front matter of a SKILL.md and its body (src/skill-file.mjs). */
export { parseSkillFile };

/**
 * @typedef {{ uid: string, name: string, description: string, folder: string, source: SkillSource, file: string,
 *   scripts: string[], over?: SkillSource[], shown?: SkillShown, version?: string, page?: string, commands?: Record<string, string>, program?: string, element?: string,
 *   manifest?: import('./plugin-manifest.mjs').Manifest['from'], skills?: string[], license?: string, actions?: import('./actions.mjs').Action[],
 *   service?: import('./service-manifest.mjs').ServiceDecl, mcpServers?: Record<string, import('./plugin-manifest.mjs').McpServer>,
 *   local?: import('./local-connector.mjs').LocalDecl, userConfig?: Record<string, import('./user-config.mjs').Ask>, signIn?: false | import('./user-config.mjs').SignIn } & SkillLook} Skill
 *   `uid`: whose it is and its name (SKILL_UID). `over`: the places that had the same skill (its uid), which this one
 *   takes the place of. `version`: its openfilm.json's, else its front matter's. `page`: its surface (SKILL_PAGE), when
 *   it has one. `commands`: the commands it brings (commandsIn), by name. `program`: its server code (programIn, `server.mjs`). `element`: the element it brings
 *   (elementIn). One with a page, server code or an element is a plugin (isPlugin).
 *   A folder with a manifest (src/plugin-manifest.mjs: an Agent Plugin's plugin.json, a Claude Code or Codex plugin's) is
 *   read as that plugin: `manifest` says which, its name and version are the manifest's, what people see of it is its
 *   `extensions["dev.openfilm"]`, `skills` are its skills (each `skills/<name>/SKILL.md`), and `file` is the one an
 *   agent is taught it by: the skill of its own name, else its first; with none, its plugin.json. `service`: the service
 *   it brings (its manifest's `service`, src/service-manifest.mjs), which its server code runs (studio/server/service-programs.mjs).
 *   `mcpServers`: the MCP servers it brings (its mcp.json, src/plugin-manifest.mjs readMcpServers); one at a remote
 *   address makes it a connector (src/connector-list.mjs).
 * @typedef {{ title: Record<string, string>, summary: Record<string, string>, details?: Record<string, string> }} SkillShown
 * @typedef {{ highlights?: Record<string, { icon: string, title: string, text: string }[]>, video?: { src: string, poster?: string } }} SkillShowcase
 *   its page's highlights and a recording of it at work (openfilm.json `showcase`, src/plugins.mjs showcaseOf; a plugin's keys are a workbench's, none here)
 *   how people see it in an app (openfilm.json beside SKILL.md, optional): a title, a one-line summary and a few lines
 *   on who it is for and what it does, by language (`en`, `zh-CN`…); the SKILL.md's description is for the agent
 * @typedef {{ kind?: 'workflow' | 'style', order?: number, icon?: string, cover?: string, preview?: string, repository?: string, needs?: Record<string, string>, platforms?: SkillPlatform[], tab?: import('./plugins.mjs').PluginTab, blocks?: string | (import('./plugin-blocks.mjs').BlockDecl | string)[], requires?: string[], profile?: import('./plugins.mjs').Profile, examples?: Record<string, import('./plugins.mjs').Example[]>, showcase?: SkillShowcase, network?: SkillNetwork, filesWritten?: SkillWrites, spend?: { why?: Record<string, string> }, appIcon?: string, extends?: string[], hooks?: SkillHooks } & import('./plugins.mjs').Placing} SkillLook
 * @typedef {{ patterns: string[], why?: Record<string, string> }} SkillWrites
 * @typedef {{ merge?: string[], summary?: string[], made?: string[], notes?: true }} SkillHooks   the kernel's questions a
 *   plugin's server code answers (hooksOf)
 *   the files of a project a plugin writes (`permissions.files`: patterns as `opens` writes them, `**` + `/*.cube`), held
 *   to them where Studio writes for it (its page's: studio/server/plugin-pages.mjs); `spend`: it spends money through the
 *   services the person connected (`permissions.spend`), each time asked as an agent's spending is
 *   where an app shows it and what it builds on (openfilm.json, each optional): `requires` the skills an agent reads
 *   before it (by name: ownSkills), `kind` a way of working or a look, `order` among its kind,
 *   `icon` a mark's name, `cover` a picture and `preview` a video in its folder, `repository` where its source is read,
 *   `needs` what it needs beyond OpenFilm (by language), `platforms` the computers it runs on (none: every one), `tab`
 *   a plugin's surface shown as a tab of the library instead of as a workbench (src/plugins.mjs tabOf), `blocks` the
 *   blocks its workbench is laid out in among the page's panels (src/plugin-blocks.mjs), `start`, `view`, `kept` and
 *   `web` where Studio's page has its workbench (src/plugins.mjs placingOf); and `appIcon`, its app icon (appIconIn),
 *   with or without an openfilm.json
 */

/** The words of an openfilm.json field: a string (any language), or one per language; anything else is none. */
const byLanguage = (/** @type {unknown} */ v, max = 200) => (typeof v === 'string' && v.trim() ? { en: v.trim().slice(0, max) }
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, w]) => /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(k) && typeof w === 'string' && w.trim()).map(([k, w]) => [k, String(w).trim().slice(0, max)])) : {});

/** The names an app icon may have at the root of a skill's or a plugin's folder, in the order looked for. */
export const APP_ICON_FILES = Object.freeze(['icon.svg', 'icon.png', 'icon.webp']);
/**
 * The app icon a folder brings, by convention as an app's: a square picture at its root named icon.svg, icon.png or
 * icon.webp (OpenFilm rounds its corners and draws it the same everywhere); none: OpenFilm's default for its kind.
 * @param {string} folder @returns {string | undefined}
 */
export const appIconIn = (folder) => APP_ICON_FILES.find((name) => existsSync(join(folder, name)));

/** A file named by openfilm.json, when it is one in the skill's folder. @param {string} folder @param {unknown} name */
const fileIn = (folder, name) => (typeof name === 'string' && /^[\w./-]{1,200}$/.test(name) && !name.split('/').includes('..')
  && existsSync(join(folder, name)) ? name : undefined);

/**
 * A skill's openfilm.json: how people see it and where an app shows it (anything missing or wrong left out).
 * @param {string} folder @returns {{ shown?: SkillShown, version?: string } & SkillLook}
 */
function openfilmJson(folder) {
  return lookOf(folder, rawOpenfilmJson(folder));
}

/** A skill's openfilm.json as written, or undefined. @param {string} folder @returns {Record<string, any> | undefined} */
function rawOpenfilmJson(folder) {
  try { return JSON.parse(readFileSync(join(folder, 'openfilm.json'), 'utf8')); } catch { return undefined; }
}

/**
 * How people see a skill or a plugin and where an app shows it, from a skill's openfilm.json or a plugin's
 * `extensions["dev.openfilm"]` (the same fields; anything missing or wrong left out).
 * @param {string} folder @param {any} raw @returns {{ shown?: SkillShown, version?: string } & SkillLook}
 */
function lookOf(folder, raw) {
  const appIcon = appIconIn(folder);
  if (!raw || typeof raw !== 'object') return appIcon ? { appIcon } : {};
  /* as long as its author needs: the page reads it whole */
  const details = byLanguage(raw?.details, Infinity);
  /** @type {SkillShown} */
  const shown = { title: byLanguage(raw?.title), summary: byLanguage(raw?.summary), ...(Object.keys(details).length ? { details } : {}) };
  /** @type {{ shown?: SkillShown, version?: string } & SkillLook} */
  const out = {};
  if (appIcon) out.appIcon = appIcon;
  if (Object.keys(shown.title).length || Object.keys(shown.summary).length) out.shown = shown;
  if (typeof raw?.version === 'string' && VERSION.test(raw.version)) out.version = raw.version;
  if (raw?.kind === 'workflow' || raw?.kind === 'style') out.kind = raw.kind;
  if (Number.isFinite(raw?.order)) out.order = raw.order;
  if (typeof raw?.icon === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(raw.icon)) out.icon = raw.icon;
  if (typeof raw?.repository === 'string' && /^https:\/\/[^\s]{4,300}$/.test(raw.repository)) out.repository = raw.repository;
  const needs = byLanguage(raw?.needs, 300);
  if (Object.keys(needs).length) out.needs = needs;
  const platforms = Array.isArray(raw?.platforms) ? SKILL_PLATFORMS.filter((p) => raw.platforms.includes(p)) : [];
  if (platforms.length) out.platforms = platforms;
  const requires = skillNames(raw?.requires);
  if (requires.length) out.requires = requires;
  const tab = tabOf(raw?.tab, byLanguage);
  if (tab) out.tab = tab;
  /* how it is listed and rated for people: its category, difficulty, ease, audience and cost (src/plugins.mjs profileOf) */
  const profile = profileOf(raw, byLanguage);
  if (profile) out.profile = profile;
  /* what a person could say to use it, and its page's highlights and recording, as a plugin's page has them */
  const examples = examplesOf(raw?.examples);
  if (examples) out.examples = examples;
  const showcase = showcaseOf(raw?.showcase);
  const recording = showcase?.video ? fileIn(folder, showcase.video.src) : null;
  const still = recording && showcase?.video?.poster ? fileIn(folder, showcase.video.poster) : null;
  if (showcase?.highlights || recording) out.showcase = { ...(showcase?.highlights ? { highlights: showcase.highlights } : {}), ...(recording ? { video: { src: recording, ...(still ? { poster: still } : {}) } } : {}) };
  const blocks = readBlocks(raw?.blocks);
  if (blocks) out.blocks = blocks;
  Object.assign(out, placingOf(raw));
  /* the workbenches it adds to (src/plugins.mjs extendsOf) */
  const extend = extendsOf(raw);
  if (extend.length) out.extends = extend;
  /* what it may reach, said so the person sees it and the plugins' origin holds it to it */
  const network = networkOf(raw?.permissions, byLanguage);
  if (network) out.network = network;
  const files = raw?.permissions?.files;
  const patterns = opensOf(files?.patterns);
  if (patterns.length) {
    const why = byLanguage(files?.why, 200);
    out.filesWritten = { patterns, ...(Object.keys(why).length ? { why } : {}) };
  }
  if (raw?.permissions?.spend && typeof raw.permissions.spend === 'object') {
    const why = byLanguage(raw.permissions.spend.why, 200);
    out.spend = Object.keys(why).length ? { why } : {};
  }
  /* the kernel's questions its server code answers in the plugin host, as OpenFilm's own plugins' does (hooksOf) */
  const hooks = hooksOf(raw?.hooks, out.filesWritten?.patterns ?? []);
  if (hooks) out.hooks = hooks;
  const cover = fileIn(folder, raw?.cover), preview = fileIn(folder, raw?.preview);
  if (cover) out.cover = cover;
  if (preview) out.preview = preview;
  return out;
}

/* a plugin's server code and the hooks it answers are read as OpenFilm's own plugins' are (src/plugins.mjs) */
export { hooksOf, programIn };

/** The hooks a plugin someone made may answer by its server code (studio/server/program-hooks.mjs). */
export const PROGRAM_HOOKS = /** @type {const} */ (['merge', 'summary', 'made', 'notes']);



/**
 * The hosts a plugin's page may reach (openfilm.json `permissions.network`: `domains`, and `why` by language), shown to
 * the person before they turn it on and enforced on the plugins' origin (studio/server/plugin-pages.mjs): a page reaches
 * nothing else. Each a host name (`api.example.com`) or every host under one (`*.example.com`), over https.
 * @typedef {{ domains: string[], why?: Record<string, string> }} SkillNetwork
 */
const HOST = /^(\*\.)?(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** @param {unknown} raw @param {typeof byLanguage} byLanguage @returns {SkillNetwork | undefined} */
export function networkOf(raw, byLanguage) {
  const said = /** @type {{ network?: { domains?: unknown, why?: unknown } } | undefined} */ (raw && typeof raw === 'object' ? raw : undefined)?.network;
  const domains = Array.isArray(said?.domains) ? [...new Set(said.domains.filter((d) => typeof d === 'string').map((d) => d.trim().toLowerCase()).filter((d) => HOST.test(d)))].slice(0, 20) : [];
  if (!domains.length) return undefined;
  const why = byLanguage(said?.why, 200);
  return { domains, ...(Object.keys(why).length ? { why } : {}) };
}

/** The computers a skill can say it runs on (openfilm.json `platforms`). @typedef {'macos' | 'windows' | 'linux'} SkillPlatform */
export const SKILL_PLATFORMS = /** @type {const} */ (['macos', 'windows', 'linux']);

/** This computer, as a skill's `platforms` names it. @returns {SkillPlatform} */
export const thisPlatform = () => (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux');

/**
 * The skill in one folder, or null when it has no SKILL.md. Its name is the front matter's, else the folder's.
 * @param {string} folder @param {SkillSource} source @returns {Skill | null}
 */
export function readSkill(folder, source) {
  const plugin = readManifest(folder);
  if (plugin) return plugin.manifest ? readPluginFolder(folder, source, plugin.manifest) : null;
  const file = join(folder, SKILL_FILE);
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  const { fields } = parseSkillFile(text);
  const name = (fields.name || basename(folder)).trim();
  const extra = openfilmJson(folder);
  if (!extra.version && fields.version && VERSION.test(fields.version.trim())) extra.version = fields.version.trim();
  /* one of the person's is whose its origin says (kept beside it, skillOrigins) */
  const from = source === 'official' ? skillSource(folder) : null;
  const origin = source === 'mine' ? skillOrigins(dirname(folder))[basename(folder)] : from ? { from: /** @type {const} */ ('link'), address: from.repo } : undefined;
  /* where its source is read: what it says, else the GitHub repository Discover got it from */
  if (!extra.repository && from && !from.via) extra.repository = from.repo;
  const uid = skillUid(source, name, origin);
  /* no actions: a skill is instructions and scripts, what does something for others is a plugin's (src/plugin-check.mjs) */
  return { uid, name, description: (fields.description ?? '').trim(), folder, source, file, scripts: scriptsIn(folder), ...extra,
    ...(existsSync(join(folder, SKILL_PAGE)) ? { page: SKILL_PAGE } : {}), ...(commandsIn(folder, name) ? { commands: commandsIn(folder, name) } : {}), ...(programIn(folder) ? { program: programIn(folder) } : {}), ...(elementIn(folder) ? { element: elementIn(folder) } : {}) };
}

/**
 * A plugin's folder (src/plugin-manifest.mjs) as the skill it is listed as: its manifest's name, version and description,
 * what people see of it (`extensions["dev.openfilm"]`), its skills, and what it brings (page, element, program,
 * commands). An agent is taught it by its skill of its own name, else its first (`file`); one with no skill says what
 * it is in its manifest's description.
 * @param {string} folder @param {SkillSource} source @param {import('./plugin-manifest.mjs').Manifest} manifest @returns {Skill}
 */
function readPluginFolder(folder, source, manifest) {
  const name = manifest.name;
  const main = manifest.skills.includes(name) ? name : manifest.skills[0];
  const file = main ? join(folder, 'skills', main, SKILL_FILE) : join(folder, manifest.from === 'agent-plugins' ? 'plugin.json' : `.${manifest.from}-plugin/plugin.json`);
  let fields = /** @type {Record<string, string>} */ ({});
  if (main) { try { fields = parseSkillFile(readFileSync(file, 'utf8')).fields; } catch { /* its description is the manifest's */ } }
  const extra = lookOf(folder, manifest.openfilm);
  delete extra.version;
  if (manifest.version && VERSION.test(manifest.version)) extra.version = manifest.version;
  if (!extra.repository && manifest.repository && /^https:\/\/[^\s]{4,300}$/.test(manifest.repository)) extra.repository = manifest.repository;
  const from = source === 'official' ? skillSource(folder) : null;
  const origin = source === 'mine' ? skillOrigins(dirname(folder))[basename(folder)] : from ? { from: /** @type {const} */ ('link'), address: from.repo } : undefined;
  if (!extra.repository && from && !from.via) extra.repository = from.repo;
  const commands = commandsIn(folder, name), program = programIn(folder), element = elementIn(folder);
  /* the MCP servers it brings: one at a remote address makes it a connector (src/connector-list.mjs) */
  const mcpServers = readMcpServers(folder);
  const local = mcpServers && Object.values(mcpServers).some((s) => s.type === 'stdio') ? localOf(/** @type {any} */ (manifest.openfilm)?.local, folder) : undefined;
  const userConfig = mcpServers && Object.values(mcpServers).some((s) => s.type === 'http') ? userConfigOf(/** @type {any} */ (manifest.openfilm)?.userConfig) : undefined;
  /* a remote one signed in to otherwise than its server says (as plugins.mjs reads OpenFilm's own) */
  const signIn = mcpServers && !userConfig && Object.values(mcpServers).some((s) => s.type === 'http') ? signInOf(/** @type {any} */ (manifest.openfilm)?.signIn) : undefined;
  /* the service it brings, when what it declares is one */
  const declared = manifest.openfilm?.service === undefined ? null : serviceOf(manifest.openfilm.service);
  const uid = skillUid(source, name, origin);
  const actions = actionsOf(/** @type {Record<string, unknown>} */ (manifest.openfilm).actions, uid, folder);
  return {
    uid, name, description: (fields.description || manifest.description || '').trim(), folder, source, file,
    /* what an agent may run: what its skills and commands may (a plugin that teaches an agent nothing and gives it no
       command gives it nothing to run), its page module apart (its interface, said as such) */
    scripts: manifest.skills.length || commands ? scriptsIn(folder).filter((path) => path !== element) : [], ...extra, manifest: manifest.from, skills: manifest.skills, ...(manifest.license ? { license: manifest.license } : {}), ...(actions.length ? { actions } : {}),
    ...(existsSync(join(folder, SKILL_PAGE)) ? { page: SKILL_PAGE } : {}), ...(commands ? { commands } : {}), ...(program ? { program } : {}), ...(element ? { element } : {}),
    ...(declared && 'service' in declared ? { service: declared.service } : {}), ...(mcpServers ? { mcpServers } : {}), ...(local ? { local } : {}), ...(userConfig ? { userConfig } : {}),
    ...(signIn !== undefined ? { signIn } : {}),
  };
}

/** The scripts a skill brings (any file under scripts/, and executables anywhere), for the person to see. */
function scriptsIn(/** @type {string} */ folder) {
  /** @type {string[]} */
  const found = [];
  const walk = (/** @type {string} */ dir, /** @type {string} */ rel, depth = 0) => {
    if (depth > 4 || found.length >= 50) return;
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), path, depth + 1);
      else if (rel.split('/')[0] === 'scripts' || /\.(sh|py|mjs|cjs|js|ts|rb|pl|ps1|bat|cmd)$/i.test(e.name)) found.push(path);
    }
  };
  walk(folder, '');
  return found.sort();
}

/** The skills in one place: each folder in it with a SKILL.md. @param {string} dir @param {SkillSource} source */
export function skillsIn(dir, source) {
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => !n.startsWith('.')).flatMap((n) => {
    const folder = join(dir, n);
    try { if (!statSync(folder).isDirectory()) return []; } catch { return []; }
    const skill = readSkill(folder, source);
    return skill ? [skill] : [];
  });
}

/**
 * Every skill available to a project (or none: only the person's own and the official ones), by uid, the first place
 * holding a uid winning (one of the person's added from OpenFilm's own repository is that official one); sorted by
 * name, then the person's, the project's, the official ones: a person's own skill comes before one a project brings. Two of the same name and other owners are both there.
 * @param {{ project?: string | null, mine?: string, official?: string }} [where]
 * @returns {Skill[]}
 */
export function listSkills({ project = null, mine = mySkillsDir(), official = officialSkillsDir() } = {}) {
  /** @type {Map<string, Skill>} */
  const byUid = new Map();
  const places = /** @type {Array<[string | null, SkillSource]>} */ ([[mine, 'mine'], [project ? join(project, PROJECT_SKILLS) : null, 'project'], [official, 'official']]);
  for (const [dir, source] of places) {
    if (!dir) continue;
    for (const skill of skillsIn(dir, source)) {
      const first = byUid.get(skill.uid);
      if (first) first.over = [...(first.over ?? []), source];
      else byUid.set(skill.uid, skill);
    }
  }
  /* of a name, the person's first, then the project's, then the official one */
  const place = (/** @type {Skill} */ s) => SKILL_SOURCES.indexOf(s.source);
  return [...byUid.values()].sort((a, b) => a.name.localeCompare(b.name) || place(a) - place(b) || a.uid.localeCompare(b.uid));
}

/**
 * Which skills agents get: the person's own, a project's and those installed, all of them unless turned off
 * (`skillsOff`), offered to no agent until turned on again. Kept in the shared prefs.json, so every OpenFilm on this
 * computer agrees; `home`: the Studio home that holds it.
 */
const namesIn = (/** @type {unknown} */ value) => (Array.isArray(value) ? [...new Set(value.filter((n) => typeof n === 'string' && (SKILL_UID.test(n) || SKILL_NAME.test(n))))].sort() : []);

/**
 * Whether a list of prefs.json holds a skill: by its uid, or by its name alone as kept before uids.
 * @param {Set<string>} kept @param {{ uid: string, name: string }} skill
 */
export const keeps = (kept, skill) => kept.has(skill.uid) || kept.has(skill.name);

/** The skills the person turned off, by uid (by name, as kept before). @param {string} [home] @returns {string[]} */
export function skillsOff(home) {
  return namesIn(sharedPref('skillsOff', home));
}

/** Turn a skill on or off, by uid. @param {string} uid @param {boolean} on @param {string} [home] */
export function setSkillOn(uid, on, home) {
  if (!SKILL_UID.test(uid)) throw new Error(`"${uid}" is not a skill's uid (owner/name).`);
  const names = new Set(namesIn(sharedPref('skillsOff', home)));
  if (on) { names.delete(uid); names.delete(uid.split('/')[1]); } else names.add(uid);
  setSharedPref('skillsOff', [...names].sort(), home);
}

/**
 * A project's own skill (its `skills/`, beside film.html) comes with the project, and a project can come from anyone (a
 * download, a shared folder, a synced repository): one could tell an agent to run the scripts beside it. So it is given
 * to no agent, and its commands do not run, until the person allows it in that project; and the allowance holds for the
 * skill as it was then: a changed file asks again. Kept in the shared prefs.json (`projectSkillsAllowed`), each
 * `<uid>@<the project's folder>#<the digest of the skill's files>`.
 */
const PROJECT_ALLOWED = 'projectSkillsAllowed';
/** The most of a skill's files read for its digest: more than any skill should have, enough that a huge one asks each time. */
const DIGEST_MAX = 32 << 20;

/**
 * A skill folder's digest: every file's path, size and bytes, in path order (one too big to read whole, or a folder past
 * DIGEST_MAX in all: a digest no allowance matches, so it is asked for again). @param {string} folder @returns {string}
 */
export function skillDigest(folder) {
  const hash = createHash('sha256');
  let total = 0;
  /** @param {string} dir @param {string} rel */
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name), at = rel ? `${rel}/${name}` : name, info = statSync(path);
      if (info.isDirectory()) { walk(path, at); continue; }
      if (!info.isFile()) continue;
      total += info.size;
      if (total > DIGEST_MAX) throw new Error('too big');
      hash.update(`${at}\0${info.size}\0`).update(readFileSync(path));
    }
  };
  try { walk(folder, ''); } catch { return `unread-${randomUUID()}`; }
  return hash.digest('hex');
}

/**
 * A skill's files as a person reviews them before letting it in: each path (in path order) and size, at most `max`
 * (`more`: how many past it). @param {string} folder @param {number} [max] @returns {{ files: Array<{ path: string, size: number }>, more: number }}
 */
export function skillFiles(folder, max = 300) {
  /** @type {Array<{ path: string, size: number }>} */
  const files = [];
  let more = 0;
  /** @param {string} dir @param {string} rel */
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name), at = rel ? `${rel}/${name}` : name, info = statSync(path);
      if (info.isDirectory()) walk(path, at);
      else if (info.isFile()) { if (files.length < max) files.push({ path: at, size: info.size }); else more += 1; }
    }
  };
  try { walk(folder, ''); } catch { /* gone since it was listed */ }
  return { files, more };
}

/** What a project's skill is allowed by: it, in that project, as its files are now. @param {{ uid: string, folder: string }} skill @param {string} project */
const projectSkillKey = (skill, project) => `${skill.uid}@${resolve(project)}#${skillDigest(skill.folder)}`;

/**
 * Whether a skill may be given to agents in a project: any but a project's own; a project's own once the person allowed
 * it there, as it is now. @param {{ uid: string, source: string, folder: string }} skill @param {string | null | undefined} project @param {string} [home]
 */
export function projectSkillAllowed(skill, project, home) {
  if (skill.source !== 'project') return true;
  if (!project) return false;
  const kept = sharedPref(PROJECT_ALLOWED, home);
  return Array.isArray(kept) && kept.includes(projectSkillKey(skill, project));
}

/**
 * The person allows a project's own skill in that project, as its files are now (a former allowance of it there goes),
 * or no longer. @param {{ uid: string, source: string, folder: string }} skill @param {string} project @param {boolean} on @param {string} [home]
 */
export function allowProjectSkill(skill, project, on, home) {
  if (skill.source !== 'project') throw new Error('Only a project\'s own skill is allowed in its project.');
  const at = `${skill.uid}@${resolve(project)}#`;
  const kept = sharedPref(PROJECT_ALLOWED, home);
  const keys = (Array.isArray(kept) ? kept.filter((k) => typeof k === 'string') : []).filter((k) => !k.startsWith(at));
  if (on) keys.push(projectSkillKey(skill, project));
  setSharedPref(PROJECT_ALLOWED, [...new Set(keys)].sort(), home);
}

/**
 * What OpenFilm has withdrawn, by its index's `revoked` (studio/server/skill-catalog.mjs keeps the last one read, beside
 * the index, so it holds offline): a skill by its uid, at some commits or all of them, or by the digest of its files
 * wherever a copy of it is (a project's, the person's). One withdrawn is given to no agent and nothing of it runs; the
 * person is told why. `reason`: malware, impersonation, rights, broken or policy.
 * @typedef {{ uid: string, commits?: string[], digests?: string[], reason: 'malware' | 'impersonation' | 'rights' | 'broken' | 'policy', note?: string, advisory?: string, date?: string }} Revocation
 */
export const REVOKED_FILE = 'revoked.json';
const REASONS = /** @type {const} */ (['malware', 'impersonation', 'rights', 'broken', 'policy']);

/** The well-formed entries of an index's `revoked`; the rest are left out. @param {unknown} list @returns {Revocation[]} */
export function revocations(list) {
  return (Array.isArray(list) ? list : []).flatMap((e) => {
    if (!e || typeof e !== 'object' || typeof e.uid !== 'string' || !SKILL_UID.test(e.uid) || !REASONS.includes(e.reason)) return [];
    const commits = Array.isArray(e.commits) ? e.commits.filter((/** @type {unknown} */ c) => typeof c === 'string' && /^[0-9a-f]{40}$/.test(c)) : undefined;
    const digests = Array.isArray(e.digests) ? e.digests.filter((/** @type {unknown} */ d) => typeof d === 'string' && /^[0-9a-f]{64}$/.test(d)) : undefined;
    return [{ uid: e.uid, reason: e.reason, ...(commits?.length ? { commits } : {}), ...(digests?.length ? { digests } : {}),
      ...(typeof e.note === 'string' ? { note: e.note.slice(0, 500) } : {}), ...(typeof e.advisory === 'string' && /^https:\/\/\S{4,300}$/.test(e.advisory) ? { advisory: e.advisory } : {}),
      ...(typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? { date: e.date } : {}) }];
  });
}

/** What was withdrawn when the index was last read (none: nothing). @returns {Revocation[]} */
export function revokedNow() {
  try { return revocations(JSON.parse(readFileSync(join(discoverDir(), REVOKED_FILE), 'utf8'))); } catch { return []; }
}

/**
 * What OpenFilm trusts, by its index's `trustedSigned`, the list signed with OpenFilm's own key (src/trust.mjs;
 * studio/server/skill-catalog.mjs keeps the last one taken beside the index, as it keeps `revoked`): plugins by uid,
 * each one OpenFilm vouches for. One of them installed from Discover runs from the start, as OpenFilm's own do, until the
 * person turns it off (pluginRuns). A list the index carries unsigned (`trusted`, for OpenFilm 0.4) is not taken.
 */
export const TRUSTED_FILE = 'trusted.json';

/** The well-formed uids of an index's `trusted`, each once. @param {unknown} list @returns {string[]} */
export function trustedUids(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter((u) => typeof u === 'string' && SKILL_UID.test(u)))];
}

/** What OpenFilm trusted when the index was last read (none: nothing). @returns {string[]} */
export function trustedNow() {
  try { return trustedUids(JSON.parse(readFileSync(join(discoverDir(), TRUSTED_FILE), 'utf8'))); } catch { return []; }
}

/**
 * Whether OpenFilm trusts this plugin: one installed from Discover (OpenFilm's own index, whose uids no other index
 * takes) that its index's `trusted` names; the person's own or a project's of that name is not it.
 * @param {{ uid: string, source: string }} plugin @param {string[]} [list]
 */
export function pluginTrusted(plugin, list = trustedNow()) {
  return plugin.source === 'official' && list.includes(plugin.uid);
}

/**
 * Whether a skill is withdrawn, and how: the index names its uid (one installed from Discover: at its commit, when the
 * entry names commits), or the digest of its files wherever it is. @param {Skill} skill @param {Revocation[]} [list]
 * @returns {Revocation | null}
 */
export function revocationOf(skill, list = revokedNow()) {
  if (!list.length) return null;
  const commit = skill.source === 'official' ? skillSource(skill.folder)?.commit : undefined;
  const byUid = list.find((r) => r.uid === skill.uid && skill.source === 'official' && (!r.commits || (commit != null && r.commits.includes(commit))));
  if (byUid) return byUid;
  if (!list.some((r) => r.digests)) return null;
  const digest = skillDigest(skill.folder);
  return list.find((r) => r.digests?.includes(digest)) ?? null;
}

/**
 * The skills agents get for a project: listSkills's, less any turned off, less a project's own the person has not
 * allowed in it (projectSkillAllowed), and less any OpenFilm withdrew (revocationOf).
 * @param {Parameters<typeof listSkills>[0] & { home?: string }} [where]
 */
export function usableSkills({ home, ...where } = {}) {
  const off = new Set(skillsOff(home));
  const revoked = revokedNow();
  return listSkills(where).filter((s) => !keeps(off, s) && projectSkillAllowed(s, where.project, home) && !revocationOf(s, revoked));
}

/**
 * Skills as a package manager resolves dependencies: those `roots` name (each `[by, name]`), then what each of these
 * requires (its `requires`), and so on, from `pool` by name; each once, a skill after those it builds on, in the order
 * they were first named. `missing`: a name required that the pool has not, with who required it (the skill that
 * required it is still given: told what it lacks, an agent works without it knowingly); `cycles`: skills that require
 * each other, left out with what builds on them, so a skill is never given before what it builds on.
 * @template {{ name: string, requires?: readonly string[] }} S
 * @param {Iterable<readonly [string, string]>} roots @param {ReadonlyMap<string, S>} pool
 * @returns {{ skills: S[], missing: Map<string, string[]>, cycles: string[][] }}
 */
export function requiredSkills(roots, pool) {
  /** @type {S[]} */
  const skills = [];
  /** @type {Map<string, string[]>} */
  const missing = new Map();
  /** @type {string[][]} */
  const cycles = [];
  const done = new Set(), bad = new Set();
  /** @param {string} name @param {string} by @param {string[]} chain @returns {boolean} whether it is given */
  const visit = (name, by, chain) => {
    if (done.has(name)) return true;
    if (bad.has(name)) return false;
    const at = chain.indexOf(name);
    if (at >= 0) { cycles.push([...chain.slice(at), name]); for (const n of chain.slice(at)) bad.add(n); return false; }
    const skill = pool.get(name);
    if (!skill) { missing.set(name, [...new Set([...(missing.get(name) ?? []), by])]); return false; }
    for (const need of skill.requires ?? []) visit(need, name, [...chain, name]);
    /* left out when what it builds on (or it) is in a cycle; a name missing leaves it given */
    if (bad.has(name) || (skill.requires ?? []).some((need) => bad.has(need))) { bad.add(name); return false; }
    done.add(name);
    skills.push(skill);
    return true;
  };
  for (const [by, name] of roots) visit(name, by, []);
  return { skills, missing, cycles };
}

/**
 * The skills an agent is given of OpenFilm's own (requiredSkills): those the plugins on bring and require
 * (src/plugins.mjs), and those `also` require (the person's own and a project's, given too), and what these require.
 * With no plugin on and nothing else asking for them, none: the agent is a plain one, in a folder with the person.
 * @param {string} [home] @param {readonly { name: string, requires?: readonly string[] }[]} [also]
 */
export function ownSkills(home, also = []) {
  /** @type {[string, string][]} */
  const roots = [];
  const states = pluginStates(home);
  const on = states.filter((p) => p.on);
  /* a library a plugin requires is no skill unless one has its name (the film's: its library and its skill are one name) */
  const pool = new Map(coreSkills().map((s) => [s.name, s]));
  const library = new Set(states.filter((p) => p.library).map((p) => p.id));
  for (const p of on) for (const name of [...p.requires, ...p.skills]) if (pool.has(name) || !library.has(name)) roots.push([p.id, name]);
  for (const s of also) for (const name of s.requires ?? []) roots.push([s.name, name]);
  return requiredSkills(roots, pool);
}

/**
 * Whether one of OpenFilm's own skills is given to agents now (ownSkills): a plugin on, or a skill of the person's or the
 * project's, needs it. What the kernel's commands of a skill go by: `look` and `render` are the film's, `get` the
 * media's (bin/openfilm.mjs), there while their skill is.
 * @param {string} name @param {{ home?: string, project?: string | null }} [where]
 */
export function skillGiven(name, { home, project } = {}) {
  const also = usableSkills({ home, ...(project ? { project } : {}) }).filter((s) => s.source !== 'official');
  return ownSkills(home, also).skills.some((s) => s.name === name);
}

/** What a skill builds on, as an agent is told it: "(after `film`)"; empty for one that builds on none. @param {{ requires?: readonly string[] }} skill */
const after = (skill) => (skill.requires?.length ? ` (after ${skill.requires.map((n) => `\`${n}\``).join(', ')})` : '');

/**
 * OpenFilm's own skills: those OpenFilm's plugins bring, each in its plugin's folder (src/plugins.mjs pluginSkillDir),
 * libraries' too, in the plugins' order and each plugin's own. With no plugin, none.
 * @returns {Skill[]}
 */
export function coreSkills() {
  return PLUGINS.flatMap((p) => p.skills.flatMap((name) => readSkill(pluginSkillDir(p.id, name), 'official') ?? []));
}

/**
 * One skill by its uid (`owner/name`), or by its name (OpenFilm's own first, else the first listSkills has), or null.
 * @param {string} key @param {Parameters<typeof listSkills>[0]} [where]
 */
export function findSkill(key, where) {
  const found = skillsNamed(key, where);
  return found.length === 1 ? found[0] : null;
}

/**
 * Every skill a key names, one each: by its full name (`owner/name`, as agents are told it; `owner:name` or `owner-name`,
 * as they were given it before and the composer names it), else by its name alone, which two owners may share.
 * OpenFilm's own and the library's first, then Discover's not installed (tried in a conversation before it is
 * installed).
 * @param {string} key @param {Parameters<typeof listSkills>[0]} [where] @returns {Skill[]}
 */
export function skillsNamed(key, where) {
  const said = key.trim().toLowerCase();
  const k = said;
  /* a plugin's skills each by itself (agentSkillsOf), as agents are given them */
  const had = agentSkillsOf([...coreSkills(), ...listSkills(where)]);
  const all = [...had, ...discoverSkills().filter((d) => !had.some((s) => s.uid === d.uid))];
  const full = /^[a-z0-9-]+[/:][a-z0-9-]+$/.test(k) ? k.replace(':', '/') : null;
  if (full) return all.filter((s) => s.uid === full).slice(0, 1);
  const asGiven = all.filter((s) => agentName(s) === k);
  if (asGiven.length) return asGiven.slice(0, 1);
  /* a skill's name is read as written in its SKILL.md; the key is lowercased, so both sides are compared as such */
  return all.filter((s) => s.name.toLowerCase() === k);
}

/**
 * A skill's uid as one word, `owner-name` (`openfilm-replicate`, `webgrs-borrow-style`, `local-my-brand`), as Agent
 * Skills names go (lowercase letters, digits, single dashes, 64 at most): the key the app's composer names a skill by in
 * a message (desktop skills-ipc), which `openfilm skill` reads too, as agents were once given it. Agents are told uids.
 * @param {{ uid: string }} skill
 */
export const agentName = (skill) => skill.uid.replace('/', '-').replace(/-+/g, '-').slice(0, 64).replace(/-$/, '');

/**
 * Each skill's one-word key (agentName, `as`): always from its full name, never its name alone, so it is the same in
 * every session and two of a name are both there; one that would still meet another (a long one cut at 64) is told apart
 * by a number.
 * @template {{ uid: string, name: string }} T @param {T[]} skills @returns {Array<T & { as: string }>}
 */
export function agentNames(skills) {
  const taken = new Set();
  return skills.map((s) => {
    let as = agentName(s);
    for (let n = 2; taken.has(as); n++) as = `${agentName(s).slice(0, 60)}-${n}`;
    taken.add(as);
    return { ...s, as };
  });
}

/**
 * What an agent is taught of each: a skill, as it is; a plugin's folder (its manifest), each of its skills, a folder with
 * a SKILL.md as any skill's (the one of the plugin's own name keeps the plugin's uid, the others are its owner's by the
 * plugin's name and theirs, `owner/plugin-name`, so none meets a skill of its own or another plugin's, `partOf` the
 * plugin); a plugin with no skill, nothing (an agent reaches it by its commands and connectors).
 * @param {Skill[]} skills @returns {(Skill & { partOf?: string })[]}
 */
export function agentSkillsOf(skills) {
  return skills.flatMap((s) => {
    if (!s.manifest) return [s];
    const owner = s.uid.split('/')[0];
    return (s.skills ?? []).flatMap((name) => {
      const folder = join(s.folder, 'skills', name);
      const file = join(folder, SKILL_FILE);
      let fields;
      try { fields = parseSkillFile(readFileSync(file, 'utf8')).fields; } catch { return []; }
      const own = name === s.name;
      const { manifest: _manifest, skills: _skills, page: _page, element: _element, program: _program, ...rest } = s;
      return [{
        ...rest, uid: own ? s.uid : `${owner}/${`${s.name}-${name}`.slice(0, 64).replace(/-+$/, '')}`, name: own ? s.name : (fields.name || name).trim(),
        description: (fields.description ?? '').trim() || (own ? s.description : ''), folder, file, scripts: scriptsIn(folder),
        ...(own ? {} : { partOf: s.uid }),
      }];
    });
  });
}

/**
 * OpenFilm's skills as agents are offered them, each with its one-word key (agentNames), in this order: its own
 * that the plugins on and the skills given require (ownSkills) (`core`), then those installed and on (`usable`).
 * `given`, and `named` (what a message can name), are both and nothing else: a skill turned off, or not installed, no
 * agent sees, whatever names it.
 * @param {Parameters<typeof usableSkills>[0]} [where]
 */
export function offeredSkills({ home, ...where } = {}) {
  const known = (/** @type {Skill[]} */ list, /** @type {Skill} */ s) => list.some((k) => k.uid === s.uid);
  const own = new Set(coreSkills().map((s) => s.uid));
  const usableAll = usableSkills({ home, ...where }).filter((s) => !own.has(s.uid));
  const core = ownSkills(home, usableAll).skills;
  const usable = usableAll.filter((s) => !known(core, s));
  /* a plugin's folder is offered as its skills (agentSkillsOf) */
  const [coreTaught, usableTaught] = [agentSkillsOf(core), agentSkillsOf(usable)];
  const named = agentNames([...coreTaught, ...usableTaught]);
  return { named, given: named, core: named.slice(0, coreTaught.length), usable: named.slice(coreTaught.length) };
}

/**
 * The skills given, in the order a catalogue lists them: OpenFilm's own the plugins on bring (a skill after those it
 * builds on), then the project's own, the person's own, and those installed from the Community: the nearer a skill is
 * to this work, the earlier.
 * @template {{ source?: string }} S @param {{ core: readonly S[], usable: readonly S[] }} offered @returns {S[]}
 */
export function catalogueOrder({ core, usable }) {
  const rank = (/** @type {S} */ s) => { const i = ['project', 'mine', 'official'].indexOf(s.source ?? ''); return i < 0 ? 3 : i; };
  return [...core, ...usable.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s)];
}

/**
 * The skills given, as every agent's catalogue lists them (skillCatalogue's entries, catalogueLines's lines): `openfilm`
 * alone prints it after the system prompt; the desktop app tells it in each conversation (apps/desktop agent-context.mjs).
 * @param {{ home?: string, project?: string | null, mine?: string, official?: string }} [where]
 */
export function givenCatalogue({ home, ...where } = {}) {
  const offered = offeredSkills({ home, ...where });
  return skillCatalogue(catalogueOrder(offered));
}

/**
 * What `openfilm` alone prints after the system prompt (bin/openfilm.mjs): the skills given here, as every agent's
 * catalogue lists them (catalogueLines), and what one of them builds on that OpenFilm has not, said so the agent works
 * without it knowingly. Nothing of a plugin that is off.
 * @param {{ home?: string, project?: string | null, mine?: string, official?: string }} [where]
 */
export function promptSkills(where = {}) {
  const skills = givenCatalogue(where);
  const { missing } = ownSkills(where.home);
  const lines = skills.length ? [CATALOGUE_HEAD, ...catalogueLines(skills)] : ['Skills: none, no OpenFilm plugin is on.'];
  if (missing.size) lines.push(`- Not here, though required: ${[...missing].map(([name, by]) => `\`${name}\` (by ${by.join(', ')})`).join('; ')}.`);
  return `${lines.join('\n')}\n`;
}

/** What a catalogue's list is headed with: how its skills are read. */
export const CATALOGUE_HEAD = 'Skills (`openfilm skill <name>…` prints them, several at once):';

/**
 * Where a skill the person asks an agent to make goes, said after the skills given (`openfilm` alone, and the desktop
 * app's conversations: apps/desktop agent-context.mjs): the person's own skills folder (mySkillsDir), so it is theirs
 * in every project, as Make one with the agent in the app asks too. The system prompt says to make it there
 * (SYSTEM_PROMPT.md); this says where that is, which is the person's and so is not in that one text for everyone.
 * A project's `skills/` keeps one with that film alone: listed in no other project, and given to no agent until the
 * person allows it there, asked again whenever its files change (projectSkillAllowed). Reported 2026-12-14: an agent
 * asked for a skill made it in the project's `skills/`, where it was missing from every other project, and gone from
 * the composer after each change it made to it.
 * @param {string} mine the person's skills folder
 */
export const mineLine = (mine) => `The person's skills folder, where a skill they ask you to make goes (a folder of its own, for every project; one they want kept with this film alone goes in the project's \`skills/\`): ${mine}`;

/**
 * The skills given as a catalogue lists them, each by its full name (its uid, `owner/name`: `openfilm/film`,
 * `webgrs/borrow-style`, `local/my-brand`), the same for every agent and in every command, what it builds on by those
 * names, and what it is for. Data, so what changed since a conversation was last told can be said.
 * @param {readonly Skill[]} given @returns {{ name: string, after: string[], description: string }[]}
 */
export function skillCatalogue(given) {
  const uidOf = new Map(given.map((s) => [s.name, s.uid]));
  return given.map((s) => ({ name: s.uid, after: (s.requires ?? []).map((n) => uidOf.get(n) ?? n), description: (s.description ?? '').replace(/\s+/g, ' ').trim() }));
}

/**
 * The catalogue's skills, a line each, in the order given (catalogueOrder): every one given, in full, however many the
 * person turned on. What is on is what they want used; what is off is not there.
 * @param {readonly { name: string, after: readonly string[], description: string }[]} skills
 */
export const catalogueLines = (skills) => skills.map((s) => catalogueLine(s));

/** One skill's line. @param {{ name: string, after: readonly string[], description: string }} s */
export const catalogueLine = (s) =>
  `- \`${s.name}\`${s.after.length ? ` (after ${s.after.map((n) => `\`${n}\``).join(', ')})` : ''}${s.description ? `: ${s.description}` : ''}`;

/**
 * Text for an agent with OpenFilm's commands as `run` types them here (`npx -y openfilm@latest`, the app's own by its
 * path): the system prompt's and OpenFilm's own skills' `openfilm …`, and a skill's written for a terminal, `npx openfilm …`
 * or `npx -y openfilm@latest …`, so an agent in the app runs the app's own. A skill read from its file says `openfilm`,
 * which is the command on the PATH where OpenFilm is installed and in the desktop app.
 * @param {string} text @param {string} run
 */
export const asRun = (text, run) => text.replace(/\bnpx (?:-y )?openfilm(?:@latest)?(?=[\s`'"]|$)/g, run).replace(/`openfilm(?=[\s`])/g, `\`${run}`);

/**
 * A skill as an agent reads it: its name, where its files are (only read: what a film uses is copied into the
 * project), what it builds on (`requires`: read those first), and its SKILL.md whole but its front matter, whose name
 * and description the agent has already (the tag says its full name, as every catalogue names it). Its parts marked
 * for a terminal or the app (src/system-prompt.mjs forWhere) as an agent there reads them.
 * @param {Skill} skill @param {import('./system-prompt.mjs').Where} [where]
 */
export function skillText(skill, where = 'terminal') {
  /* what it builds on by full name, where OpenFilm's own has it (a skill names those by their names alone) */
  const own = new Map(coreSkills().map((s) => [s.name, s.uid]));
  const requires = skill.requires?.length ? ` requires="${skill.requires.map((n) => own.get(n) ?? n).join(' ')}"` : '';
  const whole = readFileSync(skill.file, 'utf8').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
  const body = forWhere(whole, where);
  return `<skill name="${skill.uid}" folder="${skill.folder}"${requires}>\n${body}\n</skill>`;
}

/**
 * Add a skill to the person's own (`mine`): a folder on this computer, copied; or one fetched by the caller into
 * `from` (a GitHub or GitLab address, studio/server/fetch-repo.mjs). A folder holding several skills (each a folder
 * with a SKILL.md) adds them all. The same skill again (its uid: the same name from the same owner) is replaced; one of
 * the same name from another owner stays beside it, in a folder of its own. → the skills added.
 * Where each came from is kept beside them (skillOrigins).
 * @param {string} from @param {{ mine?: string, move?: boolean, origin?: SkillOrigin | null, covers?: Record<string, string> }} [opts]  `move`: the folder is
 *   moved rather than copied, being a download of the caller's or a project's own skill made the person's (moveToMine);
 *   `origin`: where it came from (default: the folder); null, nowhere else, as one made where it is (moveToMine)
 * @returns {Promise<Skill[]>}
 */
export async function addSkills(from, { mine = mySkillsDir(), move = false, origin = { from: 'folder', address: resolve(from) }, covers = {} } = {}) {
  const src = resolve(from);
  const one = readSkill(src, 'mine');
  const found = one ? [one] : skillsIn(src, 'mine').concat(skillsIn(join(src, PROJECT_SKILLS), 'mine'));
  if (!found.length) throw new Error(`There is no ${SKILL_FILE} or plugin.json in ${from}: it is not a skill or a plugin.`);
  /* each checked by the one standard before any is added: one that is not to be installed stops them all (src/plugin-check.mjs) */
  for (const skill of found) assertInstallable(skill.folder, skill.name);
  /* Validate all chosen covers before moving or replacing any skill. */
  const pictures = new Map(found.filter((s) => Object.hasOwn(covers, s.name)).map((s) => [s.name, coverPicture(covers[s.name])]));
  await mkdir(mine, { recursive: true });
  /** @type {Skill[]} */
  const added = [];
  const there = skillsIn(mine, 'mine');
  for (const skill of found) {
    const name = SKILL_NAME.test(skill.name) ? skill.name : nameFrom(basename(skill.folder)) || 'skill';
    /* its folder: the same skill's, else its name, else whose and its name when another owner's has that */
    const uid = skillUid('mine', skill.name, origin ?? undefined);
    const same = there.find((k) => k.uid === uid);
    let folderName = same ? basename(same.folder) : name;
    for (let n = 1; !same && existsSync(join(mine, folderName)); n++) folderName = n === 1 ? uid.replace('/', '-') : `${uid.replace('/', '-')}-${n}`;
    const to = join(mine, folderName);
    const staging = `${to}.adding-${process.pid}`;
    await rm(staging, { recursive: true, force: true });
    if (move && found.length === 1) await moveFolder(skill.folder, staging);
    else await cp(skill.folder, staging, { recursive: true, filter: (p) => basename(p) !== '.git' });
    const picture = pictures.get(skill.name);
    if (picture) writeSkillCover(staging, picture);
    /* the same skill is replaced: the one there goes to the trash, never deleted */
    if (existsSync(to)) await moveToTrash(to);
    await rename(staging, to);
    /* where it came from first: whose it is (its uid) is read from it */
    noteOrigins(mine, { [folderName]: origin ? { ...origin, added: new Date().toISOString() } : null });
    const kept = readSkill(to, 'mine');
    if (kept) added.push(kept);
  }
  return added;
}

/** A folder moved to another place: renamed, else (a project on another disk than the person's skills) copied, then removed. @param {string} from @param {string} to */
async function moveFolder(from, to) {
  try { await rename(from, to); } catch (e) {
    if (/** @type {any} */ (e)?.code !== 'EXDEV') throw e;
    await cp(from, to, { recursive: true });
    await rm(from, { recursive: true, force: true });
  }
}

/**
 * A project's own skill made the person's (its page's Move to my skills): its folder moved as it is from the project's
 * `skills/` into their skills folder, where every project has it, and its allowance in the project gone with it (one of
 * the person's needs none: projectSkillAllowed). One of theirs that it would replace (the same uid, `local/<name>`)
 * goes to the trash only with `replace`; else nothing moves and it throws, its `code` 'replaces'. → the skill it is now.
 * Reported 2026-12-14: one an agent made in a project's `skills/` was in no other project.
 * @param {Skill} skill one of `project`'s own @param {string} project the project's folder
 * @param {{ mine?: string, home?: string, replace?: boolean }} [opts] `home`: the Studio home whose prefs.json keeps allowances
 * @returns {Promise<Skill>}
 */
export async function moveToMine(skill, project, { mine = mySkillsDir(), home, replace = false } = {}) {
  if (skill.source !== 'project') throw new Error('Only a project\'s own skill is moved to your skills.');
  const inside = relative(resolve(project, PROJECT_SKILLS), resolve(skill.folder));
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('This skill is not in the project\'s skills folder.');
  const uid = skillUid('mine', skill.name);
  if (!replace && skillsIn(mine, 'mine').some((k) => k.uid === uid)) throw Object.assign(new Error(`One of your skills is ${uid} already.`), { code: 'replaces', uid });
  /* no origin kept: it was made where it was, and that folder is gone (its page would name a folder that is not there) */
  const [moved] = await addSkills(skill.folder, { mine, move: true, origin: null });
  if (!moved) throw new Error('The skill could not be moved.');
  allowProjectSkill(skill, project, false, home);
  return moved;
}

/**
 * A chosen raster picture, bounded before decoding; never an SVG or an arbitrary file. Its format is what its bytes
 * are, whatever type the browser gave it from the file's name (a JPEG named .png is still a JPEG). @param {string} data
 */
function coverPicture(data) {
  if (typeof data !== 'string' || data.length > 7 * 1024 * 1024) throw new Error('Skill cover exceeds 5 MB.');
  const match = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match) throw new Error('Skill cover must be a PNG, JPEG or WebP image.');
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.length > 5 * 1024 * 1024) throw new Error('Skill cover exceeds 5 MB.');
  const extension = pictureType(bytes);
  if (extension !== 'png' && extension !== 'jpg' && extension !== 'webp') throw new Error('Skill cover must be a PNG, JPEG or WebP image.');
  return { bytes, extension };
}

/* the name a cover chosen in OpenFilm is saved under: only such a file is removed when the cover changes */
const CHOSEN_COVER = /^openfilm-cover-[0-9a-f-]{36}\.(?:png|jpg|webp)$/;

/** Replace the metadata atomically. The previous cover's file goes only when OpenFilm saved it (CHOSEN_COVER); a
 * picture of the skill's own stays, as its content may use it.
 * @param {string} folder @param {{ bytes: Buffer, extension: string } | null} picture */
function writeSkillCover(folder, picture) {
  /* a plugin keeps how it is shown in its plugin.json, under OpenFilm's namespace; a skill in its openfilm.json */
  const plugin = existsSync(join(folder, 'plugin.json'));
  const metadataFile = join(folder, plugin ? 'plugin.json' : 'openfilm.json');
  /** @type {Record<string, any>} */
  let document = {};
  try { document = JSON.parse(readFileSync(metadataFile, 'utf8')); } catch (e) {
    if (plugin || /** @type {any} */ (e).code !== 'ENOENT') throw new Error(`Cannot update the ${plugin ? 'plugin\'s plugin.json' : 'skill\'s openfilm.json'}.`, { cause: e });
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error(`Cannot update the ${plugin ? 'plugin\'s plugin.json' : 'skill\'s openfilm.json'}.`);
  /** @type {Record<string, unknown>} */
  let metadata = document;
  if (plugin) {
    const extensions = document.extensions && typeof document.extensions === 'object' && !Array.isArray(document.extensions) ? document.extensions : (document.extensions = {});
    const ours = extensions['dev.openfilm'];
    metadata = ours && typeof ours === 'object' && !Array.isArray(ours) ? ours : (extensions['dev.openfilm'] = {});
  }
  const previous = metadata.cover;
  const file = picture ? `openfilm-cover-${randomUUID()}.${picture.extension}` : null;
  const temporary = join(folder, `.openfilm-${randomUUID()}.json`);
  let wrotePicture = false;
  try {
    if (picture && file) { writeFileSync(join(folder, file), picture.bytes, { flag: 'wx' }); wrotePicture = true; metadata.cover = file; }
    else delete metadata.cover;
    writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`, { flag: 'wx' });
    /* Rename replaces a metadata symlink itself, without writing through it to the source. */
    renameSync(temporary, metadataFile);
  } catch (e) {
    if (wrotePicture && file) rmSync(join(folder, file), { force: true });
    throw e;
  } finally { rmSync(temporary, { force: true }); }
  if (typeof previous === 'string' && previous !== file && CHOSEN_COVER.test(previous)) rmSync(join(folder, previous), { force: true });
}

/** One of the person's own by its uid, or by its name alone. @param {string} key @param {string} mine */
const mineBy = (key, mine) => skillsIn(mine, 'mine').find((s) => (key.includes('/') ? s.uid === key : s.name === key));

/** Change only a person's own installed skill. Null removes its cover: a picture of the skill's own stays.
 * @param {string} key its uid (or name) @param {string | null} cover @param {{ mine?: string }} [where] */
export function setSkillCover(key, cover, { mine = mySkillsDir() } = {}) {
  const skill = mineBy(key, mine);
  if (!skill) throw new Error('No personal skill with that name.');
  if (!realpathSync(skill.folder).startsWith(`${realpathSync(mine)}${sep}`)) throw new Error('The skill must be kept inside your skills folder.');
  writeSkillCover(skill.folder, cover === null ? null : coverPicture(cover));
  return readSkill(skill.folder, 'mine');
}

/**
 * @typedef {{ from: 'link' | 'folder', address: string, added?: string }} SkillOrigin
 *   where one of the person's skills came from: a GitHub or GitLab address, or a folder on this computer. One with
 *   none was made where it is (with the agent, or by hand).
 */

const ORIGINS = '.origins.json';

/** Where each of the person's skills came from, by its folder's name. @param {string} [mine] @returns {Record<string, SkillOrigin>} */
export function skillOrigins(mine = mySkillsDir()) {
  try {
    const raw = JSON.parse(readFileSync(join(mine, ORIGINS), 'utf8'));
    return Object.fromEntries(Object.entries(raw ?? {}).filter(([, o]) => (o?.from === 'link' || o?.from === 'folder') && typeof o.address === 'string'));
  } catch { return {}; }
}

/** Keep (or with null, forget) where skills came from. @param {string} mine @param {Record<string, SkillOrigin | null>} changes */
function noteOrigins(mine, changes) {
  const all = { ...skillOrigins(mine), ...changes };
  for (const [k, v] of Object.entries(all)) if (!v) delete all[k];
  try { writeFileSync(join(mine, ORIGINS), `${JSON.stringify(all, null, 2)}\n`); } catch { /* a skill without its origin is still a skill */ }
}

/**
 * Remove one of the person's own skills: to the recycle bin, where it can be taken back. → whether it was there.
 * @param {string} key its uid (or name) @param {{ mine?: string }} [where]
 */
export async function removeSkill(key, { mine = mySkillsDir() } = {}) {
  const skill = mineBy(key, mine);
  if (!skill || resolve(dirname(skill.folder)) !== resolve(mine)) return false;
  await recycle(skill.folder, 'skill');
  noteOrigins(mine, { [basename(skill.folder)]: null });
  return true;
}

/** How many bytes a folder holds (its .git left out). @param {string} dir */
export function folderSize(dir) {
  let total = 0;
  const walk = (/** @type {string} */ d) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === '.git') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { try { total += statSync(p).size; } catch { /* gone */ } }
    }
  };
  walk(dir);
  return total;
}

/**
 * The same walk, read without holding the event loop. `doctor` runs inside Studio too (Settings → Developer's Copy
 * report and the diagnostics file): a library on a network drive or a cold disk would hold the whole app for seconds
 * if the folders were read synchronously. The synchronous `folderSize` stays for the CLI's skill preview, which is
 * called synchronously by the desktop app and its tests.
 * @param {string} dir @returns {Promise<number>}
 */
export async function folderSizeAsync(dir) {
  let total = 0;
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    if (e.name === '.git') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await folderSizeAsync(p);
    else { try { total += (await stat(p)).size; } catch { /* gone */ } }
  }
  return total;
}

/**
 * Whether a folder holds a skill or a plugin (a SKILL.md, or a plugin's manifest: src/plugin-manifest.mjs), or several
 * (each a folder with one, or under skills/). @param {string} dir
 */
export function holdsSkills(dir) {
  if (existsSync(join(dir, SKILL_FILE)) || isPluginFolder(dir)) return true;
  return skillsIn(dir, 'mine').length > 0 || skillsIn(join(dir, PROJECT_SKILLS), 'mine').length > 0;
}
