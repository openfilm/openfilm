/**
 * Studio's own things as references (lib/references): a file of the project and a voice to speak a voice-over in (the
 * library's), an example or a part of it (the Community's), each made into the one shape the app's chat knows. A
 * plugin's things are references its plugin makes the same way (openfilm/studio `chat.refer`; the film's, by the film
 * library). What the agent is told of each (`facts`), its pill's words and its card are what the app's chat said of
 * them itself before references were the plugins'.
 *
 * The StudioRef itself, but its picture, rides along as `data`, so what the chat sends back (show it, light it) reaches
 * the code that knows it as before.
 */
import type { StudioCommand, StudioRef } from './host.ts';
import { clock, referenceId, type Reference, type ReferenceCard } from './references.ts';
import { fileLink, parseLink } from './links.ts';
import { lookup } from '../i18n/index.ts';

const span = (start: number, end: number) => `${start.toFixed(1)}–${end.toFixed(1)} s`;
const words = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);
/** The words, cut with an ellipsis past `max`. */
const clipped = (text: string, max: number) => {
  const all = text.replace(/\s+/g, ' ').trim();
  return all.length > max ? `${all.slice(0, max - 1).trimEnd()}…` : all;
};
const sec = (t: number) => `${t.toFixed(3)} s`;
const quote = (text: string, max: number) => JSON.stringify(words(text, max));

/** Who each of Studio's own kinds belongs to. */
export const OWN_KIND_OWNER: Readonly<Record<StudioRef['kind'], string>> = Object.freeze({
  file: 'library', folder: 'library', voice: 'library', example: 'examples',
});

/** A file's stretch, when only that is meant (its seconds). */
const partOf = (ref: StudioRef) => (ref.kind === 'file' && ref.end != null && ref.end > (ref.start ?? 0) ? { start: ref.start ?? 0, end: ref.end } : null);

/**
 * Where it is, as a link (lib/links): a file, or the stretch of it meant (`#t=`); null for an example and a voice,
 * which are no place in the project.
 */
function linkOf(ref: StudioRef): string | null {
  return (ref.kind === 'file' || ref.kind === 'folder') && ref.path ? fileLink(ref.path, partOf(ref)) : null;
}

/** Its id: one pill for one thing. A file by its link; an example and a voice, which have no link, by their own. */
function idOf(ref: StudioRef, link: string | null): string {
  switch (ref.kind) {
    case 'example': return `examples:example:${ref.id}${ref.end ? `:${ref.start ?? 0}-${ref.end}` : ''}`;
    case 'voice': return `library:voice:${ref.provider}/${ref.id}`;
    default: return link ? referenceId(link) : `${OWN_KIND_OWNER[ref.kind]}:${ref.kind}`;
  }
}

/** The pill: its words, the quieter words after them, its mark. */
function pillOf(ref: StudioRef): Pick<Reference, 'label' | 'detail' | 'icon' | 'tone'> {
  switch (ref.kind) {
    case 'folder': return { label: ref.path.split('/').pop() || ref.path, icon: 'folder' };
    case 'file': {
      const part = partOf(ref);
      return {
        label: ref.path.split('/').pop() || ref.path,
        icon: 'paperclip',
        /* a stretch of it: which, as the source viewer marked it */
        ...(part ? { detail: `${clock(part.start)}–${clock(part.end)}` } : ref.w && ref.h ? { detail: `${ref.w}×${ref.h}` } : ref.duration ? { detail: clock(ref.duration) } : {}),
      };
    }
    /* an example: its title, and the part when one was picked */
    case 'example': return { label: clipped(ref.title, 40), icon: 'clapperboard', ...(ref.segment ? { detail: ref.segment } : ref.end ? { detail: `${clock(ref.start ?? 0)}–${clock(ref.end)}` } : {}) };
    /* a voice: its name, and its service */
    case 'voice': return { label: clipped(ref.name, 40), detail: ref.service, icon: 'audio' };
  }
}

/** Its card, in the person's language: what it is, and a row for each thing said of it. */
function cardOf(ref: StudioRef): ReferenceCard {
  const t = (path: string) => lookup(`references.${path}`);
  const rows: Array<[string, string]> = [];
  const row = (key: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined && value !== '') rows.push([t(key), String(value)]);
  };
  switch (ref.kind) {
    case 'folder': return { title: lookup('gallery.fromFolder'), rows: [[t('path'), ref.path]] };
    case 'file':
      row('path', ref.path);
      row('kind', ref.fileKind);
      if (ref.w && ref.h) row('size', `${ref.w}×${ref.h}`);
      if (ref.duration) row('length', `${ref.duration.toFixed(1)} s`);
      row('part', partOf(ref) ? span(partOf(ref)!.start, partOf(ref)!.end) : null);
      row('words', ref.made?.prompt ? `“${words(ref.made.prompt, 120)}”` : null);
      break;
    case 'example':
      row('example', ref.title);
      row('part', ref.segment ?? (ref.end ? span(ref.start ?? 0, ref.end) : null));
      row('path', ref.folder ?? null);
      break;
    case 'voice':
      row('service', ref.service);
      row('language', ref.language);
      break;
  }
  /* an example and a voice: what it is, as its page says */
  const text = (ref.kind === 'example' || ref.kind === 'voice') && ref.description ? { text: [ref.description] } : {};
  return { title: t(`title.${ref.kind}`), rows, ...text };
}

