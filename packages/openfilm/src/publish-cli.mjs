// @ts-check
/**
 * `openfilm publish [folder] [--share] [--kind skill|workbench|connector]`: a workbench or a skill read as the
 * Community's checks will read it, before it is shared, and what to do next. Reading never runs anything in the folder.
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
 * they give none. With no `--share`, the way to share it is said.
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

/**
 * @param {string[]} args @param {string} run how `openfilm` is typed here
 * @param {{ share?: typeof import('../studio/server/community-share.mjs').shareCodeNow }} [o] the share (the tests' own)
 * @returns {Promise<{ ok: boolean, lines: string[], usage?: boolean }>}
 */
export async function publishCommand(args, run, { share } = {}) {
  const value = (/** @type {string} */ flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const kindAsked = value('--kind');
  const folder = resolve(args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '--kind') ?? '.');
  const check = publishCheck(folder);
  if (!check) return { ok: false, usage: true, lines: [`${run} publish: ${folder} has no plugin.json or SKILL.md. Name the folder of a plugin or a skill.`] };
  if (kindAsked !== undefined && !['skill', 'workbench', 'connector'].includes(kindAsked)) return { ok: false, usage: true, lines: [`${run} publish: --kind is skill, workbench or connector.`] };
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
  if (!args.includes('--share')) {
    lines.push('', `Ready. Share it for review: ${run} publish ${args.filter((a) => a !== '--share').join(' ')}${args.length ? ' ' : ''}--share (signed in to OpenFilm), or from OpenFilm's Community (Publish). Shared under the licence its files give, MIT when they give none; the Community's reviewers read it before it is listed. ${COMMUNITY_GUIDE}`);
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
    });
    const state = submission?.state;
    lines.push('', state === 'reviewing'
      ? 'Shared: the Community\'s reviewers answer within 48 hours. See how it goes in OpenFilm\'s Community (Publish, Your submissions).'
      : `Not taken: ${submission?.note ?? state ?? 'the service did not say why'}`);
    return { ok: state === 'reviewing', lines };
  } catch (e) {
    lines.push('', `Not shared: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, lines };
  }
}
