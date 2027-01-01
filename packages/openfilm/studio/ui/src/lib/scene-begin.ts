/**
 * A film begun from Chat's home (components/chat-home). A project is made with the person's files in it, and, from a
 * template, with its film there already (studio/server/begin.mjs); then its conversation opens with what they asked
 * said in it, and the agent at work.
 *
 * What the agent needs to know beyond the person's words is told with the things the message points at, as with
 * anything pointed at in the chat (lib/references `facts`): each picture, video and song, and the template whose film
 * is there. The + menu can also explicitly import or link a folder or brief. Dropped briefs stay in place.
 */
import { api } from '@/api';
import { lookup } from '@/i18n';
import type { HeldFile } from './held-files';
import { studioHost, type NamedSkill } from './host';
import type { LibraryItem } from './library';
import { referenceOf } from './own-references';
import type { Reference } from './references';

export interface Begin {
  /** the project's name */
  name: string;
  /** what the person says, the conversation's first message, and the skills named in it */
  text: string;
  freeOnly?: true;
  skills?: NamedSkill[] | undefined;
  refs?: Reference[] | undefined;
  files: readonly HeldFile[];
  /** the template its film is made from, the music under it when the template has none, and whether it is tall or wide
      (none: as most of the pictures are) */
  template?: { item: LibraryItem; title: string; music?: string | undefined; shape?: string | undefined } | undefined;
}

/** A template's places for pictures: what is not placed there is for the conversation to add. */
export const placesOf = (item: LibraryItem): number => item.slots ?? 0;

/** The template a project's film was just made from; `made`: what the plugin that made the film says is left to do with it. */
function templateReference({ item, title }: NonNullable<Begin['template']>, made: readonly string[]): Reference {
  return {
    id: `library:template:${item.cid ?? item.id}`, owner: 'library', kind: 'template', label: title, icon: 'clapperboard', shows: false,
    card: { title: lookup('chatHome.template'), rows: [], text: [lookup('chatHome.templateNote')] },
    facts: `template ${JSON.stringify(item.name.en)} of the library: ${made.join(' · ')}`,
  };
}

/** Make the project and open its conversation. Throws (an ApiError with a `code`) when there is nothing to show. */
export async function beginFilm({ name, text, skills, files, refs: inline, template, freeOnly }: Begin): Promise<void> {
  const open = studioHost?.conversations?.open;
  if (!open) throw new Error('This window has no conversations.');
  const media = files.filter((f) => f.kind !== 'file');
  const there = files.filter((f) => f.path && (f.kind !== 'file' || f.mode));
  const from = template?.item.cid ? { template: template.item.cid, ...(template.music ? { music: `music/${template.music}` } : {}), ...(template.shape ? { shape: template.shape } : {}) } : null;
  /* a picture with no path here is sent up once there is a project: the template waits for it */
  const later = media.some(f => !f.path) || there.some(f => f.kind === 'file');
  const made = await api.beginProject(name, {
    files: there.map((f) => f.path),
    ...(there.some(f => f.mode) ? { fileModes: there.map(f => f.mode ?? 'auto') } : {}),
    ...(from ? { begin: { ...from, ...(later ? { later } : {}) } } : {}),
  });
  const landed = new Map(there.map((f, i) => [f, made.files[i]]));
  for (const f of media) if (!f.path && f.file) landed.set(f, await api.sendFile(made.project.id, `assets/${f.name}`, f.file));
  const said = from && later ? await api.beginWith(made.project.id, { begin: from, files: media.flatMap((f) => landed.get(f) ?? []) }) : made.made;
  /* a template's film holds the pictures its places took; every other file is pointed at */
  const inPlaces = template ? media.filter((f) => f.kind !== 'audio').slice(0, placesOf(template.item)) : [];
  const pointed = media.filter((f) => !inPlaces.includes(f));
  const refs = [
    ...(inline ?? []),
    ...there.flatMap(f => {
      const path = landed.get(f);
      return f.kind === 'file' && path ? [referenceOf(f.folder ? { kind: 'folder', path } : { kind: 'file', path, fileKind: f.kind })] : [];
    }),
    ...pointed.flatMap((f) => { const path = landed.get(f); return path ? [referenceOf({ kind: 'file', path, fileKind: f.kind })] : []; }),
    ...(template ? [templateReference(template, said)] : []),
  ];
  const paths = files.flatMap((f) => (f.kind === 'file' && !f.mode && f.path ? [f.path] : []));
  const opened = await open(made.project.id, null, { text, refs, ...(freeOnly ? { freeOnly } : {}), ...(skills?.length ? { skills } : {}), ...(paths.length ? { paths } : {}) });
  if (opened === false) throw new Error(lookup('projects.loadFailed'));
}
