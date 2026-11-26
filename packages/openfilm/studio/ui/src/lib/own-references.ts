/**
 * OpenFilm's own things as references (lib/references): what its workbenches and panels point at, each made into the
 * one shape the app's chat knows, by the workbench it belongs to:
 *
 *   edit      a clip, a layer of a page clip, a region of the picture, a moment, a range, a track, a subtitle line
 *   canvas    a node of a board
 *   library   a file of the project, a voice to speak a voice-over in
 *   examples  an example film or a part of it
 *
 * Studio's own code still names them as StudioRef (lib/host.ts) and gives them to the app through here; a plugin of
 * anyone's gives references made the same way (openfilm/studio `chat.refer`). What the agent is told of each (`facts`),
 * its pill's words and its card are what the app's chat said of them itself before references were the plugins'.
 *
 * The StudioRef itself, but its picture, rides along as `data`, so what the chat sends back (show it, light it) reaches
 * the code that knows it as before.
 */
import type { StageBox, StudioCommand, StudioRef } from './host.ts';
import { clock, referenceId, type Reference, type ReferenceCard } from './references.ts';
import { boxOf, FILM, linkOfCommand, parseLink, timeOf } from './links.ts';
import { lookup } from '../i18n/index.ts';

const span = (start: number, end: number) => `${start.toFixed(1)}–${end.toFixed(1)} s`;
const words = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);
/** The words, cut with an ellipsis past `max`. */
const clipped = (text: string, max: number) => {
  const all = text.replace(/\s+/g, ' ').trim();
  return all.length > max ? `${all.slice(0, max - 1).trimEnd()}…` : all;
};
const boxText = (box: StageBox) => `x=${Math.round(box.x)} y=${Math.round(box.y)} w=${Math.round(box.w)} h=${Math.round(box.h)}`;
/* the agent's numbers: seconds to the millisecond, as film.html writes them */
const sec = (t: number) => `${t.toFixed(3)} s`;
const quote = (text: string, max: number) => JSON.stringify(words(text, max));

/** Who each of OpenFilm's own kinds belongs to. */
export const OWN_KIND_OWNER: Readonly<Record<StudioRef['kind'], string>> = Object.freeze({
  clip: 'edit', layer: 'edit', region: 'edit', time: 'edit', range: 'edit', track: 'edit', subtitle: 'edit',
  node: 'canvas', file: 'library', voice: 'library', example: 'examples',
});

/* a clip's mark and colour follow its kind on the timeline, so a pill matches the clip just picked */
const CLIP_MARK: Record<string, { icon: string; tone: string }> = {
  mg: { icon: 'shapes', tone: 'var(--clip-page)' },
  video: { icon: 'video', tone: 'var(--clip-video)' },
  voice: { icon: 'mic', tone: 'var(--clip-audio)' },
  sfx: { icon: 'waves', tone: 'var(--clip-audio)' },
  music: { icon: 'music', tone: 'var(--clip-audio)' },
  caption: { icon: 'captions', tone: 'var(--clip-text)' },
};
/* things in the picture are lit in the stage's selection teal; times in amber, apart from the playhead's colours */
const PICTURE = '#0fa596';
const TIME = '#d48a1f';

/** Where a StudioRef is, as a link (lib/links); null for what is no place in the project (a track, an example, a voice). */
function linkOf(ref: StudioRef): string | null {
  switch (ref.kind) {
    case 'clip': return linkOfCommand({ type: 'select-clip', id: ref.id, loc: ref.loc, seek: true });
    case 'layer': return ref.box && typeof ref.time === 'number' ? linkOfCommand({ type: 'show-box', time: ref.time, box: ref.box })
      : ref.clipId ? linkOfCommand({ type: 'select-clip', id: ref.clipId, seek: true }) : null;
    case 'region': return linkOfCommand({ type: 'show-box', time: ref.time, box: ref.box });
    case 'time': return linkOfCommand({ type: 'seek', time: ref.time });
    case 'range': case 'subtitle': return linkOfCommand({ type: 'show-range', start: ref.start, end: ref.end });
    case 'file': return linkOfCommand({ type: 'show-file', path: ref.path });
    case 'node': return linkOfCommand({ type: 'show-node', id: ref.id });
    default: return null;
  }
}

/**
 * Its id: one pill for one thing. A clip, a region, a moment, a range, a file and a node by their link; a layer by its
 * clip and its place in the page (several layers share their clip's link); a subtitle line by its span and language
 * (a range of the same span is another thing); a track, an example and a voice, which have no link, by their own.
 */
