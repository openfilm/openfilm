// @ts-check
/**
 * What every agent in the chat is told of OpenFilm besides its own instructions, one way for all: the app's own (Pi) is
 * one agent among the others here, so a person's skills, connectors and project read the same whichever they talk to.
 *
 *   The guidance (agentGuidance): OpenFilm's system prompt as an agent in the app has it (openfilm/src/system-prompt.mjs),
 *   in the agent's most lasting place: Pi's whole system prompt, Claude Code's system prompt (appended), Codex's
 *   developer_instructions (after the person's own), the session's first message for any other (and again after it
 *   compacted its conversation). One text for every person, project and conversation, so a model's cache of it holds.
 *
 *   The context (`<openfilm_context>`), with a session's first message: the project's folder; the skills given, each by
 *   its uid, OpenFilm's own first, then the project's, the person's, those installed (openfilm/skills catalogueOrder),
 *   every one in full; the person's skills folder, where a skill they ask for goes (openfilm/skills mineLine: theirs in
 *   every project, not the project's `skills/`); the connectors usable, on and
 *   signed in; the person's roles by their names (whoIsKept: the people, things and places that come back in their films,
 *   so one named in a message is known); their brands (whoIsWorn), and which of them new films wear; the project's media
 *   linked in where it is kept with no file in assets/
 *   (linkedMedia); and for Pi, which
 *   reads no file of the project by itself, the project's own instructions (its AGENTS.md, else CLAUDE.md, as Pi would
 *   read them). Nothing that is off: a plugin, a skill or a connector the person turned off is never named, as they do
 *   not want it used.
 *
 *   A note (`<openfilm_context_note>`), with the next message after something changed: the skills given since and
 *   those changed (each in full), the connectors, the folder, the roles, the brands, the linked media, the instructions,
 *   and files that changed between requests. One turned off is not
 *   named: it is no longer given, and no command reads it.
 *
 *   Whole again once the agent compacted its conversation (compactedBy), or when what it was told is not known (a
 *   conversation from before this, or one whose record is gone).
 *
 * What a session was told is kept by its id in the app's data (toldStore), so a conversation taken up again, after the
 * app or the session restarted, is told only what changed. Reads no Electron module; tested by agent-context.test.mjs.
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mediaReferences } from 'openfilm/kernel/media-links';
import { outerProject } from 'openfilm/kernel/project-folder';
import { keptBrands, wornBrand } from 'openfilm/kernel/brands';
import { keptRoles } from 'openfilm/kernel/roles';
import { systemPrompt } from 'openfilm/system-prompt';

const require = createRequire(import.meta.url);
/* by its file URL: import() takes no Windows path (`D:\…`) */
const skillsLib = () => import(pathToFileURL(require.resolve('openfilm/skills')).href);

export const CONTEXT = 'openfilm_context';
export const NOTE = 'openfilm_context_note';

/**
 * @typedef {{ name: string, after: string[], description: string }} CatalogueSkill  a skill as the catalogue lists it (openfilm/skills skillCatalogue)
 * @typedef {{ name: string, title: string }} Connector  a service signed in here, by its command's word
 * @typedef {{ path: string, content: string }} Instructions  a project file of instructions, by its name in the folder
 * @typedef {{ name: string, to: string, folder?: boolean }} LinkedMedia  media of the project kept elsewhere with no file
 *   in assets/: its path in the project (from the folder the agent works in), and where it is
 * @typedef {{ id: string, name: string, kind: string, voice?: string, looks?: string[] }} Role  one of the person's roles: `kind`, a person, a
 *   thing or a place; `voice`, the name of the one it speaks with
 * @typedef {{ id: string, name: string, worn?: true }} Brand  one of the person's brands: `worn`, by every new film
 * @typedef {{ cwd: string, skills: CatalogueSkill[], mine?: string, connectors: Connector[], instructions: Instructions[], linked?: LinkedMedia[], roles?: Role[], brands?: Brand[], files?: import('./file-changes.mjs').Snapshot['files'] }} Context
 *   what an agent is to know now; `mine`, the person's skills folder
 * @typedef {{ cwd: string, given: string[], listed: CatalogueSkill[], mine?: string, connectors: Connector[], instructions: Instructions[], linked?: LinkedMedia[], roles?: Role[], brands?: Brand[], revision?: string | string[] }} Told
 *   what it was told: `given` every skill's name then, `listed` those it was told of, as they were
 * @typedef {{ catalogueLines: (skills: CatalogueSkill[]) => string[], mineLine?: (mine: string) => string, skillsNote?: string }} NoteLib
 *   how the skills are said (openfilm/skills): their lines, and where the person's skills folder is; `skillsNote`, a line
 *   after them for an agent with a skill tool of its own (OWN_SKILL_TOOL)
 */

