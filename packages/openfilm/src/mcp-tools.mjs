// @ts-check
/**
 * What an agent with no shell and no files of its own cannot do for itself, as tools of `openfilm mcp`
 * (src/mcp-server.mjs) beside the plugins' actions: open a project, read OpenFilm's skills, see and change the project's
 * files, and bring files of this computer in. Nothing of a film's own work is here (no tool that trims, moves or styles):
 * a film is text, the skills say how it is written, and an agent writes it itself, as one in a terminal does.
 *
 * A path is one of the project's, written from its folder. Reading stays in the project, but for a picture a link in it
 * leads to; writing stays in it whatever a link says, and out of the folders that begin with a dot, which are the tools'.
 */
import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isProjectFolder, outerProject } from './project-folder.mjs';

/** @typedef {{ cwd: string, project: string | null, home?: string, run: string, say: (line: string) => void, enter: (folder: string) => void, signal?: AbortSignal }} Where `enter`: work in this project from now on; `signal`: the host takes the call back */
/** @typedef {{ ok: boolean, lines: string[], pictures?: string[] }} Answer */
/** @typedef {{ name: string, title: string, description: string, effects: 'read' | 'write', overwrites?: true, input: Record<string, any>, run: (input: any, where: Where) => Promise<Answer> }} Tool */

/** The most of a file read at once, and of a folder listed. */
const LINES = 2000, LETTERS = 200_000, LISTED = 1000;
/** The kinds of picture an agent is shown as they are; any other is made one (picturesOf). */
const SHOWN = /** @type {Record<string, string>} */ ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' });
const PICTURE = /\.(png|jpe?g|webp|gif|avif|heic|tiff?|bmp)$/i;
const RECORDING = /\.(mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|aac|flac|ogg|opus)$/i;
/** The most one answer's pictures weigh together, as some hosts refuse an answer over a megabyte (as text, a third more). */
const PICTURES_BYTES = 640_000;
/** How long a picture's longer side may be: the first of these at which it is light enough. */
const SIDES = [1600, 1280, 1024, 800, 640, 480, 320];

/** What was asked cannot be done: said to the agent as it is. */
export class Refused extends Error {}

const text = (/** @type {string} */ description, more = {}) => ({ type: 'string', description, ...more });

/** The project whose files these are: worked in one of its timelines, the whole project all the same. @param {Where} where @returns {string} */
function projectIn({ project }) {
  if (!project) throw new Refused('No project is open yet: `open` one first.');
  return outerProject(project);
}

/** Whether `path` is `root` or in it. @param {string} root @param {string} path */
const inside = (root, path) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

/** The real place of a path, by its nearest folder that is there. @param {string} path @returns {string} */
function realPlace(path) {
  for (let at = path, rest = ''; ; rest = join(relative(dirname(at), at), rest), at = dirname(at)) {
    try { return join(realpathSync(at), rest); } catch (e) { if (dirname(at) === at) throw e; }
  }
}

/** A path of the project, whole. @param {string} root @param {string} path */
function placeOf(root, path) {
  const full = resolve(root, path);
  if (!inside(root, full)) throw new Refused(`${path} is outside the project (${root}). \`bring_in\` brings a file of this computer into it.`);
  return full;
}

/** A path of the project that may be written. @param {string} root @param {string} path */
function writable(root, path) {
  const full = placeOf(root, path);
  const parts = relative(root, full).split(sep);
  if (!parts[0]) throw new Refused('which file?');
  if (parts.some((p) => p.startsWith('.'))) throw new Refused(`${path}: files and folders that begin with a dot belong to the tools.`);
  if (!inside(realpathSync(root), realPlace(full))) throw new Refused(`${path} is a link to outside the project: write a file of the project instead.`);
  if (existsSync(full) && !statSync(full).isFile()) throw new Refused(`${path} is a folder.`);
  return full;
}

