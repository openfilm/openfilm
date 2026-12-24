/** A film begun from what is picked in the Library. */
import { api, ApiError } from '@/api';
import { lookup } from '@/i18n';
import { drawsHere, type HeldFile, type HeldKind } from '@/lib/held-files';
import { clearPicked } from '@/lib/library-picked';
import { readFilms } from '@/lib/library-put';
import { sayError } from '@/lib/library-undo';
import { realPathOf } from '@/lib/library-wall';
import { openProject } from '@/lib/navigate';
import { savedSources } from '@/lib/saved';
import { beginFilm } from '@/lib/scene-begin';
import { sideHistory } from '@/lib/side-history';
import type { Stock } from '@/lib/library-stock';
import type { Desk } from './desk';
import { hush } from './listen';
import { keepStock } from './stock-take';
import { tellAgent } from './tell-agent';
import { sortOf, type Thing, type ThingOf } from './things';
import { fillIn, listed } from './words';

const HELD: Readonly<Record<string, HeldKind>> = { image: 'image', video: 'video', audio: 'audio' };
export async function held(files: readonly ThingOf<'file'>[]): Promise<HeldFile[]> {
  const list: HeldFile[] = [];
  for (const { file } of files) {
    const path = await realPathOf(file.path);
    if (path) list.push({ key: path, name: file.name, kind: HELD[file.kind] ?? 'file', path, file: null, url: file.kind === 'video' ? savedSources.file(file) : file.kind === 'image' ? (drawsHere(file.name) ? savedSources.file(file) : savedSources.poster?.(file) ?? null) : null });
  }
  return list;
}

async function heldStock(stock: Stock, saved: string): Promise<HeldFile | null> {
  const path = await realPathOf(saved);
  return path ? { key: path, name: path.split(/[\\/]/).at(-1)!, kind: stock.kind, path, file: null, url: stock.kind === 'video' ? stock.preview ?? '' : stock.thumb } : null;
}

/**
 * Begin a film with these. With a template among them its film is made at once, the pictures in its places and the
 * music picked under it; without one, the place where one talks to the agent comes up with all of it in hand, to say
 * what is wanted.
 */
export async function beginWith(desk: Desk, things: readonly Thing[]): Promise<void> {
  /* a free photo is brought into the library first: a film is begun with files */
  const free = things.filter((thing): thing is ThingOf<'stock'> => thing.kind === 'stock');
  const got = await Promise.all(free.map((thing) => keepStock(thing.stock).then((path) => heldStock(thing.stock, path), () => null)));
  if (got.some((one) => !one)) { sayError(lookup('libraryPage.stockFailed')); return; }
  const files = [...await held(things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file')), ...got.flatMap((one) => one ?? [])];
  const items = things.filter((thing): thing is ThingOf<'item'> => thing.kind === 'item');
  const template = items.find((thing) => thing.item.cat === 'template');
  const music = items.find((thing) => thing.item.cat === 'music');
  hush();
  /* what cannot be held as a file is said by its name: the agent finds it in the library by that */
  const words = items.filter((thing) => thing !== template).map((thing) => fillIn(lookup(`libraryPage.say_${sortOf(thing)}`), { name: thing.name }))
    .concat(things.flatMap((thing) => (thing.kind === 'voice' ? [fillIn(lookup('libraryPage.say_voice'), { name: thing.name })] : thing.kind === 'role' ? [fillIn(lookup('libraryPage.say_role'), { name: thing.name })] : [])));
  if (!template) {
    clearPicked();
    tellAgent(desk, listed(words, desk.lang), true, files);
    return;
  }
  try {
    const media = files.filter((file) => file.kind !== 'file');
    if (desk.chat) {
      const rest = words.filter((_, i) => items.filter((thing) => thing !== template)[i] !== music);
      await beginFilm({
        name: template.name, files: media, template: { item: template.item, title: template.name, ...(music?.item.cid ? { music: music.item.cid.replace(/^music\//, '') } : {}) },
        text: [fillIn(lookup(media.length ? 'libraryPage.sayTemplate' : 'libraryPage.sayTemplateEmpty'), { name: template.name }), ...rest].join(' '),
      });
      clearPicked();
      sideHistory.leave();
      return;
    }
    const { project } = await api.beginProject(template.name, { files: media.map((file) => file.path), begin: { template: template.item.cid!, ...(music?.item.cid ? { music: music.item.cid } : {}) } });
    clearPicked();
    void readFilms();
    openProject(project.id);
  } catch (error) {
    const code = error instanceof ApiError ? String(error.body?.code ?? '') : '';
    sayError(['too-many-files', 'file-gone', 'template-unavailable'].includes(code) ? lookup(`chatHome.failed_${code}`) : lookup('libraryPage.beginFailed'));
  }
}

/** A new film, with these put in it. */
export async function putInNew(desk: Desk, things: readonly Thing[]): Promise<void> {
  try {
    const project = await api.newProject();
    await readFilms();
    await desk.put(things, project);
  } catch { sayError(lookup('libraryPage.beginFailed')); }
}