/**
 * OpenFilm's guidance for an agent in the app: its system prompt there. `run`: the app's `openfilm` by its whole path,
 * for an agent whose shell may find another `openfilm` first (agents.mjs PATH_KEPT says which do not); null: the one on
 * the PATH, the app's. `asRun`: openfilm/skills asRun.
 * @param {string | null} run @param {(text: string, run: string) => string} asRun
 */
export function agentGuidance(run, asRun) {
  const text = systemPrompt('app');
  if (!run) return text;
  return `${asRun(text, run)}\`${run}\` is this app's own \`openfilm\`: run every OpenFilm command by that path, also where a skill says \`openfilm\`, as your shell may find another one first.\n`;
}

/** The guidance as a first message carries it, for an agent with no place of its own for it. @param {string} guidance */
export const guidanceText = (guidance) => `<openfilm_instructions>\n${guidance.trim()}\n</openfilm_instructions>`;

/** The files of a project's own instructions Pi reads in a folder, the first there (Pi's loadContextFileFromDir). */
const INSTRUCTION_FILES = ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD'];

/**
 * The project's own instructions in its folder (not the folders above it), as Pi would read them: none, or the first
 * of its AGENTS.md and CLAUDE.md. For Pi only: every other agent reads its own.
 * @param {string} cwd @returns {Instructions[]}
 */
export function projectInstructions(cwd) {
  for (const name of INSTRUCTION_FILES) {
    const file = join(cwd, name);
    try {
      if (!statSync(file).isFile()) continue;
      const content = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
      return content ? [{ path: name, content }] : [];
    } catch { /* none: the next */ }
  }
  return [];
}

/**
 * The project's media kept where it is with no file in assets/: where Windows refused a link in the folder (no
 * Developer Mode, a share that takes none), OpenFilm names it in the project's .openfilm/media-links.json alone
 * (openfilm/kernel/media-links), so an agent looking in assets/ finds nothing there. A person dragged a video from
 * another disk into the media pane twice, and the agent said the project had no video (2026-12-15). A file put back
 * at its name is the project's own again, as Studio takes it. Each by its path from `cwd`: a part of a project (a
 * compound clip's film) keeps its media in the project's assets/.
 * @param {string} cwd @returns {LinkedMedia[]}
 */
export function linkedMedia(cwd) {
  try {
    const root = outerProject(cwd);
    return mediaReferences(root).flatMap((ref) => {
      const at = join(root, ...ref.name.split('/'));
      if (lstatSync(at, { throwIfNoEntry: false })) return [];
      return [{ name: relative(cwd, at).split(sep).join('/'), to: ref.to, ...(ref.directory ? { folder: true } : {}) }];
    });
  } catch { return []; }
}

/** at most this many linked media named in a message; the rest are in the project's .openfilm/media-links.json */
const LINKED_SAID = 50;

