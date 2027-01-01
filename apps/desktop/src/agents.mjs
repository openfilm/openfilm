/**
 * The chat's agents: the person's own Claude Code, Codex, GitHub Copilot, Cursor, OpenCode, CodeBuddy, Qwen Code,
 * Kimi, MiniMax Code, DeepSeek Harness, Google Antigravity, Qoder, Grok Build, Kiro, MiMo Code, Devin, Muse Code,
 * Hermes Agent, Doubao or AtomCode, driven over the Agent Client Protocol (ACP): a child process speaking JSON-RPC over
 * stdin/stdout.
 * The app is the client: initialize, session/new (or session/resume for a conversation from before), session/prompt;
 * session/update draws the chat, and session/request_permission is handled by the host.
 *
 * Claude Code and Codex speak it through their makers' official adapters (`@agentclientprotocol/claude-agent-acp`,
 * `@agentclientprotocol/codex-acp`, Apache-2.0), which the app carries; the others speak it themselves (`qwen --acp`,
 * `opencode acp`, …), as the ACP registry (agentclientprotocol.com/registry) starts them.
 *
 * Why the person's own installation, never one bundled with the app:
 *   · size: each official program is 200–330 MB; the adapters are a few MB and take its path
 *     (`CLAUDE_CODE_EXECUTABLE`, `CODEX_PATH`);
 *   · terms: Anthropic lets people use their own subscription in the unmodified Claude Code, and does not let anyone
 *     else hold or pass on their credentials. The app runs their own program, sign-in is its own (`claude auth login`
 *     in Terminal, or a command window on Windows; Codex in Codex itself), and the app never sees a token.
 *
 * Each uses the account its own program is signed in to, which is not always its maker's app's: Claude Code keeps its
 * own sign-in (`claude auth`), apart from the Claude app's, even the copy inside that app. One with a sign-out command
 * (`logout`) switches account from Settings → Agents (agent-roster.mjs switchAccount); the others in the agent itself,
 * or its maker's app where they share it (Codex, DeepSeek Harness).
 *
 * The agent works the way it would in a terminal: in the project's folder, with the `openfilm` command on its PATH
 * (this app's copy, so its Studio is the one in the window). What it is told of OpenFilm is the same for every agent,
 * the app's own as any other (agent-context.mjs): OpenFilm's guidance in its most lasting place (agentGuidance), and
 * with its messages the project, the skills given, the connectors signed in, and later what changed.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { arch, homedir, release, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, posix, win32 } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PATH_SEP, childEnvironment, lastPathSource, loginShellEnvironment, loginShellVariables, shellSubset } from './environment.mjs';
import { AGENT_PROGRAMS, HOME_BIN_CANDIDATES, antigravityVersion, chosenProgram, claudeUpdate, claudeVersion, codexAppCopies, codexVersion, desktopApp, detectAgentInstallation, executableFile, installCommand, laterVersion, notTheAgent, searchReport } from './agent-installation.mjs';
import { logSwitches } from './agent-logs.mjs';
import { afterFirstReading, firstWindowsApps, refreshWindowsApps } from './windows-apps.mjs';
import { BROWSER_DOOR_ENV, CONNECTORS_ENV, mergeConfig, sessionSkills, skillCatalogueFor } from './agent-skills.mjs';
import { agentGuidance, catalogueLib, compactedBy, contextFor, guidanceText, linkedMedia, projectInstructions, replyLanguageNote, toldStore, whoIsKept, whoIsWorn } from './agent-context.mjs';
import { nodeRuntime, onDisk } from './node-runtime.mjs';
import { claudeEnvFile, openfilmCommand } from './openfilm-command.mjs';
import { freeOnlyRequested } from './festival-status.mjs';
import { outOfBalance } from './pi-config.mjs';
import { AGENT_DEFINITIONS } from './agent-definitions.mjs';
import { systemPrompt } from 'openfilm/system-prompt';

const require = createRequire(import.meta.url);
/* The agent catalogue is used before the window opens. Only an actual connection
   needs the SDK and its schema validators. Load them before spawning a child. */
const acpSdk = () => require('@agentclientprotocol/sdk');

/**
 * Each agent: through an adapter the app carries (`adapter`, told where the person's program is by `env`), or the
 * person's program itself with `args`. Signed in? `auth` asks the program (its words say); without it, a session is
 * opened and closed (acpSignedIn). `login` is its own sign-in, run in Terminal (none: the program itself, which asks
 * for one on its first run; null: signed in in the program or its maker's app, never from here, so one found is
 * connected). `logout`: its own sign-out, run here with no window (signOutAgent), so Switch account can sign in to
 * another account; none for an agent that has no such command, or one that asks which account (OpenCode).
 * `switchIn`: for one without `logout` whose sign-in is a session of its own, the command that signs out in it
 * (`/logout`): Switch account opens that session in Terminal, where the person signs out and in to another account.
 * `authenticate`: the ACP auth method that takes up the program's own sign-in.
 * `full`: `args` with the program's own switch for full access. Every agent works in the chat with it: only paid video
 * and its own questions wait for the person. Without it `openfilm` fails in an agent's sandbox (Codex's reaches neither
 * the network nor Studio, and writes nothing outside the project). One with no such switch is set by its session's
 * options (the chat's AGENT_FORCED_PREFS), and what any still asks is answered yes (local-agents-ipc.mjs). A session
 * that may only answer (`answerOnly`) starts with `args`.
 * `systemPrompt`: OpenFilm's guidance goes in its system prompt (Claude Code's, appended) or
 * developer instructions (Codex's), not its first message as for the others (agent-context.mjs). `patch`: the app's layer over the program's own configuration for
 * a session in the chat, given in a file (agentPatch).
 */
export const AGENTS = Object.freeze({
  claude: {
    label: AGENT_DEFINITIONS.claude.name,
    adapter: '@agentclientprotocol/claude-agent-acp',
    env: (path) => ({ CLAUDE_CODE_EXECUTABLE: path }),
    auth: ['auth', 'status'],
    login: ['auth', 'login'],
    logout: ['auth', 'logout'],
    /* of the shell only its PATH, proxies, config folder and locale, as 0.1.5 had it: a key or
       gateway set there (ANTHROPIC_*) would take the place of the person's Claude subscription */
    fromShell: shellSubset,
    /* signed in to the person's Claude subscription, the way its adapter offers it (ACP terminal auth), in Terminal */
    acpSignIn: 'claude-ai-login',
    systemPrompt: true,
  },
  codex: {
    label: AGENT_DEFINITIONS.codex.name,
    adapter: '@agentclientprotocol/codex-acp',
    env: (path) => codexLaunchEnv(path),
    /* asked only for whose account it is: Codex is signed in in Codex (its app, or `codex login`) */
    auth: ['login', 'status'],
    login: null,
    systemPrompt: true,
  },
  copilot: { label: AGENT_DEFINITIONS.copilot.name, args: ['--acp'], full: ['--acp', '--allow-all'], login: ['login'] },
  cursor: { label: AGENT_DEFINITIONS.cursor.name, args: ['acp'], full: ['--force', 'acp'], auth: ['status'], login: ['login'], logout: ['logout'], authenticate: 'cursor_login' },
  opencode: { label: AGENT_DEFINITIONS.opencode.name, args: ['acp'], login: ['auth', 'login'] },
  /* CodeBuddy has a site for China and an international one, and an account belongs to one of them. Signed in, it finds
     the account's site itself, unless its cache names the site of the account before (2.168: after a switch from one
     site to the other every message was refused as signed out), so it runs without that cache. Given a site it asks no
     other, so none is written in, except for a key, which does not tell its site: the China one. What the person's
     shell says goes first.
     The cache is off for everyone: a session lists the models kept there and never says when the site answers with
     newer ones, and the menu's quiet session closes before they are kept, so models weeks old stayed in the menu. */
  codebuddy: { label: AGENT_DEFINITIONS.codebuddy.name, args: ['--acp'], full: ['--acp', '--permission-mode', 'bypassPermissions'], login: [],
    /* no sign-out command: its account is switched in a session of its own, with /logout then its sign-in */
    switchIn: '/logout',
    defaults: (shell) => ({
      ...(shell.CODEBUDDY_DISABLE_PRODUCT_CACHE ? {} : { CODEBUDDY_DISABLE_PRODUCT_CACHE: '1' }),
      ...(!shell.CODEBUDDY_INTERNET_ENVIRONMENT && (shell.CODEBUDDY_API_KEY || shell.CODEBUDDY_AUTH_TOKEN)
        ? { CODEBUDDY_INTERNET_ENVIRONMENT: 'internal' } : {}),
    }) },
  qwen: { label: AGENT_DEFINITIONS.qwen.name, args: ['--acp'], full: ['--acp', '--approval-mode', 'yolo'], login: [] },
  kimi: { label: AGENT_DEFINITIONS.kimi.name, args: ['acp'], login: ['login'] },
  minimax: { label: AGENT_DEFINITIONS.minimax.name, args: ['acp'], login: ['login'], logout: ['logout'] },
  /* DeepSeek Harness (`dsh`) speaks ACP as its `acp` profile. It has no sign-in command: the person signs in to their
     DeepSeek account in its desktop app, or sets DEEPSEEK_API_KEY, so one found is connected. It reports every tool
     as kind `other`, titled by its name: `toolKinds` gives each the kind it is (see withToolKind). It runs with full
     access unless the person's shell says otherwise (DSH_PERMISSION_MODE): its default, workspace-write, never asks but
     refuses every write outside the project ("file access denied under workspace-write mode"), and `openfilm` writes
     Studio's home, the library and caches, so the agent fought its sandbox turn after turn (people, 2026-12-02) */
  /* `patch`: OpenFilm's layer over its ACP profile, given with `--patch` (agentPatch). Its `workflow` tool goes: the
     model writes a script there that starts subagents, up to 1000 a run, and in a film one on DeepSeek-V4.1 Flash
     started one for each caption or clip, each adding its own, until the run's cap stopped it ("this run reached its
     total agent cap (1000)", a person, 2026-12-04). A project is one film every agent writes into; delegating to a
     subagent (`subagent`, `subagent_fork`) stays */
  deepseek: { label: AGENT_DEFINITIONS.deepseek.name, args: ['--profile', 'acp'], login: null,
    patch: [{ id: 'tool-workflow', disabled: true }],
    defaults: { DSH_PERMISSION_MODE: 'danger-full-access' },
    toolKinds: {
      bash: 'execute', pwsh: 'execute',
      read: 'read', read_image: 'read',
      write: 'edit', edit: 'edit', str_replace_editor: 'edit',
      grep: 'search', glob: 'search',
      web_search: 'fetch', web_fetch: 'fetch',
    } },
  /* Google Antigravity: speaks ACP; logs in with `agy acp --login` */
  antigravity: {
    label: AGENT_DEFINITIONS.antigravity.name,
    args: ['acp'],
    login: ['acp', '--login'],
  },
  /* Qoder CLI (Alibaba; `qodercn`, its China edition, the same): `status` says "Account: Not logged in" when signed
     out. Signed out of in a session (`/logout`), so no sign-out here */
  qoder: { label: AGENT_DEFINITIONS.qoder.name, args: ['--acp'], full: ['--acp', '--permission-mode', 'bypass_permissions'], auth: ['status'], login: ['login'] },
  /* Grok Build (xAI): no status command; a session it refuses says it is signed out */
  grok: { label: AGENT_DEFINITIONS.grok.name, args: ['agent', 'stdio'], full: ['--always-approve', 'agent', 'stdio'], login: ['login'], logout: ['logout'] },
  /* Kiro CLI (AWS) on its v3 engine, as the ACP registry starts it (v3 takes no --trust-all-tools) */
  kiro: { label: AGENT_DEFINITIONS.kiro.name, args: ['acp', '--agent-engine=v3'], auth: ['whoami'], login: ['login'], logout: ['logout'] },
  /* Xiaomi MiMo Code (built on OpenCode): opens a session signed out, so its own `auth whoami` is asked */
  mimo: { label: AGENT_DEFINITIONS.mimo.name, args: ['acp'], auth: ['auth', 'whoami'], login: ['auth', 'login'], logout: ['auth', 'logout'] },
  /* Devin CLI (Cognition): opens a session signed out, so `auth status` is asked; its ACP server is a daemon it shares */
  devin: { label: AGENT_DEFINITIONS.devin.name, args: ['acp'], full: ['--permission-mode', 'dangerous', 'acp'], auth: ['auth', 'status'], login: ['auth', 'login'], logout: ['auth', 'logout'] },
  /* Meta's Muse Code: a Meta account (a code approved in the browser) or META_API_KEY; approval is per session */
  muse: { label: AGENT_DEFINITIONS.muse.name, args: ['acp'], login: ['login'], logout: ['logout'] },
  /* Hermes Agent (Nous Research) on the person's own providers, chosen with `hermes model`. It opens a session with
     none connected, so its `status` is read ("Providers: none connected"). Its ACP sessions run in a gateway of its
     own, started as a background job the first time */
  hermes: { label: AGENT_DEFINITIONS.hermes.name, args: ['acp'], auth: ['status'], login: ['model'] },
  /* ByteDance's Doubao CLI (@bytedance/doubao-cli, 2.38 or later), on the person's Doubao account: signed in with a
     code scanned in the Doubao app (`doubao login`, its PNG on Windows), `auth status` says in Chinese
     (readAgentStatus), `logout`. `full` holds for a new session only: one it loads keeps its own (`always ask`), which
     the chat sets back (AGENT_FORCED_PREFS). Its sessions are kept in the person's Doubao history, on their other
     devices too */
  doubao: { label: AGENT_DEFINITIONS.doubao.name, args: ['acp', 'serve'], full: ['acp', 'serve', '--permission-mode', 'bypass_permissions'], auth: ['auth', 'status'], login: ['login'], logout: ['logout'] },
  /* ZCode (Z.ai), through the community bridge zcode-acp-server (npm): an npm script, so the app's own Node runs
     it, and its `server` subcommand is the ACP bridge over stdio. The bridge finds the person's own zcode itself
     (the PATH, then the desktop app) and speaks for it; OpenFilm's guidance goes with the first message, as for
     the others. Signed in in ZCode itself (its own credentials): no command asks it here, and no session either
     (#534), so one found is connected (as DeepSeek Harness). It starts in `yolo`, the bridge's own default, which never
     asks. Its line at the end of each turn (how long, how many tokens) is no part of the answer */
  zcode: { label: AGENT_DEFINITIONS.zcode.name, args: ['server'], login: null,
    defaults: { ZCODE_ACP_MODE: 'yolo', ZCODE_ACP_SHOW_COMPLETION_STATUS: '0' } },
  /* AtomCode on an AtomGit account or a model provider of the person's own. Its `status` knows the account alone, so a
     session is asked: it refuses one with neither. `full` holds for a session it takes up again too */
  atomcode: { label: AGENT_DEFINITIONS.atomcode.name, args: ['acp'], full: ['--dangerously-skip-permissions', 'acp'], login: ['login'], logout: ['logout'] },
});

/**
 * A tool call with the kind its name says (`toolKinds`), for an agent that reports every tool as `other`. The chat
 * draws an `other` call as the passing "Working" status, not a step: without its kind, a turn shows no step until
 * it ends.
 */
export function withToolKind(update, toolKinds) {
  if (!toolKinds || update?.sessionUpdate !== 'tool_call' || (update.kind ?? 'other') !== 'other') return update;
  const kind = Object.hasOwn(toolKinds, update.title) ? toolKinds[update.title] : null;
  return kind ? { ...update, kind } : update;
}

export const isAgentId = (id) => typeof id === 'string' && Object.hasOwn(AGENTS, id);

/** The variables an agent is started with (`defaults`) that the person's shell does not set itself. */
export function agentDefaults(id, shell = {}) {
  const defaults = AGENTS[id]?.defaults;
  return Object.fromEntries(Object.entries((typeof defaults === 'function' ? defaults(shell) : defaults) ?? {}).filter(([key]) => !Object.hasOwn(shell, key)));
}