function idOf(ref: StudioRef, link: string | null): string {
  switch (ref.kind) {
    /* a clip with neither an id nor a place: by its words and span, so two such are not taken for one */
    case 'clip': return link ? referenceId(link) : `edit:clip:${ref.label}:${ref.start}-${ref.end}`;
    case 'layer': return `edit:layer:${ref.clipId}:${ref.loc ?? ref.label}`;
    /* a region by its moment to the millisecond and its box to the pixel: drawn again a hair apart, it is the same */
    case 'region': return `edit:region:${ref.time.toFixed(3)}:${[ref.box.x, ref.box.y, ref.box.w, ref.box.h].map(Math.round).join(',')}`;
    case 'subtitle': return `edit:subtitle:${ref.start}-${ref.end}${ref.lang ? `:${ref.lang}` : ''}`;
    case 'track': return `edit:track:${ref.track}`;
    case 'example': return `examples:example:${ref.id}${ref.end ? `:${ref.start ?? 0}-${ref.end}` : ''}`;
    case 'voice': return `library:voice:${ref.provider}/${ref.id}`;
    default: return link ? referenceId(link) : `${OWN_KIND_OWNER[ref.kind]}:${ref.kind}`;
  }
}

/** The pill: its words, the quieter words after them, its mark and colour. */
function pillOf(ref: StudioRef): Pick<Reference, 'label' | 'detail' | 'icon' | 'tone'> {
  switch (ref.kind) {
    /* a thing on the timeline or in the picture is named by what it is; its span or moment is on the card. A pill shows
       time only when it is time (a moment or a span picked on the ruler) */
    case 'clip': return { label: ref.id ?? ref.label, ...(CLIP_MARK[ref.clipKind] ?? CLIP_MARK.mg) };
    case 'layer': return { label: ref.text ? words(ref.text, 40) : ref.label, icon: 'pointer', tone: PICTURE };
    case 'region': return { label: ref.texts[0] ? words(ref.texts[0], 40) : ref.clipIds.join(', ') || `${Math.round(ref.box.w)}×${Math.round(ref.box.h)}`, icon: 'crop', tone: PICTURE };
    case 'time': return { label: clock(ref.time), icon: 'clock', tone: TIME };
    case 'range': return { label: span(ref.start, ref.end), icon: 'brackets', tone: TIME };
    case 'track': return { label: ref.label || `${ref.track}`, icon: 'rows' };
    case 'file': return {
      label: ref.path.split('/').pop() || ref.path,
      icon: 'paperclip',
      ...(ref.w && ref.h ? { detail: `${ref.w}×${ref.h}` } : ref.duration ? { detail: clock(ref.duration) } : {}),
    };
    case 'subtitle': return { label: clipped(ref.text, 40) || span(ref.start, ref.end), icon: 'quote', tone: 'var(--clip-text)' };
    /* a node of the canvas: its words, or its file's name */
    case 'node': return { label: clipped(ref.label, 40), icon: 'frame' };
    /* an example: its title, and the part when one was picked */
    case 'example': return { label: clipped(ref.title, 40), icon: 'clapperboard', ...(ref.segment ? { detail: ref.segment } : ref.end ? { detail: `${clock(ref.start ?? 0)}–${clock(ref.end)}` } : {}) };
    /* a voice: its name, and its service */
    case 'voice': return { label: clipped(ref.name, 40), detail: ref.service, icon: 'audio' };
  }
}

