// @ts-check
/**
 * `openfilm media get my-media`: the person's own media for an agent (media-library.mjs): what they kept in Saved to use in
 * every film, and the footage, pictures and sound in the folders of this computer they added. An agent looks there
 * before OpenFilm's library and before making anything: what the person shot or already paid for is the film's first
 * material. Free, offline, and answered here from the index, with no Studio running.
 *
 * A file is named by its fingerprint, so the name holds while the file is renamed or moved. `--take <id>` brings it
 * into the project the way media the person brings in comes (no room taken twice where the disk allows; one the
 * project has already is that one) and says its path there.
 *
 * Their roles are found here too (roles.mjs): the people, things and places that come back in their films, each by its
 * name, with how it looks and the voice it speaks with. One taken (`--take role:<id>`) puts its pictures in the project
 * and says how it is kept the same in every shot. And their brands (brands.mjs): one taken (`--take brand:<id>`) puts
 * its logo, opening, ending, corner mark and name strap in the project, and says all that a film of it keeps to.
 *
 * What the person points at in the Library that is ready-made (a filter, a transition, a title, a template…) is named to
 * the agent by its place there: `--take library:<id>` brings it into the project and says how the film uses it, whatever
 * its kind.
 */
import { basename } from 'node:path';
import { fingerprint } from '../../src/media-fingerprint.mjs';
import { keptBrands, wornBrand } from '../../src/brands.mjs';
import { keptRoles, voiceFlags } from '../../src/roles.mjs';
import { projectRecordFile, readRecord } from './media-index.mjs';
import { fileIn, placeOf, searchLibrary, takeByFingerprint } from './media-library.mjs';
import { wordsByFingerprint } from './media-made.mjs';
import { fromPlugins } from './plugin-hooks.mjs';
import { listProjects } from './projects.mjs';

export const MY_MEDIA = 'my-media';

/** The verb as `openfilm media get` lists it, with OpenFilm's own library's. */
export const myMediaVerb = () => ({
  verb: MY_MEDIA,
  help: 'Free and offline: the person\'s own media (Mine), what they keep to use in every film and the footage, pictures and sound they linked into it from this computer. Look here first, before OpenFilm\'s library and before making anything. '
    + 'Words find a file by its name, its folders, or the prompt a generated one was made with; without words, the newest. '
    + 'Each match says its id, what it is, where it is and which projects use it. --take <id> brings it into the project and says its path. '
    + 'Also the characters, things and places they keep to come back the same in every film (--kind role), by their names, each with its look and its voice: --take role:<id> brings its pictures and says how to use them. '
    + 'And their brands (--kind brand): --take brand:<id> brings one\'s logo, opening, ending, corner mark and name strap, and says its colors, letters, captions, voice and music. '
    + 'A ready-made thing they point at in OpenFilm\'s Library (a filter, an effect, a transition, a title, a look for the captions, a template) is named to you with its id: --take library:<id> brings it and says how the film uses it.',
  options: {
    prompt: { value: 'text' }, kind: { value: 'kind', choices: ['video', 'image', 'audio', 'role', 'brand'] },
    limit: { value: 'n', min: 1, max: 50, default: 12, alias: 'n' }, take: { value: 'id' },
  },
});

