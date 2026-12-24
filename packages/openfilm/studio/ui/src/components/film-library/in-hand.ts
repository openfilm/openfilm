/** A thing of the Library as the film beside it takes it in hand (lib/film-hand), and what becomes of it there. */
import type { Stretch } from '@/lib/clip-stretch';
import type { HandThing } from '@/lib/film-hand';
import type { Stock } from '@/lib/library-stock';
import { libraryWall, type OwnFile } from '@/lib/library-wall';
import { packKindOf } from '@/lib/own-packs';
import { stillOf } from '../library-page/FileCell';
import { kindOf } from '../library-page/items';
import { stockPath } from '../library-page/stock-take';
import { bareName, type Thing } from '../library-page/things';

/* one's own song is music and not a recording, a title one kept goes over the picture and not between two shots: it was put among them */
const ROLE: Readonly<Record<string, 'music' | 'sfx' | 'sticker' | 'text' | 'effect'>> = { music: 'music', sound: 'sfx', sticker: 'sticker', text: 'text', effect: 'effect' };

function ofFile(file: OwnFile, part: Stretch | null): HandThing | null {
  if (file.kind === 'other') return null;
  const kept = ROLE[packKindOf(file.path) ?? ''];
  const role = (kept === 'text' || kept === 'effect') && file.kind !== 'mg' && !file.bundle ? undefined : kept;
  return {
    of: 'file', path: file.path, name: bareName(file.name), kind: file.kind === 'mg' ? 'page' : file.kind, saved: true, file,
    ...(file.link ? { linked: true } : {}), ...(role ? { role } : {}),
    ...(file.durationMs ? { durationMs: file.durationMs } : {}), ...(file.w && file.h ? { w: file.w, h: file.h } : {}),
    ...(part ? { range: { inMs: Math.round(part.from * 1000), outMs: Math.round(part.to * 1000) } } : {}),
    ...(file.kind === 'image' || file.kind === 'video' ? { still: stillOf(file, 960) } : {}),
  };
}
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
  if (thing.kind === 'file') return ofFile(thing.file, part);
  if (thing.kind === 'stock') { const path = stockPath(thing.stock); return path ? ofStock(thing.stock, path) : null; }
  if (thing.kind !== 'item') return null;
  const { item, name } = thing;
  return { of: 'item', item, name, ...(kindOf(item) === 'text' && words.trim() ? { words: words.trim() } : {}) };
}

/** What becomes of it in a film: it is `put` in, or the film `use`s it (a look over what is there already); null: neither. */
export function verbOf(thing: Thing): 'put' | 'use' | null {
  if (thing.kind === 'file') return thing.file.kind === 'other' ? null : 'put';
  if (thing.kind === 'stock') return 'put';
  if (thing.kind !== 'item') return null;
  return ['filter', 'effect', 'transition', 'caption'].includes(kindOf(thing.item) ?? '') ? 'use' : 'put';
}
