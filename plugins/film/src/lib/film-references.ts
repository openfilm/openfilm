/**
 * The film's things as references for the app's chat (openfilm/studio `Reference`, plugins/README.md References), as
 * the film library makes them, the same way any plugin makes its own: a clip, a layer of a page clip, a region of the
 * picture, a moment, a stretch, a track, a subtitle line or words picked in it. Each is said as a `FilmRef` (what the
 * edit and Screening know of it) and made a reference here (`filmReference`): its link to the film, its pill, its card
 * in the person's language (the film library's own words, i18n/), and what the agent is told of it. The `FilmRef`
 * rides along as the reference's `data`, so what the chat sends back (show it, light it, mark it) reaches the
 * workbench that holds it as that (`filmRefOf`), and is shown there as the film's command it stands for
 * (`filmCommandOfRef`).
 *
 * Pure but `filmFrame`, so `node --test` runs it (film-references.test.ts).
 */
import { lookup, references, type Reference, type ReferenceCard, type ReferenceImage, type StageBox } from 'openfilm/studio';
import { filmLinkOfCommand, type FilmCommand } from './film-links.ts';

/**
 * Something the person points at in the film. Times are seconds of the film; `id`s are film.html clip ids; `loc` is a
 * clip's place (`film.html#<track>.<clip>`); `track` is film.html's track index (0 = the top one).
 *
 *   · clip     a clip on the timeline: its file, its span on the film, its trim (`in`, source seconds) and `speed`
 *   · layer    an element inside a page clip: its words and tag, where it is on the picture at `time` (`box`), and
 *              where it is written (`source`, `file:line` of the page, when Studio knows it)
 *   · region   a box drawn on the picture at `time`: the clips showing there, the words inside it
 *   · time     a moment of the film
 *   · range    a stretch of the film (marked on the timeline's ruler, or with I and O): the clips playing in it
 *   · track    a whole track
 *   · subtitle a line of the film's subtitles (the subtitle panel), or words picked inside one: their span on the
 *              film, the words, the language they are in when a translation is shown (`lang`), the line's number in
 *              the panel (`index`, from 1), and each word's own span when the transcript has word times (`words`)
 *
 * `image` is the picture its pill shows and the agent is given: a clip's own frame, the viewer as it is for a moment,
 * a region and a layer (`viewer`: drawing the whole film on the server for them was slow), none for a range or a
 * subtitle line (their times and clips say enough).
 */
export type FilmRef = (
  | { kind: 'clip'; id: string | null; loc: string | null; label: string; clipKind: string; src: string | null; start: number; end: number; track?: number; in?: number; speed?: number }
  | { kind: 'layer'; label: string; loc: string | null; clipId: string | null; text: string | null; tag: string | null; time?: number; box?: StageBox; source?: string | null }
  | { kind: 'region'; time: number; box: StageBox; clipIds: string[]; texts: string[] }
  | { kind: 'time'; time: number }
  | { kind: 'range'; start: number; end: number; clipIds: string[] }
  | { kind: 'track'; track: number; label: string; clipIds: string[] }
  | { kind: 'subtitle'; start: number; end: number; text: string; lang?: string | null; index?: number; track?: number; words?: Array<{ text: string; start: number; end: number }> }
) & { image?: ReferenceImage };

/** The workbench the film's things are shown in, whose they are as references: the edit's (Cut's). */
export const FILM_OWNER = 'cut';

const KINDS: ReadonlySet<string> = new Set(['clip', 'layer', 'region', 'time', 'range', 'track', 'subtitle']);
const { clock, id: referenceId } = references;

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

/**
 * The film's command a thing of it stands for, pressed in the chat: the clip selected, the moment, the range marked,
 * the box shown, the track, a subtitle line marked. A layer whose place on the picture Studio told is shown as that
 * box (it is what was pointed at); one without, by its clip.
 */