const IS = /** @type {const} */ ({ person: 'a person', object: 'a thing', place: 'a place' });
/** Whether these words mean it: its name in them, or they are in its name or its look. @param {import('../../src/roles.mjs').KeptRole} role @param {string} words */
export function meansRole(role, words) {
  const said = words.toLowerCase();
  const name = role.name.toLowerCase();
  return !said || said.includes(name) || name.includes(said) || Boolean(role.about?.toLowerCase().includes(said));
}
const FACT_WORDS = /** @type {Readonly<Record<string, string>>} */ ({
  age: 'How old', tall: 'How tall', temper: 'What they are like', speech: 'How they speak', good: 'What it speaks of', tone: 'In what tone', weather: 'The weather', where: 'Where it is', owner: 'Whose it is', size: 'Its size', stuff: 'What it is made of',
  point1: 'What it is sold for', point2: 'And', point3: 'And', text: 'What is written on it, to the letter', say: 'How its name is said', light: 'Its light', texture: 'Its texture', line: 'Its lines', comp: 'How it places things', avoid: 'What it never has', use: 'What it is for',
});
/** @param {Record<string, string> | undefined} facts */
const factsOf = (facts) => Object.entries(facts ?? {}).map(([key, said]) => `${FACT_WORDS[key] ?? key}: ${JSON.stringify(said)}`);
/** Taken into the project at `folder`, and how it is used there. @param {string} id @param {string} folder */
async function takeRole(id, folder) {
  const { roleInto } = await import('./roles.mjs');
  const got = await roleInto(folder, id).catch(() => null);
  if (!got) return { code: 1, lines: [`openfilm media get ${MY_MEDIA}: the person keeps no role ${id} now. Search again: \`openfilm media get ${MY_MEDIA} --kind role\`.`] };
  const { role, pictures } = got;
  const { name } = role;
  return { code: 0, lines: [
    `${name} (${IS[role.kind]}) is in the project: ${pictures.map((p) => { const said = [p.look, p.shows].filter(Boolean).join(', '); return `${p.path}${said ? ` (${said})` : ''}`; }).join(', ')}`,
    ...(role.looks && role.looks.length > 1 ? [`${name} comes in ${role.looks.length} looks: ${role.looks.map((look) => JSON.stringify(look.name)).join(', ')}. Use the one the shot is about, and only its pictures; when nothing says which, the first.`] : []),
    `Look at the pictures, then give them as references in every shot ${name} is in, the first one always, so ${name} is the same each time: \`openfilm media get image --ref <path>\`, \`openfilm media get video --input-reference <path>\`. A shot can also start from a picture made so (\`--first-frame\`).`,
    ...(role.about ? [`How ${name} looks, in the person's words: ${JSON.stringify(role.about)}`] : []),
    ...(role.note ? [`And of ${name}: ${JSON.stringify(role.note)}`] : []),
    ...(role.inks?.length ? [`The colors ${name} is made of: ${role.inks.join(' ')}`] : []),
    ...factsOf(role.facts),
    ...(role.kind === 'person' && role.real ? ['These are photos of someone real, who agreed to it: keep the face true to them.'] : []),
    ...(role.voice ? [`${name} speaks with the voice ${JSON.stringify(role.voice.name)}: \`openfilm media get tts ${voiceFlags(role.voice)}\`.`] : role.kind === 'person' ? [`No voice is chosen for ${name}: choose one that fits and keep to it, and say which.`] : []),
  ] };
}

/** Put into the project at `folder`, and what a film of it keeps to. @param {string} id @param {string} folder */
async function takeBrand(id, folder) {
  const { brandInto } = await import('./brands.mjs');
  const got = await brandInto(folder, id).catch(() => null);
  if (!got) return { code: 1, lines: [`openfilm media get ${MY_MEDIA}: the person keeps no brand ${id} now. Search again: \`openfilm media get ${MY_MEDIA} --kind brand\`.`] };
  const { files, note } = got;
  return { code: 0, lines: [
    `The brand ${got.brand.name} is in the project: ${Object.values(files).join(', ')}`,
    ...(got.brand.music && !files.music ? [`Its music ${JSON.stringify(got.brand.music.name)} could not be brought in now: choose another that fits, and say so.`] : []),
    '', note.trim(),
  ] };
}

/** What has no page or sound of its own: a style of words, or how they move, is worn by the library's line of words; a fade and a move are what the shots do themselves. */
const LINE_OF_WORDS = 'text/text';
const WORN = new Set(['textstyle', 'textmotion']);
const NO_FILE = new Set(['fade', 'motion']);
/**
 * Something ready-made of OpenFilm's library, brought into the project at `folder`, and how a film uses it, which the
 * plugin that plays films says (plugin-hooks.mjs `using`).
 * @param {string} asked its place in the library, or its name in the Community @param {string} folder
 */