/** The linked media, as told. @param {readonly LinkedMedia[]} linked */
const linkedText = (linked) => [
  'Media of the project kept where it is (another disk, a NAS), with no file of its own in assets/: the person sees it in Studio\'s media pane, and Studio and exports play it by its path in the project, so the film names it by that path as any other. To read it yourself (`openfilm film look`, ffmpeg, a transcription), use where it is:',
  ...linked.slice(0, LINKED_SAID).map((m) => (m.folder ? `- \`${m.name}/\` (a folder: what is in it is named under it): ${m.to}` : `- \`${m.name}\`: ${m.to}`)),
  ...(linked.length > LINKED_SAID ? [`- and ${linked.length - LINKED_SAID} more: the project's .openfilm/media-links.json has each (\`name\`, its path in the project; \`to\`, where it is)`] : []),
].join('\n');

/**
 * The person's roles (openfilm/kernel/roles): whom they mean by a name. Only what tells one from another is said, as
 * the rest comes with the one taken. @param {string} [home] the shared Studio home, where they are kept
 * @returns {Promise<Role[]>}
 */
export async function whoIsKept(home) {
  return (await keptRoles(home)).map(({ id, name, kind, voice, looks }) => ({ id, name, kind, ...(voice ? { voice: voice.name } : {}), ...(looks && looks.length > 1 ? { looks: looks.map((look) => look.name) } : {}) }));
}
/** at most this many roles named in a message; the rest are found by their names */
const ROLES_SAID = 60;
const IS = /** @type {Record<string, string>} */ ({ person: 'a person', object: 'a thing', place: 'a place' });
/** The roles, as told. @param {readonly Role[]} roles */
const rolesText = (roles) => [
  'The person\'s own roles: people, things and places they keep to come back the same in every film. When a message names one (often as `@name`), it is that one: before you make a shot of it, `openfilm media get my-media --take role:<id>` puts its pictures in the project and says how it looks and which voice it speaks with.',
  ...roles.slice(0, ROLES_SAID).map((role) => `- ${role.name}: ${IS[role.kind] ?? 'a person'}${role.looks ? `, in the looks ${role.looks.map((look) => JSON.stringify(look)).join(', ')}` : ''}${role.voice ? `, speaks with ${JSON.stringify(role.voice)}` : ''} (role:${role.id})`),
  ...(roles.length > ROLES_SAID ? [`- and ${roles.length - ROLES_SAID} more: \`openfilm media get my-media --kind role --prompt "<name>"\` finds one`] : []),
].join('\n');

/**
 * The person's brands (openfilm/kernel/brands), and which one new films wear.
 * @param {string} [home] the shared Studio home, where they are kept @returns {Promise<Brand[]>}
 */
export async function whoIsWorn(home) {
  const worn = await wornBrand(home);
  return (await keptBrands(home)).map(({ id, name }) => ({ id, name, ...(id === worn ? { worn: /** @type {const} */ (true) } : {}) }));
}
/** The brands, as told. @param {readonly Brand[]} brands */
const brandsText = (brands) => {
  const worn = brands.find((brand) => brand.worn);
  const others = brands.filter((brand) => brand !== worn);
  const take = '`openfilm media get my-media --take brand:<id>`';
  const what = 'puts its logo, its opening, its ending, its mark for the corner and its name strap in the project, and says its colors, letters, captions, voice and music';
  return [
    worn ? `The person's films are of their brand ${worn.name} (brand:${worn.id}): every new film you make wears it, unless they say otherwise or ask for another look. Before you make one, ${take.replace('<id>', worn.id)} ${what}; then make the film to it. A film already begun takes it on only when they ask, and what is no film of theirs (a quick test, a single picture, a cut of someone else's video) does not wear it.` : '',
    others.length ? `${worn ? 'They keep other brands too' : 'The person keeps brands'}, for a film they say is of one: ${others.map((brand) => `${brand.name} (brand:${brand.id})`).join(', ')}.${worn ? ' Taken the same way.' : ` ${take} ${what}.`}` : '',
  ].filter(Boolean).join('\n');
};