export function filmCommandOfRef(ref: FilmRef): FilmCommand {
  switch (ref.kind) {
    case 'clip': return { type: 'select-clip', id: ref.id, loc: ref.loc, seek: true };
    case 'layer': return ref.box && typeof ref.time === 'number'
      ? { type: 'show-box', time: ref.time, box: ref.box }
      : { type: 'select-clip', id: ref.clipId, loc: ref.loc, seek: true };
    case 'region': return { type: 'show-box', time: ref.time, box: ref.box };
    case 'time': return { type: 'seek', time: ref.time };
    case 'range': return { type: 'show-range', start: ref.start, end: ref.end };
    case 'track': return { type: 'show-track', track: ref.track };
    case 'subtitle': return { type: 'show-subtitle', start: ref.start, end: ref.end };
  }
}

/** Chat uses the URL as the pill id. Lines on one track can have identical start and end times. */
function subtitleLocation(ref: Extract<FilmRef, { kind: 'subtitle' }>): string {
  if (ref.track == null) return '';
  return `track=${ref.track}` + (ref.index == null ? '' : `&line=${ref.index}`);
}

/** Where it is, as a link to the film; null for a track (no place on the film). A subtitle line is its span. */
function linkOf(ref: FilmRef): string | null {
  switch (ref.kind) {
    case 'track': return null;
    case 'layer': return ref.box && typeof ref.time === 'number' ? filmLinkOfCommand({ type: 'show-box', time: ref.time, box: ref.box })
      : ref.clipId ? filmLinkOfCommand({ type: 'select-clip', id: ref.clipId, seek: true }) : null;
    case 'subtitle': {
      const span = filmLinkOfCommand({ type: 'show-range', start: ref.start, end: ref.end });
      const location = subtitleLocation(ref);
      return span && location ? `${span}&${location}` : span;
    }
    default: return filmLinkOfCommand(filmCommandOfRef(ref));
  }
}

/**
 * Its id: one pill for one thing. A clip, a region, a moment and a range by their link; a layer by its clip and its
 * place in the page (several layers share their clip's link); a subtitle by span, track, line and language (a range of
 * the same span is another thing); a track by its number.
 */
function idOf(ref: FilmRef, link: string | null): string {
  switch (ref.kind) {
    /* a clip with neither an id nor a place: by its words and span, so two such are not taken for one */
    case 'clip': return link ? referenceId(link) : `edit:clip:${ref.label}:${ref.start}-${ref.end}`;
    case 'layer': return `edit:layer:${ref.clipId}:${ref.loc ?? ref.label}`;
    /* a region by its moment to the millisecond and its box to the pixel: drawn again a hair apart, it is the same */
    case 'region': return `edit:region:${ref.time.toFixed(3)}:${[ref.box.x, ref.box.y, ref.box.w, ref.box.h].map(Math.round).join(',')}`;
    case 'subtitle': {
      const location = subtitleLocation(ref);
      return `edit:subtitle:${ref.start}-${ref.end}${location ? ':' + location : ''}${ref.lang ? `:${ref.lang}` : ''}`;
    }
    case 'track': return `edit:track:${ref.track}`;
    default: return link ? referenceId(link) : `edit:${ref.kind}`;
  }
}

/** The pill: its words, its mark and colour. */
function pillOf(ref: FilmRef): Pick<Reference, 'label' | 'detail' | 'icon' | 'tone'> {
  switch (ref.kind) {
    /* a thing on the timeline or in the picture is named by what it is; its span or moment is on the card. A pill shows
       time only when it is time (a moment or a span picked on the ruler) */
    case 'clip': return { label: ref.id ?? ref.label, ...(CLIP_MARK[ref.clipKind] ?? CLIP_MARK.mg) };
    case 'layer': return { label: ref.text ? words(ref.text, 40) : ref.label, icon: 'pointer', tone: PICTURE };
    case 'region': return { label: ref.texts[0] ? words(ref.texts[0], 40) : ref.clipIds.join(', ') || `${Math.round(ref.box.w)}×${Math.round(ref.box.h)}`, icon: 'crop', tone: PICTURE };
    case 'time': return { label: clock(ref.time), icon: 'clock', tone: TIME };
    case 'range': return { label: span(ref.start, ref.end), icon: 'brackets', tone: TIME };
    case 'track': return { label: ref.label || `${ref.track}`, icon: 'rows' };
    case 'subtitle': return { label: clipped(ref.text, 40) || span(ref.start, ref.end), icon: 'quote', tone: 'var(--clip-text)' };
  }
}