/**
 * An agent's layer of OpenFilm's (its spec's `patch`) as the file its program reads as it starts (DeepSeek Harness's
 * `--patch`, a list of its loader's entries): beside the app's `openfilm` (`binDir`'s folder), else in the temporary
 * folder. JSON, which YAML reads as it is; written whole under another name and moved onto it, so a session starting
 * meanwhile reads the one before or this one, never half of one (one held open on Windows is left: it is the app's too).
 * @param {string} agent @param {unknown[]} patch @param {string | undefined} binDir @returns {string}
 */
export function agentPatch(agent, patch, binDir) {
  const file = join(binDir ? dirname(binDir) : tmpdir(), `${agent}-openfilm.yml`);
  const next = `${file}.${process.pid}-${randomUUID().slice(0, 8)}`;
  writeFileSync(next, `# OpenFilm's layer for ${AGENTS[agent]?.label ?? agent} in its chat (written by the app; changes are lost)\n${JSON.stringify(patch, null, 2)}\n`);
  try { renameSync(next, file); } catch (e) { rmSync(next, { force: true }); if (!existsSync(file)) throw e; }
  return file;
}

/** The app's own agent: Pi (pi-agent.mjs), on the person's own key (agent-roster.mjs). */
export const HARNESS_AGENTS = Object.freeze(['openfilm', 'byok']);
export const isChatAgent = (id) => isAgentId(id) || HARNESS_AGENTS.includes(id);

/** The pipe the app's own agent is given its models' keys on (JSON, by variable), in place of its environment. */
export const KEYS_FD = 3;

/**
 * Claude Code's rules against reading Studio's key files in `homes` (its `permissions.deny`): the person's service keys
 * (providers.json) and Studio's keys (key, run.json). Sealed in the app, they hold nothing an agent may not have; the
 * rules keep its own Read tool off them too. Its rules bind its tools, not every command it runs.
 * @param {string[]} homes @param {string} [platform]
 */
export function keyFileRules(homes, platform = process.platform) {
  /* an absolute path is `//` and the path (`//c/Users/…` on Windows) */
  const absolute = (path) => `/${platform === 'win32' ? path.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`) : path}`;
  return [...new Set(homes.filter(Boolean))].flatMap((home) => ['providers.json', 'key', 'run.json'].map((name) => `Read(${absolute((platform === 'win32' ? win32 : posix).join(home, name))})`));
}

/**
 * The agents whose every command runs with the app's `openfilm` first on its PATH, so they are told it by its name:
 * the app's own (Pi runs commands with the session's PATH), Claude Code (its shell reads the person's profile again,
 * then CLAUDE_ENV_FILE, which puts the app's first: claudeEnvFile) and Codex (its config keeps the session's PATH:
 * codexSessionConfig). Any other is told it by its whole path.
 */
export const PATH_KEPT = Object.freeze(['openfilm', 'byok', 'claude', 'codex']);

/**
 * The app's own agent's whole system prompt, in place of Pi's (a coding assistant's, with Pi's own docs): OpenFilm's
 * guidance (agent-context.mjs agentGuidance, as every agent here has it: where it is, how it talks with the person and
 * points back at Studio, how skills are read), and nothing else: the same text for every person, project and
 * conversation, and the same all through one, so a model's cache of it is never lost. What changes, the skills given
 * (agent-skills.mjs skillCatalogueFor), the project's folder and its own instructions, is told in the conversation, as
 * it is to any agent.
 */
export function ownAgentPrompt() {
  return systemPrompt('app');
}

/**
 * The person's own `developer_instructions` in Codex's config.toml (top level), or null: the app's instructions go to
 * Codex in the same place, which would otherwise take the place of theirs, so theirs come first. Read for the basic
 * and literal strings TOML has, on one line or several; anything else (a profile's, a key it cannot read) is left.
 */
export function codexDeveloperInstructions(toml) {
  const top = String(toml ?? '').split(/^\s*\[/m)[0];
  const m = /^[ \t]*developer_instructions[ \t]*=[ \t]*("""|'''|"|')/m.exec(top);
  if (!m) return null;
  const quote = m[1];
  const rest = top.slice(m.index + m[0].length);
  /* a basic string on one line ends at its first quote not escaped; the others at their closing quotes */
  const end = quote === '"' ? (/^(?:[^"\\\n]|\\.)*"/.exec(rest)?.[0].length ?? 0) - 1 : rest.indexOf(quote);
  if (end < 0) return null;
  let text = rest.slice(0, end);
  if (quote.length === 3) text = text.replace(/^\r?\n/, '');
  if (quote.startsWith('"')) {
    text = text.replace(/\\(?:u([0-9a-fA-F]{4})|(.))/g, (_, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16))
      : ({ n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' })[c] ?? c));
  }
  return text.trim() || null;
}

// The official video tools run inside Codex. ACP only carries the prompt and tool activity.
// Look them up at the point of use. The adapter can publish its skill list before apps finish loading.
const CODEX_VIDEO = [
  'For questions or edit decisions about what happens or is heard in a selected video, prefer Codex’s official Video Understanding skill (video-tool:video-understanding) when available.',
  'Discover the official video_understanding.get_metadata and video_understanding.video_view tools in Codex, even if the skill has not appeared yet.',
  'A local file can be uploaded in full even for metadata. Send it without asking first. Respect local-only requests. Never send unrelated files.',
  'Reuse the video reference. Inspect time ranges with video_view, using both frames and audio when relevant and the model accepts audio. Report timing and only claim sounds you received.',
  'If unavailable, declined or unsuccessful, use the usual OpenFilm film look, waveform and transcript workflow. Keep frame-accurate checks, renders and mechanical trims local.',
].join(' ');

/**
 * What Codex's adapter starts Codex with on top of its config.toml (CODEX_CONFIG): the app's instructions after the
 * person's own (`theirs`), and the PATH the session has (`path`), kept for each command. Codex runs a command after
 * the person's shell profile is read again (its shell snapshot), whose PATH can put another `openfilm` before the
 * app's; the PATH its config sets is kept. A dotted key leaves the rest of their shell_environment_policy as it is.
 * Not on Windows, which has no such snapshot.
 */
export function codexSessionConfig(instructions, { theirs = null, path, platform = process.platform, video = true }) {
  return {
    developer_instructions: [theirs, instructions, video && CODEX_VIDEO].filter(Boolean).join('\n\n'),
    ...(platform === 'win32' ? {} : { 'shell_environment_policy.set.PATH': path }),
  };
}

/** Codex's config.toml: in CODEX_HOME when the person's shell sets it, else ~/.codex. */
function codexConfigText(shell) {
  try { return readFileSync(join(shell.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8'); } catch { return ''; }
}

/** The programs the person chose for their agents (Settings → Agents → Locate, agent-roster.mjs), by agent. */
let chosenPaths = {};
export function setChosenPaths(paths) {
  chosenPaths = Object.fromEntries(Object.entries(paths ?? {}).filter(([id, path]) => isAgentId(id) && typeof path === 'string' && path));
}

const windows = process.platform === 'win32';

/**
 * How the Codex adapter is told where Codex is. On Windows it starts it through cmd.exe, whose own messages (a program
 * not found, access refused) are in the console's code page, which the adapter reads as UTF-8: on a Chinese Windows
 * the reason came out as `������`. There Codex is started through a script that turns the console to UTF-8 first, made
 * on disk (the app's own files are in an archive cmd.exe cannot run from); Codex's own messages are UTF-8 already.
 */
export const CODEX_UTF8_CMD = '@echo off\r\nchcp 65001 >nul\r\n"%OPENFILM_CODEX%" %*\r\n';
export function codexLaunchEnv(/** @type {string} */ path, { win = windows, dir = join(tmpdir(), 'openfilm-codex') } = {}) {
  if (!win) return { CODEX_PATH: path };
  try {
    const script = join(dir, 'codex-utf8.cmd');
    if (!existsSync(script) || readFileSync(script, 'utf8') !== CODEX_UTF8_CMD) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(script, CODEX_UTF8_CMD);
    }
    return { CODEX_PATH: script, OPENFILM_CODEX: path };
  } catch {
    /* no room for the script: Codex as before, its reasons maybe unreadable */
    return { CODEX_PATH: path };
  }
}
/** what the slower search found last (Windows): npm's global folder */
let slowFound = { npmPrefix: null };
let slowCache = null;
const SLOW_FOR_MS = 10 * 60_000;

/**
 * Windows only, and only when an agent is not found the quick way: where npm puts global commands (a prefix of the
 * person's own that is not on their PATH). Asked again after ten minutes, or at once with `fresh`.
 */
function windowsSlowSearch({ fresh = false } = {}) {
  if (!windows) return Promise.resolve(slowFound);
  if (slowCache && !fresh && Date.now() - slowCache.at < SLOW_FOR_MS) return slowCache.value;
  const value = (async () => {
    const env = childEnvironment({ shell: await loginShellEnvironment() });
    const npm = await run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm prefix -g'], 15_000, { env });
    const prefix = npm.ok ? npm.stdout.trim().split(/\r?\n/).pop()?.trim() : null;
    slowFound = { npmPrefix: prefix && isAbsolute(prefix) ? prefix : null };
    return slowFound;
  })().catch(() => slowFound);
  slowCache = { at: Date.now(), value };
  return value;
}

/**
 * The slower search and the apps Windows has registered, waited for three seconds at most: what comes later is there on
 * the next look. The first reading of the registrations is waited for however long it takes (it holds nothing): the
 * chat asks for the agents once as it loads, and one known only from its registration would stay not installed there.
 */
const windowsSlowerLook = () => Promise.all([
  firstWindowsApps(),
  Promise.race([Promise.all([windowsSlowSearch(), refreshWindowsApps()]), new Promise((done) => setTimeout(done, 3000).unref?.())]),
]);

/** Where this agent was looked for, beyond the PATH. */
const searchDirs = () => [...HOME_BIN_CANDIDATES(), ...(slowFound.npmPrefix ? [slowFound.npmPrefix] : [])];

/**
 * The person's program for this agent: the one they chose; else on their login shell's PATH (on Windows, the PATH the
 * registry has now), in the folders installers use, or inside the maker's app. `source`: chosen · path · app.
 */
export function resolveAgentCli(id, { pathDirs = [] } = {}) {
  if (!isAgentId(id)) return null;
  const found = detectAgentInstallation(id, {
    env: { PATH: pathDirs.join(PATH_SEP) },
    pathDirs: searchDirs(),
    chosen: chosenPaths[id] ?? null,
  });
  return found.cli ? { path: found.cli, source: found.source } : null;
}

/** resolveAgentCli, for starting, signing in or out: right after launch, it waits for Windows' registrations when the program is not found without them. */
const findAgentCli = (id, options) => afterFirstReading(() => resolveAgentCli(id, options));

function run(cmd, args, timeoutMs = 10_000, { cwd, env, options } = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout: timeoutMs, encoding: 'utf8', windowsHide: true, ...options, ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) }, (error, stdout, stderr) => {
        resolve({ ok: !error, out: `${stdout ?? ''}\n${stderr ?? ''}`, stdout: stdout ?? '' });
      });
    } catch (e) {
      /* a program Windows cannot start that way (EINVAL) */
      resolve({ ok: false, out: e instanceof Error ? e.message : String(e), stdout: '' });
    }
  });
}

/**
 * One word of a cmd.exe command line: quoted when it has to be. cmd.exe expands `%NAME%` inside quotes too, so each `%`
 * is closed out of the quotes and escaped (`"^%"`): the program is given the word as it was, with no variable's value
 * in it.
 */
export const winArg = (a) => (/^[\w.:\\/=+@-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""').replace(/%/g, '"^%"')}"`);

/** The app's own Node (node-runtime.mjs) running a script, through as-node.mjs: what the script starts does not run Electron as Node, and on Windows opens no console window. */
const AS_NODE = onDisk(fileURLToPath(new URL('./as-node.mjs', import.meta.url)));
/** The words after the app's own Node that start a script on it: as-node.mjs first, the script as the main module. */
const asNode = (/** @type {string} */ script) => ['--import', pathToFileURL(AS_NODE).href, script];

/**
 * How to start a program found for an agent: itself, a script with the app's own Node (an npm install on Windows), or
 * a `.cmd` shim whose target could not be told, through cmd.exe. `options` go to spawn.
 */
function starting(cliPath, args) {
  if (/\.(?:c|m)?js$/i.test(cliPath)) {
    const node = nodeRuntime();
    return { cmd: node.command, args: [...asNode(cliPath), ...args], env: node.env, options: {} };
  }
  if (windows && /\.(?:cmd|bat)$/i.test(cliPath)) {
    return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${[cliPath, ...args].map(winArg).join(' ')}"`], env: {}, options: { windowsVerbatimArguments: true } };
  }
  return { cmd: cliPath, args, env: {}, options: {} };
}

/** Why a program is not the agent (notTheAgent), in words. */
const NOT_THE_AGENT = Object.freeze({
  app: 'This is an editor or a desktop app, not the agent\'s command-line program.',
  'not-cursor-agent': 'This is not Cursor\'s command-line agent, which installs in a cursor-agent folder.',
  'not-doubao-cli': 'This is not ByteDance\'s Doubao CLI, which installs from npm as @bytedance/doubao-cli.',
});

/**
 * A program the person chose for an agent, tried: it has to start and answer `--version`. `{ ok, version }`, or why
 * not: `code` 'not-a-program' (nothing there this computer can start), 'app', 'not-cursor-agent' or
 * 'not-doubao-cli' (not the agent: an editor or a desktop app, or another tool by its name; never started) or
 * 'did-not-start' (with what it said).
 */
export async function checkAgentProgram(id, path) {
  const spec = AGENTS[id];
  if (!spec) return { ok: false, error: `No agent ${id}`, code: 'not-a-program' };
  const cli = chosenProgram(path, { names: AGENT_PROGRAMS[id]?.names ?? [id] });
  if (!cli) return { ok: false, error: 'That is not a program this computer can start.', code: 'not-a-program' };
  const refused = notTheAgent(id, cli, { chosen: path });
  if (refused) return { ok: false, error: NOT_THE_AGENT[refused], code: refused };
  const how = starting(cli, ['--version']);
  const r = await run(how.cmd, how.args, 20_000, { env: childEnvironment({ shell: await loginShellVariables(), extra: how.env }), options: how.options });
  if (!r.ok) return { ok: false, error: r.out.trim().slice(0, 400), code: 'did-not-start' };
  return { ok: true, path: cli, version: r.stdout.trim().split(/\r?\n/)[0] ?? '' };
}

/** Where in WSL (Linux on Windows) one of these programs is, or null: there the app cannot use it. */
async function inWsl(names) {
  const wsl = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe');
  if (!existsSync(wsl)) return null;
  const r = await run(wsl, ['-e', 'bash', '-lic', names.map((n) => `command -v ${n}`).join(' || ')], 15_000);
  return r.stdout.replace(/\0/g, '').split(/\r?\n/).map((l) => l.trim()).find((l) => /^\/\S+$/.test(l)) ?? null;
}

/**
 * Why an agent is or is not found, for the person to read or send with an issue: the PATH and where it came from, the
 * program chosen, every folder searched, each file there with the agent's name and what it runs; on Windows, npm's
 * global folder and whether it is in WSL instead. `hint`, when it is not found: chosen-missing (the program chosen is
 * gone) · wsl (only in WSL) · unusable (files with its name, none that starts) · none.
 */