/** A file of the project that may be put in the trash: of a link, the link alone. @param {string} root @param {string} path */
function removable(root, path) {
  const full = placeOf(root, path);
  const parts = relative(root, full).split(sep);
  if (!parts[0]) throw new Refused('which file?');
  if (parts.some((p) => p.startsWith('.'))) throw new Refused(`${path}: files and folders that begin with a dot belong to the tools.`);
  const there = lstatSync(full, { throwIfNoEntry: false });
  if (!there) throw new Refused(`There is no ${path} in the project. Nothing was deleted.`);
  if (!inside(realpathSync(root), realPlace(dirname(full)))) throw new Refused(`${path} is in a folder outside the project, linked to. Nothing was deleted.`);
  if (there.isDirectory()) throw new Refused(`${path} is a folder: name its files. Nothing was deleted.`);
  return full;
}

/** @param {string} root @param {string} path */
function readable(root, path) {
  const full = placeOf(root, path);
  const there = statSync(full, { throwIfNoEntry: false });
  if (!there) throw new Refused(`There is no ${path} in the project.`);
  if (!inside(realpathSync(root), realpathSync(full)) && !PICTURE.test(full)) throw new Refused(`${path} is a link to outside the project: only a picture is read through one.`);
  return { full, there };
}

/** Text as it is on disk; a file that is not text is refused. @param {string} full @param {string} path */
async function textOf(full, path) {
  const bytes = await readFile(full);
  if (bytes.subarray(0, 8000).includes(0)) throw new Refused(`${path} is not a text file.`);
  return bytes.toString('utf8');
}

/** The files of a folder of the project, in it at any depth, with their sizes; the tools' own left out. @param {string} root @param {string} folder */
async function filesIn(root, folder) {
  /** @type {string[]} */
  const out = [];
  const queue = [folder];
  while (queue.length && out.length <= LISTED) {
    const at = /** @type {string} */ (queue.shift());
    const entries = (await readdir(at, { withFileTypes: true })).filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules').sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const full = join(at, e.name);
      const shown = relative(root, full).split(sep).join('/');
      if (e.isDirectory()) { queue.push(full); continue; }
      const there = statSync(full, { throwIfNoEntry: false });
      out.push(!there ? `${shown}  (a link that leads nowhere)` : there.isDirectory() ? `${shown}/  (a linked folder)` : `${shown}  ${there.size} bytes`);
    }
  }
  return out;
}

/**
 * Pictures as the protocol gives them to a model, light enough together for one answer: each as it is when it has room
 * and is of a kind every host shows, else a JPEG as large as fits. One that cannot be read is said, never left out in
 * silence: an agent that sees nothing must know it.
 * @param {string[]} files
 * @returns {Promise<({ type: 'image', data: string, mimeType: string } | { type: 'text', text: string })[]>}
 */
export async function picturesOf(files) {
  const room = Math.floor(PICTURES_BYTES / Math.max(1, files.length));
  return Promise.all(files.map(async (file) => {
    try {
      const type = SHOWN[extname(file).toLowerCase()];
      const bytes = type && statSync(file).size <= room ? await readFile(file) : await smaller(file, room);
      return { type: /** @type {const} */ ('image'), data: bytes.toString('base64'), mimeType: bytes[0] === 0xff ? 'image/jpeg' : /** @type {string} */ (type) };
    } catch (e) { return { type: /** @type {const} */ ('text'), text: `${file} could not be shown: ${e instanceof Error ? e.message : String(e)}` }; }
  }));
}