/** Its card, in the person's language: what it is, and a row for each thing the film says of it. */
function cardOf(ref: StudioRef): ReferenceCard {
  const t = (path: string) => lookup(`references.${path}`);
  const rows: Array<[string, string]> = [];
  const row = (key: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined && value !== '') rows.push([t(key), String(value)]);
  };
  const clips = (ids: string[]) => row('clips', ids.join(', '));
  switch (ref.kind) {
    case 'clip':
      row('clip', ref.id ?? ref.label);
      row('file', ref.src);
      if (ref.end > ref.start) row('span', span(ref.start, ref.end));
      row('track', ref.track);
      if (typeof ref.in === 'number') row('in', `${ref.in.toFixed(1)} s`);
      if (typeof ref.speed === 'number' && ref.speed !== 1) row('speed', `${ref.speed}×`);
      break;
    case 'layer':
      row('tag', ref.tag ? `<${ref.tag}>` : null);
      row('words', ref.text ? `“${words(ref.text, 120)}”` : null);
      row('clip', ref.clipId);
      if (typeof ref.time === 'number') row('at', clock(ref.time));
      if (ref.box) row('box', boxText(ref.box));
      row('source', ref.source);
      break;
    case 'region':
      row('at', clock(ref.time));
      row('box', boxText(ref.box));
      clips(ref.clipIds);
      row('words', ref.texts.length ? ref.texts.map((text) => `“${words(text, 60)}”`).join(' ') : null);
      break;
    case 'time':
      row('at', clock(ref.time));
      break;
    case 'range':
      row('span', span(ref.start, ref.end));
      clips(ref.clipIds);
      break;
    case 'track':
      row('track', `${ref.track}${ref.label ? ` · ${ref.label}` : ''}`);
      clips(ref.clipIds);
      break;
    case 'file':
      row('path', ref.path);
      row('kind', ref.fileKind);
      if (ref.w && ref.h) row('size', `${ref.w}×${ref.h}`);
      if (ref.duration) row('length', `${ref.duration.toFixed(1)} s`);
      row('words', ref.made?.prompt ? `“${words(ref.made.prompt, 120)}”` : null);
      break;
    case 'node':
      row('node', `${ref.id} · ${ref.nodeKind}`);
      row('words', ref.text ? `“${words(ref.text, 120)}”` : ref.prompt ? `“${words(ref.prompt, 120)}”` : null);
      row('path', ref.path);
      row('versions', ref.versions);
      row('model', ref.maker ? [ref.maker.via, ref.maker.model].filter(Boolean).join(' · ') : null);
      break;
    case 'subtitle':
      row('words', ref.text ? `“${ref.text}”` : null);
      row('span', `${ref.start.toFixed(2)}–${ref.end.toFixed(2)} s`);
      row('language', ref.lang);
      row('line', ref.index);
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
export function factsOf(ref: StudioRef, stage?: { w: number; h: number } | null): string {
  /* a box is in the stage's pixels: the stage's size goes with it, where the block of references once said it */
  const inStage = stage ? ` in the ${Math.round(stage.w)}x${Math.round(stage.h)} stage` : '';
  switch (ref.kind) {
    case 'clip': return [
      `clip ${ref.id ? `\`${ref.id}\`` : quote(ref.label, 80)}${ref.src ? ` (${ref.src})` : ''}`,
      typeof ref.track === 'number' ? `track ${ref.track}` : null,
      `${ref.start.toFixed(3)}–${ref.end.toFixed(3)} s of the film`,
      typeof ref.in === 'number' ? `in ${sec(ref.in)}` : null,
      typeof ref.speed === 'number' ? `speed ${ref.speed}` : null,
      ref.loc,
    ].filter(Boolean).join(' · ');
    case 'layer': return [
      `layer${ref.tag ? ` <${ref.tag}>` : ''} ${quote(ref.text || ref.label, 200)}${ref.clipId ? ` in clip \`${ref.clipId}\`` : ''}${typeof ref.time === 'number' ? ` at ${sec(ref.time)}` : ''}`,
      ref.box ? `${boxText(ref.box)}${inStage}` : null,
      ref.source ? `source ${ref.source}` : null,
      ref.loc,
    ].filter(Boolean).join(' · ');
    /* its box is its link's `xywh=` */
    case 'region': return [
      `region of the picture at ${sec(ref.time)}${inStage}`,
      ref.clipIds.length ? `clips ${ref.clipIds.join(', ')}` : null,
      ref.texts.length ? `words: ${ref.texts.map((text) => quote(text, 200)).join(', ')}` : null,
    ].filter(Boolean).join(' · ');
    case 'time': return `moment ${sec(ref.time)}`;
    case 'range': return [
      `range ${ref.start.toFixed(3)}–${ref.end.toFixed(3)} s`,
      ref.clipIds.length ? `clips ${ref.clipIds.join(', ')}` : null,
    ].filter(Boolean).join(' · ');
    case 'track': return [
      `track ${ref.track}${ref.label ? ` ${quote(ref.label, 80)}` : ''}`,
      ref.clipIds.length ? `clips ${ref.clipIds.join(', ')}` : null,
    ].filter(Boolean).join(' · ');
    case 'file': {
      const facts = [ref.fileKind, ref.w && ref.h ? `${ref.w}×${ref.h}` : null, ref.duration ? sec(ref.duration) : null].filter(Boolean);
      /* one a service made: how, so the agent can ask for more like it (`openfilm get`) */
      const by = ref.made ? [ref.made.by, ref.made.model].filter(Boolean).join(' ') : '';
      return [
        `file ${ref.path}${facts.length ? ` (${facts.join(', ')})` : ''}`,
        by ? `made by ${by}` : null,
        ref.made?.prompt ? `prompt ${quote(ref.made.prompt, 600)}` : null,
      ].filter(Boolean).join(' · ');
    }
    /* not in the film: the canvas beside it, changed with `openfilm canvas apply` */
    case 'node': return [
      `canvas node \`${ref.id}\` (${ref.nodeKind}${ref.nodeKind === 'note' || ref.nodeKind === 'file' || ref.nodeKind === 'group' ? '' : ' maker'})`,
      ref.text ? `text ${quote(ref.text, 300)}` : null,
      ref.prompt ? `prompt ${quote(ref.prompt, 300)}` : null,
      ref.nodeKind === 'group' ? `name ${quote(ref.label, 80)}` : null,
      ref.path ? `${ref.nodeKind === 'file' ? 'file' : 'shows'} ${ref.path}` : null,
      ref.versions ? `${ref.versions} version${ref.versions === 1 ? '' : 's'}` : null,
      /* what it makes with: an agent making it anew makes it the same way unless asked otherwise */
      ref.maker ? `makes with --via ${ref.maker.via}${ref.maker.model ? ` --model ${ref.maker.model}` : ''}${ref.maker.opts && Object.keys(ref.maker.opts).length ? ` (opts ${Object.entries(ref.maker.opts).map(([k, v]) => `${k} ${String(v)}`).join(', ')})` : ''}` : null,
    ].filter(Boolean).join(' · ');
    case 'subtitle': return [
      `subtitle ${ref.start.toFixed(3)}–${ref.end.toFixed(3)} s ${quote(ref.text, 300)}${ref.lang ? ` (${ref.lang})` : ''}`,
      typeof ref.index === 'number' ? `line ${ref.index}` : null,
    ].filter(Boolean).join(' · ');
    /* not this film: another OpenFilm film, whose source shows how it is made */
    case 'example': return [
      `example film ${quote(ref.title, 80)} (another OpenFilm film, not this one: read its film.html and pages for how it is made)`,
      ref.folder ? `folder ${ref.folder}` : 'its folder could not be fetched: read it at its source',
      ref.canvas ? 'its canvas, the steps it was made with, is .film/canvas.json in its folder (`openfilm canvas` run there prints it)' : null,
      ref.end ? `its ${ref.start?.toFixed(3) ?? '0.000'}–${ref.end.toFixed(3)} s${ref.segment ? ` (${quote(ref.segment, 60)})` : ''}` : 'the whole film',
      `source ${ref.url}`,
    ].filter(Boolean).join(' · ');
    /* not in the film: a voice to make the voice-over in, at its service */
    case 'voice': {
      const model = ref.models[0];
      const how = ref.via
        ? `speak in it with \`openfilm get tts --via ${ref.via}${model ? ` --model ${model}` : ''} --voice ${ref.id}\`${ref.models.length > 1 ? ` (models: ${ref.models.join(', ')})` : ''}`
        : `not connected: the person connects ${ref.service} or OpenFilm in Studio's Settings › Services first`;
      /* a pair ("a+b") speaks a dialogue: the same command, a turn a line */
      const pair = ref.id.includes('+') ? 'two voices speaking a dialogue: each line of --text is one turn, taking turns from the first, or start a line with 1: or 2: for whose' : null;
      return [`voice ${quote(ref.name, 80)} of ${ref.service} for voice-over, id \`${ref.id}\``, ref.language ? `speaks ${ref.language}` : null, pair, how].filter(Boolean).join(' · ');
    }
  }
}

