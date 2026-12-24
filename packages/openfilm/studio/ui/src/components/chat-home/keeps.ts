/**
 * What is kept of the things on Chat's home the app does not know everything of wherever it is (lib/home-page `Keep`):
 * a film to make one like, something of the library, a voice, a character, a folder, a project, an address, words one
 * says often. Each is made here of what its own list has of it, as it is put on the home.
 */
import type { Language } from '@/i18n';
import type { Project } from '@/api';
import type { Keep, KeptKind, ThingId } from '@/lib/home-page';
import { wordIn } from '@/lib/community-words';
import { timeOf, type FilmExample } from '@/lib/film-pages';
import { nameOf, posterUrl, previewUrl, type LibraryItem } from '@/lib/library';
import { libraryUrl } from '@/lib/library-url';
import type { Role } from '@/lib/library-roles';
import { voiceRef, type LibraryVoice, type VoiceAccess, type VoiceService } from '@/lib/library-voices';
import { referenceOf } from '@/lib/own-references';
import { posterUrl as projectPoster } from '@/lib/projects-page';
import type { Thing } from './things';

type T = (path: string) => string;

/** One of them as the home draws it. `more`: its picture and film where there is room for them, while they are at hand. */
export const keptThing = (id: ThingId, keep: Keep, more: { cover?: string | undefined; film?: string | undefined } = {}): Thing => ({
  id, kind: id.slice(0, id.indexOf(':')) as KeptKind, keep, name: keep.name, gist: keep.gist ?? '',
  ...(more.cover ? { cover: more.cover } : {}), ...(more.film ? { film: more.film } : {}),
});
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();

export function filmThing(film: FilmExample, language: Language): Thing {
  const title = plain(wordIn(film.words, 'title', language, film.title)), about = plain(wordIn(film.words, 'description', language, film.description ?? ''));
  const pic = film.picture ?? film.poster ?? undefined;
  return keptThing(`film:${film.id}`, {
    name: title, ...(about ? { gist: about.slice(0, 200) } : {}), ...(pic ? { pic } : {}),
    ref: referenceOf({ kind: 'example', id: film.id, title, url: film.url, ...(film.description ? { description: film.description } : {}) }),
  }, { cover: pic, film: film.playback?.preview });
}

/** The kinds of the library's things an agent takes by their id, each with the command that does. */
export const ASSETS = ['music', 'sound', 'sticker'] as const;
const VERBS = { music: 'music-search', sound: 'sfx-search', sticker: 'sticker' } as const;
export type AssetSort = (typeof ASSETS)[number];
export const isAsset = (item: LibraryItem): item is LibraryItem & { cat: AssetSort } => ASSETS.some((sort) => sort === item.cat);
export function assetThing(item: LibraryItem & { cat: AssetSort }, language: Language, t: T): Thing {
  const name = nameOf(item.name, language), sort = item.cat, called = t(`assetDrawer.cat_${sort}`);
  const pic = sort === 'sticker' ? posterUrl(item) : item.cover ? libraryUrl(item.cover) : undefined;
  return keptThing(`asset:${item.id}`, {
    name, gist: [called, item.durationMs && sort !== 'sticker' ? timeOf(item.durationMs / 1000) : ''].filter(Boolean).join(' · '), sort, ...(pic ? { pic } : {}),
    ref: {
      id: `library:${item.id}`, owner: 'library', kind: sort, label: name, detail: called, shows: false, icon: sort === 'sticker' ? 'image' : 'audio',
      facts: `${sort} ${JSON.stringify(item.name.en)} from the library. Use openfilm media get ${VERBS[sort]} --take ${JSON.stringify(item.id)}.`,
    },
  }, sort === 'sticker' ? { cover: pic, film: item.still ? undefined : previewUrl(item) } : { cover: pic });
}

export function voiceThing(voice: LibraryVoice, service: VoiceService, access: VoiceAccess | undefined, said: string): Thing {
  const name = voice.name.replace(/ \d\.\d$/, '').split(/ [|–—] /)[0]!.trim() || voice.name;
  return keptThing(`voice:${voice.provider}/${voice.id}`, { name, gist: said || service.name, sort: voice.gender ?? 'n', ref: referenceOf(voiceRef(voice, service, access)) });
}

export const roleThing = (role: Role, kind: string): Thing => keptThing(`role:${role.id}`, { name: role.name, gist: plain(role.about ?? '') || kind, sort: role.kind, ...(role.pictures[0] ? { pic: role.pictures[0].url } : {}) });

export function projectThing(project: Project): Thing {
  const pic = projectPoster(project);
  return keptThing(`project:${project.id}`, { name: project.name, to: project.id, ...(pic ? { pic } : {}) }, { cover: pic });
}

export const folderThing = (path: string, name = path.split(/[\\/]/).filter(Boolean).at(-1) ?? path): Thing => keptThing(`folder:${path}`, { name, gist: path, to: path });

export const linkThing = (address: string, name: string): Thing => { const { hostname } = new URL(address); return keptThing(`link:${address}`, { name: name.trim() || hostname.replace(/^www\./, ''), gist: hostname.replace(/^www\./, ''), to: address }); };

/** Words one says often; `name`: what they go by, else how they begin. */
export function wordsThing(words: string, name: string): Thing {
  const said = plain(words), first = said.split(/[,.:;!?](?=\s|$)|[，。：；、！？]/)[0]!.trim() || said;
  return keptThing(`words:${said.slice(0, 500)}`, { name: name.trim() || (first.length > 14 ? `${first.slice(0, 13)}…` : first), gist: said, to: words.trim() });
}