/** A picture as a JPEG of at most `room` bytes. @param {string} file @param {number} room */
async function smaller(file, room) {
  const { ffmpeg } = await import('./media-tools.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-mcp-'));
  try {
    const out = join(dir, 'picture.jpg');
    let bytes = Buffer.alloc(0);
    for (const side of SIDES) {
      await ffmpeg(['-i', file, '-frames:v', '1', '-vf', `scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease`, '-q:v', '4', out], { timeoutMs: 30_000 }).done;
      bytes = await readFile(out);
      if (bytes.length <= room) break;
    }
    return bytes;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/**
 * How to work here, for an agent that has these tools and no command: what `openfilm` alone prints, with how a skill's
 * commands are called. Given when a host connects (the protocol's `instructions`), and by `skill` with no name, for a
 * host that does not pass those on.
 * @param {{ project: string | null, home?: string }} where
 */
export async function manual({ project, home }) {
  const { promptSkills, mineLine, mySkillsDir } = await import('./skills.mjs');
  const { systemPrompt } = await import('./system-prompt.mjs');
  return `${systemPrompt('terminal')}
You reach OpenFilm by tools, not a shell. A command written \`openfilm <plugin> <action> …\` is the tool \`<plugin>_<action>\`, its options the tool's fields; \`openfilm open\` is \`open\`, \`openfilm skill\` is \`skill\`. The project's files are yours to write: \`list_files\`, \`read_file\`, \`write_file\` and \`edit_file\`, or your own file tools if you have them. Pictures a tool draws come back with its answer. With no browser of your own, give the person the address \`open\` prints, and go on.

${project ? `The project open now: ${project}` : 'No project is open yet: `open` one first.'}

${promptSkills({ project, home })}
${mineLine(mySkillsDir())}
`;
}

/** @type {Tool[]} */
export const OWN_TOOLS = [
  {
    name: 'open', title: 'Open a project', effects: 'write',
    description: 'Start here. Open a project in OpenFilm and work in it from now on: the person sees it, and each change as you make it. A name makes a new one in their projects folder; a folder\'s full path opens that folder (made a project when it is not one); a GitHub or GitLab address is copied in first. In a project of several timelines, one\'s folder works on that one: what looks at, renders and exports the film is then about it (its files keep their paths in the project). Without one, lists their projects.',
    input: { type: 'object', properties: { project: text('A name for a new project, a folder\'s full path, the folder of a timeline of the open project, or a GitHub or GitLab address.', { minLength: 1, maxLength: 1000 }) }, additionalProperties: false },
    async run({ project: given }, { cwd, project, run, say, enter }) {
      if (given === undefined) return projects(project, say);
      const asked = given.trim().replace(/^~(?=[/\\]|$)/, homedir());
      const { openCommand } = await import('./open-command.mjs');
      const { libraryRoot } = await import('../studio/server/projects.mjs');
      const web = /^(https?:\/\/|(www\.)?(github|gitlab)\.com\/)/i.test(asked);
      /* one of the open project's timelines; any other name is one of the projects folder's, never of the folder the host
         happens to run in */
      const whole = project && outerProject(project);
      const part = whole && !web && !isAbsolute(asked) ? resolve(whole, asked) : null;
      const named = join(libraryRoot(), asked);
      if (!web && !isAbsolute(asked) && (named === libraryRoot() || !inside(libraryRoot(), named))) throw new Refused(`${JSON.stringify(given)} is no name for a project: give a name, or a folder's full path.`);
      const answer = await openCommand(part && part !== whole && outerProject(part) === whole && isProjectFolder(part) ? part
        : web || isAbsolute(asked) ? asked : named, { run, cwd, say });
      if (!answer.ok || !answer.path) return { ok: answer.ok, lines: answer.lines };
      enter(answer.path);
      const empty = !(await filesIn(answer.path, answer.path)).length;
      return { ok: true, lines: [...answer.lines, ...(empty ? ['It has no files yet: the skills say what a new one begins with.'] : [])] };
    },
  },
  {
    name: 'skill', title: 'Read a skill', effects: 'read',
    description: 'OpenFilm\'s skills, whole: how a film is written, its media, the timeline, the canvas, the sound. Read those a task needs before you start it. Without a name: how to work here, and the skills there are.',
    input: { type: 'object', properties: { names: { type: 'array', description: 'Their names (openfilm/film), several at once.', maxItems: 20, items: { type: 'string', minLength: 1, maxLength: 200 } } }, additionalProperties: false },
    async run({ names }, { cwd, project, home }) {
      if (!names?.length) return { ok: true, lines: [await manual({ project, home })] };
      const { skillCommand } = await import('./skills-cli.mjs');
      /* only reading: a skill named `add` or `remove` is none */
      if (names[0] === 'add' || names[0] === 'remove') throw new Refused(`There is no skill ${names[0]}.`);
      /* its commands by their plain names, which `manual` says the tools of */
      const { ok, lines } = await skillCommand(names, 'openfilm', { cwd });
      return { ok, lines };
    },
  },
  {
    name: 'list_files', title: 'List the project\'s files', effects: 'read',
    description: 'The project\'s files, each with its size.',
    input: { type: 'object', properties: { folder: text('Only this folder of it (assets).', { maxLength: 1000 }) }, additionalProperties: false },
    async run({ folder = '.' }, where) {
      const root = projectIn(where);
      const { full, there } = readable(root, folder);
      if (!there.isDirectory()) throw new Refused(`${folder} is a file.`);
      const files = await filesIn(root, full);
      return { ok: true, lines: files.length > LISTED ? [...files.slice(0, LISTED), `… more: name a folder to see its own`] : files.length ? files : ['No files yet.'] };
    },
  },
  {
    name: 'read_file', title: 'Read a file', effects: 'read',
    description: 'A file of the project: text as it is, a picture to look at. Read the film right before you change it: the person edits it too.',
    input: { type: 'object', properties: { path: text('Where, from the project\'s folder: scenes/title.html, assets/logo.png.', { minLength: 1, maxLength: 1000 }), from: { type: 'integer', minimum: 1, description: 'The first line to read; 1 without it.' }, lines: { type: 'integer', minimum: 1, maximum: LINES, description: `How many; ${LINES} without it.` } }, required: ['path'], additionalProperties: false },
    async run({ path, from = 1, lines = LINES }, where) {
      const { full, there } = readable(projectIn(where), path);
      if (there.isDirectory()) throw new Refused(`${path} is a folder: list_files shows what is in it.`);
      if (PICTURE.test(path)) return { ok: true, lines: [path], pictures: [full] };
      if (RECORDING.test(path)) throw new Refused(`${path} is a recording: the tool that looks at the film looks at it too.`);
      const all = (await textOf(full, path)).split('\n');
      if (from > all.length) throw new Refused(`${path} has ${all.length} lines.`);
      let part = all.slice(from - 1, from - 1 + lines);
      /* a file of few, very long lines is cut by its letters */
      const whole = part.join('\n');
      if (whole.length > LETTERS) part = [whole.slice(0, LETTERS), `… cut here: ${whole.length - LETTERS} more letters`];
      const last = Math.min(from - 1 + lines, all.length);
      return { ok: true, lines: from === 1 && last === all.length ? part : [...part, `(lines ${from} to ${last} of ${all.length})`] };
    },
  },
  {
    name: 'write_file', title: 'Write a file', effects: 'write', overwrites: true,
    description: 'Write a text file of the project whole: the film, a page, a stylesheet, captions. The person sees the change at once. To change part of one that is there, edit_file.',
    input: { type: 'object', properties: { path: text('Where, from the project\'s folder; folders on the way are made.', { minLength: 1, maxLength: 1000 }), content: text('All of it.') }, required: ['path', 'content'], additionalProperties: false },
    async run({ path, content }, where) {
      const full = writable(projectIn(where), path);
      const { holding, writeAtomic } = await import('../studio/server/atomic.mjs');
      await mkdir(dirname(full), { recursive: true });
      return holding(full, async () => {
        const there = existsSync(full);
        await writeAtomic(full, content);
        return { ok: true, lines: [`${there ? 'Written over' : 'Written'}: ${path}`] };
      });
    },
  },
  {
    name: 'edit_file', title: 'Change part of a file', effects: 'write',
    description: 'Change a text file of the project where it says `old`, exactly as it is there, to `new`. All the changes given are made, or none.',
    input: {
      type: 'object',
      properties: {
        path: text('Which, from the project\'s folder.', { minLength: 1, maxLength: 1000 }),
        edits: {
          type: 'array', minItems: 1, maxItems: 100, description: 'The changes, in order.',
          items: { type: 'object', properties: { old: text('What is there now, enough of it to be found once.', { minLength: 1 }), new: text('What it becomes; empty takes it out.'), all: { type: 'boolean', description: 'Everywhere it is, not once.' } }, required: ['old', 'new'], additionalProperties: false },
        },
      },
      required: ['path', 'edits'], additionalProperties: false,
    },
    async run({ path, edits }, where) {
      const root = projectIn(where);
      readable(root, path);
      const full = writable(root, path);
      const { holding, writeAtomic } = await import('../studio/server/atomic.mjs');
      return holding(full, async () => {
        let now = await textOf(full, path);
        for (const [i, { old, new: next, all }] of edits.entries()) {
          const times = now.split(old).length - 1;
          if (!times || (times > 1 && !all)) throw new Refused(`edit ${i + 1}: \`old\` is ${times ? `in ${path} ${times} times: give more of what is around it, or all: true` : `not in ${path} as written: read it again`}. Nothing was changed.`);
          now = now.split(old).join(next);
        }
        await writeAtomic(full, now);
        return { ok: true, lines: [`Changed: ${path}`] };
      });
    },
  },
  {
    name: 'delete_file', title: 'Delete files', effects: 'write', overwrites: true,
    description: 'Put files of the project in the computer\'s trash: pieces nothing uses any more. Take a file out of the film first.',
    input: { type: 'object', properties: { paths: { type: 'array', minItems: 1, maxItems: 200, description: 'Which, from the project\'s folder.', items: { type: 'string', minLength: 1, maxLength: 1000 } } }, required: ['paths'], additionalProperties: false },
    async run({ paths }, where) {
      const root = projectIn(where);
      const full = [...new Set(paths.map((/** @type {string} */ path) => removable(root, path)))];
      const { trashEach } = await import('../studio/server/trash.mjs');
      const stayed = await trashEach(full);
      const shown = (/** @type {string} */ at) => relative(root, at).split(sep).join('/');
      return {
        ok: !stayed.size,
        lines: [...full.filter((at) => !stayed.has(at)).map((at) => `In the trash: ${shown(at)}`),
          ...[...stayed].map(([at, why]) => `! still there: ${shown(at)} (${why instanceof Error ? why.message : String(why)})`)],
      };
    },
  },
  {
    name: 'bring_in', title: 'Bring files in', effects: 'write',
    description: 'Bring files or folders of this computer (footage, pictures, music the person named) into the project\'s assets, copied, or linked where they are kept.',
    input: { type: 'object', properties: { paths: { type: 'array', minItems: 1, maxItems: 200, description: 'Their full paths.', items: { type: 'string', minLength: 1, maxLength: 4000 } }, link: { type: 'boolean', description: 'Leave them where they are, and link to them: for large footage.' } }, required: ['paths'], additionalProperties: false },
    async run({ paths, link }, where) {
      const root = projectIn(where);
      const missing = paths.filter((/** @type {string} */ p) => !isAbsolute(p) || !existsSync(p));
      if (missing.length) throw new Refused(`Not there: ${missing.join(', ')} (a full path is needed). Nothing was brought in.`);
      const { ensureStudio, post } = await import('../studio/client.mjs');
      const studio = await ensureStudio(where.say);
      const opened = await post(studio, '/api/projects', { path: realpathSync(root), create: false });
      if (!opened?.project) throw new Refused(opened?.error ?? 'Studio did not open the project');
      const { landed, error } = await post(studio, `/api/projects/${encodeURIComponent(opened.project.id)}/files/bring`, { into: 'assets', mode: link ? 'link' : 'copy', paths });
      if (!landed) throw new Refused(error ?? 'Studio did not say where they went');
      return { ok: true, lines: landed };
    },
  },
];

/** The person's projects, the newest first. @param {string | null} now the one open @param {(line: string) => void} say @returns {Promise<Answer>} */
async function projects(now, say) {
  const { ensureStudio } = await import('../studio/client.mjs');
  const studio = await ensureStudio(say);
  const res = await fetch(`${studio.origin}/api/projects`, { headers: { 'x-studio-key': studio.key } });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Refused(body?.error ?? `Studio answered ${res.status}`);
  const there = (body?.projects ?? []).filter((/** @type {any} */ p) => !p.missing).slice(0, 50);
  return { ok: true, lines: there.length ? there.map((/** @type {any} */ p) => `${p.name}  ${p.path}${p.path === now ? '  (open now)' : ''}`) : ['No projects yet: open one by a name to make it.'] };
}
