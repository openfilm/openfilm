/**
 * Said to the AI: what is picked beside a film becomes a tag in what one is writing to it, to say what is wanted of it.
 * A file is brought into the project first, where the AI can look at it; anything ready-made stays where it is, and the
 * AI is told how to have it (lib/library-references).
 */
import { studioHost } from '@/lib/host';
import { libraryUrl, posterUrl } from '@/lib/library';
import { markUrl, type Brand } from '@/lib/library-brands';
import { pickedNow } from '@/lib/library-picked';
import { brandReference, itemReference, lookReference, roleReference } from '@/lib/library-references';
import { voiceAccess, voiceRef, type LibraryVoice, type VoiceAccess, type VoiceService } from '@/lib/library-voices';
import { libraryWall } from '@/lib/library-wall';
import { referenceOf } from '@/lib/own-references';
import { isPrivateVoice, privateVoiceAccess, privateVoiceService } from '@/lib/private-voices';
import type { Reference } from '@/lib/references';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { kindOf } from '../library-page/items';
import { videoAt } from '../library-page/follow';
import { isKeptLook } from '../library-page/kept-look';
import { keepStock } from '../library-page/stock-take';
import { stretchOf } from '../library-page/stretch';
import type { Thing, ThingOf } from '../library-page/things';
import { wordsCell } from '../library-page/tried';
import type { Side } from './side';

export interface Voices { services: readonly VoiceService[]; connected: Parameters<typeof voiceAccess>[1] }
export type Reader = ThingOf<'voice' | 'own-voice'>;

/** A row's + action gets its catalog item. Only the matching selection carries the model sent from Tools. */
export function pickedReader(thing: Reader): Reader {
  if (thing.voiceModel) return thing;
  const selected = pickedNow<Thing>('film').list.find(one => one.key === thing.key);
  return selected?.kind === thing.kind && selected.voiceModel ? { ...thing, voiceModel: selected.voiceModel } : thing;
}

/** How a voice is spoken with now; undefined: the selected model or service is not connected. */
export function accessOf({ voice, voiceModel }: Reader, voices: Voices): VoiceAccess | undefined {
  if (isPrivateVoice(voice)) return privateVoiceAccess(voice, voiceModel);
  return voiceAccess([serviceOf(voice, voices)], voices.connected, voiceModel)[voice.provider];
}
export const serviceOf = (voice: LibraryVoice, { services }: Voices): VoiceService => (isPrivateVoice(voice) ? privateVoiceService(voice) : services.find((one) => one.id === voice.provider))
  ?? { id: voice.provider, name: voice.provider, models: [] };

const PICTURED: ReadonlySet<string> = new Set(['effect', 'transition', 'sticker', 'template', 'file']);
function ready(thing: Extract<Thing, { kind: 'item' }>, t: (key: string) => string): Reference {
  const { item, name } = thing;
  const sort = kindOf(item) ?? (item.kind === 'file' ? 'file' : 'text');
  const words = sort === 'text' ? wordsCell.get().text.trim() : '';
  if (isKeptLook(thing)) return lookReference(item, sort === 'caption' ? sort : 'text', { name, words, kind: t(`libraryKinds.${sort}`) });
  return itemReference(item, sort, {
    name, words, kind: t(sort === 'file' ? 'libraryKinds.stock' : `libraryKinds.${sort}`),
    picture: sort === 'music' ? item.cover && libraryUrl(item.cover) : PICTURED.has(sort) || (sort === 'text' && item.kind === 'page') ? posterUrl(item) : undefined,
  });
}

/** Whether there is an AI to say it to. */
export const canTell = (): boolean => Boolean(studioHost?.refer);

/** What each is said by, one after another as it is to be had; what is a tag already is itself. */
async function* saidBy(side: Side, what: readonly Thing[] | Brand | Reference, voices: Voices, t: (key: string) => string): AsyncGenerator<Reference> {
  if ('facts' in what) { yield what; return; }
  if (!Array.isArray(what)) { const brand = what as Brand; yield brandReference(brand, t('libraryKinds.brand'), markUrl(brand)); return; }
  for (const thing of what as readonly Thing[]) {
    if (thing.kind === 'item') yield ready(thing, t);
    else if (thing.kind === 'role') yield roleReference(thing.role, t(`libraryPage.role_${thing.role.kind}`));
    else if (thing.kind === 'voice' || thing.kind === 'own-voice') yield referenceOf(voiceRef(thing.voice, serviceOf(thing.voice, voices), accessOf(pickedReader(thing), voices)));
    else {
      const reference = thing.kind === 'file' || thing.kind === 'stock' ? await ofFile(side, thing) : null;
      if (reference) yield reference;
    }
  }
}

async function ofFile(side: Side, thing: Extract<Thing, { kind: 'file' | 'stock' }>): Promise<Reference | null | undefined> {
  if (thing.kind === 'file') {
    const part = stretchOf(thing.file.path);
    const video = videoAt(thing.file);
    return side.refOf?.(thing.file, { ...(part ? { part: { start: part.from, end: part.to } } : {}), ...(video ? { note: `only the cover of a video on the web, which is at ${video}` } : {}) });
  }
  const path = await keepStock(thing.stock).catch(() => '');
  const { stock } = thing;
  const file: WorkspaceResource | undefined = path ? libraryWall().byPath.get(path) ?? { path, name: path.split('/').at(-1)!, dir: '', kind: stock.kind, size: 0, mtimeMs: 0, ...(stock.w && stock.h ? { w: stock.w, h: stock.h } : {}), ...(stock.durationMs ? { durationMs: stock.durationMs } : {}) } : undefined;
  return file ? side.refOf?.(file) : null;
}

export async function tellAi(side: Side, what: readonly Thing[] | Brand | Reference, voices: Voices, t: (key: string) => string): Promise<void> {
  for await (const reference of saidBy(side, what, voices, t)) studioHost?.refer?.(reference);
}
export async function saidOfAll(side: Side, what: readonly Thing[], voices: Voices, t: (key: string) => string): Promise<Reference[]> {
  const all: Reference[] = [];
  for await (const reference of saidBy(side, what, voices, t)) all.push(reference);
  return all;
}
