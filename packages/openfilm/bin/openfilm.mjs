#!/usr/bin/env node
import { parseArgs } from 'node:util';

/* an agent the desktop app started says so (OPENFILM_AGENT): Studio is beside it; any other is in a terminal */
const IN_APP = Boolean(process.env.OPENFILM_AGENT?.startsWith('app:'));

/* in the app, Studio is open on the project and the app updates itself: `open` and `update` are not said there */
const USAGE = `openfilm — a film is a function of time: given t, it draws that moment

${[
  ...(IN_APP ? [] : ['  openfilm open    [folder | url]      start or open a project; Studio shows it to the person']),
  '{actions}',
  '  openfilm skills                      the skills installed for this film; `openfilm skill <name>` prints one',
  '  openfilm publish [folder]            check a skill or a workbench as the community\'s review will, before you publish it in OpenFilm',
  '  openfilm <name> [command] …          a command a plugin or a skill brings; its skill or its --help says what it does',
  ...(IN_APP ? [] : ['  openfilm update                      the newest OpenFilm; Studio starts again on it']),
  '  openfilm doctor                      what this computer has for OpenFilm, to paste into an issue',
].join('\n')}

  Run with no arguments for how to work here and the skills that say how; \`openfilm <command> --help\` for one command's options;
  --version for the version.
  A plugin's actions work on the project around the current folder; \`openfilm <plugin> <action> --help\` says what one takes.
  Exit status: 0 done, 1 the film or the command failed (the output says why), 2 not a project or a wrong command.`;

/* one command's help: what it does, what it takes, where its output goes */
const COMMAND_HELP = {
  open: `openfilm open [folder | url]

  folder   a new project: a folder named after it (made if missing); or an existing project
           A folder that is not a project yet becomes one (Studio keeps its id in .openfilm/); nothing of the work is
           written: what it holds is written by its plugins and agents as the work starts. Not a
           code project (package.json, Cargo.toml, go.mod, pyproject.toml…): the project gets a folder of its own
           inside it.
  url      a film on GitHub or GitLab: a repository (https://github.com/owner/repo) or a folder in one
           (…/tree/main/<folder>), copied into the projects library without its git history, then opened
  without  the project around the current folder, else the one opened last, else Studio's projects (where the
           person can start one). The current folder is never made a project: name it (.) for that.

  Starts OpenFilm Studio if it is not running and prints its address. A Studio page already open, in any browser,
  switches to the project, and nothing more opens; otherwise open the address in your built-in browser, and if no
  page connects within 15 s, Studio opens the person's browser (OPENFILM_NO_BROWSER=1: never).`,
  skills: `openfilm skills

  The skills given here, as agents are told them: those OpenFilm's plugins on bring, then the project's own (its
  skills/), yours (Skills/ beside the projects, ~/Movies/OpenFilm/Skills on macOS) and those installed, each by its
  full name (owner/name), so two of a name are both there. Each a folder with a SKILL.md (its name, what it is for,
  how to work) and the files it brings. One turned off is not among them.`,
  skill: `openfilm skill <name>…
openfilm skill add <GitHub address | folder>
openfilm skill remove <name>

  <name>   print the skill, or several at once: where its files are, and its SKILL.md whole
  add      add a skill (or a folder of skills) to yours: a folder on this computer, or a repository or a folder in one
           on github.com or gitlab.com, fetched without its git history. One of the same name goes to the trash.
  remove   move one of yours to the trash, where you can take it back

  Yours are kept in Skills/ beside the projects (~/Movies/OpenFilm/Skills on macOS; OPENFILM_SKILLS names another).`,
  update: `openfilm update

  The newest OpenFilm from npm, and Studio started again on it once nothing is being exported or made; pages open on
  it come back on the new version. The desktop app's Studio updates with the app, a source checkout with git pull:
  each is said instead.`,
  doctor: `openfilm doctor

  Checks what OpenFilm needs here and prints a report to paste into an issue: OpenFilm's and Node's versions, the
  system, which agent ran the command, Studio, ffmpeg, the browser films are drawn in and its graphics, the data and
  projects folders, how much the projects' .openfilm folders hold, npm, and the last errors in Studio's log. Paths under
  your home folder read ~; no keys, accounts or projects are in it. Exit status 1 when something needs fixing; the
  report says what.`,
};