async function takeReady(asked, folder) {
  const { BUILT_IN, catalogNow, fetchItem, libraryIndex, resolveLibraryId } = await import('./library.mjs');
  const { creditTaken, takeSaved } = await import('./saved.mjs');
  await catalogNow();
  const id = resolveLibraryId(asked);
  const { items } = /** @type {{ items: { id: string, cat: string, kind: string, name: Record<string, string>, durationMs?: number, music?: string }[] }} */ (libraryIndex());
  const item = items.find((it) => it.id === id);
  if (!item) return { code: 1, lines: [`openfilm media get ${MY_MEDIA}: OpenFilm's library has no ${asked} now. Ask the person for another, or make it yourself.`] };
  const from = WORN.has(item.kind) ? LINE_OF_WORDS : NO_FILE.has(item.kind) ? null : item.id;
  if (from && !(await fetchItem(from).catch(() => false))) return { code: 1, lines: [`openfilm media get ${MY_MEDIA}: ${item.name.en} could not be fetched (the library comes over the network the first time a thing of it is used). Try again online.`] };
  const taken = from ? await takeSaved(folder, `${BUILT_IN}/${from}`) : null;
  /* a template plays with its music; one that is not to be had leaves the film without */
  const song = item.music ? items.find((it) => it.id === item.music) : undefined;
  const landed = song && (await fetchItem(song.id).catch(() => false)) ? await takeSaved(folder, `${BUILT_IN}/${song.id}`).catch(() => null) : null;
  const tune = landed && 'path' in landed ? { path: landed.path, ...(song?.durationMs ? { duration: song.durationMs / 1000 } : {}) } : null;
  const head = `${JSON.stringify(item.name.en)}, from OpenFilm's library${taken ? ', is in the project' : ''}.`;
  // Styles and animations reuse the text page or have no file. Credit the requested item on success.
  const used = async (/** @type {string[]} */ lines) => {
    if (from !== item.id) await creditTaken(folder, `${BUILT_IN}/${item.id}`);
    return { code: 0, lines: [head, ...lines] };
  };
  for (const { value: using } of await fromPlugins('using')) {
    const said = typeof using === 'function' ? await using(folder, taken, { music: item.cat === 'music', item, tune }) : null;
    if (Array.isArray(said) && said.length) return used(said.map(String));
  }
  if (!taken) return { code: 1, lines: [`openfilm media get ${MY_MEDIA}: nothing on here says how a film uses ${item.name.en}.`] };
  return used(['path' in taken ? taken.path : 'clip' in taken ? taken.clip.src : taken.clips.map((c) => c.clip.src).join('\n')]);
}