/** Its card, in the person's language (the film library's words): what it is, and a row for each thing the film says of it. */
function cardOf(ref: FilmRef): ReferenceCard {
  const t = (path: string) => lookup(`plugin.film.references.${path}`);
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
    case 'subtitle':
      row('words', ref.text ? `“${ref.text}”` : null);
      row('span', `${ref.start.toFixed(2)}–${ref.end.toFixed(2)} s`);
      row('track', ref.track);
      row('language', ref.lang);
      row('line', ref.index);
      break;
  }
  return { title: t(`title.${ref.kind}`), rows };
}

/** What the agent is told of it, after its link: one line, without its number or picture. */
export function filmFactsOf(ref: FilmRef, stage?: { w: number; h: number } | null): string {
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
    case 'subtitle': return [
      `subtitle ${ref.start.toFixed(3)}–${ref.end.toFixed(3)} s ${quote(ref.text, 300)}${ref.lang ? ` (${ref.lang})` : ''}`,
      typeof ref.track === 'number' ? `track ${ref.track}` : null,
      typeof ref.index === 'number' ? `line ${ref.index}` : null,
    ].filter(Boolean).join(' · ');
  }
}

/**
 * A thing of the film as a reference for the app's chat; `stage` is the film's, which its boxes are in. `owner`: the
 * workbench that shows it when its pill is pressed (the edit's, else the plugin's that pointed at it).
 */
export function filmReference(ref: FilmRef, stage?: { w: number; h: number } | null, owner: string = FILM_OWNER): Reference {
  const link = linkOf(ref);
  const { image, ...data } = ref;
  const size = stage ?? image?.stage ?? null;
  return {
    id: idOf(ref, link),
    ...(link ? { link } : {}),
    owner,
    kind: ref.kind,
    ...pillOf(ref),
    ...(image ? { image } : {}),
    card: cardOf(ref),
    facts: filmFactsOf(ref, size),
    /* a track, which has no link, is shown by the workbench that holds it too */
    shows: true,
    data: data as Record<string, unknown>,
  };
}

/** The thing of the film a reference stands for (its `data`), with its picture; null for one that is not the film's. */
export function filmRefOf(reference: Pick<Reference, 'kind' | 'data' | 'image'> | null | undefined): FilmRef | null {
  const data = reference?.data;
  if (!data || typeof data.kind !== 'string' || !KINDS.has(data.kind) || data.kind !== reference.kind) return null;
  return { ...(data as unknown as FilmRef), ...(reference.image ? { image: reference.image } : {}) };
}

/**
 * Where the picture of a thing of the film that asks for the viewer's is taken from: the film's picture on screen (the
 * edit's viewer, Screening's). A layer is shown with what is around it (a line of text alone is a strip the agent
 * cannot place); a region is what the person drew, as drawn. Null when no film is on screen.
 */
export function filmFrame(ref: FilmRef): { element: Element; pad: number } | null {
  const crop = ref.image?.crop;
  const film = [...document.querySelectorAll<HTMLIFrameElement>('iframe[title="film"]')]
    .find((f) => f.getBoundingClientRect().width > 0 && getComputedStyle(f).visibility !== 'hidden');
  if (!film) return null;
  return { element: film, pad: ref.kind === 'layer' && crop ? Math.max(120, Math.max(crop.w, crop.h) / 2) : 0 };
}

/** What the person points at in the film, as the app's chat hears of it: the selection's things, the range, the moment. */
export function filmSelection(projectId: string, selection: {
  /** the playhead, in seconds */
  time: number;
  /** the clips selected, then the layer picked inside a page clip, then the subtitle line picked in the subtitle panel */
  refs: readonly FilmRef[];
  /** the range marked on the timeline's ruler, when there is one */
  range?: { start: number; end: number } | null;
  /** the film's stage, for boxes in stage pixels */
  stage?: { w: number; h: number } | null;
}, owner: string = FILM_OWNER) {
  const stage = selection.stage ?? null;
  return {
    projectId,
    refs: selection.refs.map((ref) => filmReference(ref, stage, owner)),
    range: selection.range ? filmReference({ kind: 'range', start: selection.range.start, end: selection.range.end, clipIds: [] }, stage, owner) : null,
    moment: filmReference({ kind: 'time', time: selection.time, image: { viewer: true } }, stage, owner),
  };
}