/** The connectors, as told: each a command. @param {readonly Connector[]} connectors */
const connectorsText = (connectors) => `The person's services and apps connected here (connectors), each a command: ${connectors.map((c) => `\`openfilm ${c.name}\` (${c.title})`).join(', ')}. Use a known command directly. For missing parameters use its --help.`;

/** The project's own instructions, as told. @param {readonly Instructions[]} instructions */
const instructionsText = (instructions) => instructions.map((f) => `The project's own instructions, from its ${f.path}:\n<project_instructions path="${f.path}">\n${f.content.trim()}\n</project_instructions>`);

const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) => JSON.stringify(a) === JSON.stringify(b);

const FILE_STAMPS_MAX = 256;
/**
 * Reuse the turn's Undo snapshot. A session remembers only file stamps, never the paths or contents.
 * For a large project keep just one stamp. A partial snapshot is never evidence of a deletion.
 * @param {Context['files']} files @param {Told['revision']} before @param {Told} told
 */
function fileNote(files, before, told) {
  if (!files) {
    if (before) told.revision = before;
    return '';
  }
  const stamps = new Map();
  for (const [path, { size, mtimeMs }] of files) {
    if (path.split('/').some((part) => part.startsWith('.'))) continue;
    const stamp = createHash('sha256').update(JSON.stringify([path, size, mtimeMs])).digest('base64url').slice(0, 16);
    stamps.set(stamp, path);
  }
  const keys = [...stamps.keys()].sort();
  const revision = keys.length > FILE_STAMPS_MAX ? createHash('sha256').update(keys.join('')).digest('base64url') : keys;
  told.revision = revision;
  if (!before || same(revision, before)) return '';
  const known = Array.isArray(before) ? new Set(before) : null;
  const examples = known ? [...stamps].filter(([key, path]) => !known.has(key) && path.length <= 120).slice(0, 8).map(([, path]) => path) : [];
  return [
    'Project files changed since the previous request began. This can include your own work. Check current files before relying on earlier versions.',
    examples.length ? `New or modified paths include ${JSON.stringify(examples).replaceAll('<', '\\u003c')}.` : '',
  ].filter(Boolean).join(' ');
}

/** What it is told now, kept to say later what changed. @param {Context} now @returns {Told} */
const toldNow = (now) => ({ cwd: now.cwd, given: now.skills.map((s) => s.name), listed: now.skills, ...(now.mine ? { mine: now.mine } : {}), connectors: now.connectors, instructions: now.instructions,
  ...(now.linked?.length ? { linked: now.linked } : {}), ...(now.roles?.length ? { roles: now.roles } : {}), ...(now.brands?.length ? { brands: now.brands } : {}) });

/**
 * All of it, as a session's first message carries it, and what that told.
 * @param {Context} now @param {NoteLib & { head: string }} lib
 * @returns {{ text: string, told: Told }}
 */
export function wholeContext(now, { catalogueLines, head, mineLine, skillsNote }) {
  const told = toldNow(now);
  fileNote(now.files, undefined, told);
  const text = [
    `<${CONTEXT}>`,
    [
      `The project's folder, where you work: ${now.cwd}`,
      now.skills.length ? [head, ...catalogueLines(now.skills), ...(skillsNote ? [skillsNote] : [])].join('\n') : 'Skills: none, no OpenFilm plugin is on.',
      now.mine && mineLine ? mineLine(now.mine) : '',
      now.connectors.length ? connectorsText(now.connectors) : '',
      'These are all enabled skills and connected tools. For an unlisted integration check `openfilm actions` once, then ask the person to enable it if missing. Never probe internal interfaces.',
      now.roles?.length ? rolesText(now.roles) : '',
      now.brands?.length ? brandsText(now.brands) : '',
      now.linked?.length ? linkedText(now.linked) : '',
      ...instructionsText(now.instructions),
    ].filter(Boolean).join('\n\n'),
    `</${CONTEXT}>`,
  ].join('\n');
  return { text, told };
}

