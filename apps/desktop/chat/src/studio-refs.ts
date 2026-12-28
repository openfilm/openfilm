/**
 * What the person points at in Studio, in the chat: a reference (Studio's lib/references), whoever's thing it is (a
 * clip of the film, a node of the canvas, a thing of anyone's plugin). In the composer it is a pill, with the words,
 * mark, colour and picture its plugin gave it; in the message the agent reads it is a numbered link in the sentence
 * ("[1: title](film.html#t=12.5)", the project's own links: lib/links in Studio) and a line of a <studio_references>
 * block after the message, the same link first, then what its plugin says of it (`facts`) and where its picture was
 * put. The agent points back with the same links.
 *
 * The chat knows no kind of thing: what a pill says, its card and what the agent is told are all the reference's.
 *
 * Pure: no React, no bridge, so `node --test` runs it (src/studio-refs.test.mjs).
 */
import type { PromptPillCard, PromptReference } from '@/components/prompt-editor';
import type { Reference, ReferenceSelection } from './app-bridge';

/** Reserve the attachment delimiter even inside quoted conversation history, file names and Studio notes. */
export function withLocalReferences(text: string, sources = ''): string {
  return text.replace(/<(?=\s*\/?\s*local_references\b)/gi, '&lt;') + sources;
}

/** Only sources actually attached to this message. A path in typed or quoted text is not an attachment. */
export function localReferences(files: readonly { path?: string; folder?: boolean }[]) {
  return files.flatMap(({ path, folder }) => path && /^(?:[\\/]|[A-Za-z]:[\\/])/.test(path)
    ? [{ kind: folder ? 'folder' as const : 'file' as const, path }] : []);
}

export function localReferencesText(files: readonly { path?: string; folder?: boolean }[]): string {
  const sources = localReferences(files);
  if (!sources.length) return '';
  const data = JSON.stringify(sources).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
  return `\n\n<local_references>\n${data}\n</local_references>`;
}

/**
 * Where a reference is, written as a Markdown link takes it (a space, a bracket or an angle bracket in it escaped).
 * Null for what is no place in the project (a track, a voice: its plugin shows it by its id).
 */
export function linkOfRef(reference: Pick<Reference, 'link'>): string | null {
  return reference.link ? reference.link.replace(/[ ()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`) : null;
}

/** The pill for a reference; `id` keeps the one it already has. Its words, mark and colour are its plugin's. */
export function refPill(id: string | undefined, reference: Reference): PromptReference {
  /* a picture still to be taken (its workbench's view, lib/references `viewer`) is not shown until it is */
  const { image, ...target } = reference;
  return {
    id: id ?? reference.id,
    kind: 'thing',
    label: reference.label,
    ...(reference.detail ? { detail: reference.detail } : {}),
    ...(reference.icon ? { icon: reference.icon } : {}),
    ...(reference.tone ? { tone: reference.tone } : {}),
    target: target as unknown as Record<string, unknown>,
    ...(image?.src ? { image: { src: image.src, ...(image.crop ? { crop: image.crop } : {}), ...(image.stage ? { stage: image.stage } : {}) } } : {}),
  };
}

/** The reference a pill stands for: what it kept (`target`). Null for a pill that is not a reference (a file attached, a skill). */
export function refFromPill(pill: { id: string; label: string; target?: Record<string, unknown> }): Reference | null {
  const target = pill.target;
  if (!target || typeof target.id !== 'string' || typeof target.facts !== 'string' || typeof target.label !== 'string') return null;
  return target as unknown as Reference;
}

/** Whether two references point at the same thing (what the pointer is over in Studio, and a pill): the same id. */
export function sameStudioThing(a: Pick<Reference, 'id'>, b: Pick<Reference, 'id'>): boolean {
  return a.id === b.id;
}

/**
 * The references of the message being written, as the agent will number them: each pill once, where it first comes
 * (`ids`: the pills in the sentence's order, then those that come along), those that are references (`known`) only:
 * a file's pill is its path and takes no number.
 */
export function draftRefs(ids: readonly string[], known: ReadonlyMap<string, Reference>): Reference[] {
  const seen = new Set<string>();
  const refs: Reference[] = [];
  for (const id of ids) {
    const ref = known.get(id);
    if (!ref || seen.has(id)) continue;
    seen.add(id);
    refs.push(ref);
  }
  return refs;
}

/**
 * What ⌘L points at, as Studio's own ⌘L: what is selected; else the stretch marked; else where the person is (the
 * edit's frame at the playhead, as the viewer shows it).
 */
export function selectionRefs(selection: ReferenceSelection): Reference[] {
  if (selection.refs.length) return selection.refs;
  const now = selection.range ?? selection.moment ?? null;
  return now ? [now] : [];
}

/** The stretch marked, as a reference (the @ menu's "current range"); null when none is marked. */
export function selectionRange(selection: ReferenceSelection): Reference | null {
  return selection.range ?? null;
}

/** Where the person is, as a reference (the @ menu's "current time"); null when the workbench shown has no such place. */
export function selectionMoment(selection: ReferenceSelection): Reference | null {
  return selection.moment ?? null;
}

/** The card for a pill that is a reference (null for one that is not, or one whose plugin gave it none). */
export function pillCard(pill: { id: string; label: string; target?: Record<string, unknown> }): PromptPillCard | null {
  const card = refFromPill(pill)?.card;
  if (!card) return null;
  return { title: card.title, rows: card.rows.map(([key, value]) => [key, value] as [string, string]), ...(card.text?.length ? { text: card.text } : {}) };
}

/**
 * After the message: what each number in it points at, in a block of its own (empty for none): its link, then what
 * its plugin says of it. `pictures[i]` is where reference [i + 1]'s picture was put in the project (none: not given,
 * or it did not load).
 */
export function studioReferencesText(refs: Reference[], { pictures = [] }: { pictures?: Array<string | null | undefined> } = {}): string {
  if (!refs.length) return '';
  const lines = refs.map((ref, i) => {
    const picture = pictures[i];
    const link = linkOfRef(ref);
    return `[${i + 1}]${link ? `(${link})` : ''} ${ref.facts}${picture ? ` · picture: ${picture}` : ''}`;
  });
  return `\n\n<studio_references>\n${lines.join('\n')}\n</studio_references>`;
}
