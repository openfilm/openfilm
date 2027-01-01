/**
 * What an agent has in the chat besides its own program: its maker's skills and MCP servers (never touched), and of the
 * skills and MCP servers the person installed in the agent themselves only those they let into OpenFilm, one by one.
 * Each agent is told by its own switch, for that session only: the person's own configuration is never written, nor
 * the folder the agent signs in from.
 *
 *   Claude Code   `_meta.claudeCode.options.settings` (for that session, above the person's own): `skillOverrides`
 *                 turning each of the person's own skills off, and `deniedMcpServers` their own MCP servers (claude.ai's
 *                 connectors stay).
 *   Codex         CODEX_CONFIG turning each of the person's own skills off by its file (`skills.config`), and their own
 *                 MCP servers (`mcp_servers.<name>.enabled: false`, the rest of each left as it is).
 *   OpenCode      OPENCODE_CONFIG_CONTENT: `permission.skill` denying every skill but its own and those let in, and
 *                 `mcp.<name>.enabled: false` (merged with the person's).
 *   Qwen Code     a system-defaults file of the app's (QWEN_CODE_SYSTEM_DEFAULTS_PATH): `skills.disabled`,
 *                 `mcp.excluded`. Its lists merge with the person's own.
 *   Copilot       `--disable-mcp-server` for the person's own servers; it has no way to hide a skill, so it keeps all of
 *                 the person's.
 *   Pi            none: it has no skills of its own.
 * CodeBuddy, Cursor, Kimi, MiniMax Code, DeepSeek Harness and AtomCode are not told anything: they have the person's skills and
 * servers as in their own terminal. A system-defaults file the person set themselves is left as it is.
 *
 * OpenFilm's skills reach every agent one way, the app's own as any other: by name in its conversation (the catalogue,
 * skillCatalogueFor, told by agent-context.mjs), each read with `openfilm skill <name>…` when a task needs it. None is
 * put among an agent's own skills, so however many the person has, an agent's every request carries a catalogue of one
 * length, and a skill turned on or off is told in the conversation, in a note with the next message.
 *
 * Which are the person's own is read from where each agent keeps them; its maker's are elsewhere or marked (Claude
 * Code's skills/synced/ from claude.ai and its claude.ai connectors, Codex's .system skills, OpenAI's plugins and the
 * servers its own apps put in its configuration). Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
/* by its file URL: import() takes no Windows path (`D:\…`) */
const skillsLib = () => import(pathToFileURL(require.resolve('openfilm/skills')).href);
const connectorsLib = () => import(pathToFileURL(require.resolve('openfilm/connectors')).href);

/** The agents whose own skills can be hidden in OpenFilm (byok: the app's own agent, Pi). */
export const FILTERED_AGENTS = Object.freeze(['claude', 'codex', 'opencode', 'qwen', 'openfilm', 'byok']);
/** The agents whose own MCP servers can be hidden in OpenFilm. */
export const MCP_AGENTS = Object.freeze(['claude', 'codex', 'opencode', 'qwen', 'copilot']);
/** The agents a person can have installed skills of their own in (ownSkills), in the order they are looked through. */
export const SKILL_AGENTS = MCP_AGENTS;


/* ── what the person let in ──────────────────────────────────────────────── */

/**
 * The app's record (`<dataDir>/skills.json`): `allowed[agent]`, the person's own skills let into OpenFilm, and
 * `mcp[agent]`, their own MCP servers let in, each by name.
 */
export function skillStore(dataDir) {
  const file = join(dataDir, 'skills.json');
  const read = () => { try { const raw = JSON.parse(readFileSync(file, 'utf8')); return { allowed: raw.allowed ?? {}, mcp: raw.mcp ?? {} }; } catch { return { allowed: {}, mcp: {} }; } };
  const names = (list) => (Array.isArray(list) ? list.filter((n) => typeof n === 'string') : []);
  const set = (field, agent, name, on) => {
    const data = read();
    const now = new Set(names(data[field][agent]));
    if (on) now.add(name); else now.delete(name);
    data[field][agent] = [...now].sort();
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  };
  return {
    allowed: (agent) => names(read().allowed[agent]),
    setAllowed: (agent, name, on) => set('allowed', agent, name, on),
    mcpAllowed: (agent) => names(read().mcp[agent]),
    setMcpAllowed: (agent, name, on) => set('mcp', agent, name, on),
  };
}

/* ── the person's own skills, as each agent keeps them ───────────────────── */