/** A StudioRef as a reference for the app's chat; `stage` is the film's, which its boxes are in. */
export function referenceOf(ref: StudioRef, stage?: { w: number; h: number } | null): Reference {
  const link = linkOf(ref);
  const { image, ...data } = ref;
  const size = stage ?? image?.stage ?? null;
  return {
    id: idOf(ref, link),
    ...(link ? { link } : {}),
    owner: OWN_KIND_OWNER[ref.kind],
    kind: ref.kind,
    ...pillOf(ref),
    ...(image ? { image } : {}),
    card: cardOf(ref),
    facts: factsOf(ref, size),
    /* a track, a subtitle line, an example and a voice are shown by the code that knows them, though they have no link */
    shows: true,
    data: data as Record<string, unknown>,
  };
}

/**
 * The StudioRef a reference of OpenFilm's own stands for (its `data`); a plain one to a file of the project with
 * nothing after `#` (the chat's own pill of a file), that file. Null for anyone else's.
 */
export function studioRefOf(reference: Pick<Reference, 'owner' | 'kind' | 'data' | 'link'> | null | undefined): StudioRef | null {
  if (!reference) return null;
  if (reference.data && typeof reference.data.kind === 'string') {
    if (OWN_KIND_OWNER[reference.data.kind as StudioRef['kind']] !== reference.owner) return null;
    return reference.data as unknown as StudioRef;
  }
  if (!reference.owner && reference.kind === 'file' && reference.link) {
    const read = parseLink(reference.link);
    if (read && !read.fragment) return { kind: 'file', path: read.path, fileKind: '' };
  }
  return null;
}

