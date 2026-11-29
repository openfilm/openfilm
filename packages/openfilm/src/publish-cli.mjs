// @ts-check
/**
 * `openfilm publish [folder] [--share] [--notes "<what changed>"] [--kind skill|workbench|connector]
 * [--min-openfilm <x.y.z>]`: a workbench or a skill read as the Community's checks will read it, before it is shared,
 * and what to do next. Reading never runs anything in the folder. `--help` says what it takes.
 *
 * What it says: what the item is (a workbench when it has a page, a program or an element; else a skill), what it
 * declares it may do, what it is missing (a description for agents; a title and a summary for people, in a plugin's
 * plugin.json under extensions["dev.openfilm"] or a skill's openfilm.json; a version), and what the Community's scan
 * finds (src/community-scan.mjs, the same scan the service runs), and where a SKILL.md of it says again what one of
 * OpenFilm's own skills says (src/skill-repeats.mjs: a low finding, `repeats-openfilm-skill`; require that one instead).
 * Ready when nothing high is found and nothing required is missing.
 *
 * `--share`: once ready, its files go to OpenFilm's service under the account signed in here, for the Community's
 * reviewers (studio/server/community-share.mjs shareCodeNow). It is shared under the licence its files give, MIT when
 * they give none. With no `--share`, the way to share it is said. A new version of one the Community lists already
 * says what changed (`--notes`, at most 500 characters: people read it before they update), and its version
 * (openfilm.json's, or plugin.json's) is above the listed one: the service refuses it otherwise (`notes_required`,
 * `version_not_newer`), and what to do is said. `--min-openfilm`: the oldest OpenFilm it works in, when its files say
 * none or another; `--kind`: what it is shared as.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isPlugin, readSkill } from './skills.mjs';
import { scanFolder } from './community-scan.mjs';
import { repeatsOfOwn } from './skill-repeats.mjs';
import { checkPlugin } from './plugin-check.mjs';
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
  const findings = [...scanFolder(folder), ...repeatsIn(folder)];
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
  /** @type {string[]} */
  let inSkills = [];
  try { inSkills = readdirSync(join(folder, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `skills/${e.name}/SKILL.md`); } catch { /* a bare skill */ }
  return ['SKILL.md', ...inSkills].filter((file) => existsSync(join(folder, file))).flatMap((file) => {
    let text;
    try { text = readFileSync(join(folder, file), 'utf8'); } catch { return []; }
    return repeatsOfOwn(text).map(({ skill, runs }) => ({
      severity: /** @type {const} */ ('low'), rule: 'repeats-openfilm-skill', file,
      quote: `says again what OpenFilm's \`${skill}\` skill says (${runs.length} passages, "${runs[0]}…"): require \`${skill}\` in openfilm.json and say only what this adds`,
    }));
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

/** What changed in a version is said in at most this many characters, as studio/server/community-share.mjs takes it. */
export const NOTES_MAX = 500;

/** `openfilm publish`'s options that take a value (`--notes "…"`, or `--notes=…`), then those that stand alone. */
const VALUED = ['--kind', '--notes', '--min-openfilm'];
const ALONE = ['--share', '--help', '-h'];

/** `openfilm publish --help`, with `openfilm` as it is typed here. @param {string} run */
export const publishHelp = (run) => `${run} publish [folder] [--share] [--notes "<what changed>"] [--kind skill|workbench|connector] [--min-openfilm <x.y.z>]

  folder          a plugin's folder (its plugin.json) or a skill's (its SKILL.md); without, the current folder
  Reads it as the Community's checks will, running nothing in it: what it is and may reach, what it is missing, what
  the scan finds. Ready when nothing high is found and nothing required is missing.

  --share         once it is ready, shares it for review under the OpenFilm account signed in here, under the licence
                  its files give (MIT when they give none); the Community's reviewers read it before it is listed
  --notes "…"     what changed in this version, in at most ${NOTES_MAX} characters. A new version of one the Community
                  lists already needs it (people read it before they update), and a version (openfilm.json's, or
                  plugin.json's) above the listed one
  --kind <kind>   shared as a skill, a workbench or a connector; else as what its folder holds
  --min-openfilm  the oldest OpenFilm it works in, as 0.5.0; else what its files say

  Exit status: 0 ready (with --share, shared), 1 not ready or not shared (the output says why), 2 a wrong command.`;

/**
 * A word of the command as it is typed again: as it is when no shell reads anything in it, else in double quotes
 * (read alike by bash, zsh, PowerShell and cmd), else in single ones.
 * @param {string} word
 */
const typed = (word) => (/^[\w@+=:,./\\-]+$/.test(word) ? word
  : /^[^"$`!%]*$/.test(word) && !/\\(\\|$)/.test(word) ? `"${word}"`
    : `'${word.replace(/'/g, `'\\''`)}'`);

/**
 * `openfilm publish`'s words read: its folder and its options, or what is wrong with them.
 * @param {string[]} args
 * @returns {{ problem: string } | { problem?: undefined, folder: string | undefined, values: Record<string, string>, alone: Set<string> }}
 */
function readArgs(args) {
  /** @type {Record<string, string>} */
  const values = {};
  /** @type {Set<string>} */
  const alone = new Set();
  /** @type {string[]} */
  const folders = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    const at = word.startsWith('--') ? word.indexOf('=') : -1;
    const flag = at > 0 ? word.slice(0, at) : word;
    if (VALUED.includes(flag)) {
      const value = at > 0 ? word.slice(at + 1) : args[++i];
      if (value === undefined || (at < 0 && value.startsWith('--'))) return { problem: `${flag} takes a value, as ${flag === '--notes' ? '--notes "Fixes the colors"' : flag === '--kind' ? '--kind skill' : '--min-openfilm 0.5.0'}` };
      values[flag] = value;
    } else if (ALONE.includes(word)) alone.add(word);
    else if (word.startsWith('-')) return { problem: `${word} is not one of its options` };
    else folders.push(word);
  }
  /* words of a note not in quotes are read as folders */
  if (folders.length > 1) return { problem: `it reads one folder, and was given ${folders.length} (${folders.join(', ')})${'--notes' in values ? ': what changed goes in quotes, --notes "…"' : ''}` };
  return { folder: folders[0], values, alone };
}

/**
 * @param {string[]} args @param {string} run how `openfilm` is typed here
 * @param {{ share?: typeof import('../studio/server/community-share.mjs').shareCodeNow }} [o] the share (the tests' own)
 * @returns {Promise<{ ok: boolean, lines: string[], usage?: boolean }>}
 */
export async function publishCommand(args, run, { share } = {}) {
  const read = readArgs(args);
  const wrongly = (/** @type {string} */ problem) => ({ ok: false, usage: true, lines: [`${run} publish: ${problem}. \`${run} publish --help\` says what it takes.`] });
  if (read.problem !== undefined) return wrongly(read.problem);
  if (read.alone.has('--help') || read.alone.has('-h')) return { ok: true, lines: [publishHelp(run)] };
  const kindAsked = read.values['--kind'];
  const notes = read.values['--notes']?.trim();
  const minOpenFilm = read.values['--min-openfilm']?.trim();
  if (kindAsked !== undefined && !['skill', 'workbench', 'connector'].includes(kindAsked)) return wrongly('--kind is skill, workbench or connector');
  if (notes === '') return wrongly('--notes says what changed in this version, as --notes "Fixes the colors"');
  if (notes && notes.length > NOTES_MAX) return wrongly(`--notes says what changed in at most ${NOTES_MAX} characters, and this is ${notes.length}`);
  if (minOpenFilm !== undefined && !/^\d+\.\d+\.\d+$/.test(minOpenFilm)) return wrongly('--min-openfilm is a version of OpenFilm, as 0.5.0');
  const folder = resolve(read.folder ?? '.');
  const check = publishCheck(folder);
  if (!check) return { ok: false, usage: true, lines: [`${run} publish: ${folder} has no plugin.json or SKILL.md. Name the folder of a plugin or a skill.`] };
  const { findings, missing } = check;
  const high = findings.filter((f) => f.severity === 'high');
  const lines = [
    `${check.name}: a ${kindAsked ?? check.kind}${check.version ? `, ${check.version}` : ''}.`,
    `May reach: ${check.network.length ? check.network.join(', ') : 'no network address'}.${check.scripts ? ` Brings ${check.scripts} script${check.scripts === 1 ? '' : 's'}, run with the agent's access.` : ''}${check.program ? ' Runs a program of its own.' : ''}${check.element ? ' Runs inside the editor (reviewed by a person).' : ''}`,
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
  /* this command again, as typed here, with what it is to add */
  const again = (/** @type {string[]} */ more) => [run, 'publish', ...args.map(typed), ...more].join(' ');
  if (!read.alone.has('--share')) {
    lines.push('', `Ready. Share it for review: ${again(['--share'])} (signed in to OpenFilm), or from OpenFilm's Community (Publish).${notes ? '' : ' A new version of one the Community lists already says what changed: add --notes "…" (and its version is above the listed one).'} Shared under the licence its files give, MIT when they give none; the Community's reviewers read it before it is listed. ${COMMUNITY_GUIDE}`);
    return { ok: true, lines };
  }
  const about = (check.summary ?? check.description ?? '').trim().slice(0, 300);
  if (about.length < 10) {
    lines.push('', `Not shared: ${check.manifest === 'plugin' ? 'plugin.json\'s summary' : 'openfilm.json\'s summary (or SKILL.md\'s description)'} is what people read about it; make it 10 characters at least.`);
    return { ok: false, lines };
  }
  const shareNow = share ?? (await import('../studio/server/community-share.mjs')).shareCodeNow;
  try {
    const submission = await shareNow({
      language: 'en', agreed: true, kind: kindAsked ?? check.kind, name: check.name, title: (check.title ?? check.name).slice(0, 80), about,
      from: { kind: 'folder', folder },
      /* what changed, which the Community asks for from the second version on; the oldest OpenFilm it works in */
      ...(notes ? { notes } : {}), ...(minOpenFilm ? { minOpenFilm } : {}),
    });
    const state = submission?.state;
    lines.push('', state === 'reviewing'
      ? 'Shared: the Community\'s reviewers answer within 48 hours. See how it goes in OpenFilm\'s Community (Publish, Your submissions).'
      : `Not taken: ${submission?.note ?? state ?? 'the service did not say why'}`);
    return { ok: state === 'reviewing', lines };
  } catch (e) {
    lines.push('', `Not shared: ${e instanceof Error ? e.message : String(e)}`);
    /* the service's refusals by their code (studio/server/community-share.mjs ask): one it lists already is shared
       again with what changed, said how; a version not above the listed one (`version_not_newer`) is said in the
       service's words alone, which name its file and both versions */
    const code = /** @type {{ extra?: { code?: unknown } } | null} */ (e && typeof e === 'object' ? e : null)?.extra?.code;
    if (code === 'notes_required') {
      lines.push(`The Community lists it already: a new version says what changed (at most ${NOTES_MAX} characters), and its version (${check.version}, in ${check.manifest === 'plugin' ? 'plugin.json' : 'openfilm.json'}) is above the listed one. Run it again with --notes:`,
        `  ${again(['--notes', '"…"'])}`);
    }
    return { ok: false, lines };
  }
}