/** What the agent is told of it, after its link: one line, without its number or picture. */
export function factsOf(ref: StudioRef): string {
  switch (ref.kind) {
    case 'folder': return `folder ${ref.path}`;
    case 'file': {
      const facts = [ref.fileKind, ref.w && ref.h ? `${ref.w}×${ref.h}` : null, ref.duration ? sec(ref.duration) : null].filter(Boolean);
      /* one a service made: how, so the agent can ask for more like it (`openfilm media get`) */
      const by = ref.made ? [ref.made.by, ref.made.model].filter(Boolean).join(' ') : '';
      const part = partOf(ref);
      return [
        `file ${ref.path}${facts.length ? ` (${facts.join(', ')})` : ''}`,
        /* the part the person marked: what they mean, not the whole file */
        part ? `only its ${part.start.toFixed(3)}–${part.end.toFixed(3)} s (${(part.end - part.start).toFixed(3)} s long) is meant` : null,
        by ? `made by ${by}` : null,
        ref.made?.prompt ? `prompt ${quote(ref.made.prompt, 600)}` : null,
      ].filter(Boolean).join(' · ');
    }
    /* not this project: another, whose files show how it is made */
    case 'example': return [
      `example ${quote(ref.title, 80)} (another OpenFilm project, not this one: read its files for how it is made, its README.md first)`,
      ref.folder ? `folder ${ref.folder}` : 'its folder could not be fetched: read it at its source',
      ...(ref.files ?? []).map((file) => `its ${file.plugin} file ${file.path} in that folder`),
      ref.end ? `its ${ref.start?.toFixed(3) ?? '0.000'}–${ref.end.toFixed(3)} s${ref.segment ? ` (${quote(ref.segment, 60)})` : ''}` : 'the whole of it',
      `source ${ref.url}`,
    ].filter(Boolean).join(' · ');
    /* not in the project: a voice to make the voice-over in, at its service */
    case 'voice': {
      const model = ref.models[0];
      const how = ref.via
        ? `speak in it with \`openfilm media get tts --via ${ref.via}${model ? ` --model ${model}` : ''} --voice ${ref.id}\`${ref.models.length > 1 ? ` (models: ${ref.models.join(', ')})` : ''}`
        : `not connected: the person connects ${ref.service} or OpenFilm in Studio's Settings › Services first`;
      /* a pair ("a+b") speaks a dialogue: the same command, a turn a line */
      const pair = ref.id.includes('+') ? 'two voices speaking a dialogue: each line of --text is one turn, taking turns from the first, or start a line with 1: or 2: for whose' : null;
      return [`voice ${quote(ref.name, 80)} of ${ref.service} for voice-over, id \`${ref.id}\``, ref.language ? `speaks ${ref.language}` : null, pair, how].filter(Boolean).join(' · ');
    }
  }
}

/** One of Studio's own things as a reference for the app's chat. */
export function referenceOf(ref: StudioRef): Reference {
  const link = linkOf(ref);
  const { image, ...data } = ref;
  return {
    id: idOf(ref, link),
    ...(link ? { link } : {}),
    owner: OWN_KIND_OWNER[ref.kind],
    kind: ref.kind,
    ...pillOf(ref),
    ...(image ? { image } : {}),
    card: cardOf(ref),
    facts: factsOf(ref),
    /* an example and a voice are shown by the code that knows them, though they have no link */
    shows: true,
    data: data as Record<string, unknown>,
  };
}

/**
 * The StudioRef a reference of Studio's own stands for (its `data`); a plain one to a file of the project with nothing
 * after `#` (the chat's own pill of a file), that file. Null for anyone else's.
 */
export function studioRefOf(reference: Pick<Reference, 'owner' | 'kind' | 'data' | 'link'> | null | undefined): StudioRef | null {
  if (!reference) return null;
  if (reference.data && typeof reference.data.kind === 'string') {
    if (OWN_KIND_OWNER[reference.data.kind as StudioRef['kind']] !== reference.owner) return null;
    const ref = reference.data as unknown as StudioRef;
    /* a file by its link, which names it for the page shown (a timeline's names it from its own folder): `data` is as
       the page it was pointed at in had it */
    const at = ref.kind === 'file' && reference.link ? parseLink(reference.link) : null;
    return at && ref.kind === 'file' ? { ...ref, path: at.path } : ref;
  }
  if (!reference.owner && reference.kind === 'file' && reference.link) {
    const read = parseLink(reference.link);
    if (read && !read.fragment) return { kind: 'file', path: read.path, fileKind: '' };
  }
  return null;
}

/**
 * Where one of Studio's own things takes the person (its pill pressed): the file, in the library; an example on its
 * page; a voice in Settings › Services, where its service is connected.
 */
export function commandOfOwn(ref: StudioRef): StudioCommand {
  switch (ref.kind) {
    case 'folder': return { type: 'show-folder', path: ref.path };
    case 'file': return { type: 'show-file', path: ref.path };
    case 'example': return { type: 'show-examples', open: { kind: 'example', id: ref.id } };
    case 'voice': return { type: 'settings', section: 'providers' };
  }
}

/** An example's folder on this computer, fetched by Studio when it is not there yet. */
export async function exampleFolder(id: string): Promise<string> {
  const res = await fetch(`/api/examples/${encodeURIComponent(id)}/folder`, { method: 'POST' });
  const body = await res.json().catch(() => ({})) as { folder?: string; error?: string };
  if (!res.ok || !body.folder) throw new Error(body.error ?? `Studio answered ${res.status}`);
  return body.folder;
}