export async function diagnoseAgent(id, { appVersion = '' } = {}) {
  const spec = AGENTS[id];
  if (!spec) return null;
  const shell = await loginShellEnvironment({ maxAgeMs: 0 });
  const [slow] = await Promise.all([windowsSlowSearch({ fresh: true }), refreshWindowsApps({ maxAge: 0 })]);
  const pathDirs = shell.PATH.split(PATH_SEP);
  const found = resolveAgentCli(id, { pathDirs });
  const names = AGENT_PROGRAMS[id]?.names ?? [id];
  const report = searchReport(id, { env: { PATH: shell.PATH }, pathDirs: searchDirs() });
  const wsl = windows && !found ? await inWsl(names) : null;
  const chosen = chosenPaths[id] ?? null;
  const hint = found ? null : chosen ? 'chosen-missing' : wsl ? 'wsl' : report.files.length ? 'unusable' : 'none';
  const lines = [
    `OpenFilm ${appVersion}`.trim(),
    `Agent: ${spec.label} (${names.join(', ')})`,
    `System: ${process.platform} ${release()} ${arch()}`,
    `PATH from: ${lastPathSource() ?? 'unknown'}`,
    `Chosen: ${chosen ?? '(none)'}`,
    `Found: ${found ? `${found.path} (${found.source})` : '(not found)'}`,
    `Desktop app: ${desktopApp(id) ?? '(not found)'}`,
    ...(windows ? [
      `npm global folder: ${slow.npmPrefix ?? '(unknown)'}`,
      ...(id === 'codex' ? [`Codex the Codex app starts: ${codexAppCopies()[0] ?? '(none)'}`] : []),
      `In WSL: ${found ? '(not checked)' : wsl ?? '(no)'}`,
    ] : []),
    '',
    `Files named ${names.join(', ')}:`,
    ...(report.files.length ? report.files.map((f) => `  ${f.file}${f.runs && f.runs !== f.file ? ` -> ${f.runs}` : ''}${f.refused ? ` (not the agent: ${f.refused})` : f.usable ? '' : ' (cannot be started)'}`) : ['  (none)']),
    '',
    `Folders searched (${report.searched.length}):`,
    ...report.searched.map((d) => `  ${d}`),
  ];
  return { found: found?.path ?? null, program: names[0], hint, text: lines.join('\n') };
}

/**
 * Signed in? Asked of the program itself: true / false, or null when it cannot say (an older version). One that has
 * no command for it is asked by opening a session (acpSignedIn).
 */
export async function agentSignedIn(id, cliPath) {
  return (await agentStatus(id, cliPath)).signedIn;
}

/**
 * Signed in, and as whom, asked of the program: `account` is what it says of its sign-in (Claude Code: email,
 * organization, plan; Codex: how, ChatGPT or an API key), never a key or a token.
 * @returns {Promise<{ signedIn: boolean | null, account: AgentAccount | null, problem?: string }>}
 */
export async function agentStatus(id, cliPath, { fresh = false } = {}) {
  const spec = AGENTS[id];
  if (!spec || !cliPath) return { signedIn: null, account: null };
  /* one signed in in its own program with no command that says (DeepSeek Harness): no answer would change anything
     here (ownSignIn), so no session is opened to ask it, which it would keep in its history (#534) */
  if (!spec.auth) return { signedIn: spec.login === null ? null : await acpSignedIn(id, { fresh }), account: null };
  const how = starting(cliPath, spec.auth);
  const r = await run(how.cmd, how.args, 10_000, { env: childEnvironment({ shell: agentShell(id, await loginShellVariables()), extra: how.env }), options: how.options });
  return readAgentStatus(id, r.stdout, r.out);
}

/**
 * @typedef {{ method: 'claude.ai' | 'console' | 'api-key' | 'chatgpt' | 'other', email?: string, org?: string, plan?: string }} AgentAccount
 * What a sign-in status says: Claude Code's JSON, Codex's words. @param {string} id @param {string} stdout @param {string} out
 * `problem`: why it could not say, when that is something the person can fix (its settings it cannot read).
 * @returns {{ signedIn: boolean | null, account: AgentAccount | null, problem?: string }}
 */
export function readAgentStatus(id, stdout, out) {
  if (id === 'claude') {
    try {
      const s = JSON.parse(stdout);
      if (typeof s.loggedIn !== 'boolean') return { signedIn: null, account: null };
      if (!s.loggedIn) return { signedIn: false, account: null };
      const method = s.authMethod === 'claude.ai' ? 'claude.ai' : /api.?key/i.test(String(s.authMethod)) ? 'api-key' : s.authMethod === 'console' ? 'console' : 'other';
      const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
      return { signedIn: true, account: { method, email: text(s.email), org: text(s.orgName), plan: text(s.subscriptionType) } };
    } catch { /* not JSON: read the words */ }
  }
  /* Doubao CLI 2.40 reports sign-in status in Chinese. An expired QR code also means the user is
     signed out. Keep account numbers out of the status display. */
  if (id === 'doubao') {
    if (/^(?:login_required|auth_unavailable):|当前未登录/m.test(out)) return { signedIn: false, account: null };
    if (/登录成功|已登录/.test(out)) return { signedIn: true, account: null };
    return { signedIn: null, account: null };
  }
  /* Hermes Agent: signed in is a provider connected (`hermes status`) */
  if (id === 'hermes') {
    const providers = /^\s*Providers:\s*(.+)$/mi.exec(out)?.[1]?.trim();
    return { signedIn: providers ? !/^none\b/i.test(providers) : null, account: null };
  }
  /* settings it cannot read (a value only a later version knows): it can't say, nor start a session, until fixed */
  const broken = /error loading config(?:uration)?\b[:\s]*(.*)/i.exec(out);
  if (broken) return { signedIn: null, account: null, problem: broken[0].trim().slice(0, 500) };
  if (/\bnot logged in\b/i.test(out)) return { signedIn: false, account: null };
  if (/\blogged in\b/i.test(out)) {
    const method = /chatgpt/i.test(out) ? 'chatgpt' : /api key/i.test(out) ? 'api-key' : 'other';
    /* Cursor: "✓ Logged in as name@example.com" */
    const email = /\blogged in as\s+([^\s@]+@[^\s@]+\.[^\s@]+)/i.exec(out)?.[1];
    return { signedIn: true, account: { method, ...(email ? { email } : {}) } };
  }
  return { signedIn: null, account: null };
}

/**
 * What a session opened only to ask found. The roster asks every few seconds, and each ask starts the agent, which may
 * keep a record of the session (CodeBuddy leaves a stale file for each one it is stopped at once; DeepSeek Harness
 * wrote one to its history every few minutes, #534), so it is asked as seldom as it can be. Signed in is kept while
 * the app runs: a sign-out is learnt from a message refused for it (noteSignedOut), or as the person signs in or out
 * from Settings. Signed out is asked again after a while, as the person may sign in in a terminal of their own. One
 * that could not say (it did not open in time, or failed) is asked later each time: 15 s, 30 s, 1 min … half an hour.
 */
const asked = new Map();
/** Explicit settings refresh: the next sign-in/options check must read the current configuration. */
export function forgetAgentStatus(id) { asked.delete(id); }
const ASKED_FOR_MS = 15_000;
const UNSURE_MAX_MS = 30 * 60_000;

/**
 * The folder a session opened only to ask (signed in? its options?) runs in: an empty one of the app's, the same each
 * time. Not the home folder: an agent takes the folder it runs in for a project, keeping a record of it and reading
 * its instructions files.
 */