/* `openfilm` alone: the system prompt (src/system-prompt.mjs) and the skills given here, each in a line (src/skills.mjs promptSkills). `get` takes any options its verb has,
   so it goes to Studio (studio/client.mjs) before the fixed options below are parsed. */
const RAW = process.argv.slice(2);
/* the command as the agent can type it here: the one that ran it when it says so (OPENFILM_RUN: the development
   checkout's .dev/bin/openfilm), through npx always the newest (npx keeps the first one it fetched for a bare name),
   else `openfilm` where it is installed */
const RUN = process.env.OPENFILM_RUN || (process.env.npm_command === 'exec' ? 'npx -y openfilm@latest' : 'openfilm');
/**
 * A newer openfilm, said once in a line before what the command prints: looked up on npm (at most daily, briefly) when
 * a session starts (the system prompt, open), else only as learnt before, so look, render and get never wait for it.
 */
const updateNotice = async (network) => {
  const latest = await (await import('../studio/client.mjs')).newerOpenfilm({ network }).catch(() => null);
  if (latest) console.error(`openfilm ${latest} is out (this is an older one): \`${RUN} update\` updates it, and Studio with it.`);
};
if (RAW.length === 0) {
  await updateNotice(true);
  const { asRun, mineLine, mySkillsDir, promptSkills } = await import('../src/skills.mjs');
  const { systemPrompt } = await import('../src/system-prompt.mjs');
  const { projectAround } = await import('../src/project-folder.mjs');
  const where = IN_APP ? 'app' : 'terminal';
  /* and the connectors this session has, each a command (src/connector-cli.mjs) */
  const connectors = (await import('../src/connector-cli.mjs')).connectorsLine('openfilm');
  /* the skills given here, as the desktop app tells its agents them: the project around's own too; then where a skill
     the person asks for goes (src/skills.mjs mineLine) */
  console.log(asRun(`${systemPrompt(where)}\n${promptSkills({ project: projectAround(process.cwd()) })}\n${mineLine(mySkillsDir())}\n${connectors ? `\n${connectors}\n` : ''}`, RUN).trimEnd());
  process.exit(0);
}
if (RAW.length === 1 && (RAW[0] === '--version' || RAW[0] === '-v')) {
  const { readFileSync } = await import('node:fs');
  console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  process.exit(0);
}
/* not again in a command a plugin's runs (OPENFILM_PLUGIN): the `openfilm` that ran the plugin has said it */
if (RAW[0] !== 'update' && !process.env.OPENFILM_PLUGIN) await updateNotice(RAW[0] === 'open');
/* the words that are OpenFilm's own; any other is a plugin's: one of its actions (src/action-cli.mjs: the film's look and
   render, the media's get, Cut's add…), else a connector of this session (src/connector-cli.mjs), else a command a
   plugin someone made brings (src/plugin-commands.mjs), every word after its name its own */
const OWN = ['open', 'skills', 'skill', 'publish', 'update', 'doctor', 'mcp', 'actions'];
const ofPlugin = RAW[0] && !RAW[0].startsWith('-') && !OWN.includes(RAW[0])
  ? await (await import('../src/action-cli.mjs')).runActionCommand(RAW, RUN) ?? await (await import('../src/connector-cli.mjs')).runConnectorCommand(RAW, RUN)
    ?? await (await import('../src/plugin-commands.mjs')).runPluginCommand(RAW, RUN)
  : null;
