/**
 * What the Library's pages are made of, whatever kind it is: a thing with a key and a name, whole, so that what is
 * picked on one page is still there on the next, and the bar at the foot, the large view, a drag and the search all
 * know it the same way.
 */
import type { LibraryItem } from '@/lib/library';
import { nameOf, posterUrl } from '@/lib/library';
import type { Pickable } from '@/lib/library-picked';
import { voiceKey, type LibraryVoice } from '@/lib/library-voices';
import type { Gone } from '@/lib/library-binned';
import type { OwnFile } from '@/lib/library-wall';
import { packKindOf } from '@/lib/own-packs';
import type { Language } from '@/i18n';
import type { PrivateVoice } from '@/lib/private-voices';
import type { Role } from '@/lib/library-roles';
import type { Stock } from '@/lib/library-stock';
import type { LibrarySkill } from '@/lib/library-skills';

export type Thing = Pickable & { name: string } & (
  | { kind: 'file'; file: OwnFile }
  /* one saved to look at (灵感): a file too, but none to put into a film */
  | { kind: 'liked'; file: OwnFile }
  /* one thrown away, for as long as it is kept: a file, or a folder with all that was in it */
  | { kind: 'gone'; gone: Gone }
  | { kind: 'item'; item: LibraryItem }
  | { kind: 'voice'; voice: LibraryVoice }
  /* a voice of one's own, made at the service it is with */
  | { kind: 'own-voice'; voice: PrivateVoice }
  | { kind: 'skill'; skill: LibrarySkill }
  | { kind: 'role'; role: Role }
  | { kind: 'stock'; stock: Stock }
);
export type ThingOf<K extends Thing['kind']> = Extract<Thing, { kind: K }>;

/* the same thing is the same object from one drawing to the next, so a tile whose thing did not change is not drawn again */
const files = new WeakMap<OwnFile, ThingOf<'file'>>();
const liked = new WeakMap<OwnFile, ThingOf<'liked'>>();
const gone = new WeakMap<Gone, ThingOf<'gone'>>();
const items = new WeakMap<LibraryItem, Map<Language, ThingOf<'item'>>>();
const voices = new WeakMap<LibraryVoice, ThingOf<'voice'>>();
const own = new WeakMap<PrivateVoice, ThingOf<'own-voice'>>();
const skills = new WeakMap<LibrarySkill, ThingOf<'skill'>>();
const roles = new WeakMap<Role, ThingOf<'role'>>();
const stock = new WeakMap<Stock, ThingOf<'stock'>>();
function once<K extends object, V>(known: WeakMap<K, V>, of: K, make: () => V): V {
  let one = known.get(of);
  if (!one) { one = make(); known.set(of, one); }
  return one;
}

export const fileThing = (file: OwnFile): ThingOf<'file'> => once(files, file, () => ({ kind: 'file', key: `f:${file.path}`, name: file.name, file }));
export const likedThing = (file: OwnFile): ThingOf<'liked'> => once(liked, file, () => ({ kind: 'liked', key: `r:${file.path}`, name: bareName(file.name), file }));
export const goneThing = (one: Gone): ThingOf<'gone'> => once(gone, one, () => ({ kind: 'gone', key: `g:${one.id}`, name: one.name, gone: one }));
/** Among several picked, a film has one of these at a time. */
const SINGLE: ReadonlySet<string> = new Set(['template', 'music', 'filter', 'transition']);
/* what someone shared as a file still has the file's name: `Bell ( gun ) @someone` is Bell (gun), `Camera   Shutter (3)` is Camera · Shutter (3) */
const tidy = (name: string): string => name.replace(/\s+@\S+\s*$/, '').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim().replace(/\s{2,}/g, ' · ') || name;
export function itemThing(item: LibraryItem, lang: Language): ThingOf<'item'> {
  const known = once(items, item, () => new Map<Language, ThingOf<'item'>>());
  let one = known.get(lang);
  if (!one) { one = { kind: 'item', key: `i:${item.id}`, name: tidy(nameOf(item.name, lang)), item, ...(SINGLE.has(item.cat) ? { single: item.cat } : {}) }; known.set(lang, one); }
  return one;
}
/**
 * A few are named with what they are like after a line (Russ – Deep, Smooth and Articulate): that is said beside the name.
 * Doubao's all end in the number of the model that speaks them (悬疑解说 3.0), which tells one from none of the others.
 */
