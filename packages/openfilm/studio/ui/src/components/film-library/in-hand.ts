/** A thing of the Library as the film beside it takes it in hand (lib/film-hand), and what becomes of it there. */
import { cardOf } from '../../../../../src/role-parts.mjs';
import type { Stretch } from '@/lib/clip-stretch';
import type { HandThing } from '@/lib/film-hand';
import type { Stock } from '@/lib/library-stock';
import { markUrl } from '@/lib/library-brands';
import { libraryWall, type OwnFile } from '@/lib/library-wall';
import { packKindOf } from '@/lib/own-packs';
import { ownLookKind, ownLookNow } from '@/lib/own-look';
import { isOwnPage, ownPageFacts } from '@/lib/own-page';
import { savedSources } from '@/lib/saved';
import type { MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import { cell } from '../library-page/cell';
import { stillOf } from '../library-page/FileCell';
import { kindOf } from '../library-page/items';
import { stockPath } from '../library-page/stock-take';
import { bareName, type Thing } from '../library-page/things';

/* one's own song is music and not a recording, a title one kept goes over the picture and not between two shots: it was put among them */
const ROLE: Readonly<Record<string, 'music' | 'sfx' | 'sticker' | 'text' | 'effect' | 'transition'>> = { music: 'music', sound: 'sfx', sticker: 'sticker', text: 'text', effect: 'effect', transition: 'transition' };
/** What goes over the picture or a cut is a page; a picture put among them is still a picture. */
const ON_PAGES: ReadonlySet<string> = new Set(['text', 'effect', 'transition']);

function ofFile(file: OwnFile, part: Stretch | null, words = ''): HandThing | null {
  /* a filter, a style for words: as the ready-made ones go in, by what its file says */
  if (ownLookKind(file)) {
    const item = ownLookNow(file)?.item;
    return item ? { of: 'item', item, name: bareName(file.name), ...(item.kind === 'textstyle' && words.trim() ? { words: words.trim() } : {}) } : null;
  }
  if (file.kind === 'other') return null;
  const page = isOwnPage(file) ? ownPageFacts(file) : undefined;
  const kept = ROLE[packKindOf(file.path) ?? ''];
  const role = kept && ON_PAGES.has(kept) && file.kind !== 'mg' && !file.bundle ? undefined : kept;
  return {
    of: 'file', path: file.path, name: bareName(file.name), kind: file.kind === 'mg' ? 'page' : file.kind, saved: true, file,
    ...(file.link ? { linked: true } : {}), ...(role ? { role } : {}),
    ...(file.durationMs ?? page?.ms ? { durationMs: file.durationMs ?? page?.ms } : {}), ...(file.w && file.h ? { w: file.w, h: file.h } : page?.w && page.h ? { w: page.w, h: page.h } : {}),
    ...(part ? { range: { inMs: Math.round(part.from * 1000), outMs: Math.round(part.to * 1000) } } : {}),
    ...(file.kind === 'image' || file.kind === 'video' ? { still: stillOf(file, 960) } : {}),
  };
}
/** What is picked among the project's own files (ImportPage), in the order it was picked. */
export const ownCell = cell<readonly WorkspaceResource[]>([]);
/** One of them as the film takes it: it is there already, nothing is copied. Null: a film has no place for it (a document). */
export const ownInHand = (file: WorkspaceResource): HandThing | null => (file.kind === 'other' || file.link?.missing ? null : {
  of: 'file', path: file.path, name: bareName(file.name), kind: file.kind === 'mg' ? 'page' : file.kind, saved: false, file,
  ...(file.durationMs ? { durationMs: file.durationMs } : {}), ...(file.w && file.h ? { w: file.w, h: file.h } : {}),
});

/** One of them as it is looked at beside the film: whatever it is, by itself, from where its pane reads it. */
export const ownSeen = (file: WorkspaceResource, sources: MediaSources): HandThing | null => (file.link?.missing ? null : {
  ...(ownInHand(file) ?? { of: 'file', path: file.path, name: bareName(file.name), kind: 'other', saved: false, file }), sources,
} as HandThing);

/** A free photo or clip, once it lies at `path` in the library. */
export function ofStock(stock: Stock, path: string): HandThing {
  const file = libraryWall().byPath.get(path);
  return (file && ofFile(file, null)) ?? {
    of: 'file', path, name: stock.title, kind: stock.kind, saved: true, still: stock.thumb,
    ...(stock.durationMs ? { durationMs: stock.durationMs } : {}), ...(stock.w && stock.h ? { w: stock.w, h: stock.h } : {}),
  };
}

/** Null: a film has no place for it (a voice, a document), or it is not on this computer yet (a free photo). `words`: typed for a title; `part`: that of a clip that is meant. */
export function inHand(thing: Thing, words = '', part: Stretch | null = null): HandThing | null {
  if (thing.kind === 'file') return ofFile(thing.file, part, words);
  if (thing.kind === 'stock') { const path = stockPath(thing.stock); return path ? ofStock(thing.stock, path) : null; }
  if (thing.kind !== 'item') return null;
  const { item, name } = thing;
  return { of: 'item', item, name, ...(kindOf(item) === 'text' && words.trim() ? { words: words.trim() } : {}) };
}

/** What becomes of it in a film: it is `put` in, or the film `use`s it (a look over what is there already); null: neither. */
export function verbOf(thing: Thing): 'put' | 'use' | null {
  if (thing.kind === 'file') {
    const look = ownLookKind(thing.file), own = packKindOf(thing.file.path);
    return look === 'filter' || ((own === 'effect' || own === 'transition') && thing.file.kind === 'mg') ? 'use' : thing.file.kind === 'other' && !look ? null : 'put';
  }
  if (thing.kind === 'stock') return 'put';
  if (thing.kind !== 'item') return null;
  return ['filter', 'effect', 'transition', 'caption'].includes(kindOf(thing.item) ?? '') ? 'use' : 'put';
}

/* a picture from the web, or of someone: read from its own address */
const farOf = (key: string, name: string, kind: 'image' | 'video', url: string, more: { thumb?: string | undefined; w?: number | undefined; h?: number | undefined; durationMs?: number | undefined } = {}): HandThing => {
  const { thumb, w, h, durationMs } = more;
  const file: WorkspaceResource = { path: key, name, dir: '', size: 0, mtimeMs: 0, kind, ...(w && h ? { w, h } : {}), ...(durationMs ? { durationMs } : {}) };
  return { of: 'file', path: key, name, kind, saved: true, file, ...(w && h ? { w, h } : {}), ...(durationMs ? { durationMs } : {}), sources: { file: () => url, poster: () => thumb, wave: () => '' } };
};
/** What is seen of a thing beside the film while it is picked: as it would be in the film, or by itself; null: nothing is (a voice). */
export function seenBeside(thing: Thing, words = '', part: Stretch | null = null): HandThing | null {
  const held = inHand(thing, words, part);
  if (held) return held;
  if (thing.kind === 'file') return { of: 'file', path: thing.file.path, name: bareName(thing.file.name), kind: 'other', saved: true, file: thing.file, sources: savedSources };
  if (thing.kind === 'stock') { const { stock } = thing; return farOf(thing.key, thing.name, stock.preview ? stock.kind : 'image', stock.preview ?? stock.thumb, stock); }
  if (thing.kind === 'role') { const main = cardOf(thing.role).main ?? thing.role.pictures[0]; return main ? farOf(thing.key, thing.name, 'image', main.url) : null; }
  if (thing.kind === 'brand') { const url = markUrl(thing.brand); return url ? farOf(thing.key, thing.name, 'image', url) : null; }
  return null;
}