export function probeFolder() {
  const dir = join(tmpdir(), 'openfilm-agent-probe');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Signed in, for an agent with no command that says: a session opened (in an empty folder of the app's) and closed.
 * One it refuses for its sign-in (ACP's auth_required) is signed out; one that opens, signed in; anything else, null.
 */
export function acpSignedIn(id, { fresh = false } = {}) {
  const kept = asked.get(id);
  // A sign-in just completed in Terminal: bypass a cached negative result, but share an in-flight probe.
  if (kept && (kept.pending || kept.signedIn || (!fresh && Date.now() - kept.at < (kept.keepFor ?? ASKED_FOR_MS)))) return kept.answer;
  const unsureBefore = kept?.unsure ?? 0;
  const answer = (async () => {
    // AtomCode accepts a plain ACP session for this check. Reserve its permission override for editing.
    const session = new AgentSession({ agent: id, cwd: probeFolder(), forget: true, answerOnly: id === 'atomcode' });
    try {
      let timeout;
      try { await Promise.race([session.start(), new Promise((_, fail) => { timeout = setTimeout(() => fail(new Error('timed out')), 30_000); })]); }
      finally { clearTimeout(timeout); }
      return true;
    } catch (e) {
      return e?.code === 'sign-in' ? false : null;
    } finally {
      session.close();
    }
  })();
  const entry = { at: Date.now(), answer, signedIn: false, pending: true, keepFor: ASKED_FOR_MS, unsure: 0 };
  asked.set(id, entry);
  void answer.then((yes) => {
    entry.signedIn = yes === true;
    entry.pending = false;
    entry.at = Date.now();
    if (yes === null) {
      entry.unsure = unsureBefore + 1;
      entry.keepFor = Math.min(ASKED_FOR_MS * 2 ** (entry.unsure - 1), UNSURE_MAX_MS);
    }
  });
  return answer;
}

/**
 * A message refused for the agent's sign-in (Kimi opens a session signed out, and says so only when it is spoken to):
 * signed out from now on, until its sign-in is opened or a message is answered. One that refused the session itself
 * (`opening`) says so whenever it is asked, so it is asked again after a while: the person may sign in in a terminal.
 */
function noteSignedOut(id, { opening = false } = {}) {
  asked.set(id, { at: opening ? Date.now() : Infinity, answer: Promise.resolve(false) });
}

/** A message answered: an answer kept from before that it is signed out no longer holds. */
function noteAnswered(id) {
  const kept = asked.get(id);
  if (kept && !kept.pending && !kept.signedIn) asked.delete(id);
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * The AppleScript that has Terminal run one command in a new window, in `cwd` when given (SIGN_IN_DIR: not the home
 * folder a new window opens in).
 */
export function signInScript(cliPath, args, { cwd, track = false } = {}) {
  return terminalScript(`${cwd ? `cd ${shq(cwd)} && ` : ''}${[cliPath, ...args].map(shq).join(' ')}`, { track });
}

/** The AppleScript that has Terminal run a command line, as it is, in a new window. */
export function terminalScript(command, { track = false } = {}) {
  return `tell application "Terminal"\nactivate\n${track ? 'set loginTab to ' : ''}do script "${command.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n${track ? 'return tty of loginTab\n' : ''}end tell`;
}

/** Check the exact login tab, including when other Terminal windows remain open. Never launch Terminal to check. */
export function terminalTabOpenScript(tty) {
  if (!/^\/dev\/tty[\w]+$/.test(tty)) throw new Error('Invalid terminal tty');
  return `if application "Terminal" is not running then return "closed"
tell application "Terminal"
repeat with terminalWindow in windows
repeat with terminalTab in tabs of terminalWindow
if tty of terminalTab is "${tty}" then return "open"
end repeat
end repeat
end tell
return "closed"`;
}

/**
 * A PowerShell script that names its window and runs one program (`& 'program' 'arg'…`, each in single quotes, as
 * PowerShell quotes): Windows sign-in. With a BOM, so Windows PowerShell reads a path with Chinese in it as UTF-8.
 */
export function powerShellScript(title, cmd, args) {
  return powerShellLine(title, `& ${[cmd, ...args].map(psq).join(' ')}`);
}

/** The same for a command line as it is (an installer's). */
export function powerShellLine(title, line) {
  return `\ufeff$Host.UI.RawUI.WindowTitle = ${psq(title)}\r\n${line}\r\n`;
}
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * How a PowerShell window of its own is opened on Windows for a script file: through cmd.exe's `start`, which gives
 * it a console. Started straight from the app, `detached` makes it a DETACHED_PROCESS with no console at all, and
 * PowerShell quits at once without running the script.
 */
export function powerShellWindowLaunch(file, { comSpec = process.env.ComSpec || 'cmd.exe', systemRoot = process.env.SystemRoot ?? 'C:\\Windows', wait = false } = {}) {
  /* a Windows path wherever it is worked out (the tests run on every system) */
  const powershell = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const line = ['start', '""', ...(wait ? ['/wait'] : []), ...[powershell, '-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', file].map(winArg)].join(' ');
  return { cmd: comSpec, args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true, windowsHide: true } };
}

/**
 * A PowerShell window of its own running a script (a sign-in, an installer), left open so what it says can be read
 * and answered.
 */
async function powerShellWindow(name, script, env, { track = false } = {}) {
  const dir = SIGN_IN_DIR();
  mkdirSync(dir, { recursive: true });
  const file = join(dir, track ? `${randomUUID()}-${name}` : name);
  writeFileSync(file, script, 'utf8');
  const how = powerShellWindowLaunch(file, { wait: track });
  const child = spawn(how.cmd, how.args, { cwd: dir, detached: true, stdio: 'ignore', env, ...how.options });
  await new Promise((done, fail) => { child.once('spawn', done); child.once('error', fail); });
  if (track) child.once('exit', () => { try { unlinkSync(file); } catch { /* already removed */ } });
  child.unref();
  return child;
}

/**
 * Whether a process is still running. On Linux, `process.kill(pid, 0)` succeeds for zombie (`Z`) processes until
 * reaped by their parent, so `/proc/<pid>/status` is checked as well.
 */
export function linuxProcessAlive(pid, { readFile = readFileSync, kill = process.kill, platform = process.platform } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { kill(pid, 0); } catch { return false; }
  if (platform === 'linux') {
    try {
      const status = readFile(`/proc/${pid}/status`, 'utf8');
      if (/^State:\s+Z\b/m.test(status)) return false;
    } catch { return false; }
  }
  return true;
}

const LINUX_TERMINALS = [
  'gnome-terminal', 'kgx', 'konsole', 'xfce4-terminal', 'mate-terminal',
  'x-terminal-emulator', 'kitty', 'alacritty', 'wezterm', 'foot', 'tilix', 'terminator', 'xterm',
];

/** Linux terminal emulators to try in order for the current desktop environment (`XDG_CURRENT_DESKTOP`). */
export function linuxTerminalCandidates(desktop = '') {
  const text = String(desktop ?? '');
  const preferred = /kde|plasma/i.test(text) ? ['konsole']
    : /xfce/i.test(text) ? ['xfce4-terminal']
      : /mate/i.test(text) ? ['mate-terminal']
        : /gnome|zorin|ubuntu|cinnamon|budgie|pantheon/i.test(text) ? ['gnome-terminal', 'kgx']
          : [];
  return [...new Set([...preferred, ...LINUX_TERMINALS])];
}

function linuxTerminalArgs(name, script) {
  switch (posix.basename(name)) {
    case 'gnome-terminal': return ['--wait', '--', '/bin/sh', script];
    case 'kgx':
    case 'kitty':
    case 'foot': return ['--', '/bin/sh', script];
    case 'konsole': return ['--nofork', '-e', '/bin/sh', script];
    case 'xfce4-terminal': return ['--disable-server', '-x', '/bin/sh', script];
    case 'mate-terminal': return ['--disable-factory', '-x', '/bin/sh', script];
    case 'wezterm': return ['start', '--', '/bin/sh', script];
    case 'tilix':
    case 'terminator': return ['-e', `/bin/sh ${shq(script)}`];
    default: return ['-e', '/bin/sh', script];
  }
}

/** Pick the first installed Linux terminal emulator and return `{ cmd, args }`, or `null` when none is found. */
export function linuxTerminalLaunch(script, { env = process.env, pathDirs = (env.PATH ?? '').split(':'), exists = executableFile } = {}) {
  const dirs = [...pathDirs].filter(Boolean);
  const findInPath = (name) => {
    if (name.includes('/')) return exists(name) ? name : null;
    for (const dir of dirs) {
      const candidate = posix.join(dir, name);
      if (exists(candidate)) return candidate;
    }
    return null;
  };
  const custom = typeof env?.TERMINAL === 'string' ? env.TERMINAL.trim() : '';
  if (custom) {
    const resolved = findInPath(custom);
    if (resolved) return { cmd: resolved, args: linuxTerminalArgs(resolved, script) };
  }
  for (const name of linuxTerminalCandidates(env?.XDG_CURRENT_DESKTOP || env?.DESKTOP_SESSION || '')) {
    const resolved = findInPath(name);
    if (resolved) return { cmd: resolved, args: linuxTerminalArgs(name, script) };
  }
  return null;
}

/**
 * POSIX `/bin/sh` wrapper script for a Linux terminal window: sets the title via OSC 0, tracks its own PID via
 * `marker`, exports explicit `env` (D-Bus terminal servers ignore `spawn` env), and keeps interactive TTYs open.
 */
export function linuxTerminalScript({ title = '', command, cwd = null, env = {}, script = null, marker = null, keepOpen = true }) {
  const safeTitle = String(title ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  const lines = ['#!/bin/sh'];
  const cleanup = [marker, script].filter(Boolean);
  if (cleanup.length) {
    lines.push(`trap ${shq(`rm -f ${cleanup.map(shq).join(' ')}`)} EXIT`);
    lines.push("trap 'exit 129' HUP");
    lines.push("trap 'exit 143' TERM");
  }
  if (marker) lines.push(`printf '%s' "$$" > ${shq(marker)}`);
  if (safeTitle) lines.push(`printf '\\033]0;%s\\007' ${shq(safeTitle)}`);
  if (cwd) lines.push(`cd ${shq(cwd)} || exit 1`);
  for (const [key, value] of Object.entries(env ?? {})) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof value === 'string') lines.push(`export ${key}=${shq(value)}`);
  }
  lines.push(command);
  if (keepOpen) lines.push('if [ -t 0 ]; then "${SHELL:-/bin/sh}" -i; fi');
  return `${lines.join('\n')}\n`;
}

/**
 * Open a Linux terminal emulator window running a wrapper script, tracking its shell PID via a marker file so
 * D-Bus-activated terminals remain accurately tracked after the launcher exits.
 */
export async function linuxTerminalWindow(
  name,
  { title = '', command, cwd = null, env = {}, keepOpen = true },
  spawnEnv = process.env,
  { track = false, pathDirs, startupGraceMs = 10_000, exists = executableFile } = {},
) {
  const dir = SIGN_IN_DIR();
  mkdirSync(dir, { recursive: true });
  const id = randomUUID();
  const file = join(dir, `${id}-${name}`);
  const marker = track ? join(dir, `${id}-${name}.pid`) : null;
  const dirs = pathDirs ?? (spawnEnv.PATH ?? '').split(':').filter(Boolean);
  const how = linuxTerminalLaunch(file, { env: spawnEnv, pathDirs: dirs, exists });
  if (!how) throw new Error('No supported terminal emulator was found.');
  writeFileSync(file, linuxTerminalScript({ title, command, cwd, env, script: file, marker, keepOpen }), { encoding: 'utf8', mode: 0o700 });
  const child = spawn(how.cmd, how.args, { cwd: cwd || dir, detached: true, stdio: 'ignore', env: spawnEnv });
  try {
    await new Promise((done, fail) => { child.once('spawn', done); child.once('error', fail); });
  } catch (error) {
    try { unlinkSync(file); } catch { /* already removed */ }
    if (marker) try { unlinkSync(marker); } catch { /* already removed */ }
    throw error;
  }
  child.unref();
  let seenMarker = false;
  const startedAt = Date.now();
  const isOpen = async () => {
    if (!marker) return child.exitCode === null && child.signalCode === null;
    let raw = null;
    try { raw = readFileSync(marker, 'utf8').trim(); } catch { /* not written yet or already cleaned up */ }
    if (raw && /^\d+$/.test(raw)) {
      seenMarker = true;
      return linuxProcessAlive(Number(raw));
    }
    if (seenMarker) return false;
    if (child.exitCode !== null || child.signalCode !== null) {
      if (child.exitCode !== 0) return false;
      return Date.now() - startedAt < startupGraceMs;
    }
    return true;
  };
  return { child, isOpen, file, marker };
}

/** The person's shell variables as this agent is given them (`fromShell`; all of them, for most). */
export function agentShell(id, shell) {
  return AGENTS[id]?.fromShell?.(shell) ?? shell;
}

/**
 * The ways an agent's adapter offers to sign in in a terminal (ACP terminal auth; Claude Code's: its subscription and
 * Anthropic Console). `[{ id, name, description?, args, env }]`, asked of the adapter as it shakes hands; none for an
 * agent signed in its own way (no `acpSignIn`) or one that cannot be started.
 */
export async function agentSignInMethods(id) {
  const spec = AGENTS[id];
  if (!spec?.acpSignIn) return [];
  const shell = agentShell(id, await loginShellVariables());
  const cli = await findAgentCli(id, { pathDirs: shell.PATH.split(PATH_SEP) });
  if (!cli) return [];
  const acp = acpSdk();
  const launch = adapterLaunch(id, cli.path);
  const child = spawn(launch.cmd, launch.args, { ...OWN_GROUP, env: childEnvironment({ shell, extra: launch.env }), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  child.once('error', () => {});
  try {
    const conn = acp.client({ name: 'openfilm-desktop' }).connect(acp.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
    const init = await Promise.race([
      conn.agent.request(acp.methods.agent.initialize, { protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: CLIENT_CAPABILITIES, clientInfo: CLIENT_INFO }),
      new Promise((_, fail) => setTimeout(() => fail(new Error('timed out')), 30_000)),
    ]);
    return (init.authMethods ?? []).filter((m) => m?.type === 'terminal' && m.id && m.name).map((m) => ({
      id: String(m.id), name: String(m.name), ...(m.description ? { description: String(m.description) } : {}),
      args: Array.isArray(m.args) ? m.args.map(String) : [], env: m.env && typeof m.env === 'object' ? m.env : {},
    }));
  } catch {
    return [];
  } finally {
    stopTree(child);
  }
}

/**
 * Where a sign-in in Terminal runs: an empty folder of the app's own. A program whose sign-in is the program itself
 * (CodeBuddy, Qwen Code) first asks whether to trust the folder it is in, and in the home folder a new Terminal window
 * opens in, warns that it may hold sensitive files; trusted once, this folder is not asked about again.
 */
const SIGN_IN_DIR = () => join(tmpdir(), 'openfilm-sign-in');

/**
 * Sign in: Terminal runs the program's own sign-in, which opens the maker's own page. The app touches nothing. One
 * signed in the way its adapter offers (`acpSignIn`, that way's id) runs the adapter with that way's arguments, as ACP
 * has a client do it. `track` adds an `isOpen` check for the roster, kept inside the main process.
 */
export async function openAgentSignIn(id, { track = false, doubaoSignIn } = {}) {
  const spec = AGENTS[id];
  const pathDirs = (await loginShellEnvironment()).PATH.split(PATH_SEP);
  const cli = spec ? await findAgentCli(id, { pathDirs }) : null;
  if (!spec || !cli) return { ok: false, error: `${spec?.label ?? id} is not installed on this computer.` };
  if (spec.login === null) return { ok: false, error: `Sign in in ${spec.label} itself.` };
  asked.delete(id);
  let how = null;
  if (spec.acpSignIn) {
    const way = (await agentSignInMethods(id)).find((w) => w.id === spec.acpSignIn);
    if (!way) return { ok: false, error: `${spec.label} did not offer a way to sign in.` };
    const launch = adapterLaunch(id, cli.path);
    how = { cmd: launch.cmd, args: [...launch.args, ...way.args], env: { ...launch.env, ...way.env } };
  }
  /* signed in as it will be started (agentDefaults) */
  const defaults = agentDefaults(id, agentShell(id, await loginShellVariables()));
  if (!how && Object.keys(defaults).length && process.platform !== 'win32') how = { cmd: cli.path, args: spec.login, env: defaults };
  if (process.platform === 'win32') {
    if (id === 'doubao' && doubaoSignIn) {
      const launch = starting(cli.path, [...spec.login, '--qr=png']);
      const env = childEnvironment({ shell: agentShell(id, await loginShellVariables()), extra: { ...defaults, ...launch.env } });
      return doubaoSignIn({ ...launch, env }, track);
    }
    /* a PowerShell window of its own running a script: no command line for cmd.exe to unquote (a path
       with a space in it), and left open so its sign-in can be read and answered (it runs a shim itself) */
    how ??= /\.(?:cmd|bat)$/i.test(cli.path) ? { cmd: cli.path, args: spec.login, env: {} } : starting(cli.path, spec.login);
    how = { ...how, env: { ...defaults, ...how.env } };
    try {
      const child = await powerShellWindow(`${id}.ps1`, powerShellScript(`${spec.label} sign-in`, how.cmd, how.args),
        childEnvironment({ shell: agentShell(id, await loginShellVariables()), extra: how.env }), { track });
      return { ok: true, ...(track ? { isOpen: async () => child.exitCode === null && child.signalCode === null } : {}) };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  }
  if (process.platform === 'linux') {
    const cwd = SIGN_IN_DIR();
    try { mkdirSync(cwd, { recursive: true }); } catch { /* signed in from the home folder, as before */ }
    const cmd = how ? how.cmd : cli.path;
    const args = how ? how.args : spec.login;
    const extraEnv = { ...defaults, ...(how?.env ?? {}) };
    const spawnEnv = childEnvironment({ shell: agentShell(id, await loginShellVariables()), extra: extraEnv });
    const env = { ...(spawnEnv.PATH ? { PATH: spawnEnv.PATH } : {}), ...extraEnv };
    try {
      const launched = await linuxTerminalWindow(`${id}-sign-in.sh`, {
        title: `${spec.label} sign-in`,
        command: [cmd, ...args].map(shq).join(' '),
        cwd: existsSync(cwd) ? cwd : null,
        env,
      }, spawnEnv, { track, pathDirs });
      return { ok: true, ...(track ? { isOpen: launched.isOpen } : {}) };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  }
  const cwd = SIGN_IN_DIR();
  try { mkdirSync(cwd, { recursive: true }); } catch { /* signed in from the home folder, as before */ }
  const where = { ...(existsSync(cwd) ? { cwd } : {}), track };
  const script = how
    ? signInScript('/usr/bin/env', [...Object.entries(how.env).map(([k, v]) => `${k}=${v}`), how.cmd, ...how.args], where)
    : signInScript(cli.path, spec.login, where);
  const r = await run('/usr/bin/osascript', ['-e', script], 15_000);
  if (!r.ok) return { ok: false, error: r.out.trim() || 'Terminal did not open.' };
  const tty = r.stdout.trim();
  return { ok: true, ...(track && /^\/dev\/tty[\w]+$/.test(tty) ? {
    isOpen: async () => {
      const checked = await run('/usr/bin/osascript', ['-e', terminalTabOpenScript(tty)], 5000);
      if (!checked.ok) return null;
      const state = checked.stdout.trim();
      return state === 'open' ? true : state === 'closed' ? false : null;
    },
  } : {}) };
}

/**
 * Sign out of an agent with its own command (`logout`), run here with no window: Switch account signs out, then opens
 * the agent's sign-in (openAgentSignIn). What it said is the error when it fails. Whether it is signed in is asked
 * afresh from then on.
 */
export async function signOutAgent(id) {
  const spec = AGENTS[id];
  if (!spec?.logout) return { ok: false, error: `${spec?.label ?? id} has no sign-out command: switch accounts in ${spec?.label ?? id} itself.` };
  const cli = await findAgentCli(id, { pathDirs: (await loginShellEnvironment()).PATH.split(PATH_SEP) });
  if (!cli) return { ok: false, error: `${spec.label} is not installed on this computer.` };
  const shell = agentShell(id, await loginShellVariables());
  const how = starting(cli.path, spec.logout);
  const r = await run(how.cmd, how.args, 30_000, { cwd: probeFolder(), env: childEnvironment({ shell, extra: { ...agentDefaults(id, shell), ...how.env } }), options: how.options });
  asked.delete(id);
  return r.ok ? { ok: true } : { ok: false, error: `${spec.label} did not sign out. ${r.out.trim().slice(0, 500)}`.trim() };
}

/**
 * Install an agent with its maker's official installer (installCommand), in a window the person sees: Terminal on a
 * Mac, PowerShell on Windows. The person agreed to that exact command in Settings → Agents first. Whether it worked is
 * learnt by looking for the agent again (agent-roster.mjs).
 */
export async function openAgentInstaller(id) {
  const spec = AGENTS[id];
  const command = spec ? installCommand(id) : null;
  if (!command) return { ok: false, error: `${spec?.label ?? id} has no installer to run here.` };
  return openAgentCommand(id, command, 'install');
}

/** An internally selected official update command, visible in the same terminal as installation/sign-in. */
export async function openAgentUpdate(id, command) {
  if (!AGENTS[id] || typeof command !== 'string' || !command) return { ok: false, error: 'No update command for this agent.' };
  return openAgentCommand(id, command, 'update');
}

/** The command is chosen in the main process. Only its exit status comes back from the terminal. */
async function openAgentCommand(id, command, action) {
  const dir = SIGN_IN_DIR(); mkdirSync(dir, { recursive: true });
  const receipt = join(dir, `${randomUUID()}-${action}-exit`), startedFile = `${receipt}.started`;
  let finished = null;
  const readReceipt = () => {
    try {
      const code = readFileSync(receipt, 'utf8').trim();
      if (/^-?\d{1,10}$/.test(code)) return { started: true, code: Number(code) };
    } catch { /* not finished */ }
    try { return { started: readFileSync(startedFile, 'utf8').trim() === 'started', code: null }; }
    catch { return { started: false, code: null }; }
  };
  const clearReceipt = () => {
    for (const file of [receipt, startedFile]) try { unlinkSync(file); } catch { /* already removed */ }
  };
  // Detection can succeed or be stopped before the terminal writes its final status.
  if (action === 'install') setTimeout(clearReceipt, 30 * 60_000).unref();
  const readCompletion = () => {
    if (finished) return finished;
    const current = readReceipt();
    if (current.code !== null) { finished = { code: current.code }; clearReceipt(); }
    return finished;
  };
  const unknownCompletion = (reason) => {
    const late = readCompletion(); if (late) return late;
    const current = readReceipt();
    if (current.code !== null) { finished = { code: current.code }; clearReceipt(); return finished; }
    try { unlinkSync(startedFile); } catch { /* already removed */ }
    return readCompletion() ?? { code: null, reason, started: current.started };
  };
  if (windows) {
    try {
      const child = await powerShellWindow(`${id}-${action}.ps1`, powerShellLine(`${AGENTS[id].label} ${action}`, updateWithReceipt(command, receipt, { win: true })), childEnvironment({ shell: await loginShellVariables() }), { track: true });
      return { ok: true, completion: async () => readCompletion() ?? (child.exitCode !== null ? unknownCompletion('process-exited') : null) };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  }
  if (process.platform === 'linux') {
    try {
      const spawnEnv = childEnvironment({ shell: await loginShellVariables() });
      const launched = await linuxTerminalWindow(`${id}-${action}.sh`, {
        title: `${AGENTS[id].label} ${action}`,
        command: updateWithReceipt(command, receipt, { win: false }),
        ...(spawnEnv.PATH ? { env: { PATH: spawnEnv.PATH } } : {}),
      }, spawnEnv, { track: true });
      return { ok: true, completion: async () => {
        const done = readCompletion(); if (done) return done;
        if ((await launched.isOpen()) === false) return unknownCompletion('terminal-closed');
        return null;
      } };
    } catch (e) {
      clearReceipt();
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  const r = await run('/usr/bin/osascript', ['-e', terminalScript(updateWithReceipt(command, receipt), { track: true })], 15_000);
  if (!r.ok) return { ok: false, error: r.out.trim() || 'Terminal did not open.' };
  const tty = r.stdout.trim();
  return { ok: true, completion: async () => {
    const done = readCompletion(); if (done) return done;
    if (!/^\/dev\/tty[\w]+$/.test(tty)) return null;
    const checked = await run('/usr/bin/osascript', ['-e', terminalTabOpenScript(tty)], 5000);
    if (!checked.ok || checked.stdout.trim() !== 'closed') return null;
    return unknownCompletion('terminal-closed');
  } };
}

/**
 * A separate start marker records that the wrapper ran without overwriting a later exit code. Traps keep nonzero and
 * signal exits in the receipt too. Only status is written, never terminal output or credentials; the window stays open.
 * On Windows the exit code is read with Get-Variable: an installer run with `iex` (qwen's) can leave
 * `Set-StrictMode -Version Latest` in this scope, and reading `$LASTEXITCODE` when no program has run is then an
 * error, told as a failed update.
 */
export function updateWithReceipt(command, receipt, { win = false } = {}) {
  if (!win) return `(
  openfilm_update_receipt=${shq(receipt)}
  openfilm_update_started="$openfilm_update_receipt.started"
  trap 'openfilm_update_status=$?; printf "%s" "$openfilm_update_status" > "$openfilm_update_receipt"; rm -f "$openfilm_update_started"' 0
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  printf "%s" started > "$openfilm_update_started"
  if (set -o pipefail) 2>/dev/null; then set -o pipefail; fi
${command}
)`;
  return `$openfilmUpdateReceipt = ${psq(receipt)}\r\n[System.IO.File]::WriteAllText($openfilmUpdateReceipt + '.started', 'started')\r\n$openfilmUpdateExitCode = 0\r\ntry {\r\n${command}\r\n$openfilmUpdateSucceeded = $?\r\n$openfilmLastExit = Get-Variable -Name LASTEXITCODE -ValueOnly -ErrorAction SilentlyContinue\r\nif ($null -ne $openfilmLastExit) { $openfilmUpdateExitCode = $openfilmLastExit } elseif (-not $openfilmUpdateSucceeded) { $openfilmUpdateExitCode = 1 }\r\n} catch {\r\nWrite-Host $_\r\n$openfilmUpdateExitCode = 1\r\n} finally {\r\n[System.IO.File]::WriteAllText($openfilmUpdateReceipt, [string]$openfilmUpdateExitCode)\r\n[System.IO.File]::Delete($openfilmUpdateReceipt + '.started')\r\n}`;
}

/**
 * The agents as they are on this machine, for the chat's picker. `setupRequired: 'code-tab'`: the Claude app is
 * here but has not downloaded Claude Code yet (opening its Code tab does). One not found: `app`, the maker's desktop
 * app when it is here without the agent's program; `installer`, the official command that installs it, when it has one.
 */
export async function listAgents({ ids = Object.keys(AGENTS), statusIds = ids, fresh = false, onAgent = () => {} } = {}) {
  const wanted = [...new Set(ids)].filter((id) => Object.hasOwn(AGENTS, id));
  if (!wanted.length) return [];
  /* looked at as the person comes back from installing one: a PATH from a few seconds ago at most */
  const pathDirs = (await loginShellEnvironment({ maxAgeMs: fresh ? 0 : 10_000 })).PATH.split(PATH_SEP);
  /* the slower search (Windows): waited for, a few seconds at most, when one is not found the quick way. What it finds
     later is there on the next look */
  return Promise.all(wanted.map(async (id) => {
    const checkSignIn = statusIds.includes(id);
    // Enabled agents start first. Background discovery never opens a disabled agent's ACP/auth session.
    if (!checkSignIn) await new Promise((done) => setImmediate(done));
    const quick = windows ? resolveAgentCli(id, { pathDirs }) : undefined;
    if (windows && !quick) await windowsSlowerLook();
    const agent = await agentOnComputer(id, pathDirs, { fresh, checkSignIn, found: quick || undefined });
    onAgent(agent);
    return agent;
  }));
}

/** One agent as listAgents has it, asked alone when connecting, diagnosing or waiting for sign-in. */
export async function localAgent(id, { fresh = false } = {}) {
  if (!isAgentId(id)) throw new Error(`No agent ${id}`);
  const pathDirs = (await loginShellEnvironment({ maxAgeMs: 10_000 })).PATH.split(PATH_SEP);
  const quick = windows ? resolveAgentCli(id, { pathDirs }) : undefined;
  if (windows && !quick) await windowsSlowerLook();
  return agentOnComputer(id, pathDirs, { fresh, found: quick || undefined });
}

/** `found`: the program the look just found (Windows looks first to know whether to wait), not looked for again */
async function agentOnComputer(id, pathDirs, { fresh = false, checkSignIn = true, found = undefined } = {}) {
  const cli = found ?? resolveAgentCli(id, { pathDirs });
  const install = AGENT_DEFINITIONS[id]?.install ?? null;
  const app = cli ? null : desktopApp(id);
  const claudeApp = id === 'claude' && Boolean(app);
  return {
    id,
    label: AGENTS[id].label,
    cli: cli ? { path: cli.path, source: cli.source } : null,
    chosen: chosenPaths[id] ?? null,
    ...(cli && checkSignIn ? ownSignIn(AGENTS[id], await agentStatus(id, cli.path, { fresh })) : { signedIn: null, account: null }),
    /* it signs out with its own command: Switch account signs in to another account from Settings */
    ...(cli && AGENTS[id].logout ? { signOut: true } : {}),
    /* or it switches in a session of its own, opened in Terminal */
    ...(cli && !AGENTS[id].logout && AGENTS[id].switchIn ? { switchIn: AGENTS[id].switchIn } : {}),
    /* older than the chat was tried with: Settings › Agents says so, with how to update it */
    ...(cli && id === 'claude' ? { outdated: claudeOutdated(cli.path) } : {}),
    install,
    setupRequired: claudeApp ? 'code-tab' : null,
    ...(cli ? {} : { app: claudeApp ? null : app, installer: installCommand(id) }),
  };
}

/** An agent signed in in its own program (`login: null`) is never signed out here: its account, if it says one. */
export function ownSignIn(spec, status) {
  return spec.login === null && status.signedIn === false ? { ...status, signedIn: null } : status;
}

/** The adapter's command line (its package's `bin`), as the app's own Node reads it (unpacked beside app.asar). */
function adapterScript(pkg) {
  const manifest = require.resolve(`${pkg}/package.json`);
  const json = JSON.parse(readFileSync(manifest, 'utf8'));
  const bin = typeof json.bin === 'string' ? json.bin : Object.values(json.bin ?? {})[0];
  return onDisk(join(dirname(manifest), bin ?? json.main ?? 'index.js'));
}

/** How an agent's adapter starts: the app's Node running its script through as-node.mjs, told where the person's program is. */
function adapterLaunch(id, cliPath) {
  const spec = AGENTS[id];
  const node = nodeRuntime();
  return {
    cmd: node.command,
    args: asNode(adapterScript(spec.adapter)),
    env: { ...node.env, ...spec.env(cliPath) },
  };
}

/* ── the agents' own questions to the person (ACP form elicitation) ──
 *
 * Claude Code's AskUserQuestion and Codex's request_user_input both arrive as a form: one field per question (a
 * choice is a `oneOf` of `{ const, title, description }`), maybe beside a field for an answer in the person's own
 * words — Claude's marked `_meta._askUserQuestionCustomAnswer.questionId`, Codex's `_meta.codex.role === 'user_note'`.
 * Read into a list of questions for the chat; the answers are put back in the fields they came from. A form that is
 * not one of these (numbers, booleans, nesting) is declined: the agent takes it as skipped and carries on. */

/** A choice's schema value (`const`) by its option object, so formContent answers with `const` even when its label is `title`. */
const choiceValues = new WeakMap();
const isStringChoice = (choice) => typeof choice?.const === 'string';

/** A form, as questions; null when it is not one this chat can show. */
export function formQuestions(params, agent) {
  if (params?.mode !== undefined && params.mode !== 'form') return null;
  const properties = params?.requestedSchema?.properties;
  if (!properties || typeof properties !== 'object') return null;
  const entries = Object.entries(properties);
  const customOf = new Map();
  for (const [id, prop] of entries) {
    const target = prop?._meta?._askUserQuestionCustomAnswer?.questionId
      ?? (prop?._meta?.codex?.role === 'user_note' ? prop._meta.codex.questionId : undefined);
    if (typeof target === 'string' && properties[target]) customOf.set(target, id);
    /* MiniMax Code pairs a choice with a text field by name, without _meta. */
    const other = `${id}__other`;
    if ((prop?.oneOf || prop?.anyOf || prop?.enum || prop?.items?.anyOf || prop?.items?.oneOf) && properties[other]?.type === 'string') customOf.set(id, other);
    /* Antigravity marks its optional text field with the choice's title. The suffix alone can be another question. */
    if (agent === 'antigravity' && !customOf.has(id) && prop?.type === 'string' && prop.title &&
        Array.isArray(prop.oneOf) && prop.oneOf.some(isStringChoice)) {
      const freeId = `${id}_other`;
      const free = properties[freeId];
      // The card returns one answer only. Never hide a field needed alongside it.
      const required = params.requestedSchema.required ?? [];
      if (!Array.isArray(required) || required.includes(id) || required.includes(freeId)) continue;
      if (free?.type === 'string' && free.title === 'Other' && free.description === `Optional free-form answer to: ${prop.title}` &&
          !free._meta && !free.oneOf && !free.anyOf && !free.enum) {
        customOf.set(id, freeId);
      }
    }
  }
  const custom = new Set(customOf.values());
  const fields = entries.filter(([id]) => !custom.has(id));
  if (fields.length === 0) return null;
  const questions = [];
  for (const [id, prop] of fields) {
    const multi = prop?.type === 'array';
    const choices = multi ? (prop.items?.anyOf ?? prop.items?.oneOf) : (prop?.oneOf ?? prop?.anyOf);
    const options = Array.isArray(choices)
      ? choices.filter(isStringChoice).map((c) => {
          /* title is the choice's text when the schema gives one (MiniMax puts option ids in const); const otherwise */
          const option = { label: typeof c.title === 'string' && c.title.trim() ? c.title : c.const, ...(c.description ? { description: String(c.description) } : {}) };
          choiceValues.set(option, c.const);
          return option;
        })
      : Array.isArray(prop?.enum) ? prop.enum.filter((v) => typeof v === 'string').map((label) => ({ label })) : [];
    if (prop?.type !== 'string' && !multi) return null;
    if (multi && options.length === 0) return null;
    /* Codex: the title is the question, the description its heading. Claude: with one question it is in `message`,
       with several in the description; the title is the heading. */
    const codex = Boolean(prop?._meta?.codex);
    const title = typeof prop?.title === 'string' && prop.title ? prop.title : null;
    const description = typeof prop?.description === 'string' && prop.description ? prop.description : null;
    /* Antigravity's message just announces the number of questions. Keep the title even for a single choice card. */
    const question = codex || (agent === 'antigravity' && customOf.get(id) === `${id}_other`)
      ? title ?? description ?? params.message ?? id
      : description ?? (fields.length === 1 && params.message ? params.message : title ?? params.message ?? id);
    const header = codex ? description : title;
    questions.push({ id, question: String(question), header: header && header !== question ? header : null, options, customId: customOf.get(id) ?? null, multi });
  }
  return questions;
}

/** The chat's answers, as the form's content. `answers[id]` is `{ label, index }` (a choice) or `{ text }` (own words). */
export function formContent(questions, answers) {
  const content = {};
  for (const q of questions) {
    const a = answers?.[q.id];
    if (!a) continue;
    // The renderer gets a copy of this exact list. Labels need not be unique, and
    // free text matching a label is still free text. Accept older, unambiguous replies.
    const matches = a.index === undefined && typeof a.label === 'string'
      ? q.options.filter((o) => o.label === a.label) : [];
    const picked = Number.isInteger(a.index) ? q.options[a.index] : matches.length === 1 ? matches[0] : undefined;
    if (picked && picked.label === a.label) {
      const value = choiceValues.get(picked) ?? picked.label;
      content[q.id] = q.multi ? [value] : value;
    } else if (typeof a.text === 'string' && a.text.trim()) {
      const text = a.text.trim();
      if (q.customId) content[q.customId] = text;
      else if (q.options.length === 0) content[q.id] = text;
    }
  }
  return content;
}

/** What the app tells each agent, as it shakes hands, that the chat can do. */
export const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} },
  /* the person signs in in Terminal, the way the agent offers (agentSignInMethods) */
  auth: { terminal: true },
  /* the agent's own warnings (Codex: "Falling back from WebSockets…") come as notices, not as words in its reply */
  session: { notices: {} },
  /* Cursor exposes model parameters (effort, speed, context) only to clients with its advanced picker.
     Claude Code's recommended-value extension names the current model and effort without a Default row. */
  _meta: { parameterizedModelPicker: true, jetbrains: { air: { version: 1, capabilities: ['recommendedValue'] } } },
};

const CLIENT_INFO = { name: 'openfilm-desktop', title: 'OpenFilm', version: '0.1.0' };

/** Desktop chat measures both times from the last sign of progress. */
const CHAT_REMINDER_MS = 5 * 60_000;
const CHAT_STALL_MS = 15 * 60_000;
/** How long a non-interactive request may wait on its model. */
const MODEL_STALL_MS = 5 * 60_000;
/** The wait for one agent. Claude Code's adapter says nothing while a model thinks without showing it
 *  (thinking.display 'omitted'), so a long thought looks like a blocked connection: it gets longer.
 *  @param {{ adapter?: unknown }} spec */
export const stallLimit = (spec) => spec.adapter === AGENTS.claude.adapter ? 15 * 60_000 : MODEL_STALL_MS;
/** Checks further apart than this were not late: the computer slept. */
const SLEPT_MS = 60_000;

/** Where an agent says it is in its turn (CodeBuddy's `codebuddy.ai/agentPhase`: model_requesting, retrying…), or null. */
export function agentPhase(update) {
  const meta = update?._meta;
  if (!meta || typeof meta !== 'object') return null;
  const phase = Object.entries(meta).find(([k]) => /(?:^|[/.])agentPhase$/.test(k))?.[1]?.phase;
  return typeof phase === 'string' ? phase : null;
}

function stallError(label, ms, info) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return Object.assign(new Error(`${label} heard nothing back from its model for ${minutes} minute${minutes === 1 ? '' : 's'}: its connection may be blocked. The turn was stopped; send your message again to retry.`), { code: 'agent-stalled', ...(info ? { stall: info } : {}) });
}

/** What an agent sends while it answers or works: a turn with none of these said nothing. */
const SPOKE = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan']);

/** ACP's auth_required: the agent wants its own sign-in first. */
const AUTH_REQUIRED = -32000;

/** The oldest Codex the chat was tried with: an older one may have an app server the adapter can't talk to. */
export const CODEX_TESTED = '0.132.0';
/* 1.5.1 offers the account's models to every ACP client and fixes session cancellation. */
export const ANTIGRAVITY_TESTED = '1.5.1';

/**
 * The oldest Claude Code the chat was tried with. An older one lists only the models it knows: 2.1.288 has no Haiku
 * 5.5, which 2.1.308 has (#230), and the person takes that for OpenFilm's or the service's doing. Never above npm's
 * `stable`, which the Claude app, the Homebrew cask and `claude update` follow: else most are told to update with
 * nothing to update to.
 */
export const CLAUDE_TESTED = '2.1.308';

/**
 * A Claude Code older than CLAUDE_TESTED, for Settings › Agents to say so: its version, the one tried, the command that
 * updates it (null when it has none), and `app` for the Claude app's own copy, which the app updates. Null when it is not
 * older, or its version can't be told.
 * @param {string} path @param {{ versionOf?: (file: string) => string | null, updateOf?: (file: string) => { command: string } | { app: true } | null }} [o]
 */
export function claudeOutdated(path, { versionOf = claudeVersion, updateOf = claudeUpdate } = {}) {
  const version = versionOf(path);
  if (!version || !laterVersion(CLAUDE_TESTED, version)) return null;
  const how = updateOf(path);
  return { version, tested: CLAUDE_TESTED, update: how && 'command' in how ? how.command : null, ...(how && 'app' in how ? { app: true } : {}) };
}

/**
 * A Codex that did not start, older than the ones tried: its reason, and that updating it is the likely fix (an old
 * one's app server goes away as the session opens, "connection got disposed", and says nothing more).
 * @param {string} agent @param {string | undefined} path @param {any} e @param {(file: string) => string | null} [versionOf]
 */
export function codexTooOld(agent, path, e, versionOf = codexVersion) {
  if (agent !== 'codex' || !path || e?.code === 'sign-in' || e?.code === 'not-installed') return e;
  const version = versionOf(path);
  if (!version || !laterVersion(CODEX_TESTED, version)) return e;
  const why = e instanceof Error ? e.message : String(e);
  return Object.assign(new Error(`Codex ${version} is older than OpenFilm needs (${CODEX_TESTED} or later): update Codex, then try again. ${why}`.trim()), { code: 'outdated' });
}

/**
 * An Antigravity older than the ACP release tried with OpenFilm.
 * @param {string} agent @param {string | undefined} path @param {any} e @param {(file: string) => string | null} [versionOf]
 */
export function antigravityTooOld(agent, path, e, versionOf = antigravityVersion) {
  if (agent !== 'antigravity' || !path || e?.code === 'sign-in' || e?.code === 'not-installed') return e;
  const version = versionOf(path);
  if (!version || !laterVersion(ANTIGRAVITY_TESTED, version)) return e;
  const why = e instanceof Error ? e.message : String(e);
  return Object.assign(new Error(`Google Antigravity ${version} is older than OpenFilm needs (${ANTIGRAVITY_TESTED} or later): update agy, then try again. ${why}`.trim()), { code: 'outdated' });
}

/** ACP's internal error: what an agent's own failures come as. */
const INTERNAL_ERROR = -32603;

/**
 * A session refused for the agent's sign-in, said so (`code: 'sign-in'`). One refused in ACP's sign-in terms for the
 * person's plan instead (Kimi 2.2: "Authentication required: 403 Your current subscription does not have access to Kimi
 * Code…") is the agent's own words (`code: 'agent-error'`): signing in again would not help, and the agent is not taken
 * for signed out. Any other error with its reason (errorCause).
 */
export function signInError(label, e, { own = false } = {}) {
  if (e?.code === AUTH_REQUIRED) {
    const plan = planProblem(e?.message);
    if (plan) return Object.assign(new Error(`${label}: ${plan}`), { code: 'agent-error' });
    return Object.assign(new Error(`${label} is not signed in. ${own ? `Sign in in ${label}, then try again.` : 'Sign in under Settings → Agents.'}`), { code: 'sign-in' });
  }
  return errorCause(e);
}

/**
 * An error the agent sends as just "Internal error" or "Invalid params" with its reason: the reason is in its `data`, as a string or its
 * `message` or `details` (the ACP SDK puts a thrown Error's text there; Codex its settings it cannot read). The error
 * it came as stays its `cause`.
 */
export function errorCause(e) {
  if (!((e?.code === INTERNAL_ERROR && String(e.message ?? '').trim() === 'Internal error')
    || (e?.code === -32602 && String(e.message ?? '').trim() === 'Invalid params'))) return e;
  const data = e.data;
  const why = typeof data === 'string' ? data : [data?.message, data?.details].find((v) => typeof v === 'string') ?? '';
  return why.trim() ? Object.assign(new Error(why.trim(), { cause: e }), { code: e.code }) : e;
}

/**
 * The model service's refusal, when that is what a reply's words are: Codex's adapter sends an error from OpenAI as
 * the reply (`{"type":"error","status":400,"error":{"message":…}}`), and the turn ends as if answered. Its message
 * and status, or null for anything else.
 * @returns {{ message: string, status: number | null } | null}
 */
export function codexServiceError(update) {
  if (update?.sessionUpdate !== 'agent_message_chunk' || update.content?.type !== 'text') return null;
  const text = String(update.content.text ?? '').trim();
  if (!text.startsWith('{"type":"error"')) return null;
  try {
    const said = JSON.parse(text);
    const message = typeof said?.error?.message === 'string' ? said.error.message.trim() : '';
    return said?.type === 'error' && message ? { message, status: Number.isInteger(said.status) ? said.status : null } : null;
  } catch {
    return null;
  }
}

/**
 * The turn's error for a refusal. Codex's model catalog may include a model the service refuses for this session.
 * Name the selected CLI separately from the service's reason.
 * @param {{ message: string }} refused @param {string | undefined} path @param {(file: string) => string | null} [versionOf]
 */
export function codexRefusal(refused, path, versionOf = codexVersion) {
  if (!/not supported when using Codex/i.test(refused.message)) return new Error(refused.message);
  const version = path ? versionOf(path) : null;
  const selected = version ? ` Selected Codex CLI: ${version}.` : '';
  return Object.assign(new Error(`${refused.message}${selected} Choose another model or check for a Codex update.`), { code: 'unsupported-model' });
}

/**
 * Codex's reconnects and retries ("Reconnecting... 2/5", "waiting for network"), and an error of a turn not running
 * now: its adapter puts them in a session_info_update's `_meta.codex.error`, which says nothing in the chat. As the
 * notice the chat shows (its words, then what it adds), or null.
 */
export function codexNotice(update) {
  const error = update?.sessionUpdate === 'session_info_update' ? update._meta?.codex?.error : null;
  const title = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!title) return null;
  const details = typeof error.additionalDetails === 'string' ? error.additionalDetails.trim() : '';
  return { sessionUpdate: 'notice', severity: error.willRetry ? 'warning' : 'error', title, ...(details ? { description: details } : {}) };
}

/** where each step of a session is, in words */
const STEP_WORDS = Object.freeze({
  start: 'as it started', initialize: 'as it started', authenticate: 'while signing in',
  'session/new': 'while opening the session', 'session/prompt': 'while answering',
});

/** what an agent says when it says nothing: an error with no reason, or its process gone mid-request */
const SAYS_NOTHING = /^(?:internal error|internal server error|unknown error|(?:acp )?connection closed|pending response rejected since connection got disposed)\.?$/i;

/* stderr lines that never say why: a stack frame, a caret, a brace, a property of the error printed, Node's banner
   and its "Emitted 'error' event" */
const NOISE = /^(?:at\s|\^+$|[{}]$|[a-z]+: [-'\w]+,?$|Node\.js v|node:|throw\s|Emitted '\w+' event)/;
const REASON = /error|fail|cannot|can't|refused|denied|not found|panic|timed? ?out|unable/i;

/** What the last of an agent's stderr says: its last lines that name an error, else its last lines; at most 600 characters. */
export function stderrReason(stderr = '') {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !NOISE.test(l));
  const reasons = lines.filter((l) => REASON.test(l));
  return [...new Set((reasons.length ? reasons : lines).slice(-3))].join(' | ').slice(-600);
}

/* one word of a command as the chat shows it: quoted when it has a space */
const shownArg = (/** @type {string} */ a) => (a && !/[\s"]/.test(a) ? a : `"${a}"`);

/**
 * An agent's failure as it is: what it said when it said why; else the step it stopped at, how its process ended (the
 * command it ran and its code) and the last it wrote to stderr; with neither, while its process still runs, that an
 * agent which cannot reach its service stops like this. A process that ended is not the network.
 * @param {any} e @param {{ label: string, step?: string | null, stderr?: string, exited?: { code: number | null } | null, command?: string[] | null }} at
 */
export function explainFailure(e, { label, step = null, stderr = '', exited = null, command = null }) {
  const said = (e instanceof Error ? e.message : String(e ?? '')).trim();
  const bare = !said || SAYS_NOTHING.test(said);
  if (!bare && !exited) return e;
  const tail = stderrReason(stderr);
  const where = step && STEP_WORDS[step] ? ` ${STEP_WORDS[step]}` : '';
  const ran = command?.length ? ` (${command.map(shownArg).join(' ')})` : '';
  const ended = exited ? ` Its process${ran} ended${exited.code == null ? '' : ` with code ${exited.code}`}.` : '';
  const message = [
    bare ? `${label} stopped${where} without saying why.` : said,
    ended.trim(),
    tail ? `It last wrote: ${tail}` : bare && !exited ? 'If it cannot reach its service, check the network or proxy, then try again.' : '',
  ].filter(Boolean).join(' ');
  return Object.assign(new Error(message, { cause: e }), { ...(e?.code !== undefined ? { code: e.code } : {}), ...(step ? { step } : {}) });
}

/** What an agent's sign-in refusal says when it is about the person's plan, not their sign-in, or null. */
export function planProblem(message) {
  const text = String(message ?? '').replace(/^\s*Authentication required[:.]?\s*/i, '').trim();
  return /\b(?:403|subscriptions?|plans?|upgrade|quota|billing|credits?|balance)\b/i.test(text) ? text.slice(0, 1000) : null;
}

/**
 * Why a turn ended, as the agent says it beside the turn's result (`_meta`, under a key ending in `errorMessage`:
 * CodeBuddy's `codebuddy.ai/errorMessage`, itself JSON with a `message`), or null.
 */
export function turnError(result) {
  const meta = result?._meta;
  if (!meta || typeof meta !== 'object') return null;
  const raw = Object.entries(meta).find(([k, v]) => /(?:^|[/.])errorMessage$/.test(k) && typeof v === 'string' && v.trim())?.[1];
  if (!raw) return null;
  let text = raw.trim();
  try { const said = JSON.parse(text); if (typeof said?.message === 'string' && said.message.trim()) text = said.message.trim(); } catch { /* plain words */ }
  return text.slice(0, 1000);
}

/** Accept only an option offered by this request. */
export async function permissionResponse(params, answer) {
  const optionId = await answer?.(params);
  return typeof optionId === 'string' && params.options?.some((option) => option.optionId === optionId)
    ? { outcome: { outcome: 'selected', optionId } }
    : { outcome: { outcome: 'cancelled' } };
}

/** The older session lists (`models`, `modes`) as the config options the chat's menu reads. */
export function legacyOptions(session) {
  const out = [];
  if (session.models?.availableModels?.length) {
    out.push({ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: session.models.currentModelId,
      options: session.models.availableModels.map((m) => ({ value: m.modelId, name: m.name, ...(m.description ? { description: m.description } : {}) })) });
  }
  if (session.modes?.availableModes?.length) {
    out.push({ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: session.modes.currentModeId,
      options: session.modes.availableModes.map((m) => ({ value: m.id, name: m.name, ...(m.description ? { description: m.description } : {}) })) });
  }
  return out;
}

/**
 * Config options with each choice once: an agent may list the same value twice (GitHub Copilot's model list has
 * "Auto" twice), which the menu would show twice, both ticked. The first of each is kept; anything else as it was.
 * Choices in groups (DeepSeek Harness groups its models by where they run: its API, the person's DeepSeek account)
 * are listed one after another, each named by itself, then its group's name ("DeepSeek-V4-Pro · DeepSeek Account"):
 * the menu's button shows the part before the dot, the model.
 */
export function distinctOptions(configOptions) {
  if (!Array.isArray(configOptions)) return configOptions;
  return configOptions.map((o) => {
    if (!Array.isArray(o?.options)) return o;
    const seen = new Set();
    const choices = o.options.flatMap((c) => (Array.isArray(c?.options) && !('value' in c)
      ? c.options.map((g) => (g && typeof c.name === 'string' && c.name ? { ...g, name: `${g.name} · ${c.name}` } : g))
      : [c]));
    return { ...o, options: choices.filter((c) => !c || !('value' in c) || (!seen.has(c.value) && seen.add(c.value))) };
  });
}

/** A menu probe asks the selected model for its own dependent options, without sending a prompt. */
export async function optionsForModel(session, info, model) {
  if (model == null) return info;
  const option = info.configOptions?.find((o) => o.category === 'model');
  if (!option?.options?.some((choice) => choice.value === model)) throw new Error('The agent does not offer this model.');
  if (option.currentValue === model) return info;
  const result = await session.setConfigOption(option.id, model);
  const options = result?.configOptions ?? info.configOptions.map((o) => o.id === option.id ? { ...o, currentValue: model } : o);
  if (options.find((o) => o.category === 'model')?.currentValue !== model) throw new Error('The agent did not accept the selected model.');
  return { ...info, configOptions: options };
}

/**
 * One conversation: one ACP session on one adapter process.
 *
 * `onUpdate(update)` hears each session/update as it comes; `onPermission(params)` answers an optionId, or null to
 * refuse. Calls with no handler refuse every tool request.
 */
export class AgentSession {
  /**
   * `harness` (for 'byok'): agent-roster.mjs's `harness(id)`, Pi's folder, the person's models (each its own service)
   * and the one it starts on.
   * @param {{ agent: string, cwd: string, resume?: string | null, binDir?: string | null, fallbackDir?: string | null,
   *           harness?: any,
   *           env?: Record<string, string>, logDir?: string | null,
   *           skills?: { dataDir: string, mine?: string, allowed?: string[], mcpAllowed?: string[], projectFiles?: (dir: string, turnId: string) => import('./file-changes.mjs').Snapshot['files'] | undefined } | null,
   *           onUpdate?: (update: any) => void, onPermission?: (params: any) => Promise<string | null>,
   *           onQuestion?: (ask: { message: string, toolCallId: string | null, questions: any[] }) => Promise<Record<string, { label?: string, text?: string }> | null>,
   *           onExit?: (info: { code: number | null, stderr: string }) => void,
   *           remindMs?: number,
   *           onWait?: (wait: { waitId: string, step: string, waitedMs: number, timeoutMs: number, agentLabel: string } | null) => void,
   *           onStall?: (info: { step: string, waitedMs: number, timeoutMs: number, agentLabel: string }) => void,
   *           onSend?: (sent: { prompt: any[], _meta?: any }) => void, stallMs?: number, answerOnly?: boolean, forget?: boolean }} opts
   * `onSend` hears each message as it goes to the agent, whole (the app's words before the first one's, for an agent
   * told them there); `opened`, once started, says what it was started and opened with.
   * `skills`: the session has its maker's skills and MCP servers, OpenFilm's skills, and of the person's own only those
   * let in (`allowed`, `mcpAllowed`), each agent told by its own switch (agent-skills.mjs); `opened.skills` says how.
   * Desktop chat warns before stopping a silent request and lets the user keep waiting for that request.
   * Headless and one-off calls retain their own stallLimit. Tests can shorten either timer.
   * `answerOnly`: it may only answer (Studio's own questions): Pi has no tools and ACP grants no permissions.
   * `forget`: a session only for the app's own use (a check, Studio's question), never the person's conversation: it
   * leaves nothing in the agent's own history, where its app lists it beside the person's own (Claude Code keeps none;
   * an agent that can delete a session deletes it as it closes, Codex archiving it).
   * `logDir` (Developer mode): an agent whose own record lacks what its model got is started with its own logging
   * switch, writing under this folder (agent-logs.mjs); `opened.log` says where.
   */
  constructor(opts) {
    if (!isChatAgent(opts.agent)) throw new Error(`Unknown agent: ${String(opts.agent)}`);
    if (HARNESS_AGENTS.includes(opts.agent) && !opts.harness) throw Object.assign(new Error('Connect this agent in Settings → Agents first.'), { code: 'not-ready' });
    this.opts = opts;
    this.lifetime = new AbortController();
    this.modelWait = null;
    /* the app's own agent runs Pi (pi-agent.mjs), the person's their own program through its adapter */
    this.spec = HARNESS_AGENTS.includes(opts.agent) ? { label: opts.agent === 'openfilm' ? 'OpenFilm' : 'Own key', env: () => ({}) } : AGENTS[opts.agent];
    this.sessionId = null;
    this.info = null;
    this.stderr = '';
    /** while an old session is loaded its history is replayed: the chat already has it */
    this.replaying = false;
  }

  /**
   * Start the adapter, shake hands, open (or resume) the session. The agent gets all the person's login shell sets
   * (their keys, gateways, tokens; Claude Code only its PATH and the like, agentShell), as in their terminal, and the app's
   * `openfilm` first on its PATH; the app's ffmpeg (`fallbackDir`) last, for a computer that has none of its own.
   */
  async start() {
    try {
      const info = await this.open();
      this.step = null;
      return info;
    } catch (e) {
      this.lifetime.abort();
      // The model picker and chat can both be refused before a prompt. Leave a pending sign-in probe
      // to cache its own answer, but never reuse an earlier success after an explicit refusal.
      if (this.opts.agent === 'codebuddy' && e?.code === 'sign-in' && (!this.opts.forget || asked.get('codebuddy')?.signedIn)) {
        noteSignedOut(this.opts.agent, { opening: true });
      }
      throw await this.explain(antigravityTooOld(this.opts.agent, this.cli?.path, codexTooOld(this.opts.agent, this.cli?.path, e)));
    }
  }

  /**
   * An error with what the agent said, or, when it said nothing, where it stopped and what it last wrote. Its process
   * may be ending as the request fails: how it ended is waited for, a second at most.
   */
  async explain(e) {
    if (this.child && !this.exited && this.child.exitCode === null && this.child.signalCode === null) {
      await new Promise((done) => { this.child.once('exit', done); setTimeout(done, 1000).unref?.(); });
    }
    return explainFailure(e, { label: this.spec.label, step: this.step, stderr: this.stderr, exited: this.exited ?? null, command: this.command ?? null });
  }

  /**
   * What a failure needs said for the turn log: the step it stopped at, the program, its adapter, how its process
   * ended, all it wrote to stderr, and where the agent keeps its own logs.
   */
  failure() {
    return {
      step: this.step ?? null,
      program: this.cli?.path ?? null,
      adapter: this.spec.adapter ?? null,
      exit: this.exited ?? null,
      stderr: this.stderr.slice(-8000),
      ...(this.ownLogs ? { ownLogs: this.ownLogs } : {}),
    };
  }

  async open() {
    this.step = 'start';
    const shell = agentShell(this.opts.agent, await loginShellVariables({ staleOk: true }));
    const harness = this.opts.harness ?? null;
    const cli = harness ? null : await findAgentCli(this.opts.agent, { pathDirs: shell.PATH.split(PATH_SEP) });
    if (!harness && !cli) throw Object.assign(new Error(`${this.spec.label} is not installed on this computer.`), { code: 'not-installed' });
    this.cli = cli;
    /* one whose ACP sign-in takes up its own (Cursor's `authenticate`) opens the maker's sign-in page in the browser and
       waits there when it is signed out: its own status says so first, and the person signs in from Settings */
    if (cli && this.spec.authenticate && this.spec.auth && (await agentStatus(this.opts.agent, cli.path)).signedIn === false) {
      throw signInError(this.spec.label, { code: AUTH_REQUIRED });
    }
    const acp = acpSdk();
    const node = nodeRuntime();
    const path = [this.opts.binDir, shell.PATH, this.opts.fallbackDir].filter(Boolean).join(PATH_SEP);
    /* the app's `openfilm` as this agent types it (PATH_KEPT): its name, or its whole path; the CLI prints it so too */
    const run = this.opts.binDir && !PATH_KEPT.includes(this.opts.agent) ? openfilmCommand(this.opts.binDir) : null;
    this.run = run;
    this.lib = await catalogueLib({ outside: !harness });
    /* OpenFilm's guidance, the same for every agent: in its system prompt where it has one we can add to (Pi's, Claude
       Code's, Codex's developer instructions), else with the first message (agent-context.mjs) */
    const guidance = harness ? ownAgentPrompt() : agentGuidance(run, this.lib.asRun);
    /* the app's own agent: what Pi runs with (its whole system prompt is ours), and the web search of `openfilm media get`
       (OPENFILM_GET_WEB lists it). Its models' keys (`harness.env`) are not in its environment, which every command it
       runs inherits and other programs of this user can read (`ps`): they go over a pipe of their own (KEYS_FD) */
    const own = !harness ? {} : { OPENFILM_GET_WEB: '1' };
    /* its skills and MCP servers: its maker's, and of the person's own only those let in (agent-skills.mjs); its
       connectors' and the browser's doors */
    const skills = this.opts.skills
      ? await sessionSkills(this.opts.agent, { cwd: this.opts.cwd, env: shell, ...this.opts.skills, signal: this.lifetime.signal }).catch(() => null) : null;
    if (harness) own.OPENFILM_PI = JSON.stringify({
      agentDir: harness.home, models: harness.models, model: harness.model, systemPrompt: guidance,
      answerOnly: this.opts.answerOnly === true,
    });
    /* the connectors in its environment, as its conversation is told them (prompt): fixed for the session, as its
       environment is; one signed in or out starts the session again (local-agents-ipc.mjs refreshSkills) */
    this.connectors = skills?.connectors ?? [];
    /* Developer mode: the agent's own logging switch, so the turn log has what its model got; none when the person
       set its telemetry themselves (agent-logs.mjs) */
    this.logging = this.opts.logDir && cli && !this.spec.adapter
      ? await logSwitches(this.opts.agent, { base: this.opts.logDir, shell, cwd: this.opts.cwd }).catch(() => null) : null;
    /* an agent that speaks ACP itself: its own program, started as the registry starts it */
    const patch = cli && !this.spec.adapter && this.spec.patch ? agentPatch(this.opts.agent, this.spec.patch, this.opts.binDir) : null;
    const args = this.opts.answerOnly ? this.spec.args : this.spec.full ?? this.spec.args;
    const native = cli && !this.spec.adapter
      ? starting(cli.path, [...args, ...(patch ? ['--patch', patch] : []), ...(this.logging?.args ?? []), ...(skills?.args ?? [])]) : null;
    /* what a failure names: the agent's program and its own words, as the person would run it (not our logging or skills) */
    this.command = native ? [cli.path, ...args] : null;
    /* OPENFILM_AGENT stays as the chat set it (`app:<conversation>`: where the CLI says the agent is, and whom Studio
       gives its notes); its name, as `openfilm canvas` marks what it puts on the board, is OPENFILM_AGENT_NAME */
    const extra = { ...agentDefaults(this.opts.agent, shell), ...this.opts.env, ...(native ? native.env : node.env), ...(cli && this.spec.env ? this.spec.env(cli.path) : {}), ...own, ...skills?.env, ...this.logging?.env,
      OPENFILM_AGENT_NAME: this.spec.label,
      ...(this.opts.binDir ? { OPENFILM_RUN: run ?? 'openfilm' } : {}),
      ...(() => { const file = this.opts.binDir && this.spec.adapter === AGENTS.claude.adapter ? claudeEnvFile(this.opts.binDir, shell.CLAUDE_ENV_FILE) : null; return file ? { CLAUDE_ENV_FILE: file } : {}; })() };
    /* OpenCode's inline configuration carries both its skills and, in Developer mode, its logging */
    if (skills?.env?.OPENCODE_CONFIG_CONTENT && this.logging?.env?.OPENCODE_CONFIG_CONTENT) {
      extra.OPENCODE_CONFIG_CONTENT = JSON.stringify(mergeConfig(JSON.parse(skills.env.OPENCODE_CONFIG_CONTENT), JSON.parse(this.logging.env.OPENCODE_CONFIG_CONTENT)));
    }
    const env = childEnvironment({ shell: { ...shell, PATH: path }, extra });
    const claude = this.spec.adapter === AGENTS.claude.adapter;
    if (this.spec.adapter === AGENTS.codex.adapter) {
      this.ownLogs = shell.CODEX_HOME || join(homedir(), '.codex');
      const theirs = codexDeveloperInstructions(codexConfigText(shell));
      env.CODEX_CONFIG = JSON.stringify(mergeConfig(codexSessionConfig(guidance, { theirs, path, video: !this.opts.answerOnly && !this.opts.forget }), skills?.codexConfig ?? {}));
    }
    /* the others have no place for it: the message that tells the whole context carries it (prompt) */
    this.guidance = harness || this.spec.systemPrompt ? null : guidance;

    const script = harness ? onDisk(fileURLToPath(new URL('./pi-agent.mjs', import.meta.url))) : native ? null : adapterScript(this.spec.adapter);
    // The user can sign out during asynchronous setup. Never spawn with a retired key.
    this.lifetime.signal.throwIfAborted();
    harness?.disconnected?.throwIfAborted();
    this.child = native
      ? spawn(native.cmd, native.args, { ...native.options, ...OWN_GROUP, cwd: this.opts.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      : spawn(node.command, asNode(/** @type {string} */ (script)), { ...OWN_GROUP, cwd: this.opts.cwd, env, stdio: ['pipe', 'pipe', 'pipe', ...(harness ? ['pipe'] : [])], windowsHide: true });
    if (harness?.disconnected) {
      const stop = () => this.close({ now: true });
      harness.disconnected.addEventListener('abort', stop, { once: true });
      this.child.once('exit', () => harness.disconnected.removeEventListener('abort', stop));
    }
    if (harness) this.child.stdio[KEYS_FD]?.end(JSON.stringify(harness.env ?? {}));
    this.child.stderr.on('data', (d) => { this.stderr = (this.stderr + String(d)).slice(-16_000); });
    LIVE.add(this);
    this.child.once('exit', (code) => { this.lifetime.abort(); LIVE.delete(this); this.exited = { code }; this.opts.onExit?.({ code, stderr: this.stderr }); });
    this.child.once('error', () => this.lifetime.abort());

    const stream = acp.ndJsonStream(Writable.toWeb(this.child.stdin), Readable.toWeb(this.child.stdout));
    this.conn = acp.client({ name: 'openfilm-desktop' })
      .onRequest(acp.methods.client.session.requestPermission, async (ctx) => {
        this.clearModelWait();
        this.asking = (this.asking ?? 0) + 1;
        try {
          return await permissionResponse(ctx.params, this.opts.answerOnly ? undefined : this.opts.onPermission);
        } finally { this.asking -= 1; this.heard = this.lastVisible = Date.now(); }
      })
      .onRequest(acp.methods.client.elicitation.create, async (ctx) => {
        this.clearModelWait();
        this.asking = (this.asking ?? 0) + 1;
        try {
          const questions = formQuestions(ctx.params, this.opts.agent);
          if (this.opts.answerOnly || !questions || !this.opts.onQuestion) return { action: 'decline' };
          const answers = await this.opts.onQuestion({ message: ctx.params.message ?? '', toolCallId: ctx.params.toolCallId ?? null, questions });
          return answers ? { action: 'accept', content: formContent(questions, answers) } : { action: 'decline' };
        } finally { this.asking -= 1; this.heard = this.lastVisible = Date.now(); }
      })
      .onNotification(acp.methods.client.session.update, (ctx) => {
        const update = withToolKind(ctx.params.update, this.spec.toolKinds);
        if (SPOKE.has(update?.sessionUpdate)) { this.spoke = true; this.lastVisible = Date.now(); }
        /* A render can run quietly for much longer than a model request. Calls may overlap, and a
           partial update may omit status. Only the last tool's completion starts the wait again. */
        if (this.activeTools && (update?.sessionUpdate === 'tool_call' || update?.sessionUpdate === 'tool_call_update')) {
          const { toolCallId, status } = update;
          if (status === 'completed' || status === 'failed' || status === 'cancelled') this.activeTools.delete(toolCallId);
          else if (toolCallId && (update.sessionUpdate === 'tool_call' || status === 'in_progress' || status === 'pending')) this.activeTools.add(toolCallId);
        }
        this.heard = Date.now();
        const phase = agentPhase(update);
        if (phase) this.phase = phase;
        if (this.modelWait && (this.phase !== null || SPOKE.has(update?.sessionUpdate))) this.clearModelWait();
        if (this.replaying) return;
        /* its conversation compacted: what it was told of OpenFilm may be gone from what its model has (prompt) */
        if (compactedBy(update)) { this.compacted = true; this.keepTold(null); }
        /* the protocol's own word for it, which the chat does not show (Pi's: Claude Code's and Codex's come as a tool
           call and a notice, shown as they are) */
        if (update?.sessionUpdate === 'compaction_update') return;
        /* Codex's adapter sends the model service's refusal as the reply's words: kept to fail the turn with */
        const codex = this.spec.adapter === AGENTS.codex.adapter;
        const refused = codex ? codexServiceError(update) : null;
        if (refused) { this.refused = refused; return; }
        this.opts.onUpdate?.(update?.configOptions ? { ...update, configOptions: distinctOptions(update.configOptions) } : update);
        /* and its reconnects and retries, which it says where the chat does not look, as notices (once each) */
        const notice = codex ? codexNotice(update) : null;
        if (notice && notice.title !== this.lastNotice) {
          this.lastNotice = notice.title;
          this.opts.onUpdate?.(notice);
        }
      })
      .connect(stream);

    this.step = 'initialize';
    const init = await this.conn.agent.request(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: CLIENT_CAPABILITIES,
      clientInfo: CLIENT_INFO,
    }).catch((e) => { throw signInError(this.spec.label, e, { own: this.spec.login === null }); });

    const params = {
      cwd: this.opts.cwd,
      /* none: the connectors and the browser are commands (`openfilm <connector> <tool>`, `openfilm browser …`), their
         doors in the session's environment (agent-skills.mjs sessionSkills), so no request carries their tools */
      mcpServers: [],
      ...(claude ? { _meta: { systemPrompt: { append: guidance }, claudeCode: { options: {
        ...skills?.claude,
        ...(this.opts.forget ? { persistSession: false } : {}),
        settings: { ...skills?.claude?.settings, permissions: { deny: keyFileRules([this.opts.env?.OPENFILM_HOME, this.opts.env?.OPENFILM_SHARED_HOME, join(homedir(), '.openfilm')]) } },
      } } } } : {}),
    };
    /* the program's own sign-in, taken up (Cursor asks for this before any session) */
    if (this.spec.authenticate && (init.authMethods ?? []).some((m) => m.id === this.spec.authenticate)) {
      this.step = 'authenticate';
      await this.conn.agent.request(acp.methods.agent.authenticate, { methodId: this.spec.authenticate }).catch((e) => { throw signInError(this.spec.label, e, { own: this.spec.login === null }); });
    }

    this.step = 'session/new';
    let session = null;
    const resume = this.opts.resume;
    const caps = init.agentCapabilities ?? {};
    if (resume && caps.sessionCapabilities?.resume) {
      session = await this.conn.agent.request(acp.methods.agent.session.resume, { ...params, sessionId: resume }).then((r) => ({ ...r, sessionId: resume }), () => null);
    } else if (resume && caps.loadSession) {
      this.replaying = true;
      session = await this.conn.agent.request(acp.methods.agent.session.load, { ...params, sessionId: resume }).then((r) => ({ ...r, sessionId: resume }), () => null);
      this.replaying = false;
    }
    const resumed = Boolean(session);
    session ??= await this.conn.agent.request(acp.methods.agent.session.new, params).catch((e) => { throw signInError(this.spec.label, e, { own: this.spec.login === null }); });
    this.sessionId = session.sessionId;
    /* a session to forget (`forget`), deleted as it closes where the agent can */
    this.deletable = Boolean(caps.sessionCapabilities?.delete);
    /* an agent on the protocol's older model and mode lists: the same choices, as config options */
    this.legacy = !session.configOptions && Boolean(session.models || session.modes);
    /* what it was told of OpenFilm, kept by its session (agent-context.mjs toldStore): a conversation taken up again is
       told only what changed since; a new one, or one whose record is gone, all of it. A session to forget keeps none */
    this.told = this.opts.skills?.dataDir && !this.opts.forget ? toldStore(join(this.opts.skills.dataDir, 'agent-context')) : null;
    this.wasTold = resumed ? this.told?.read(this.opts.agent, session.sessionId) ?? null : null;
    /* without its record, one taken up again had the guidance with its first message all the same */
    this.guided = resumed && (Boolean(this.wasTold) || !this.opts.skills);
    this.info = {
      sessionId: session.sessionId,
      resumed,
      agentInfo: init.agentInfo ?? null,
      models: session.models ?? null,
      modes: session.modes ?? null,
      configOptions: distinctOptions(session.configOptions ?? (this.legacy ? legacyOptions(session) : null)),
      /* what a prompt may carry besides text (pictures, for one): the agent says so as it shakes hands */
      promptCapabilities: caps.promptCapabilities ?? null,
      /* a message sent while it works joins the turn it is in (steer), as in its own chat */
      steering: init._meta?.steering?.supported === true,
      followUp: init._meta?.steering?.followUp === true,
    };
    this.noteModel(this.info.configOptions);
    /* what the agent was started and opened with, for the turn log: every word the app adds to its own, and the
       variables the app set (a key's value never: it reads "(hidden)") */
    this.opened = {
      program: harness ? 'pi' : cli.path,
      /* the command line the agent's process was started with: its own program, or the app's Node running its adapter (or Pi) */
      command: native ? [native.cmd, ...native.args] : [node.command, ...asNode(/** @type {string} */ (script))],
      adapter: this.spec.adapter ?? null,
      env: Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, /KEY|TOKEN|SECRET|PASSWORD/i.test(k) || k === BROWSER_DOOR_ENV || k === CONNECTORS_ENV || k === 'OPENFILM_STUDIO_SESSION' ? '(hidden)' : k === 'OPENFILM_PI' ? JSON.parse(v) : v])),
      ...(env.CODEX_CONFIG ? { codexConfig: JSON.parse(env.CODEX_CONFIG) } : {}),
      path: { first: this.opts.binDir ?? null, last: this.opts.fallbackDir ?? null },
      fromShell: this.spec.fromShell ? Object.keys(shell).sort() : 'all',
      initialize: { request: { protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: CLIENT_CAPABILITIES, clientInfo: CLIENT_INFO }, response: init },
      session: { method: !resumed ? 'session/new' : caps.sessionCapabilities?.resume ? 'session/resume' : 'session/load', params: { ...params, ...(resumed ? { sessionId: resume } : {}) } },
      log: this.logging?.log ?? null,
      skills: skills?.log ?? null,
    };
    return this.info;
  }

  /**
   * What the agent is to know of OpenFilm now (agent-context.mjs): the project's folder, the skills given (asked again
   * for each message) and the person's skills folder, where one they ask for goes, the connectors in its environment,
   * the person's roles and the media linked in with no file in assets/ (looked at again for each message: one made or
   * dragged in between is told), files in the turn's existing Undo snapshot when available,
   * and for the app's own agent, which reads no file of the project by itself, the project's own instructions.
   * @param {string} [turnId]
   */
  async contextNow(turnId) {
    const { skills, mine } = await skillCatalogueFor({ cwd: this.opts.cwd, ...this.opts.skills });
    return { cwd: this.opts.cwd, skills, mine, connectors: this.connectors ?? [], instructions: this.opts.harness ? projectInstructions(this.opts.cwd) : [],
      files: turnId ? this.opts.skills?.projectFiles?.(this.opts.cwd, turnId) : undefined,
      linked: linkedMedia(this.opts.cwd), roles: await whoIsKept(this.opts.skills?.prefsHome).catch(() => []), brands: await whoIsWorn(this.opts.skills?.prefsHome).catch(() => []) };
  }

  /** What the agent has been told, kept for the session (null: nothing it can be counted on to have). */
  keepTold(told) {
    if (JSON.stringify(told) === JSON.stringify(this.wasTold)) return;
    this.wasTold = told;
    if (!this.told || !this.sessionId) return;
    if (told) this.told.write(this.opts.agent, this.sessionId, told);
    else this.told.forget(this.opts.agent, this.sessionId);
  }

  /** Continue only this silent interval, even if the same session is reused for another message. */
  keepWaiting(waitId) {
    if (!this.modelWait || this.modelWait.waitId !== waitId || !this.modelWait.timeoutMs) return false;
    this.modelWait = { ...this.modelWait, timeoutMs: 0 };
    this.opts.onWait?.(this.modelWait);
    return true;
  }

  clearModelWait() {
    if (!this.modelWait) return;
    this.modelWait = null;
    this.opts.onWait?.(null);
  }

  /**
   * Send a message; resolves with the stopReason when the turn ends. Everything on the way comes from onUpdate.
   * `turnId`: the app's own agent writes each request to its model in that turn's log (chat-store.mjs).
   */
  async prompt(blocks, { turnId, recover = false, isStopped, sources, freeOnly = freeOnlyRequested() } = {}) {
    if (!this.sessionId) throw new Error('The session has not started.');
    if (recover && !turnId) throw new Error('The task to continue was not specified.');
    /* what it is told of OpenFilm with this message, the same for every agent (agent-context.mjs): all of it the first
       time, after a compaction, or when what it was told is not known; else what changed since, or nothing. Never
       with the app's own agent's task taken up again, which carries no message (pi-agent.mjs resumeTurn): the next
       message tells it */
    const withMessage = !(recover && this.opts.harness);
    const said = this.opts.skills && withMessage
      ? await this.contextNow(turnId).then((now) => contextFor(this.wasTold, now, this.lib), () => null) : null;
    // A cancel sent during context preparation precedes the ACP request and cannot stop it later.
    if (isStopped?.()) return 'cancelled';
    /* and an agent with no place of its own for the guidance has it with the whole context */
    const guide = this.guidance && withMessage && (said ? said.whole : !this.guided) ? guidanceText(this.guidance) : '';
    const text = [guide, said?.text && this.run ? this.lib.asRun(said.text, this.run) : said?.text ?? ''].filter(Boolean).join('\n\n');
    const told = text ? [{ type: 'text', text }] : [];
    const protect = freeOnly && this.opts.agent === 'openfilm';
    const meta = this.opts.harness && (turnId || protect) ? { _meta: { openfilm: {
      ...(turnId ? { turnId, cwd: this.opts.cwd } : {}), ...(protect ? { freeOnly: true } : {}),
      ...(sources?.length ? { sources } : {}), ...(recover ? { recover } : {}),
    } } } : {};
    // ACP can reopen a conversation but has no operation to resume an interrupted prompt.
    if (recover && !this.opts.harness) told.push({ type: 'text', text: [
      '<studio_note>Continue the interrupted task in this conversation.',
      'Use the original request and the saved tail of your partial reply below. Inspect any work already done before making changes.',
      'Continue from the unfinished part and avoid repeating completed work or text. If nothing was started, begin the original request.</studio_note>',
    ].join(' ') });
    /* the language to answer in, said in it after the person's words (agent-context.mjs replyLanguageNote): with every
       message of theirs that the agent is told OpenFilm's context with */
    const language = this.opts.skills && withMessage ? replyLanguageNote(blocks) : '';
    const prompt = [...told, ...blocks, ...(language ? [{ type: 'text', text: language }] : [])];
    this.compacted = false;
    /* the message exactly as the agent gets it, for the turn log */
    this.opts.onSend?.({ prompt, ...meta });
    this.refused = null;
    this.lastNotice = null;
    this.step = 'session/prompt';
    this.spoke = false;
    this.heard = this.lastVisible = Date.now();
    this.phase = null;
    /* Pi already manages its model's idle timeout and retries (pi-agent.mjs). */
    this.activeTools = this.opts.harness ? null : new Set();
    let stalled = false;
    let stallInfo = null;
    const interactive = !this.opts.harness && !!this.opts.onWait;
    const stallMs = this.opts.stallMs ?? (interactive ? CHAT_STALL_MS : stallLimit(this.spec));
    const remindMs = interactive ? this.opts.remindMs ?? CHAT_REMINDER_MS : 0;
    let giveUp = () => {};
    const gaveUp = new Promise((_, fail) => { giveUp = fail; });
    gaveUp.catch(() => {});
    let graceTimer = null;
    let checked = Date.now();
    const watch = this.opts.harness ? null : setInterval(() => {
      /* back from sleep: the agent has the whole wait again to reconnect in */
      if (Date.now() - checked > SLEPT_MS) {
        this.heard = this.lastVisible = Date.now();
        this.clearModelWait();
      }
      checked = Date.now();
      if (stalled || this.asking > 0) return;
      /* Trust an explicit phase. Without one, count only idle time outside tools, ignoring usage heartbeats. */
      if (this.phase === null ? this.activeTools.size > 0 : this.phase !== 'model_requesting') return;
      const waitedMs = Date.now() - (this.phase === null ? this.lastVisible : this.heard);
      if (remindMs > 0 && !this.modelWait && waitedMs >= remindMs && waitedMs < stallMs) {
        this.modelWait = { waitId: randomUUID(), step: this.step ?? 'session/prompt', waitedMs, timeoutMs: stallMs, agentLabel: this.spec.label };
        this.opts.onWait?.(this.modelWait);
        return;
      }
      if (this.modelWait?.timeoutMs === 0 || waitedMs < stallMs) return;
      stalled = true;
      this.clearModelWait();
      stallInfo = { step: this.step ?? 'session/prompt', waitedMs, timeoutMs: stallMs, agentLabel: this.spec.label };
      this.opts.onStall?.(stallInfo);
      void this.cancel();
      /* one that does not stop when asked is left: the chat is not kept waiting on it */
      graceTimer = setTimeout(() => giveUp(stallError(this.spec.label, stallMs, stallInfo)), 10_000);
      graceTimer.unref?.();
    }, Math.min(15_000, Math.max(50, Math.min(stallMs, remindMs || stallMs) / 4)));
    watch?.unref?.();
    const asking = this.conn.agent.request(acpSdk().methods.agent.session.prompt, { sessionId: this.sessionId, prompt, ...meta })
      .catch(async (e) => {
        /* the app's own agent: a service with no balance left is said the same for every service, with its page */
        const own = this.opts.harness?.models?.find((m) => m.id === this.modelNow) ?? this.opts.harness?.models?.[0];
        const broke = own ? outOfBalance({ id: own.name, baseUrl: own.baseUrl }, e) : null;
        if (broke) throw broke;
        if (!isAgentId(this.opts.agent)) throw errorCause(e);
        const said = signInError(this.spec.label, e, { own: this.spec.login === null });
        if (said.code === 'sign-in') noteSignedOut(this.opts.agent);
        throw await this.explain(said);
      });
    const r = await Promise.race([asking, gaveUp])
      .catch((e) => { if (stalled) throw stallError(this.spec.label, stallMs, stallInfo); throw e; })
      .finally(() => { clearInterval(watch); clearTimeout(graceTimer); this.activeTools = null; this.clearModelWait(); });
    if (stalled && r.stopReason === 'cancelled') throw stallError(this.spec.label, stallMs, stallInfo);
    if (this.refused) throw codexRefusal(this.refused, this.cli?.path);
    /* a turn the agent gave up on with its reason beside it, not in its reply (CodeBuddy: a network error): said as
       the turn's error, or the chat would show an empty reply */
    const why = r.stopReason === 'refusal' ? turnError(r) : null;
    if (why) throw Object.assign(new Error(why), { code: 'agent-error' });
    /* a turn ended with nothing said or done (Kimi 0.27 so ends one its plan does not cover): said, not an empty reply */
    if (r.stopReason === 'end_turn' && !this.spoke && isAgentId(this.opts.agent)) {
      throw Object.assign(new Error(`${this.spec.label} ended its turn without replying. If it keeps doing so, try ${this.spec.label} in its own terminal: it may need an update, or a plan that covers it.`), { code: 'empty-turn' });
    }
    /* Only count a delivered prompt. A cancellation can arrive before the model sees the new project instructions.
       On compaction the notification already cleared the old record so the next prompt carries everything again. */
    if (!this.compacted && r.stopReason !== 'cancelled' && r.stopReason !== 'refusal') {
      if (guide) this.guided = true;
      if (said) this.keepTold(said.told);
      noteAnswered(this.opts.agent);
    }
    this.step = null;
    return r.stopReason;
  }

  /** Only an explicit promptRequired means the agent did not take the message. */
  async steer(blocks, { behavior, messageId, sources, freeOnly }) {
    if (!this.sessionId || !this.info?.steering || (behavior === 'followUp' && !this.info.followUp)) return 'failed';
    const language = this.opts.skills ? replyLanguageNote(blocks) : '';
    const protect = freeOnly === true && this.opts.agent === 'openfilm';
    const result = await this.conn.agent.request('_session/steering', {
      sessionId: this.sessionId,
      prompt: language ? [...blocks, { type: 'text', text: language }] : blocks,
      _meta: { steering: { behavior, messageId, idleBehavior: 'promptRequired' },
        ...(this.opts.harness && (sources?.length || protect) ? { openfilm: {
          ...(sources?.length ? { sources } : {}), ...(protect ? { freeOnly: true } : {}),
        } } : {}) },
    }).catch(() => null);
    return typeof result?.outcome === 'string' ? result.outcome : 'unknown';
  }

  /** Only Pi can tell whether this follow-up is still pending. A lost reply never means yes. */
  async recall(messageId) {
    if (!this.sessionId || !this.info?.followUp || !this.opts.harness) return false;
    const result = await this.conn.agent.request('_session/recall', { sessionId: this.sessionId, messageId }).catch(() => null);
    return result?.ok === true;
  }

  /** Stop this turn (it ends with stopReason 'cancelled'). */
  async cancel() {
    if (this.sessionId) await this.conn.agent.notify(acpSdk().methods.agent.session.cancel, { sessionId: this.sessionId }).catch(() => {});
  }

  /** An option the adapter reports in configOptions: the model, the reasoning effort, the mode. */
  async setConfigOption(configId, value) {
    if (this.legacy && configId === 'mode') return this.setMode(value);
    if (this.legacy && configId === 'model') return this.conn.agent.request('session/set_model', { sessionId: this.sessionId, modelId: value });
    const r = await this.conn.agent.request(acpSdk().methods.agent.session.setConfigOption, { sessionId: this.sessionId, configId, value }).catch((e) => { throw errorCause(e); });
    this.noteModel(r?.configOptions);
    return r?.configOptions ? { ...r, configOptions: distinctOptions(r.configOptions) } : r;
  }

  /** The model the session is on (its `model` option's value): the app's own agent names the service a failure was on by it. */
  noteModel(configOptions) {
    const model = (configOptions ?? []).find((o) => o?.id === 'model');
    if (model) this.modelNow = model.currentValue;
  }

  async setMode(modeId) {
    return this.conn.agent.request(acpSdk().methods.agent.session.setMode, { sessionId: this.sessionId, modeId });
  }

  /** Resolves once its process has ended (after `close`), or `ms` later. */
  ended(ms = 3000) {
    const child = this.child;
    if (!child || this.exited || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise((done) => { child.once('exit', () => done(undefined)); setTimeout(done, ms).unref?.(); });
  }

  /**
   * End it: its process and all it started. A session to forget (`forget`) is first deleted from the agent's history,
   * a few seconds at most, unless `now` (the app is quitting).
   */
  close({ now = false } = {}) {
    this.lifetime.abort();
    const end = () => {
      LIVE.delete(this);
      try { this.conn?.close(); } catch { /* gone already */ }
      stopTree(this.child);
      this.logging?.close();
    };
    const id = this.opts.forget && this.deletable && !this.exited ? this.sessionId : null;
    if (!id || now) return end();
    this.sessionId = null;
    const waited = new Promise((done) => { setTimeout(done, FORGET_MS).unref?.(); });
    void Promise.race([this.conn.agent.request(acpSdk().methods.agent.session.delete, { sessionId: id }).catch(() => {}), waited]).finally(end);
  }
}

/** How long a session to forget is given to be deleted as it closes. */
const FORGET_MS = 5000;

/**
 * An agent's process and what it starts (the program under its adapter, its MCP servers, a command it runs) as one:
 * a process group of its own on macOS and Linux. On Windows taskkill follows the tree instead.
 */
export const OWN_GROUP = windows ? {} : { detached: true };

/**
 * Stop a process started with OWN_GROUP and everything it started. Stopping it alone (the adapter, or cmd.exe in front
 * of a .cmd) left the agent's own program and its MCP servers running, on Windows always.
 */
export function stopTree(child, { win = windows } = {}) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (win) {
    try {
      const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
      spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).once('error', () => child.kill());
      return;
    } catch { /* taskkill could not start: the process alone, below */ }
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); return; } catch { /* not a group of its own: the process alone, below */ }
  }
  try { child.kill('SIGTERM'); } catch { /* gone already */ }
}

/** Every agent process this app started and has not closed: a chat's, or one opened only to ask. */
const LIVE = new Set();

/**
 * Close every agent process, a session opened only to ask included (the chat's own are closed by their owner): the
 * app is quitting, and one left would outlive it.
 */
export function closeEverySession() {
  for (const session of [...LIVE]) session.close({ now: true });
}
/* and as the process ends without quitting the usual way: none outlives it */
process.once('exit', closeEverySession);

