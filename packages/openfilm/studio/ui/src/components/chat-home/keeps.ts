/**
 * What is kept of the things on Chat's home the app does not know everything of wherever it is (lib/home-page `Keep`).
 * A voice, a folder, an address and words one says often are made here of what their own list has of them, as they are
 * put on the home; one put there before films, sound, characters and projects had only places of their own is drawn and
 * used as it was.
 */
import type { Keep, KeptKind, ThingId } from '@/lib/home-page';
import { voiceRef, type LibraryVoice, type VoiceAccess, type VoiceService } from '@/lib/library-voices';
import { referenceOf } from '@/lib/own-references';
import type { Thing } from './things';

/** One of them as the home draws it. */
export const keptThing = (id: ThingId, keep: Keep): Thing => ({ id, kind: id.slice(0, id.indexOf(':')) as KeptKind, keep, name: keep.name, gist: keep.gist ?? '' });
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();

export function voiceThing(voice: LibraryVoice, service: VoiceService, access: VoiceAccess | undefined, said: string): Thing {
  const name = voice.name.replace(/ \d\.\d$/, '').split(/ [|–—] /)[0]!.trim() || voice.name;
  return keptThing(`voice:${voice.provider}/${voice.id}`, { name, gist: said || service.name, sort: voice.gender ?? 'n', ref: referenceOf(voiceRef(voice, service, access)) });
}

export const folderThing = (path: string, name = path.split(/[\\/]/).filter(Boolean).at(-1) ?? path): Thing => keptThing(`folder:${path}`, { name, gist: path, to: path });

export const linkThing = (address: string, name: string): Thing => { const { hostname } = new URL(address); return keptThing(`link:${address}`, { name: name.trim() || hostname.replace(/^www\./, ''), gist: hostname.replace(/^www\./, ''), to: address }); };

/** Words one says often; `name`: what they go by, else how they begin. */
export function wordsThing(words: string, name: string): Thing {
  const said = plain(words), first = said.split(/[,.:;!?](?=\s|$)|[，。：；、！？]/)[0]!.trim() || said;
  return keptThing(`words:${said.slice(0, 500)}`, { name: name.trim() || (first.length > 14 ? `${first.slice(0, 13)}…` : first), gist: said, to: words.trim() });
}