const size = (/** @type {number} */ bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

/**
 * `openfilm media get my-media [--prompt <words>] [--kind video|image|audio] [--limit n]`, or
 * `--take <id>` with the project folder the command was run in. `code` as `openfilm media get` has it: 0 done, 1 it did not
 * run, 2 a wrong command.
 * @param {Record<string, string | true | (string | true)[]>} flags @param {string | null} folder the project around the current folder
 * @returns {Promise<{ code: number, lines: string[] }>}
 */
export async function myMediaGet(flags, folder) {
  const wrong = (/** @type {string} */ text) => ({ code: 2, lines: [`openfilm media get ${MY_MEDIA}: ${text}`] });
  const spec = myMediaVerb().options;
  const { n, ...given } = flags;
  if (n !== undefined && given.limit === undefined) given.limit = n;
  const unknown = Object.keys(given).find((name) => !(name in spec));
  if (unknown) return wrong(`there is no --${unknown}; it takes ${Object.keys(spec).map((o) => `--${o}`).join(', ')}`);
  for (const name of ['prompt', 'kind', 'limit', 'take']) if (given[name] !== undefined && typeof given[name] !== 'string') return wrong(`--${name} takes a value, once`);
  const { prompt, kind, limit, take } = /** @type {Record<string, string | undefined>} */ (given);

  if (take !== undefined) {
    if (!folder) return wrong('run it in the project\'s folder: the file is brought into that project');
    if (take.startsWith('role:')) return takeRole(take.slice('role:'.length), folder);
    if (take.startsWith('brand:')) return takeBrand(take.slice('brand:'.length), folder);
    if (take.startsWith('library:')) return takeReady(take.slice('library:'.length), folder);
    const fp = /^[0-9a-f]{32}$/.test(take) ? `f1-${take}` : take;
    const path = await takeByFingerprint(fp, folder).catch(() => null);
    if (!path) return { code: 1, lines: [`openfilm media get ${MY_MEDIA}: no file ${take} in the person's media library now. Search again: it may have been removed, or be on a disk that is not connected.`] };
    return { code: 0, lines: [`In the project as ${path}: use it by that path.`] };
  }

  if (kind !== undefined && !spec.kind.choices.includes(kind)) return wrong(`--kind is one of ${spec.kind.choices.join(', ')}`);
  const count = limit === undefined ? spec.limit.default : Number(limit);
  if (!(Number.isInteger(count) && count >= spec.limit.min && count <= spec.limit.max)) return wrong(`--limit is a whole number from ${spec.limit.min} to ${spec.limit.max}, not ${limit}`);
  const q = (prompt ?? '').trim();
  /* those meant by the words; without words, all of them, as they are few and an agent asked for one by its name */
  const roles = kind === undefined || kind === 'role' ? (await keptRoles()).filter((role) => meansRole(role, q)).slice(0, count) : [];
  const said = roles.length ? [`The person's own roles${q ? ` for “${q}”` : ''}, kept to come back the same in every film:`, '',
    ...roles.flatMap((role) => [`  - ${role.name}   ${IS[role.kind]}, ${role.pictures.length} ${role.pictures.length === 1 ? 'picture' : 'pictures'}`, `    id role:${role.id}`,
      ...(role.about ? [`    looks: ${JSON.stringify(role.about.slice(0, 300))}`] : []), ...(role.voice ? [`    speaks with: ${role.voice.name} (${voiceFlags(role.voice)})`] : [])]),
    '', `Bring one into the film: \`openfilm media get ${MY_MEDIA} --take role:<id>\` (it puts its pictures in the project and says how to use them).`] : [];
  if (kind === 'role') return { code: 0, lines: said.length ? said : [`The person keeps no role${q ? ` for “${q}”` : ' yet'}. They make one in OpenFilm's Library, or describe it to you.`] };
  if (kind === 'brand') {
    const [brands, worn] = [(await keptBrands()).filter((brand) => !q || brand.name.toLowerCase().includes(q.toLowerCase()) || q.toLowerCase().includes(brand.name.toLowerCase())), await wornBrand()];
    if (!brands.length) return { code: 0, lines: [`The person keeps no brand${q ? ` for “${q}”` : ' yet'}. They make one in OpenFilm's Library, of their web site or their logo.`] };
    return { code: 0, lines: ['The person\'s own brands:', '', ...brands.flatMap((brand) => [`  - ${brand.name}${brand.id === worn ? '   (new films wear it, unless they say otherwise)' : ''}`, `    id brand:${brand.id}`]),
      '', `Put one into the film: \`openfilm media get ${MY_MEDIA} --take brand:<id>\` (it puts its logo, opening, ending, corner mark and name strap in the project and says what a film of it keeps to).`] };
  }
  const { files, total } = await searchLibrary({ q, kind: kind ?? null, sort: 'date', limit: count });
  const what = kind ?? '';
  if (!files.length && said.length) return { code: 0, lines: said };
  if (!files.length) {
    return { code: 0, lines: [`Nothing in the person's media library${q ? ` for “${q}”` : ''}${what ? ` (${what})` : ''}. `
      + 'It finds a file by its name, folders and prompt, not by what is in the picture: try other words, or fewer. Then OpenFilm\'s library (`openfilm media get`), or make it.'] };
  }
  /* which projects have each, and the prompt of what a service made: what tells a file from its neighbours */
  const projects = (await listProjects()).filter((p) => !p.missing);
  const records = projects.map((p) => ({ name: p.name || basename(p.path), fps: new Set(Object.values(readRecord(projectRecordFile(p.path)).files).filter((e) => !e.gone).map((e) => e.fp)) }));
  const asked = await wordsByFingerprint();
  const lines = [...said, ...(said.length ? [''] : []), `${files.length}${total > files.length ? ` of ${total}` : ''} in the person's media library${q ? ` for “${q}”` : ''}${what ? ` (${what})` : ''}, what is kept in Saved first, then the newest:`, ''];
  for (const [i, f] of files.entries()) {
    const at = await placeOf(f.place);
    const file = at ? fileIn(at, f.path) : null;
    const fp = file ? await fingerprint(file.abs).catch(() => null) : null;
    if (!fp) continue;
    const usedIn = records.filter((r) => r.fps.has(fp)).map((r) => r.name);
    lines.push(`${String(i + 1).padStart(2)}. ${f.name}   ${f.kind} · ${size(f.size)} · ${new Date(f.mtime).toISOString().slice(0, 10)}`);
    lines.push(`    id ${fp.slice(3)}`);
    lines.push(`    in ${f.place === 'saved' ? `${f.where}, kept by the person to use in every film` : f.where}`);
    if (asked.get(fp)) lines.push(`    made with the prompt: ${JSON.stringify(/** @type {string} */ (asked.get(fp)).slice(0, 300))}`);
    lines.push(`    ${usedIn.length ? `used in: ${usedIn.join(', ')}` : 'not used in any project yet'}`);
  }
  lines.push('', `Bring one into the film: \`openfilm media get ${MY_MEDIA} --take <id>\` (it says its path in the project; then look at it before you use it).`);
  return { code: 0, lines };
}
