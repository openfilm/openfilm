import { modeOf, type MakeKind, type MakeOptions, type ModelSpec } from 'openfilm/make';

/** The next picture may switch a clip from words to frames or references. A card
 * selected through @ should never be silently dropped from the generated request. */
export function canAddPicture(kind: MakeKind, opts: MakeOptions | undefined, spec: ModelSpec | undefined,
  count: number, hasClip: boolean, hasSound: boolean): boolean {
  if (kind === 'image') return count < (spec?.refs ?? Infinity);
  if (kind !== 'video') return false;
  if (spec?.needs) return count < (spec.needs === 'audio' ? 1 : spec.refs ?? 0);
  const mode = modeOf(opts, spec, count + 1, hasClip, hasSound);
  if (mode === 'first') return count < 1;
  if (mode === 'firstLast') return count < 2;
  return (mode === 'refs' || mode === 'omni') && count < (spec?.refs ?? Infinity);
}

export type PictureSource = { id: string; name: string; path: string; renamed: boolean };

const filename = (path: string) => path.split('/').pop()!;

export function matchesPicture(p: PictureSource, query: string) {
  const q = query.toLowerCase();
  return !q || p.name.toLowerCase().includes(q) || filename(p.path).toLowerCase().includes(q);
}

/** Keep the file next to an ambiguous name so reordering the wires cannot change which picture it means.
 * Include its project folder only when both the title and the filename collide. */
export const pictureName = (name: string, file: string) => `${name} [${file}]`;

export function pictureMentions(pictures: readonly PictureSource[], wired: ReadonlySet<string>, query: string,
  refs: readonly { name: string; from: string }[] = []) {
  const counts = new Map<string, number>();
  for (const { name, path } of pictures) {
    for (const key of [name, pictureName(name, filename(path))]) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  // Copies can share even the full path. Reserve labels already in the prompt
  // (including detached cards), then assign the rest before sorting by connection.
  const owners = new Map(refs.map(ref => [ref.name, ref.from]));
  return pictures.map(p => {
    const file = filename(p.path);
    let note = counts.get(p.name)! <= 1 ? undefined : counts.get(pictureName(p.name, file))! > 1 ? p.path : file;
    const base = note ?? file;
    let mention = note ? pictureName(p.name, note) : p.name;
    for (let n = 2; owners.has(mention) && owners.get(mention) !== p.id; n++) {
      note = `${base} #${n}`;
      mention = pictureName(p.name, note);
    }
    owners.set(mention, p.id);
    return { ...p, connected: wired.has(p.id), note, mention };
  }).filter(p => matchesPicture(p, query))
    .sort((a, b) => Number(b.connected) - Number(a.connected) || Number(b.renamed) - Number(a.renamed));
}