/**
 * Where one of OpenFilm's own things takes the person (its pill pressed): the clip selected, the moment, the range
 * marked, the box shown, the track, the file, the node; a subtitle line marked; an example on its page; a voice in
 * Settings › Services, where its service is connected. A layer whose place on the picture Studio told is shown as
 * that box (it is what was pointed at); one without, by its clip.
 */
export function commandOfOwn(ref: StudioRef): StudioCommand {
  switch (ref.kind) {
    case 'clip': return { type: 'select-clip', id: ref.id, loc: ref.loc, seek: true };
    case 'layer': return ref.box && typeof ref.time === 'number'
      ? { type: 'show-box', time: ref.time, box: ref.box }
      : { type: 'select-clip', id: ref.clipId, loc: ref.loc, seek: true };
    case 'region': return { type: 'show-box', time: ref.time, box: ref.box };
    case 'time': return { type: 'seek', time: ref.time };
    case 'range': return { type: 'show-range', start: ref.start, end: ref.end };
    case 'track': return { type: 'show-track', track: ref.track };
    case 'file': return { type: 'show-file', path: ref.path };
    case 'node': return { type: 'show-node', id: ref.id };
    case 'subtitle': return { type: 'show-subtitle', start: ref.start, end: ref.end };
    case 'example': return { type: 'show-examples', open: { kind: 'example', id: ref.id } };
    case 'voice': return { type: 'settings', section: 'providers' };
  }
}

/**
 * Where the picture of one of OpenFilm's own things that asks for the viewer's is taken from: the film's picture on
 * screen (the edit's viewer, Screening's). A layer is shown with what is around it (a line of text alone is a strip
 * the agent cannot place); a region is what the person drew, as drawn. Null when no film is on screen.
 */
export function ownFrame(ref: StudioRef): { element: Element; pad: number } | null {
  const crop = ref.image?.crop;
  const film = [...document.querySelectorAll<HTMLIFrameElement>('iframe[title="film"]')]
    .find((f) => f.getBoundingClientRect().width > 0 && getComputedStyle(f).visibility !== 'hidden');
  if (!film) return null;
  return { element: film, pad: ref.kind === 'layer' && crop ? Math.max(120, Math.max(crop.w, crop.h) / 2) : 0 };
}

/**
 * The thing a link to the film names, as one of the edit's own (what the agent points back at in its reply): a part
 * of the picture at a moment, a moment, a stretch, a clip by its id (`clip`: the film's clip of that id, when it has
 * one). Null for the film itself, and for what is not a link to the film.
 */
export function filmRefOfLink(link: string, clip?: (id: string) => StudioRef | null): StudioRef | null {
  const read = parseLink(link);
  if (!read || read.path !== FILM || !read.fragment) return null;
  const time = timeOf(read.fragment);
  const box = boxOf(read.fragment);
  if (time) {
    const at = 'at' in time ? time.at : time.start;
    if (box) return { kind: 'region', time: at, box, clipIds: [], texts: [] };
    return 'at' in time ? { kind: 'time', time: at } : { kind: 'range', start: time.start, end: time.end, clipIds: [] };
  }
  if (/[=&]/.test(read.fragment)) return null;
  let id = read.fragment;
  try { id = decodeURIComponent(id); } catch { /* as written */ }
  if (!/^[^\s"'<>`]{1,120}$/.test(id)) return null;
  return clip?.(id) ?? { kind: 'clip', id, loc: null, label: id, clipKind: 'mg', src: null, start: 0, end: 0 };
}

/** An example film's folder on this computer, fetched by Studio when it is not there yet. */
export async function exampleFolder(id: string): Promise<string> {
  const res = await fetch(`/api/examples/${encodeURIComponent(id)}/folder`, { method: 'POST' });
  const body = await res.json().catch(() => ({})) as { folder?: string; error?: string };
  if (!res.ok || !body.folder) throw new Error(body.error ?? `Studio answered ${res.status}`);
  return body.folder;
}
