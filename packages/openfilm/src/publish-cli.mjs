// @ts-check
/**
 * `openfilm publish [folder]`: a workbench or a skill read as the Community's checks will read it, before it is
 * shared, and what to do next. Reading never runs anything in the folder. `--help` says what it takes.
 *
 * What it says: what the item is (a workbench when it has a page, a program or an element; else a skill), what it
 * declares it may do, what it is missing (a description for agents; a title and a summary for people, in a plugin's
 * plugin.json under extensions["dev.openfilm"] or a skill's openfilm.json; a version), and what the Community's scan
 * finds (src/community-scan.mjs, the same scan the service runs), and where a SKILL.md of it says again what one of
 * OpenFilm's own skills says (src/skill-repeats.mjs: a low finding, `repeats-openfilm-skill`; require that one instead).
 * Ready when nothing high is found and nothing required is missing.
 *
 * It only checks, so that an agent that made a skill or a plugin puts right what the Community would ask for before
 * it is shared. Sharing is in OpenFilm (Publish on the Community page), where it is said that the work is theirs to
 * share and, for a new version, what changed; Studio's share window makes this same check (publishCheck).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isPlugin, readSkill } from './skills.mjs';
import { scanFolder } from './community-scan.mjs';
import { repeatsOfOwn } from './skill-repeats.mjs';
import { checkPlugin } from './plugin-check.mjs';
import { skillFileProblems } from './skill-file.mjs';
import { SHARED_NAME_MAX } from './plugin-rules.mjs';

/** Where the Community's rules for skills are. */
export const COMMUNITY_GUIDE = 'https://openfilm.dev/docs/community/';

/**
 * A workbench or a skill read as the Community's checks will read it: what it is and may do, what it lacks, what the
 * scan finds, and whether it is ready (nothing high, nothing missing). Nothing in it is run.
 * @param {string} folder
 */
export function publishCheck(folder) {
  const skill = readSkill(folder, 'mine');
  if (!skill) return null;
  /** @type {string[]} */
  const missing = [];
  if (!skill.description) missing.push('description');
  if (!skill.shown?.title?.en || !skill.shown?.summary?.en) missing.push('title');
  if (!skill.version) missing.push('version');
  const findings = [...scanFolder(folder), ...repeatsIn(folder), ...adviceIn(folder)];
  /* the one standard (src/plugin-check.mjs): what an install would refuse, and what it would leave out, are all to be
     put right before it is shared; and its name one the Community shares */
  const standard = checkPlugin(folder);
  const problems = [...standard.errors, ...standard.warnings];
  if (skill.name.length > SHARED_NAME_MAX) problems.push(`its name is ${skill.name.length} characters: the Community shares names of at most ${SHARED_NAME_MAX}`);
  return {
    name: skill.name, kind: isPlugin(skill) ? /** @type {const} */ ('workbench') : /** @type {const} */ ('skill'), version: skill.version ?? null,
    title: skill.shown?.title?.en ?? null, summary: skill.shown?.summary?.en ?? null, description: skill.description,
    network: skill.network?.domains ?? [], scripts: skill.scripts.length, program: Boolean(skill.program), element: Boolean(skill.element),
    manifest: skill.manifest ? /** @type {const} */ ('plugin') : /** @type {const} */ ('skill'),
    missing, problems, findings, ready: !missing.length && !problems.length && !findings.some((f) => f.severity === 'high'),
  };
}

/**
 * Where the item's SKILL.md (a skill's, or each of a plugin's `skills/<name>/`) says again what one of OpenFilm's own
 * skills says: a low finding each, which requiring that skill puts right.
 * @param {string} folder @returns {import('./community-scan.mjs').Finding[]}
 */
function repeatsIn(folder) {
  return skillFilesIn(folder).flatMap((file) => {
    let text;
    try { text = readFileSync(join(folder, file), 'utf8'); } catch { return []; }
    return repeatsOfOwn(text).map(({ skill, runs }) => ({
      severity: /** @type {const} */ ('low'), rule: 'repeats-openfilm-skill', file,
      quote: `says again what OpenFilm's \`${skill}\` skill says (${runs.length} passages, "${runs[0]}…"): require \`${skill}\` in openfilm.json and say only what this adds`,
    }));
  });
}

