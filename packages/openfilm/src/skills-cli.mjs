// @ts-check
/**
 * `openfilm skills`, `openfilm skill <name>…`, `openfilm skill add <address | folder>` and `openfilm skill
 * remove <name>` (src/skills.mjs): the skills given here, some read whole, one added to
 * the person's own, one of theirs moved to the trash. Each resolves to `{ ok, lines, usage? }`. Skills kept where they used to be are moved
 * first (migrateMySkills).
 *
 * Adding from an address is two steps for an app to show what came before it is kept: previewSkills fetches it into
 * a folder of its own beside the person's skills, commitSkills keeps it, discardSkills lets it go. A folder on this
 * computer is looked at where it is (previewFolder) and copied in when kept (addSkills); a zip is opened beside the
 * person's skills as an address is fetched (previewArchive), and kept or let go as one.
 */
import { existsSync, lstatSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { projectAround } from './project-folder.mjs';
import { forWhere, whereNow } from './system-prompt.mjs';
import { addSkills, asRun, catalogueOrder, folderSize, skillsNamed, holdsSkills, migrateMySkills, mySkillsDir, offeredSkills, readSkill, removeSkill, skillText, skillUid, skillsIn, PROJECT_SKILLS } from './skills.mjs';
import { unzip } from './unzip.mjs';

/** The project around a folder (src/project-folder.mjs: the nearest above that Studio has, or that holds a film), or null. */
export { projectAround };

const SOURCE = { project: 'this project', mine: 'yours', official: 'installed' };
/** where one came from, for the list: OpenFilm's own, the community's (by whose it is), yours, or this project's */
const sourceOf = (/** @type {{ uid: string, source: keyof typeof SOURCE }} */ s, /** @type {Set<string>} */ core) => (core.has(s.uid) ? 'OpenFilm\'s, with its plugin'
  : s.source !== 'official' ? SOURCE[s.source] : s.uid.startsWith('openfilm/') ? 'installed, OpenFilm\'s' : 'installed, community');
/** a path as the person reads it: from the current folder when it is under it */
const shown = (/** @type {string} */ p) => { const r = relative(process.cwd(), p); return r && !r.startsWith('..') ? r : p; };

/**
 * `openfilm skills`: the skills given here, every one, as an agent's catalogue lists them (src/skills.mjs
 * catalogueOrder): OpenFilm's own the plugins on bring, the project's own (if any), the person's and those installed;
 * none that is off.
 * @param {string} run @param {{ cwd?: string, words?: readonly string[], home?: string, mine?: string }} [o]
 */
export function skillsCommand(run, { cwd = process.cwd(), words = [], home, mine } = {}) {
  if (words.length) return { ok: false, usage: true, lines: [`${run} skills: it lists every skill given here, and takes no words (${words.join(' ')}).`] };
  migrateMySkills();
  const project = projectAround(cwd);
  const offered = offeredSkills({ project, ...(home ? { home } : {}), ...(mine ? { mine } : {}) });
  const given = catalogueOrder(offered);
  const core = new Set(offered.core.map((s) => s.uid));
  if (!given.length) {
    return { ok: true, lines: [`No skills given here: no OpenFilm plugin is on and none is installed. Install one from Discover in Studio's Skills, or \`${run} skill add <GitHub address or folder>\` adds one to yours (${shown(mine ?? mySkillsDir())}).`] };
  }
  /* each by its uid, owner/name: two of the same name are told apart */
  const width = Math.min(36, Math.max(...given.map((s) => s.uid.length)));
  const entry = (/** @type {typeof given[number]} */ s) => [
    `  ${s.uid.padEnd(width)}  ${sourceOf(s, core)}${s.over ? ` (in place of the ${s.over.map((o) => SOURCE[o]).join(' and ')} one)` : ''}`,
    ...(s.description ? [`  ${' '.repeat(width)}  ${s.description.replace(/\s+/g, ' ').trim()}`] : []),
  ];
  return {
    ok: true,
    lines: [`Skills given here${project ? ' for this film' : ''}. \`${run} skill <name>…\` prints them: read one whole before you follow it.`, '', ...given.flatMap(entry)],
  };
}

/** Nothing to add in what was given. @param {string} why */
const none = (why) => Object.assign(new Error(why), { code: 'no-skill' });

/** The skills in a folder: it one, or each in it (or in its skills/). @param {string} dir */
const skillsAt = (dir) => { const one = readSkill(dir, 'mine'); return one ? [one] : [...skillsIn(dir, 'mine'), ...skillsIn(join(dir, PROJECT_SKILLS), 'mine')]; };

/**
 * Fetch skills from a GitHub or GitLab address into a folder of their own beside the person's skills (never among
 * them), to be looked at before they are kept: `{ staging, skills }`, each skill with its size and whether one of the
 * same name is the person's already (`replaces`). Nothing fetched: the folder is gone and this throws.
 * @param {string} url @param {{ mine?: string, fetch?: (url: string, into: string) => Promise<string> }} [opts]
 */
export async function previewSkills(url, { mine = mySkillsDir(), fetch = fetchSkill } = {}) {
  await mkdir(mine, { recursive: true });
  const work = await mkdtemp(join(mine, '.adding-'));
  try {
    const staging = await fetch(url, work);
    /* the address, for commitSkills to keep as where they came from */
    writeFileSync(join(work, '.from'), url);
    const found = skillsAt(staging);
    if (!found.length || !holdsSkills(staging)) throw none(`There is no SKILL.md in ${url}: it is not a skill.`);
    return { staging: work, skills: looked(found, mine, { from: 'link', address: url }) };
  } catch (e) {
    await rm(work, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

/** Skills as they are looked at before they are kept: each with its size and whether it replaces one of the person's. */
/* each with the uid it will have where it came from: it replaces the person's own of that uid only */
const looked = (/** @type {import('./skills.mjs').Skill[]} */ found, /** @type {string} */ mine, /** @type {import('./skills.mjs').SkillOrigin} */ origin) => {
  const mineNow = new Set(skillsIn(mine, 'mine').map((s) => s.uid));
  return found.map((s) => {
    const uid = skillUid('mine', s.name, origin);
    return { ...s, uid, size: folderSize(s.folder), replaces: mineNow.has(uid) };
  });
};

/**
 * The skills in a folder on this computer, looked at where they are before they are copied in (addSkills): as
 * previewSkills gives them (a SKILL.md given: its folder). A folder that is not a skill, or one of the person's own
 * already, throws.
 * @param {string} folder @param {{ mine?: string }} [opts]
 */
export function previewFolder(folder, { mine = mySkillsDir() } = {}) {
  /* a skill's SKILL.md, or a plugin's plugin.json, stands for its folder */
  const src = basename(folder) === 'SKILL.md' || basename(folder) === 'plugin.json' ? dirname(resolve(folder)) : resolve(folder);
  const inside = relative(resolve(mine), src);
  if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw Object.assign(new Error('This folder is among your skills already.'), { code: 'already' });
  let found = [];
  try { if (statSync(src).isDirectory()) found = skillsAt(src); } catch { /* not there */ }
  if (!found.length) throw none(`There is no SKILL.md or plugin.json in ${folder}: it is not a skill or a plugin.`);
  return { folder: src, skills: looked(found, mine, { from: 'folder', address: src }) };
}

/** A zip of skills, by its name: `.skill` is one of a single skill. @param {string} path */
export const isArchive = (path) => /\.(?:zip|skill)$/i.test(path);

/**
 * The skills in a zip on this computer, opened into a folder of its own beside the person's skills, to be looked at
 * before they are kept, as previewSkills gives them. A zip of one folder is that folder, however deep it is in it.
 * @param {string} file @param {{ mine?: string }} [opts]
 */
export async function previewArchive(file, { mine = mySkillsDir() } = {}) {
  await mkdir(mine, { recursive: true });
  const work = await mkdtemp(join(mine, '.adding-'));
  try {
    const out = join(work, '.out');
    unzip(file, out);
    let inside = out;
    for (let found = readdirSync(inside, { withFileTypes: true }); found.length === 1 && found[0]?.isDirectory() && !skillsAt(inside).length; found = readdirSync(inside, { withFileTypes: true })) inside = join(inside, found[0].name);
    const kept = join(work, basename(inside === out ? file : inside, inside === out ? extname(file) : '').replace(/^\.+/, '') || 'skill');
    await rename(inside, kept);
    writeFileSync(join(work, '.from'), resolve(file));
    const found = skillsAt(kept);
    if (!found.length) throw none(`There is no SKILL.md or plugin.json in ${file}: it is not a skill or a plugin.`);
    return { staging: work, skills: looked(found, mine, { from: 'folder', address: resolve(file) }) };
  } catch (e) {
    await rm(work, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

/** A fetched folder (previewSkills' `staging`) only: one in the person's skills folder, made for a fetch. */
const ownFetch = (/** @type {string} */ staging, /** @type {string} */ mine) => resolve(dirname(staging)) === resolve(mine) && /^\.adding-/.test(staging.split(/[\\/]/).pop() ?? '');

/** Keep what previewSkills fetched, or previewArchive opened: added to the person's own (one of the same name to the trash). → the skills kept. */
export async function commitSkills(/** @type {string} */ staging, { mine = mySkillsDir(), covers = /** @type {Record<string, string>} */ ({}) } = {}) {
  if (!ownFetch(staging, mine)) throw new Error('Nothing is waiting to be added.');
  try {
    const [fetched] = readdirSync(staging).filter((n) => !n.startsWith('.')).map((n) => join(staging, n));
    if (!fetched) throw new Error('Nothing is waiting to be added.');
    let address = '';
    try { address = readFileSync(join(staging, '.from'), 'utf8').trim(); } catch { /* fetched before addresses were kept */ }
    return await addSkills(fetched, { mine, covers, ...(address ? { origin: { from: /^https?:/i.test(address) ? 'link' : 'folder', address } } : {}) });
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

/** Let go of what previewSkills fetched (it was never the person's). */
export async function discardSkills(/** @type {string} */ staging, { mine = mySkillsDir() } = {}) {
  if (ownFetch(staging, mine)) await rm(staging, { recursive: true, force: true }).catch(() => {});
}

/**
 * Add skills to the person's own from a GitHub or GitLab address (fetched without its history), or a folder (copied)
 * or a zip on this computer: one skill, or a folder of them. → the skills added.
 * @param {string} from @param {{ cwd?: string, mine?: string, fetch?: (url: string, into: string) => Promise<string> }} [opts]
 */
export async function addSkillFrom(from, { cwd = process.cwd(), mine = mySkillsDir(), fetch = fetchSkill } = {}) {
  if (!/^https?:\/\//i.test(from)) {
    if (!existsSync(resolve(cwd, from))) throw Object.assign(new Error(`there is no folder ${from}`), { code: 'url' });
    if (isArchive(from) && statSync(resolve(cwd, from)).isFile()) return commitSkills((await previewArchive(resolve(cwd, from), { mine })).staging, { mine });
    return addSkills(resolve(cwd, from), { mine });
  }
  const { staging } = await previewSkills(from, { mine, fetch });
  return commitSkills(staging, { mine });
}

/** Read only a named Markdown document of the enabled skill. No path arguments or links.
 * @param {import('./skills.mjs').Skill} skill @param {string} topic */
function reference(skill, topic) {
  const dir = join(skill.folder, 'references');
  const file = join(dir, `${topic}.md`);
  try {
    if (!lstatSync(skill.folder).isDirectory() || !lstatSync(dir).isDirectory() || !lstatSync(file).isFile()) return null;
    const body = forWhere(readFileSync(file, 'utf8').trim(), whereNow());
    return `<reference skill="${skill.uid}" name="${topic}">\n${body}\n</reference>`;
  } catch { return null; }
}

/**
 * `openfilm skill <name>…`, `openfilm skill <name> --reference <topic>…`, or `openfilm skill add <address | folder>`, or `openfilm skill remove <name>`.
 * @param {string[]} args @param {string} run @param {Parameters<typeof addSkillFrom>[1]} [opts]
 */
export async function skillCommand(args, run, opts = {}) {
  migrateMySkills();
  const [first, second] = args;
  if (!first) return { ok: false, usage: true, lines: [`${run} skill <owner/name>… prints skills (a name alone when one skill has it), several at once; ${run} skill add <GitHub address or folder> adds one. ${run} skills lists them.`] };
  const topics = second === '--reference' ? [...new Set(args.slice(2))] : null;
  if (args.includes('--reference') && (['add', 'remove'].includes(first) || !topics?.length || topics.some((s) => !/^[a-z][a-z0-9-]{0,63}$/.test(s)))) {
    return { ok: false, usage: true, lines: [`${run} skill <owner/name> --reference <topic>…  Use topic names without paths or extensions.`] };
  }
  if (first === 'add') {
    if (!second) return { ok: false, usage: true, lines: [`${run} skill add <GitHub address or folder>`] };
    try {
      const added = await addSkillFrom(second, opts);
      return {
        ok: true,
        lines: added.flatMap((s) => [
          `Added ${s.uid}${s.description ? `: ${s.description}` : ''}`,
          `  ${shown(s.folder)}`,
          ...(s.scripts.length ? [`  It brings scripts an agent can run: ${s.scripts.join(', ')}`] : []),
        ]).concat(added.some((s) => s.scripts.length) ? ['A skill\'s scripts run with your agent\'s access: keep only skills you trust.'] : []),
      };
    } catch (e) {
      const code = /** @type {any} */ (e)?.code;
      return { ok: false, usage: code === 'url' || code === 'host', lines: [`${run} skill add: ${e instanceof Error ? e.message : String(e)}`] };
    }
  }
  if (first === 'remove') {
    if (!second) return { ok: false, usage: true, lines: [`${run} skill remove <owner/name>`] };
    const gone = await removeSkill(second, opts.mine ? { mine: opts.mine } : {});
    return gone ? { ok: true, lines: [`Moved ${second} to the trash: you can take it back from there.`] }
      : { ok: false, usage: true, lines: [`${run} skill remove: ${second} is not one of yours (${shown(opts.mine ?? mySkillsDir())}).`] };
  }
  /* each by its full name (owner/name); a name alone only when one skill has it. Several at once, each once: what a
     task needs read in one go, a skill after those it builds on as they are named */
  const where = { project: projectAround(opts.cwd ?? process.cwd()), ...(opts.mine ? { mine: opts.mine } : {}) };
  const texts = [];
  const wrong = [];
  const seen = new Set();
  /* only one given here: one turned off, or not installed, no agent reads */
  const given = new Set(offeredSkills(where).given.map((s) => s.uid));
  for (const name of topics ? [first] : args) {
    const named = skillsNamed(name, where).filter((s) => given.has(s.uid));
    if (named.length > 1) { wrong.push(`${run} skill: ${named.length} skills are named ${name}. Name one by its full name: ${named.map((s) => `\`${s.uid}\``).join(', ')}.`); continue; }
    const skill = named[0];
    if (!skill) {
      wrong.push(`${run} skill: no skill ${name} is given here. \`${run} skills\` lists those that are.`);
      continue;
    }
    if (seen.has(skill.uid)) continue;
    seen.add(skill.uid);
    if (topics) {
      for (const topic of topics) {
        const text = reference(skill, topic);
        if (text) texts.push(asRun(text, run));
        else wrong.push(`${run} skill: ${skill.uid} has no readable reference named ${topic}.`);
      }
      continue;
    }
    /* its commands as the agent can type them here, as the system prompt's are */
    texts.push(asRun(skillText(skill, whereNow()), run));
  }
  if (!texts.length) return { ok: false, usage: true, lines: wrong };
  return { ok: !wrong.length, ...(wrong.length ? { usage: true } : {}), lines: [texts.join('\n\n'), ...wrong] };
}

/** A skill on GitHub or GitLab, fetched into a folder of `into` (src/../studio/server/fetch-repo.mjs). */
async function fetchSkill(/** @type {string} */ url, /** @type {string} */ into) {
  const { fetchProject, parseRepoUrl } = await import('../studio/server/fetch-repo.mjs');
  return fetchProject(parseRepoUrl(url), { library: into, skill: true });
}