const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
/** JSON with comments (OpenCode's .jsonc) */
const readJsonc = (file) => {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  try { return JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s ?? '').replace(/,(\s*[}\]])/g, '$1')); } catch { return null; }
};
/** each folder in `dir` with a SKILL.md, read (name, description, folder, file) */
async function skillFolders(dir, { except = [] } = {}) {
  const { readSkill } = await skillsLib();
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => !n.startsWith('.') && !except.includes(n)).flatMap((n) => {
    const folder = join(dir, n);
    if (!isDir(folder)) return [];
    const skill = readSkill(folder, 'mine');
    return skill ? [{ name: skill.name, dirName: n, description: skill.description, folder, file: skill.file, ...(isOurs(skill) ? { ours: true } : {}) }] : [];
  });
}

/**
 * OpenFilm's own skill for agents in a terminal (the repository's skills/openfilm: "run `npx openfilm`, read the
 * manual"), installed in an agent: in the app it is never wanted, as the app tells the agent the same, and its `npx`
 * would contradict it. Never shown, never let in.
 */
export const isOurs = (skill) => skill.name === 'openfilm' && /\bOpenFilm\b/.test(skill.description ?? '');
/** the folder and each above it, to the root */
const upFrom = (cwd) => { const out = []; for (let up = resolve(cwd); ; up = dirname(up)) { out.push(up); if (up === dirname(up)) break; } return out; };
const subdirs = (dir) => { try { return readdirSync(dir); } catch { return []; } };

/**
 * The skills the person installed in an agent themselves (not its maker's), for the project in `cwd`: `[{ name,
 * dirName, description, folder, file }]`, each once by name. `env`: the person's shell (CLAUDE_CONFIG_DIR, CODEX_HOME…).
 */