/** The item's SKILL.md files: a skill's, or each of a plugin's `skills/<name>/`. @param {string} folder @returns {string[]} */
function skillFilesIn(folder) {
  /** @type {string[]} */
  let inSkills = [];
  try { inSkills = readdirSync(join(folder, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `skills/${e.name}/SKILL.md`); } catch { /* a bare skill */ }
  return ['SKILL.md', ...inSkills].filter((file) => existsSync(join(folder, file)));
}

/**
 * Where what a SKILL.md tells an agent makes it chosen less well (src/skill-file.mjs skillFileProblems's advice: a long
 * description, words in another script than English): a low finding each, said and let be.
 * @param {string} folder @returns {import('./community-scan.mjs').Finding[]}
 */
function adviceIn(folder) {
  return skillFilesIn(folder).flatMap((file) => {
    let text;
    try { text = readFileSync(join(folder, file), 'utf8'); } catch { return []; }
    return skillFileProblems(text).advice.map(({ rule, line, quote }) => ({ severity: /** @type {const} */ ('low'), rule, file, ...(line ? { line } : {}), quote }));
  });
}

/** What is missing, said for a plugin (its plugin.json) and for a skill (its SKILL.md and openfilm.json). */
const SAID = /** @type {Record<'plugin' | 'skill', Record<string, string>>} */ ({
  plugin: {
    description: 'Its skill\'s SKILL.md (skills/<name>/SKILL.md) or its plugin.json has no description: say when an agent uses it.',
    title: 'plugin.json needs a title and a summary under extensions["dev.openfilm"], in English at least (five languages are best).',
    version: 'plugin.json needs a version (1.0.0).',
  },
  skill: {
    description: 'SKILL.md has no description: say when an agent uses it.',
    title: 'openfilm.json needs a title and a summary, in English at least (five languages are best).',
    version: 'openfilm.json needs a version (1.0.0).',
  },
});

/** `openfilm publish --help`, with `openfilm` as it is typed here. @param {string} run */
export const publishHelp = (run) => `${run} publish [folder] [--build]

  folder   a plugin's folder (its plugin.json) or a skill's (its SKILL.md); without, the current folder
  --build  first build its page module, src/index.tsx into the ui.js its package.json's \`browser\` names, as a plugin
           from the Community brings it (its tools are its own dev dependencies: vite, tailwindcss,
           @tailwindcss/vite, lucide-react)
  Reads it as the Community's checks will, running nothing in it: what it is and may reach, what it is missing, what
  the scan finds. Ready when nothing high is found and nothing required is missing. It shares nothing: share it from
  OpenFilm's Community (Publish), where its reviewers read it before it is listed.

  Exit status: 0 ready, 1 not ready (the output says why), 2 a wrong command.`;

/**
 * @param {string[]} args @param {string} run how `openfilm` is typed here
 * @returns {Promise<{ ok: boolean, lines: string[], usage?: boolean }>}
 */
export async function publishCommand(args, run) {
  const wrongly = (/** @type {string} */ problem) => ({ ok: false, usage: true, lines: [`${run} publish: ${problem}. \`${run} publish --help\` says what it takes.`] });
  if (args.includes('--help') || args.includes('-h')) return { ok: true, lines: [publishHelp(run)] };
  /* it only checks: sharing is in OpenFilm */
  if (args.includes('--share')) return wrongly('it only checks; share it from OpenFilm\'s Community (Publish)');
  const building = args.includes('--build');
  args = args.filter((a) => a !== '--build');
  const option = args.find((a) => a.startsWith('-'));
  if (option) return wrongly(`${option} is not one of its options`);
  if (args.length > 1) return wrongly(`it reads one folder, and was given ${args.length} (${args.join(', ')})`);
  const folder = resolve(args[0] ?? '.');
  /** @type {string[]} */
  const built = [];
  if (building) {
    try {
      const made = await (await import('./page-module.mjs')).buildPageModule(folder);
      built.push(`Built ${made.file} (${(made.bytes / 1024).toFixed(0)} KB, its classes ${(made.css / 1024).toFixed(1)} KB).`, '');
    } catch (e) {
      return { ok: false, lines: [`${run} publish: its page module was not built: ${e instanceof Error ? e.message : String(e)}`] };
    }
  }
  const check = publishCheck(folder);
  if (!check) return { ok: false, usage: true, lines: [`${run} publish: ${folder} has no plugin.json or SKILL.md. Name the folder of a plugin or a skill.`] };
  const { findings, missing } = check;
  const high = findings.filter((f) => f.severity === 'high');
  const lines = [
    ...built,
    `${check.name}: a ${check.kind}${check.version ? `, ${check.version}` : ''}.`,
    `May reach: ${check.network.length ? check.network.join(', ') : 'no network address'}.${check.scripts ? ` Brings ${check.scripts} script${check.scripts === 1 ? '' : 's'}, run with the agent's access.` : ''}${check.program ? ' Runs code of its own on this computer.' : ''}${check.element ? ' Runs inside the editor (reviewed by a person).' : ''}`,
  ];
  if (missing.length) lines.push('', 'Missing:', ...missing.map((m) => `  - ${SAID[check.manifest][m]}`));
  if (check.problems.length) lines.push('', 'Not as the standard says (openfilm.schema.json; plugins/README.md):', ...check.problems.map((p) => `  - ${p}`));
  if (findings.length) {
    lines.push('', `The scan found ${findings.length} (${high.length} high):`);
    for (const f of [...high, ...findings.filter((f) => f.severity !== 'high')]) lines.push(`  ${f.severity.padEnd(6)} ${f.rule}  ${f.file}${f.line ? `:${f.line}` : ''}  ${f.quote}`);
  }
  if (!check.ready) {
    lines.push('', 'Not ready: fix what is above, then run this again. The Community\'s checks would ask for the same.');
    return { ok: false, lines };
  }
  lines.push('', `Ready. Share it from OpenFilm's Community (Publish): it is shared under the licence its files give, MIT when they give none, and the Community's reviewers read it before it is listed. ${COMMUNITY_GUIDE}`);
  return { ok: true, lines };
}