/**
 * What changed since `was`, as a note says it, and what it was told then; no text when nothing it was told of did.
 * Skills given since, or changed, are told of in full; one no longer given is not named (it is off, or gone: no
 * command reads it now).
 * The person's skills folder is said again when it moved, or to one told before it was said at all.
 * @param {Told} was @param {Context} now @param {NoteLib} lib
 * @returns {{ text: string, told: Told }}
 */
export function contextNote(was, now, { catalogueLines, mineLine, skillsNote }) {
  const told = toldNow(now);
  const given = new Set(was.given);
  const listed = new Map(was.listed.map((s) => [s.name, s]));
  /* new here, and those the agent was told of that changed: in the catalogue's order */
  const fresh = now.skills.filter((s) => !given.has(s.name) || (listed.has(s.name) && !same(listed.get(s.name), s)));
  const parts = [];
  if (now.cwd !== was.cwd) parts.push(`The project's folder is now ${now.cwd}.`);
  if (fresh.length) parts.push(`Skills given now, or changed (\`openfilm skill <name>…\` prints them):\n${[...catalogueLines(fresh), ...(skillsNote ? [skillsNote] : [])].join('\n')}`);
  if (now.mine && now.mine !== was.mine && mineLine) parts.push(mineLine(now.mine));
  if (!same(now.connectors, was.connectors)) parts.push(now.connectors.length ? connectorsText(now.connectors) : 'No service is signed in here now: there are no connectors.');
  /* all of them again when one came, went or is called otherwise */
  if (!same(now.roles ?? [], was.roles ?? [])) parts.push(now.roles?.length ? rolesText(now.roles) : 'The person keeps no roles now.');
  if (!same(now.brands ?? [], was.brands ?? [])) parts.push(now.brands?.length ? brandsText(now.brands) : 'The person keeps no brands now.');
  /* all of them again when one came or went: what the project has, not a change to work out */
  if (!same(now.linked ?? [], was.linked ?? [])) parts.push(now.linked?.length ? linkedText(now.linked) : 'None of the project\'s media is kept elsewhere now: what it has is all in assets/.');
  if (!same(now.instructions, was.instructions)) parts.push(...(now.instructions.length ? instructionsText(now.instructions) : ['The project has no instructions of its own now.']));
  const files = fileNote(now.files, now.cwd === was.cwd ? was.revision : undefined, told);
  if (files) parts.push(files);
  return { text: parts.length ? `<${NOTE}>\nSince you were last told:\n\n${parts.join('\n\n')}\n</${NOTE}>` : '', told };
}

/**
 * What a session's next message is told, and what it will have been told: the whole context when what it was told is
 * not known (a new session or folder, a conversation from before, or after a compaction), a note of what changed,
 * or nothing.
 * @param {Told | null} was @param {Context} now
 * @param {NoteLib & { head: string }} lib
 * @returns {{ text: string, told: Told, whole: boolean }}
 */
export function contextFor(was, now, lib) {
  return was?.cwd === now.cwd ? { ...contextNote(was, now, lib), whole: false } : { ...wholeContext(now, lib), whole: true };
}

/**
 * The language to answer in, said after the person's own words when they are in one of the languages OpenFilm speaks
 * but English: Chinese, Japanese, Korean or Spanish. Said there, last before the answer: the guidance and the context
 * around their words are English, and a model answering at once, with no thinking first, followed them in the sentence
 * it says before it works ("I'll read the film skill first, …"). DeepSeek V4.1 Flash, in new conversations, opened in
 * English to 9 Chinese messages in 60 and 15 Spanish ones in 30, always when it had not thought first; a line in
 * English in the guidance or before the person's words changed nothing. English first lines in 30 new conversations
 * each: with the language said in it, Chinese 0 (in 60), Spanish 12, Japanese 12, Korean 13; with an answer's first
 * words in it, Spanish 1, Japanese 5, Korean 7; with the language named in English too, and the guidance asking for
 * that sentence in their language (SYSTEM_PROMPT.md), Japanese 0, Korean 9, and Korean 3 with the English opening
 * named as the one not to write. As kept: Chinese 1, Japanese 0, Korean 3, Spanish 1 (2026-12-07).
 */