export async function ownSkills(agent, { cwd = '', env = {}, home = homedir() } = {}) {
  const claudeHome = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  const codexHome = env.CODEX_HOME || join(home, '.codex');
  /* from the project up to the person's home, not into it or past it (on Windows a temp folder is inside a home) */
  const project = (subs) => { const up = cwd ? upFrom(cwd) : []; const at = up.indexOf(home); return (at < 0 ? up : up.slice(0, at)).flatMap((d) => subs.map((s) => join(d, s))); };
  /** @type {string[]} */
  let dirs = [];
  switch (agent) {
    case 'claude':
      dirs = [join(claudeHome, 'skills'), ...project(['.claude/skills'])];
      break;
    case 'codex': {
      dirs = [join(codexHome, 'skills'), join(home, '.agents', 'skills'), ...project(['.agents/skills', '.codex/skills'])];
      /* plugins from marketplaces not OpenAI's: cache/<marketplace>/<plugin>/<version>/skills */
      const cache = join(codexHome, 'plugins', 'cache');
      for (const market of subdirs(cache).filter((m) => !/^openai/i.test(m))) {
        for (const plugin of subdirs(join(cache, market))) for (const version of subdirs(join(cache, market, plugin))) dirs.push(join(cache, market, plugin, version, 'skills'));
      }
      break;
    }
    case 'opencode': {
      const config = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode');
      dirs = [join(home, '.claude', 'skills'), join(home, '.agents', 'skills'), join(config, 'skill'), join(config, 'skills'),
        ...project(['.claude/skills', '.agents/skills', '.opencode/skill', '.opencode/skills'])];
      break;
    }
    case 'qwen': dirs = [join(env.QWEN_HOME || join(home, '.qwen'), 'skills'), join(home, '.agents', 'skills'), ...project(['.qwen/skills', '.agents/skills'])]; break;
    case 'copilot': dirs = [join(env.COPILOT_HOME || join(home, '.copilot'), 'skills'), join(home, '.agents', 'skills'), ...project(['.github/skills', '.agents/skills', '.claude/skills'])]; break;
    default: return [];
  }
  const seen = new Map();
  for (const dir of dirs) {
    /* Claude Code's synced/ is claude.ai's (Anthropic's), and Codex's .system its own: their makers' */
    for (const skill of await skillFolders(dir, { except: ['synced'] })) if (!seen.has(skill.name)) seen.set(skill.name, skill);
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* ── the person's own MCP servers ────────────────────────────────────────── */

/** what a server is, in a few words: the program it runs, or the host it is at */
function serverDetail(config) {
  if (typeof config?.url === 'string' || typeof config?.httpUrl === 'string') { try { return new URL(config.url ?? config.httpUrl).host; } catch { return String(config.url ?? config.httpUrl).slice(0, 60); } }
  const command = Array.isArray(config?.command) ? config.command[0] : config?.command;
  return typeof command === 'string' ? basename(command) : '';
}

/** Codex's config.toml: each `[mcp_servers.<name>]` and its command and url (its other keys and its tables left). */
export function codexServers(toml) {
  const out = [];
  let current = null;
  for (const line of String(toml ?? '').split(/\r?\n/)) {
    const head = /^\s*\[\s*mcp_servers\.("(?:[^"\\]|\\.)*"|[\w-]+)\s*\]\s*$/.exec(line);
    if (head) { current = { name: head[1].startsWith('"') ? JSON.parse(head[1]) : head[1], config: {} }; out.push(current); continue; }
    if (/^\s*\[/.test(line)) { current = null; continue; }
    const kv = current && /^\s*(command|url)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/.exec(line);
    if (kv) current.config[kv[1]] = kv[2].startsWith('"') ? JSON.parse(kv[2]) : kv[2].slice(1, -1);
  }
  return out;
}

/* a server Codex's own apps (Codex, ChatGPT) put in its configuration, or that runs from its own folders: its maker's */
const OPENAI_SERVER = /(?:^|\/)(?:Codex|ChatGPT)[^/]*\.app(?:\/|$)|\/\.codex\/|codex-runtimes/i;

/**
 * The MCP servers the person added to an agent themselves (not its maker's), as its settings have them for the
 * project in `cwd`: `[{ name, detail }]` (detail: the program it runs, or its host), each once by name.
 */
export function ownMcpServers(agent, { cwd = '', env = {}, home = homedir() } = {}) {
  /** @type {Array<[string, any]>} */
  let found = [];
  const entries = (obj) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.entries(obj) : []);
  switch (agent) {
    case 'claude': {
      const state = readJson(env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home, '.claude.json'));
      found = [...entries(state?.mcpServers), ...entries(cwd ? state?.projects?.[resolve(cwd)]?.mcpServers : null), ...entries(cwd ? readJson(join(cwd, '.mcp.json'))?.mcpServers : null)];
      break;
    }
    case 'codex': {
      let toml = '';
      try { toml = readFileSync(join(env.CODEX_HOME || join(home, '.codex'), 'config.toml'), 'utf8'); } catch { /* none */ }
      found = codexServers(toml).filter((s) => !OPENAI_SERVER.test(`${s.config.command ?? ''} ${s.config.url ?? ''}`)).map((s) => [s.name, s.config]);
      break;
    }
    case 'opencode': {
      const config = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode');
      const files = [join(config, 'opencode.json'), join(config, 'opencode.jsonc'), ...(cwd ? [join(cwd, 'opencode.json'), join(cwd, 'opencode.jsonc')] : [])];
      found = files.flatMap((f) => entries(readJsonc(f)?.mcp));
      break;
    }
    case 'qwen': found = [join(env.QWEN_HOME || join(home, '.qwen'), 'settings.json'), ...(cwd ? [join(cwd, '.qwen', 'settings.json')] : [])].flatMap((f) => entries(readJson(f)?.mcpServers)); break;
    case 'copilot': found = entries(readJson(join(env.COPILOT_HOME || join(home, '.copilot'), 'mcp-config.json'))?.mcpServers); break;
    default: return [];
  }
  const seen = new Map();
  for (const [name, config] of found) if (name && !seen.has(name)) seen.set(name, { name, detail: serverDetail(config) });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* ── a session's switches ────────────────────────────────────────────────── */

/**
 * The folders of links the app made before for an agent's OpenFilm skills (`<dataDir>/agent-skills`), each gone once
 * no session has used it for two days, as they went then: an app of before running beside this one may still use one.
 * Links are removed before their folder, never anything they point at. Looked at once a process.
 */
const linksSwept = new Set();
function sweepLinkFolders(/** @type {string} */ dataDir) {
  if (!dataDir || linksSwept.has(dataDir)) return;
  linksSwept.add(dataDir);
  const base = join(dataDir, 'agent-skills');
  for (const name of subdirs(base)) {
    try { if (Date.now() - statSync(join(base, name)).mtimeMs > 2 * 24 * 60 * 60_000) removeLinks(join(base, name)); } catch { /* in use, or gone */ }
  }
  try { if (!subdirs(base).length) rmSync(base, { recursive: true, force: true }); } catch { /* in use */ }
}

/** A folder of links removed: its links first, never anything they point at. */
function removeLinks(/** @type {string} */ dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) unlinkSync(path);
    else if (entry.isDirectory()) removeLinks(path);
  }
  rmSync(dir, { recursive: true, force: true });
}