/* the help with the actions there are now that have a word of their own (src/action-cli.mjs actionUsage) */
const usageNow = async () => USAGE.replace('{actions}', (await (await import('../src/action-cli.mjs')).actionUsage('openfilm').catch(() => [])).join('\n'));
if (ofPlugin != null) {
  /* the process ends by itself, as after the other commands: process.exit() here, after the answer is printed,
     aborts Node 24.17 on Windows (`Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`, exit status 127) */
  process.exitCode = ofPlugin;
} else if (RAW[0] === 'mcp') {
  /* the actions of the plugins on as an agent's tools, over standard input and output (src/mcp-server.mjs) */
  await (await import('../src/mcp-server.mjs')).serveMcp({ run: RUN });
} else if (RAW[0] === 'actions') {
  for (const line of await (await import('../src/action-cli.mjs')).actionsList(RUN)) console.log(line);
} else if (RAW[0] === 'publish') {
  /* it only checks: sharing is in OpenFilm (--help: src/publish-cli.mjs publishHelp) */
  const result = await (await import('../src/publish-cli.mjs')).publishCommand(RAW.slice(1), RUN);
  for (const line of result.lines) console.log(line);
  process.exitCode = result.ok ? 0 : result.usage ? 2 : 1;
} else {
  /* the help speaks the name this was run as: `openfilm` or `npx openfilm` */
  const named = (text) => text.replace(/^( {2})?openfilm(?= )/gm, `$1${RUN}`).replace('`openfilm <command>', `\`${RUN} <command>`);
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: { help: { type: 'boolean', short: 'h' } },
    });
  } catch (e) {
    /* an option no command has: say which, and what there is, rather than Node's stack */
    console.error(`${RUN}: ${e.message.replace(/\. To specify a positional argument.*$/s, '')}\n\n${named(await usageNow())}`);
    process.exit(2);
  }
  const { values: o, positionals } = parsed;
  const [cmd, ...args] = positionals;
  const HELP = named(await usageNow());
  if (o.help && COMMAND_HELP[cmd]) { console.log(named(COMMAND_HELP[cmd])); process.exit(0); }
  if (o.help || !cmd) { console.log(HELP); process.exit(0); }
  const commands = {
    open: () => open(args[0] ?? null),
    update: () => import('../studio/client.mjs').then((m) => m.updateOpenfilm((line) => console.error(line))),
    skills: () => import('../src/skills-cli.mjs').then((m) => m.skillsCommand(RUN, { words: args })),
    skill: () => import('../src/skills-cli.mjs').then((m) => m.skillCommand(args, RUN)),
    doctor: () => import('../src/doctor.mjs').then(async (m) => {
      const report = await m.doctor({ run: RUN });
      return { ok: report.ok, lines: [report.text] };
    }),
  };
  /**
   * Show a project in Studio; `.openfilm/opened` marks a project Studio has shown. A folder named is made a project when it is
   * not one (Studio gives it an id: src/project-folder.mjs; no film is written: the edit starts one when the film is
   * first written); with none, the project around the current folder, else the one opened last: the current folder (a
   * code repository, the home folder) is never made a project unasked.
   * @param {string | null} folder
   */
  async function open(folder) {
    /* a film on GitHub: copied into the library first, then opened as any folder */
    if (folder != null && /^(https?:\/\/|(www\.)?(github|gitlab)\.com\/)/i.test(folder)) {
      const fetched = await fetchProject(folder);
      if (!fetched.ok) return fetched;
      folder = fetched.path;
    }
    const { openInStudio } = await import('../studio/client.mjs');
    const { existsSync, mkdirSync, statSync, writeFileSync } = await import('node:fs');
    const { join, resolve } = await import('node:path');
    const { isProjectFolder, projectAround } = await import('../src/project-folder.mjs');
    const fallback = process.env.OPENFILM_NO_BROWSER ? 0 : 15;
    /* a person at a terminal has no browser of an agent's: theirs opens at once */
    const now = !process.env.OPENFILM_NO_BROWSER && Boolean(process.stdout.isTTY && process.stdin.isTTY);
    /* a checkout whose editor was never built (npm install builds it): Studio would show only that it is missing */
    if (!existsSync(new URL('../studio/ui/dist/index.html', import.meta.url))) {
      console.error('Studio\'s editor is not built in this checkout: run `npm run build:ui` (npm install does it).');
    }
    let asked = folder == null ? projectAround(process.cwd()) : resolve(folder);
    if (asked && existsSync(asked) && !statSync(asked).isDirectory()) return { ok: false, usage: true, lines: [`${RUN} open: ${asked} is a file; a project is a folder`] };
    /* a folder inside a project (scenes/, assets/) is the project around it, as look and render take it */
    if (asked && existsSync(asked) && !isProjectFolder(asked)) asked = projectAround(asked) ?? asked;
    /* a code project is not a film: the film gets a folder of its own (a folder of media kept in git is fine) */
    const MANIFESTS = ['package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml', 'requirements.txt', 'Gemfile', 'pom.xml', 'build.gradle', 'composer.json', 'Package.swift'];
    const code = (dir) => MANIFESTS.some((name) => existsSync(join(dir, name)));
    if (asked && existsSync(asked) && !isProjectFolder(asked) && code(asked)) {
      return { ok: false, usage: true, lines: [`${RUN} open: ${asked} is a code project, not a film; give the film a folder of its own: \`${RUN} open <name>\` makes <name>/ here`] };
    }
    try {
      const { project, url, pages } = await openInStudio(asked, { fallback, now, say: (line) => console.error(line) });
      if (project) {
        mkdirSync(join(project.path, '.openfilm'), { recursive: true });
        writeFileSync(join(project.path, '.openfilm', 'opened'), '');
      }
      /* an agent opens it in its own browser whatever else shows Studio: a page open elsewhere is not the agent's */
      return { ok: true, lines: [project ? `project  ${project.path}` : `project  none yet: the person starts one in Studio, or \`${RUN} open <folder>\` makes one`, `Studio   ${url}`,
        /* a page in sight switched to it: nothing more opens, nor should be opened */
        pages ? '         already open in a browser, now showing this project: open nothing more'
          : now ? '         opened in your browser'
            : fallback ? `         open this address in your built-in browser now; with none, it opens in the person's browser in ${fallback} s`
              : '         open this address in your built-in browser now, or give it to the person'] };
    } catch (e) { return { ok: false, lines: [`${RUN} open: ${e.message}`] }; }
  }
  /**
   * `openfilm open <url>`: the repository or folder fetched into the projects library (studio/server/fetch-repo.mjs),
   * its progress on stderr.
   * @param {string} url
   */
  async function fetchProject(url) {
    const { FetchError, fetchProject: fetchInto, parseRepoUrl } = await import('../studio/server/fetch-repo.mjs');
    const { libraryRoot } = await import('../studio/server/projects.mjs');
    let source;
    try { source = parseRepoUrl(url); } catch (e) { return { ok: false, usage: true, lines: [`${RUN} open: ${e.message}`] }; }
    const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    let said = '';
    try {
      const path = await fetchInto(source, {
        library: libraryRoot(),
        onProgress: ({ phase, bytes }) => {
          const line = phase === 'lookup' ? `Looking up ${source.web}…` : phase === 'copy' ? `Fetched ${mb(bytes)}` : null;
          if (line && line !== said) console.error((said = line));
        },
      });
      return { ok: true, path };
    } catch (e) {
      return { ok: false, usage: e instanceof FetchError && ['url', 'host'].includes(e.code), lines: [`${RUN} open: ${e.message}`] };
    }
  }
  if (!commands[cmd]) { console.error(`${RUN}: no command ${cmd}\n\n${HELP}`); process.exit(2); }


  /** The first run on a machine has no browser yet: fetch Playwright's Chromium once, then run the command again. */
  async function installChromium() {
    const { createRequire } = await import('node:module');
    const { spawnSync } = await import('node:child_process');
    const { dirname, join } = await import('node:path');
    const cli = join(dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js');
    console.error(`${RUN}: first run on this machine, downloading the browser films are drawn in (about 100 MB, once)`);
    const r = spawnSync(process.execPath, [cli, 'install', 'chromium-headless-shell'], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    if (r.status !== 0) throw new Error('could not download the browser; run `npx playwright-core install chromium-headless-shell` and try again');
  }

  const FFMPEG_HELP = 'macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg';
  const noFfmpeg = async () => {
    const { spawnSync } = await import('node:child_process');
    return ['ffmpeg', 'ffprobe'].some((bin) => spawnSync(bin, ['-version'], { stdio: 'ignore', windowsHide: true }).error);
  };
  if (cmd === 'open') {
    /* Studio draws pages' pictures in the headless browser: have it before Studio starts, not after its first try */
    const { launch } = await import('../src/browser.mjs');
    try { await (await launch()).close(); }
    catch (e) { if (/Executable doesn't exist/.test(e.message)) await installChromium(); }
    if (await noFfmpeg()) console.error(`${RUN} ${cmd}: Studio needs ffmpeg for video pictures, sound waves and exports; install it (${FFMPEG_HELP})`);
  }

  try {
    let result;
    try { result = await commands[cmd](); }
    catch (e) {
      if (!/Executable doesn't exist/.test(e.message)) throw e;
      await installChromium();
      result = await commands[cmd]();
    }
    for (const line of result.lines) console.log(line);
    if (result.ok === false) process.exitCode = result.usage ? 2 : 1;
  } catch (e) {
    console.error(`${RUN} ${cmd}: ${e.message}`);
    const { UsageError } = await import('../src/usage-error.mjs');
    process.exit(e instanceof UsageError ? 2 : 1);
  }
}