const REPLY_LANGUAGE = /** @type {const} */ ({
  zh: '回复语言：中文。写给对方看的每一句都用中文，第一句也是。',
  ja: 'Reply in Japanese, from your first sentence on. 返答の言語：日本語。相手に見せる文はすべて、最初の一語から日本語で書く（例：「まず…します」）。',
  ko: 'Reply in Korean from the first word: not "I\'ll …" but "먼저 …하겠습니다". 답변 언어: 한국어. 상대에게 보이는 모든 글을 첫 단어부터 한국어로 쓴다.',
  es: 'Idioma de la respuesta: español. Escribe en español todo lo que vea la persona, desde la primera palabra: tu primera frase empieza en español (por ejemplo, «Voy a…»).',
});
export const REPLY_LANGUAGE_TAG = 'openfilm_reply_language';

/* Common words of Spanish that French, Italian, Portuguese and English do not use: what makes a message Spanish */
const SPANISH = new Set(('el los las y unos unas es muy pero también tambien hay haz hazlo hazme pon ponle ponlo quiero puedes '
  + 'dale añade agrega quita qué cómo dónde donde cuándo cuando estos ese esa eso luego más sin ahora después despues aquí deja sube').split(' '));
/* English's commonest words: a message with as many of them is not Spanish */
const ENGLISH = new Set('the and of to with for this that is are it its you your on at by from can please what how then into in be do i'.split(' '));

/**
 * The note on the language to answer the person's message in (`blocks`, as the chat sends it), or '' when its words do
 * not say one. What is quoted or code (a title, a file, a command) is named rather than said, and a name with a digit,
 * a dot or a slash in it (`shot2`, `assets/bgm.m4a`, `9:16`) is no word. Of what is left, a message is Chinese,
 * Japanese or Korean when its characters in those scripts, two to a word, are as many as its words in Latin letters at
 * least (an English message with a Chinese title in it gets none): Korean when it is mostly Hangul, Japanese when it
 * has kana, else Chinese; else it is Spanish when it has two words only Spanish uses at least, and more of them than
 * English's commonest.
 * @param {ReadonlyArray<{ type?: string, text?: string }>} blocks
 */