/** A system-defaults file of the app's for this session (Qwen Code's), named by what it says: the same file for the same settings. */
function defaultsFile(dir, name, settings) {
  const text = `${JSON.stringify(settings, null, 2)}\n`;
  const file = join(dir, name.replace(/\.json$/, `-${createHash('sha256').update(text).digest('hex').slice(0, 12)}.json`));
  if (!existsSync(file)) { mkdirSync(dir, { recursive: true }); writeFileSync(file, text); }
  return file;
}

/**
 * What a session of `agent` is started with for its skills and MCP servers: `{ claude?, codexConfig?, env?, args?,
 * connectors?, log }` (agents.mjs puts each where it goes). `log`: what the turn log says of it (agents.mjs
 * `opened.skills`). `allowed`, `mcpAllowed`: the person's own let in, by name.
 * `connectors`: those in its environment, as its conversation is told them (agent-context.mjs), each by its command's
 * word and its name.
 * @param {string} agent
 * `dataDir`: the app's data; `mine`: the person's own skills folder (openfilm/skills mySkillsDir); `prefsHome`: the
 * Studio home whose prefs.json says which official skills are installed and which skills are off.
 * `connectorsFor`: the connectors signed in, at their doors (connectors.mjs forSession); none without it.
 * `browserFor`: the browser's door of the session's project (browser-door.mjs doorFor): not a tool of the agent's but
 * where its `openfilm browser …` commands go (BROWSER_DOOR_ENV), as a plugin's actions are commands and never tools.
 * @param {{ cwd: string, env?: Record<string, string>, dataDir: string, mine?: string, prefsHome?: string, allowed?: string[],
 *   mcpAllowed?: string[], home?: string, signal?: AbortSignal, connectorsFor?: (servers: Array<{ name: string, plugin: string, type: string }>, signal?: AbortSignal) => Promise<Array<{ name: string, type: string, url: string }>>,
 *   browserFor?: (signal?: AbortSignal) => Promise<{ name: string, title?: string, type: string, url: string } | null> }} o
 */
export async function sessionSkills(agent, o) {
  sweepLinkFolders(o.dataDir);
  const [given, on, browser] = await Promise.all([
    skillsOf(agent, o), connectorsLib().then((c) => c.connectorServers(o.prefsHome, o.mine ? { mine: o.mine } : {}), () => []),
    o.browserFor ? o.browserFor(o.signal).catch(() => null) : null,
  ]);
  /* the connectors on (openfilm/connectors connectorServers: OpenFilm's, the Community's, the person's own) that the
     person signed in to in OpenFilm, each at its door here
     (connectors.mjs forSession), never with credentials of its own */
  const connectors = on.length && o.connectorsFor ? await o.connectorsFor(on, o.signal).catch(() => []) : [];
  if (!connectors.length && !browser) return given;
  /* neither is a tool: each is a command (`openfilm <connector> <tool>`, openfilm/src/connector-cli.mjs; `openfilm
     browser …`), its door in the session's environment, and what a connector does is read when a task needs it */
  return {
    ...given,
    env: {
      ...given.env,
      ...(connectors.length ? { [CONNECTORS_ENV]: JSON.stringify(connectors.map((c) => ({ name: c.name, plugin: c.plugin, title: c.title ?? c.name, url: c.url }))) } : {}),
      ...(browser ? { [BROWSER_DOOR_ENV]: browser.url } : {}),
    },
    ...(connectors.length ? { connectors: connectorEntries(connectors) } : {}),
    log: { ...given.log, ...(connectors.length ? { connectors: connectors.map((c) => c.name) } : {}), ...(browser ? { browser: true } : {}) },
  };
}

/** Where a session's connectors are, each `{ name, plugin, title, url }` (openfilm/src/connector-cli.mjs CONNECTORS_ENV). */
export const CONNECTORS_ENV = 'OPENFILM_CONNECTORS';

/** A session's connectors as its conversation is told them: each by its command's word and its name. @param {Array<{ name: string, plugin?: string, title?: string }>} connectors */
export const connectorEntries = (connectors) => connectors.map((c) => ({ name: c.plugin ?? c.name, title: c.title ?? c.name }));