const voiceName = ({ provider, name }: LibraryVoice): string => (provider === 'doubao' ? name.replace(/ \d\.\d$/, '') : name).split(/ [|–—] /)[0]!.trim() || name;
export const voiceThing = (voice: LibraryVoice): ThingOf<'voice'> => once(voices, voice, () => ({ kind: 'voice', key: voiceKey(voice), name: voiceName(voice), voice, single: 'voice' }));
export const ownVoiceThing = (voice: PrivateVoice): ThingOf<'own-voice'> => once(own, voice, () => ({ kind: 'own-voice', key: `o:${voice.uid}`, name: voice.name, voice, single: 'voice' }));
export const skillThing = (skill: LibrarySkill): ThingOf<'skill'> => once(skills, skill, () => ({ kind: 'skill', key: `k:${skill.id}`, name: skill.title, skill, single: 'skill' }));
export const roleThing = (role: Role): ThingOf<'role'> => once(roles, role, () => ({ kind: 'role', key: `a:${role.id}`, name: role.name, role }));
export const stockThing = (one: Stock): ThingOf<'stock'> => once(stock, one, () => ({ kind: 'stock', key: `s:${one.uid}`, name: one.title, stock: one }));

/** What sort of thing it is, for a count of several (`2 张照片、1 首音乐`) and a word under a name. */
export type Sort = 'image' | 'video' | 'audio' | 'page' | 'file' | 'music' | 'sound' | 'voice' | 'text' | 'sticker' | 'effect' | 'transition' | 'filter' | 'template' | 'skill' | 'role' | 'media' | 'folder';
const sortOfFile = ({ kind }: OwnFile): Sort => (kind === 'mg' ? 'page' : kind === 'other' ? 'file' : kind);
export function sortOf(thing: Thing): Sort {
  switch (thing.kind) {
    case 'file': case 'liked': {
      /* one's own song is a song, not a recording: it was put among them */
      const own = packKindOf(thing.file.path);
      if (own === 'music' || own === 'sound' || own === 'sticker') return own;
      return sortOfFile(thing.file);
    }
    case 'gone': return thing.gone.folder ? 'folder' : thing.gone.file ? sortOfFile(thing.gone.file) : 'file';
    case 'item': {
      const { cat, media } = thing.item;
      return cat === ('media' as string) ? media ?? 'video' : cat;
    }
    case 'voice': case 'own-voice': return 'voice';
    case 'stock': return thing.stock.kind;
    default: return thing.kind;
  }
}
/** Whether a press on it is to see what is known of it: it has a page of its own. */
export const opens = (thing: Thing): boolean => thing.kind === 'role' || (thing.kind === 'liked' && (thing.file.kind === 'video' || thing.file.kind === 'image'));
/** Whether a press on it is to hear it. */
export const isHeard = (thing: Thing): boolean => {
  if (thing.kind === 'voice' || thing.kind === 'own-voice') return true;
  if (thing.kind === 'file') return thing.file.kind === 'audio';
  return thing.kind === 'item' && (thing.item.kind === 'sound' || thing.item.media === 'audio');
};
/** What goes into a film as a file of its own; the rest is put on its picture, in its editor. */
export const isMaterial = (thing: Thing): boolean => thing.kind === 'file' || thing.kind === 'stock' || (thing.kind === 'item' && (thing.item.kind === 'sound' || thing.item.kind === 'file'));

/** What a camera or a phone calls a file, which says nothing to someone who only wants their photo. */
const COUNTED = /^(IMG|DSC|DSCF|DSCN|GOPR|GH|GX|DJI|MVI|PXL|VID|C\d|P\d|_DSC|WhatsApp|Screenshot|mmexport|微信图片)[\s_-]?\d*/i;
export const isCountedName = (name: string): boolean => COUNTED.test(name);
export const bareName = (name: string): string => name.replace(/\.[a-z0-9]{2,5}$/i, '');

/** The library's things shown as a picture (a poster made with it). */
export const itemPicture = posterUrl;