export function replyLanguage(blocks) {
  const said = blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
    .replace(/```[\s\S]*?```|`[^`\n]*`|\u300c[^\u300d]*\u300d|\u300e[^\u300f]*\u300f|\u201c[^\u201d]*\u201d|\u00ab[^\u00bb]*\u00bb|"[^"\n]*"/g, ' ')
    .replace(/[A-Za-z0-9_-]*(?:\d|[_./:\\@#](?=[A-Za-z0-9]))[A-Za-z0-9_./:\\@#-]*/g, ' ');
  const count = (/** @type {RegExp} */ re) => said.match(re)?.length ?? 0;
  const kana = count(/[\u3040-\u30ff]/g);
  const hangul = count(/[\uac00-\ud7af\u1100-\u11ff]/g);
  const han = count(/[\u3400-\u4dbf\u4e00-\u9fff]/g);
  const cjk = kana + hangul + han;
  const words = (said.match(/\p{Script=Latin}+/gu) ?? []).map((w) => w.toLowerCase());
  /** @type {keyof typeof REPLY_LANGUAGE | null} */
  let language = null;
  if (cjk && cjk / 2 >= words.length) language = hangul > han + kana ? 'ko' : kana >= 2 ? 'ja' : 'zh';
  else {
    const spanish = words.filter((w) => SPANISH.has(w)).length;
    if (spanish >= 2 && spanish > words.filter((w) => ENGLISH.has(w)).length) language = 'es';
  }
  return language;
}

/** @param {ReadonlyArray<{ type?: string, text?: string }>} blocks */
export function replyLanguageNote(blocks) {
  const language = replyLanguage(blocks);
  return language ? `<${REPLY_LANGUAGE_TAG}>${REPLY_LANGUAGE[language]}</${REPLY_LANGUAGE_TAG}>` : '';
}

/**
 * Said after OpenFilm's skills to an agent other than the app's own, which may have a skill tool of its own, told to
 * call it for any skill listed. That tool knows only the agent's own skills and does not find OpenFilm's (CodeBuddy
 * 2.168.3: "Can not find skill", seen in it; DeepSeek Harness: "unknown or no longer available", read in its source).
 * Nor is a skill's name a file: CodeBuddy's Read of one that is not there is a failed step.
 */
export const OWN_SKILL_TOOL = 'These are not in any skill tool of your own, nor files to open by these names: read them only by running `openfilm skill <name>…` in your shell.';

/** What `openfilm/skills` gives the catalogue with. `outside`: for an agent other than the app's own. */
export async function catalogueLib({ outside = false } = {}) {
  const { CATALOGUE_HEAD, asRun, catalogueLines, mineLine } = await skillsLib();
  return { catalogueLines: (/** @type {CatalogueSkill[]} */ skills) => catalogueLines(skills), head: CATALOGUE_HEAD, asRun, mineLine, ...(outside ? { skillsNote: OWN_SKILL_TOOL } : {}) };
}

/** A told record read back, checked: null when it is not one. @param {unknown} raw @returns {Told | null} */
export function toldOf(raw) {
  const r = /** @type {any} */ (raw);
  if (!r || typeof r !== 'object' || typeof r.cwd !== 'string' || !Array.isArray(r.given) || !Array.isArray(r.listed)) return null;
  const strings = (/** @type {unknown} */ list) => (Array.isArray(list) ? list.filter((n) => typeof n === 'string') : []);
  return {
    cwd: r.cwd,
    given: strings(r.given),
    listed: r.listed.filter((/** @type {any} */ s) => s && typeof s.name === 'string')
      .map((/** @type {any} */ s) => ({ name: s.name, after: strings(s.after), description: typeof s.description === 'string' ? s.description : '' })),
    /* none in a record from before the folder was said: it is said with the next message */
    ...(typeof r.mine === 'string' && r.mine ? { mine: r.mine } : {}),
    connectors: (Array.isArray(r.connectors) ? r.connectors : []).filter((/** @type {any} */ c) => c && typeof c.name === 'string')
      .map((/** @type {any} */ c) => ({ name: c.name, title: typeof c.title === 'string' ? c.title : c.name })),
    instructions: (Array.isArray(r.instructions) ? r.instructions : []).filter((/** @type {any} */ f) => f && typeof f.path === 'string' && typeof f.content === 'string')
      .map((/** @type {any} */ f) => ({ path: f.path, content: f.content })),
    /* none in a record from before they were said: said with the next message, when there are any */
    ...linkedOf(r.linked),
    ...rolesOf(r.roles),
    ...brandsOf(r.brands),
    ...(typeof r.revision === 'string' && r.revision.length <= 64 ? { revision: r.revision }
      : Array.isArray(r.revision) && r.revision.length <= FILE_STAMPS_MAX ? { revision: strings(r.revision).filter((s) => s.length === 16) } : {}),
  };
}

/** @param {unknown} raw @returns {{ linked?: LinkedMedia[] }} */
function linkedOf(raw) {
  const linked = (Array.isArray(raw) ? raw : []).filter((/** @type {any} */ m) => m && typeof m.name === 'string' && typeof m.to === 'string')
    .map((/** @type {any} */ m) => ({ name: m.name, to: m.to, ...(m.folder === true ? { folder: true } : {}) }));
  return linked.length ? { linked } : {};
}

/** @param {unknown} raw @returns {{ roles?: Role[] }} */
function rolesOf(raw) {
  const roles = (Array.isArray(raw) ? raw : []).filter((/** @type {any} */ one) => one && typeof one.id === 'string' && typeof one.name === 'string')
    .map((/** @type {any} */ one) => ({ id: one.id, name: one.name, kind: String(one.kind ?? 'person'), ...(typeof one.voice === 'string' ? { voice: one.voice } : {}), ...(Array.isArray(one.looks) ? { looks: one.looks.map(String) } : {}) }));
  return roles.length ? { roles } : {};
}

/** @param {unknown} raw @returns {{ brands?: Brand[] }} */
function brandsOf(raw) {
  const brands = (Array.isArray(raw) ? raw : []).filter((/** @type {any} */ one) => one && typeof one.id === 'string' && typeof one.name === 'string')
    .map((/** @type {any} */ one) => ({ id: one.id, name: one.name, ...(one.worn === true ? { worn: /** @type {const} */ (true) } : {}) }));
  return brands.length ? { brands } : {};
}

/** a session's record is kept this long after it was last told something: one taken up later is told all again */
const KEEP_MS = 90 * 24 * 60 * 60_000;

/**
 * Where what each session was told is kept: `<dir>/<agent>-<hash of its id>.json`, written whole (aside, then moved
 * into place). Records not written to for KEEP_MS go, looked at once a process.
 * @param {string} dir
 */
export function toldStore(dir) {
  let swept = false;
  const file = (/** @type {string} */ agent, /** @type {string} */ sessionId) => join(dir, `${agent.replace(/[^\w-]/g, '_')}-${createHash('sha256').update(sessionId).digest('hex').slice(0, 24)}.json`);
  const sweep = () => {
    if (swept) return;
    swept = true;
    let names = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      try { if (Date.now() - statSync(join(dir, name)).mtimeMs > KEEP_MS) rmSync(join(dir, name), { force: true }); } catch { /* gone */ }
    }
  };
  return {
    /** @param {string} agent @param {string} sessionId @returns {Told | null} */
    read(agent, sessionId) {
      try { return toldOf(JSON.parse(readFileSync(file(agent, sessionId), 'utf8'))); } catch { return null; }
    },
    /** @param {string} agent @param {string} sessionId @param {Told} told */
    write(agent, sessionId, told) {
      try {
        mkdirSync(dir, { recursive: true });
        const to = file(agent, sessionId);
        const aside = `${to}.${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
        writeFileSync(aside, `${JSON.stringify(told)}\n`);
        renameSync(aside, to);
      } catch { /* not kept: the next session is told all again */ }
      sweep();
    },
    /** @param {string} agent @param {string} sessionId */
    forget(agent, sessionId) {
      try { if (existsSync(file(agent, sessionId))) rmSync(file(agent, sessionId), { force: true }); } catch { /* gone */ }
    },
  };
}

/**
 * Whether an update says the agent compacted its conversation, so what it was told may be gone from what its model
 * has: the protocol's `compaction_update` (Pi's, pi-agent.mjs), Claude Code's adapter's tool call for it
 * (`_meta.contextCompaction`), or Codex's notice (its adapter's words, or the line it writes where a client takes no
 * notices). Only one that finished.
 * @param {any} update
 */
export function compactedBy(update) {
  if (!update || typeof update !== 'object') return false;
  switch (update.sessionUpdate) {
    case 'compaction_update': return update.status === 'completed';
    case 'tool_call':
    case 'tool_call_update': return Boolean(update._meta?.contextCompaction) && update.status === 'completed';
    case 'notice': return /^context compacted\b/i.test(String(update.title ?? ''));
    case 'agent_message_chunk': return /^\*Context compacted to fit the model's context window\.\*\s*$/.test(String(update.content?.text ?? ''));
    default: return false;
  }
}