/** Where a session's `openfilm browser …` commands reach its project's tabs: the door's address (browser-door.mjs). */
export const BROWSER_DOOR_ENV = 'OPENFILM_BROWSER_DOOR';

/**
 * The skills an agent is given now, as its conversation's catalogue lists them (openfilm/skills skillCatalogue: each
 * by its uid, what it builds on, what it is for), in the catalogue's order (catalogueOrder: OpenFilm's own, then the
 * project's, the person's, those installed). Asked again for each message, so a plugin or a skill turned on or off
 * since is told in the conversation (agent-context.mjs), never by changing a system prompt. Of a plugin that is off,
 * nothing: its skills are not given. `mine`: the person's skills folder they are read from, where a skill they ask an
 * agent for goes (openfilm/skills mineLine).
 * @param {{ cwd: string, mine?: string, prefsHome?: string }} o
 * @returns {Promise<{ skills: Array<{ name: string, after: string[], description: string }>, mine: string }>}
 */
export async function skillCatalogueFor({ cwd, mine, prefsHome }) {
  const { givenCatalogue, mySkillsDir } = await skillsLib();
  const folder = mine ?? mySkillsDir();
  return { skills: givenCatalogue({ project: cwd, mine: folder, ...(prefsHome ? { home: prefsHome } : {}) }), mine: folder };
}

/** @param {string} agent @param {Parameters<typeof sessionSkills>[1]} o */
async function skillsOf(agent, { cwd, env = {}, dataDir, allowed = [], mcpAllowed = [], home = homedir() }) {
  const filtered = FILTERED_AGENTS.includes(agent);
  const base = { allowed: [...allowed], mcpAllowed: [...mcpAllowed], filtered, mcpFiltered: MCP_AGENTS.includes(agent) };
  /* the app's own agent has no skills nor MCP servers of its own to hide */
  if ((!filtered && !MCP_AGENTS.includes(agent)) || agent === 'openfilm' || agent === 'byok') return { log: base };
  const hidden = filtered ? (await ownSkills(agent, { cwd, env, home })).filter((s) => s.ours || !allowed.includes(s.name)) : [];
  const mcpHidden = MCP_AGENTS.includes(agent) ? ownMcpServers(agent, { cwd, env, home }).filter((s) => !mcpAllowed.includes(s.name)).map((s) => s.name) : [];
  const log = { ...base, hidden: hidden.map((s) => s.name), mcpHidden };
  switch (agent) {
    case 'claude': {
      /* by its folder's name, as Claude Code names the person's own skills: its front matter's name may be one of its
         maker's too (a skill-creator of the person's beside Anthropic's), and that one stays */
      const skillOverrides = Object.fromEntries(hidden.map((s) => [s.dirName, 'off']));
      const settings = { skillOverrides, deniedMcpServers: mcpHidden.map((serverName) => ({ serverName })) };
      return { claude: { settings }, log: { ...log, settings } };
    }
    case 'codex':
      return {
        codexConfig: { skills: { config: hidden.map((s) => ({ path: s.file, enabled: false })) }, ...Object.fromEntries(mcpHidden.map((n) => [`mcp_servers.${n}.enabled`, false])) },
        log,
      };
    case 'opencode': {
      const skill = { '*': 'deny', 'customize-opencode': 'allow', ...Object.fromEntries(allowed.map((n) => [n, 'allow'])) };
      const mcp = Object.fromEntries(mcpHidden.map((n) => [n, { enabled: false }]));
      return { env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { skill }, ...(mcpHidden.length ? { mcp } : {}) }) }, log };
    }
    case 'qwen': {
      const variable = 'QWEN_CODE_SYSTEM_DEFAULTS_PATH';
      if (env[variable]) return { log: { ...log, filtered: false, mcpFiltered: false, unfiltered: `${variable} is the person's own` } };
      const settings = { skills: { disabled: hidden.map((s) => s.name) }, ...(mcpHidden.length ? { mcp: { excluded: mcpHidden } } : {}) };
      return { env: { [variable]: defaultsFile(join(dataDir, 'agent-config'), 'qwen-defaults.json', settings) }, log: { ...log, settings } };
    }
    case 'copilot':
      return { args: mcpHidden.flatMap((n) => ['--disable-mcp-server', n]), log };
    default:
      return { log };
  }
}

/** Two JSON configurations as one: objects merged key by key, the second's other values winning. */
export function mergeConfig(a, b) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return b;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return b ?? a;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? mergeConfig(out[k], v) : v;
  return out;
}
