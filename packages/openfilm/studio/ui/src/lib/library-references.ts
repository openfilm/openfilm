/**
 * Things of the Library as the AI's chat has them (lib/references): someone of one's films, a brand, something
 * ready-made. None of them is in the project when it is pointed at, and pointing at it puts nothing there: the agent is
 * told what it is, and the command that brings it in and says how a film uses it (studio/server media-library-get.mjs).
 *
 * Pure, so `node --test` runs it.
 */
import type { Reference } from './references.ts';

const TAKE = 'openfilm media get my-media --take';
const line = (text: string, most: number): string => text.replace(/\s+/g, ' ').trim().slice(0, most);

/** One of 角色 as Studio lists it (studio/server/roles.mjs). */
export interface KeptRole { id: string; name: string; kind: 'person' | 'object' | 'place'; about?: string; voice?: { name: string }; pictures: readonly { url: string }[] }

/** Who it is, and for the agent how to have the same one in the film. `kind`: what it is, in the person's words. */
export function roleReference(role: KeptRole, kind: string): Reference {
  const [cover] = role.pictures;
  const what = role.kind === 'person' ? 'a person' : role.kind === 'place' ? 'a place' : 'a thing';
  return {
    id: `library:role:${role.id}`, owner: 'library', kind: 'role', label: role.name, detail: kind, shows: false,
    ...(cover ? { image: { src: cover.url } } : { icon: 'user' }),
    facts: [
      `${JSON.stringify(role.name)}, ${what} the person keeps to be the same in every film (role:${role.id}).`,
      role.about ? `Looks: ${line(role.about, 600)}.` : '',
      role.voice ? `Speaks with ${JSON.stringify(role.voice.name)}.` : '',
      `\`${TAKE} role:${role.id}\` puts the pictures in the project and says how a shot is made with them.`,
    ].filter(Boolean).join(' '),
  };
}

/** `mark`: where its logo is read. */
export const brandReference = (brand: { id: string; name: string }, kind: string, mark?: string): Reference => ({
  id: `library:brand:${brand.id}`, owner: 'library', kind: 'brand', label: brand.name, detail: kind, shows: false,
  ...(mark ? { image: { src: mark } } : { icon: 'bookmark' }),
  facts: `The brand ${JSON.stringify(brand.name)} the person keeps (brand:${brand.id}): they want the film to be of it. `
    + `\`${TAKE} brand:${brand.id}\` puts its logo, opening, ending, corner mark and name strap in the project and says what a film of it keeps to: its colors, letters, captions, voice and music.`,
});

/**
 * A connector's id is its command (openfilm/src/connector-cli.mjs). Several connectors can name the same MCP
 * server, so only fall back to that name when given a plugin uid (owner/name) instead of a connector id.
 */
export const connectorReference = ({ id, title, server, icon }: { id: string; title: string; server?: string | undefined; icon?: string | undefined }, kind: string): Reference => ({
  id: `library:connector:${id}`, owner: 'library', kind: 'connector', label: title, detail: kind, shows: false,
  ...(icon ? { image: { src: icon } } : { icon: 'link' }),
  facts: `The person's own ${line(title, 80)}, connected here: they want it used for this. \`openfilm ${id.includes('/') && server ? server : id}\` alone lists what it does.`,
});

/** What is told of a thing of the library's index (lib/library `LibraryItem`). */
interface ReadyMade { id: string; name: { en: string }; tags?: readonly string[] | undefined; durationMs?: number | undefined }
type ItemSort = 'filter' | 'effect' | 'transition' | 'sticker' | 'text' | 'caption' | 'music' | 'sound' | 'template' | 'file';
const IS: Readonly<Record<ItemSort, readonly [icon: string, what: string]>> = {
  filter: ['sliders', 'a filter, a look over the pictures'],
  effect: ['sparkles', 'an effect, laid over a shot'],
  transition: ['square', 'a transition, between two shots'],
  sticker: ['shapes', 'a sticker, on a shot'],
  text: ['type', 'a title'],
  caption: ['captions', 'a look for the captions'],
  music: ['music', 'a piece of music'],
  sound: ['waves', 'a sound effect'],
  template: ['grid', 'a template, a ready-made sequence with places for one\'s own pictures'],
  file: ['image', 'a picture or a clip'],
};
/** Something ready-made. `kind`: what it is, in the person's words; `picture`: where it is seen; `words`: typed for it, in place of its own. */
export function itemReference(item: ReadyMade, sort: ItemSort, { name, kind, picture, words }: { name: string; kind: string; picture?: string | undefined; words?: string | undefined }): Reference {
  const [icon, what] = IS[sort];
  const like = (item.tags ?? []).slice(0, 12).join(', ');
  return {
    id: `library:item:${item.id}`, owner: 'library', kind: sort, label: name, detail: kind, icon, shows: false,
    ...(picture ? { image: { src: picture } } : {}),
    facts: [
      `${JSON.stringify(item.name.en)}, ${what}, from OpenFilm's library; it is not in the project yet.`,
      like ? `It is: ${line(like, 200)}.` : '',
      item.durationMs ? `${(item.durationMs / 1000).toFixed(1)} s long.` : '',
      words ? `The person typed these words for it: ${JSON.stringify(line(words, 400))}.` : '',
      `\`${TAKE} library:${item.id}\` brings it into the project and says how the film uses it.`,
    ].filter(Boolean).join(' '),
  };
}

/** A look for words the person kept from a film: nothing the library's command could bring, so the look itself is told. */
export function lookReference(item: { id: string; vars?: Readonly<Record<string, string>> | undefined }, sort: 'text' | 'caption', { name, kind, words }: { name: string; kind: string; words?: string | undefined }): Reference {
  const vars = Object.entries(item.vars ?? {});
  const look = sort === 'caption' ? `::cue { ${vars.map(([at, value]) => `${at}: ${value}`).join('; ')} }` : JSON.stringify({ at: ':root', style: Object.fromEntries(vars) });
  return {
    id: `library:item:${item.id}`, owner: 'library', kind: sort, label: name, detail: kind, icon: IS[sort][0], shows: false,
    facts: [
      `${JSON.stringify(name)}, ${IS[sort][1]} the person made in a film and kept to use again.`,
      words ? `They typed these words for it: ${JSON.stringify(line(words, 400))}.` : '',
      sort === 'caption'
        ? `In the captions' file (the .vtt named by the captions track), in the STYLE block, in place of every \`--…\` its \`::cue\` rule has now but \`--size\`: \`${line(look, 1000)}\``
        : `\`${TAKE} library:text/text\` says how a line of text goes into the film; its overrides take this too: \`${line(look, 1000)}\`. For words the film has already, set it on their clip.`,
    ].filter(Boolean).join(' '),
  };
}
