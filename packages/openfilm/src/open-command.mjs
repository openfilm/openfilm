// @ts-check
/**
 * `openfilm open`: a project shown in Studio, made when it is not one yet, or fetched from GitHub or GitLab first. The
 * command (bin/openfilm.mjs) and an agent's tool of the same name (src/mcp-server.mjs) are this one.
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isProjectFolder, projectAround } from './project-folder.mjs';

/**
 * Show a project in Studio; `.openfilm/opened` marks a project Studio has shown. A folder named is made a project when it is
 * not one (Studio gives it an id: src/project-folder.mjs; no film is written: the edit starts one when the film is
 * first written); with none, the project around the current folder, else the one opened last: the current folder (a
 * code repository, the home folder) is never made a project unasked.
 * @param {string | null} folder @param {{ run: string, cwd?: string, say?: (line: string) => void }} where `run`: how `openfilm` is typed
 * @returns {Promise<{ ok: boolean, usage?: boolean, lines: string[], path?: string }>} `path`: the project shown
 */
export async function openCommand(folder, { run, cwd = process.cwd(), say = (line) => console.error(line) }) {
  /* a film on GitHub: copied into the library first, then opened as any folder */
  if (folder != null && /^(https?:\/\/|(www\.)?(github|gitlab)\.com\/)/i.test(folder)) {
    const fetched = await fetchProject(folder, { run, say });
    if (!fetched.ok) return fetched;
    folder = fetched.path;
  }
  const { openInStudio } = await import('../studio/client.mjs');
  const fallback = process.env.OPENFILM_NO_BROWSER ? 0 : 15;
  /* a person at a terminal has no browser of an agent's: theirs opens at once */
  const now = !process.env.OPENFILM_NO_BROWSER && Boolean(process.stdout.isTTY && process.stdin.isTTY);
  /* a checkout whose editor was never built (npm install builds it): Studio would show only that it is missing */
  if (!existsSync(new URL('../studio/ui/dist/index.html', import.meta.url))) {
    say('Studio\'s editor is not built in this checkout: run `npm run build:ui` (npm install does it).');
  }
  let asked = folder == null ? projectAround(cwd) : resolve(cwd, folder);
  if (asked && existsSync(asked) && !statSync(asked).isDirectory()) return { ok: false, usage: true, lines: [`${run} open: ${asked} is a file; a project is a folder`] };
  /* a folder inside a project (scenes/, assets/) is the project around it, as look and render take it */
  if (asked && existsSync(asked) && !isProjectFolder(asked)) asked = projectAround(asked) ?? asked;
  /* a code project is not a film: the film gets a folder of its own (a folder of media kept in git is fine) */
  const MANIFESTS = ['package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml', 'requirements.txt', 'Gemfile', 'pom.xml', 'build.gradle', 'composer.json', 'Package.swift'];
  const code = (/** @type {string} */ dir) => MANIFESTS.some((name) => existsSync(join(dir, name)));
  if (asked && existsSync(asked) && !isProjectFolder(asked) && code(asked)) {
    return { ok: false, usage: true, lines: [`${run} open: ${asked} is a code project, not a film; give the film a folder of its own: \`${run} open <name>\` makes <name>/ here`] };
  }
  try {
    const { project, url, pages } = await openInStudio(asked, { fallback, now, say });
    if (project) {
      mkdirSync(join(project.path, '.openfilm'), { recursive: true });
      writeFileSync(join(project.path, '.openfilm', 'opened'), '');
    }
    /* an agent opens it in its own browser whatever else shows Studio: a page open elsewhere is not the agent's */
    return { ok: true, ...(project ? { path: project.path } : {}), lines: [project ? `project  ${project.path}` : `project  none yet: the person starts one in Studio, or \`${run} open <folder>\` makes one`, `Studio   ${url}`,
      /* a page in sight switched to it: nothing more opens, nor should be opened */
      pages ? '         already open in a browser, now showing this project: open nothing more'
        : now ? '         opened in your browser'
          : fallback ? `         open this address in your built-in browser now; with none, it opens in the person's browser in ${fallback} s`
            : '         open this address in your built-in browser now, or give it to the person'] };
  } catch (e) { return { ok: false, lines: [`${run} open: ${/** @type {Error} */ (e).message}`] }; }
}

/**
 * `openfilm open <url>`: the repository or folder fetched into the projects library (studio/server/fetch-repo.mjs),
 * its progress on stderr.
 * @param {string} url @param {{ run: string, say: (line: string) => void }} o
 * @returns {Promise<{ ok: true, path: string } | { ok: false, usage: boolean, lines: string[] }>}
 */
async function fetchProject(url, { run, say }) {
  const { FetchError, fetchProject: fetchInto, parseRepoUrl } = await import('../studio/server/fetch-repo.mjs');
  const { libraryRoot } = await import('../studio/server/projects.mjs');
  let source;
  try { source = parseRepoUrl(url); } catch (e) { return { ok: false, usage: true, lines: [`${run} open: ${/** @type {Error} */ (e).message}`] }; }
  const mb = (/** @type {number} */ bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  let said = '';
  try {
    const path = await fetchInto(source, {
      library: libraryRoot(),
      onProgress: ({ phase, bytes }) => {
        const line = phase === 'lookup' ? `Looking up ${source.web}…` : phase === 'copy' ? `Fetched ${mb(bytes)}` : null;
        if (line && line !== said) say((said = line));
      },
    });
    return { ok: true, path };
  } catch (e) {
    return { ok: false, usage: e instanceof FetchError && ['url', 'host'].includes(e.code), lines: [`${run} open: ${/** @type {Error} */ (e).message}`] };
  }
}
