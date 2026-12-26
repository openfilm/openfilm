/**
 * A thing of the Library, or a file, made ready to go into a film: here on this computer, its files lent to the film for
 * a try or taken into the project for good, and said as a film has it (lib/film-hand `Brought`). One way for both, so what
 * is tried is what goes in: words in a box that hugs them, a sticker at a size it reads, a picture in its own shape.
 */
import {
  BUILT_IN, TEXT_COMPONENT, builtInItem, currentLanguage, factsOfProbe, libraryBox, mediaFetch, pageUrl, prepareLibraryItem, project, sampleWords, savedSources, titleInFilm,
  type HandNo, type HandThing, type LibraryItem, type SavedGroupClip, type SavedTaken,
} from 'openfilm/studio';
import { overCaptions } from '../../lib/placed-group.mjs';
import { filmApi } from '../index.ts';
import { assetClipElement } from '../lib/asset-timeline.ts';
import { fileKindOf, handKindOf, lengthOfHand, type Brought } from '../lib/film-hand.ts';
import { groupFilm, PRESET_ATTR, tuneUnder } from '../lib/group-film.ts';
import type { Clip, Film } from '../lib/records.ts';
import { hugText } from '../lib/text-box.ts';
import type { FileFacts, FileInHand } from '../lib/film-trying.ts';
import { withVars, withWords } from '../lib/text-look.ts';
import { TRANSITION_MS } from '../lib/transitions.ts';

type Box = { x: number; y: number; w: number; h: number };
type NewClip = Partial<Clip> & { src: string };
type Take = (path: string) => Promise<SavedTaken>;

/** The Library's see-through page, which its filters are laid on (studio/server saved.mjs). */
const FILTER_LAYER = 'filters/layer';

/** Why a thing could not be brought, said in the person's language by whoever asked. */
export class NotBrought extends Error {
  readonly why: HandNo;
  constructor(why: HandNo) { super(why); this.why = why; }
}

export interface Bringing {
  projectId: string;
  stage: { w: number; h: number };
  /** it has captions, which what goes low on the picture stays clear of */
  captions: boolean;
  /** its files only lent: seen in the film, nothing of the project changes */
  trial: boolean;
  /** the canvas the film takes from a picture this size, the first one seen in it; null: it stays as it is */
  canvasOf: (own: { w: number; h: number }) => { w: number; h: number } | null;
}

/** A template's music, taken as the template is, under all of it; null: it has none, or it is not to be had. */
export async function tuneOf(item: Pick<LibraryItem, 'music' | 'durationMs'>, take: Take): Promise<SavedGroupClip | null> {
  const music = item.music ? builtInItem(`${BUILT_IN}/${item.music}`) : null;
  if (!music) return null;
  const taken = await take(`${BUILT_IN}/${music.id}`).catch(() => null);
  return taken && 'path' in taken ? tuneUnder(taken.path, item.durationMs ?? 0, music.durationMs) : null;
}

/** How long a file is, and its shape, as the server reads them from it; null: not to be read. */
export async function measure(file: FileInHand, projectId: string): Promise<FileFacts | null> {
  const url = file.saved
    ? savedSources.probe?.(file.file ?? { path: file.path, name: file.name, dir: '', size: 0, mtimeMs: 0, kind: file.kind === 'page' ? 'mg' : file.kind })
    : `/api/projects/${encodeURIComponent(projectId)}/media?what=probe&path=${encodeURIComponent(file.path)}`;
  const read = url ? await mediaFetch(url) : null;
  if (!read?.ok) return null;
  const { durationMs, w, h } = factsOfProbe(await read.json());
  return { ...(durationMs ? { durationMs } : {}), ...(w && h ? { w, h } : {}) };
}

/** In a box of its own, the page drawn at the box's size. */
const boxed = (clip: NewClip, box: Box | null): NewClip => (box ? { ...clip, box, size: { w: box.w, h: box.h } } : clip);

export async function bring(thing: HandThing, { projectId, stage, captions, trial, canvasOf }: Bringing): Promise<Brought> {
  const boxFor = (item: LibraryItem) => { const box = libraryBox(item, stage); return box && item.low && captions ? overCaptions(box, stage) : box; };
  const of = project(projectId);
  const take: Take = (path) => (trial ? of.tryOut(path) : of.takeSaved(path));
  if (thing.of === 'file') return bringFile(thing);

  const { item, name } = thing;
  const kind = handKindOf(item);
  if (!kind) throw new NotBrought('not-here');
  /* what the shots do themselves has no file */
  if (kind === 'captions') return { kind, look: item.vars ?? {} };
  if (item.kind === 'fade') {
    const crossing = { kind: item.fade ?? 'dissolve', ms: TRANSITION_MS } as const;
    return trial && item.fade === 'dip-white' ? { kind, crossing, white: await see() } : { kind, crossing };
  }
  if (item.kind === 'motion') {
    const { in: into, out } = item.motion ?? {};
    if (item.lap && into) return { kind, crossing: { kind: 'move', in: into, ...(out ? { out } : {}) } };
    if (!into && !out) throw new NotBrought('not-here');
    return { kind, crossing: { kind: 'turn', in: into, out } };
  }
  /* a template is seen as its example plays (Tried): its film is made once it goes in */
  if (kind === 'template' && trial) return { kind };

  if (kind === 'text' && item.kind !== 'page') return words(item, item.vars ?? {}, thing.words);
  /* a song tried is heard as it comes: it is not waited for */
  if (!(trial && (kind === 'music' || kind === 'sound')) && !await prepareLibraryItem(item.id)) throw new NotBrought('not-here');
  const taken = await take(`${BUILT_IN}/${item.id}`);
  if ('clips' in taken) return { kind: 'template', clip: await template(item, taken) };
  if ('path' in taken) {
    if (kind === 'music' || kind === 'sound' || kind === 'recording') return { kind, sound: { src: taken.path, ms: item.durationMs ?? 0 } };
    return { kind, ...picture({ path: taken.path, kind: item.media ?? 'image', w: item.w, h: item.h, durationMs: item.durationMs }) };
  }
  const { keyframes } = taken;
  const clip = taken.clip as NewClip;
  if (kind === 'transition') return { kind, crossing: { kind: 'page', clip, ms: item.durationMs ?? 800, keyframes } };
  if (kind === 'filter') return { kind, keyframes, clip: { ...clip, style: `backdrop-filter: ${item.filter}` } };
  if (item.id === TEXT_COMPONENT) return words(item, {}, thing.words);
  const laid = boxed(clip, boxFor(item));
  const lines = kind === 'text' ? await titleInFilm(item, thing.words ?? '', laid.size ?? stage, laid.attrs?.['data-props']) : [];
  return { kind, keyframes, clip: lines.length ? { ...laid, overrides: [...(laid.overrides ?? []), ...lines] } : laid };

  /** The Library's see-through page (what its filters are laid on), lent. */
  async function see(): Promise<string | undefined> {
    const got = await take(`${BUILT_IN}/${FILTER_LAYER}`);
    return 'clip' in got ? got.clip.src : 'path' in got ? got.path : undefined;
  }

  /** A line of words: in a style or a motion of the Library's (its variables), saying the person's own or what its tile says. */
  async function words(style: LibraryItem, vars: Record<string, string>, own: string | undefined): Promise<Brought> {
    const line = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
    if (!line) throw new NotBrought('not-here');
    const got = await take(`${BUILT_IN}/${TEXT_COMPONENT}`);
    if (!('clip' in got)) throw new NotBrought('not-here');
    const said = own?.trim() || sampleWords(currentLanguage());
    /* a style with a shape of its own (a title is taller) has that, else the line's */
    const shape = boxFor(style.w ? style : line);
    const { box, vars: look } = shape ? await hugText(pageUrl(line), shape, stage, vars, said) : { box: shape, vars };
    const made = got.clip as NewClip;
    return { kind: 'text', keyframes: got.keyframes, clip: { ...boxed(made, box), overrides: withWords(withVars(made.overrides, look), said) } };
  }

  /** A template of the Library as one clip, its film of its own beside the project's (parts/), called what it is called. */
  async function template(of: LibraryItem, { clips, keyframes }: Extract<SavedTaken, { clips: unknown }>): Promise<NewClip> {
    return kept(clips, name.trim() || of.id.split('/').at(-1)!, { keyframes, tune: await tuneOf(of, take) });
  }

  async function kept(clips: readonly SavedGroupClip[], name: string, more: Parameters<typeof groupFilm>[3]): Promise<NewClip> {
    const { film, length } = groupFilm(clips, stage, name, more);
    const { folder } = await filmApi.writePartFilm(projectId, name, film as unknown as Film);
    return { src: `${folder}/film.html`, time: [0, length] };
  }

  /** A file as a clip: in its own shape on the picture, as long as it is or as the part of it that was taken; and the canvas the film takes with it. */
  function picture(file: { path: string; kind: string; w?: number | undefined; h?: number | undefined; durationMs?: number | undefined; range?: { inMs: number; outMs: number } | undefined }): { clip: NewClip; canvas?: { w: number; h: number } } {
    const { range, durationMs } = file;
    const canvas = file.kind !== 'page' && file.w && file.h ? canvasOf({ w: file.w, h: file.h }) : null;
    const clip = assetClipElement({ path: file.path, kind: file.kind === 'page' ? 'mg' : file.kind, w: file.w, h: file.h, ...(range ? { range } : {}) } as Parameters<typeof assetClipElement>[0], canvas ?? stage);
    if (!clip) throw new NotBrought('not-here');
    /* its length said, so the film is as long tried as it is with the file in it */
    return { clip: (clip.time || !durationMs ? clip : { ...clip, time: [0, Math.round(durationMs) / 1000] }) as NewClip, ...(canvas ? { canvas } : {}) };
  }

  async function bringFile(file: Extract<HandThing, { of: 'file' }>): Promise<Brought> {
    const as = fileKindOf(file);
    const role = as === 'music' ? 'music' : as === 'sound' ? 'sfx' : undefined;
    const taken: SavedTaken = !file.saved ? { path: file.path } : trial ? await of.tryOut(file.path) : await of.bringSaved(file.path, { link: file.linked, as: role });
    const ms = lengthOfHand(file);
    if ('clip' in taken) return { kind: as, keyframes: taken.keyframes, clip: taken.clip as NewClip };
    if ('clips' in taken) {
      if (trial) return { kind: 'template' };
      const clip = await kept(taken.clips, file.name.trim() || 'preset', { keyframes: taken.keyframes });
      return { kind: as === 'picture' ? 'template' : as, clip: { ...clip, attrs: { [PRESET_ATTR]: file.name.trim() || 'preset' } } };
    }
    /* a song kept as a video is heard alone (its <video> would be a picture that never draws) */
    if (file.kind === 'audio') return { kind: as, sound: { src: taken.path, ms: ms ?? 0, ...(/\.(mp4|mov|m4v|webm|mkv)$/i.test(taken.path) ? { sound: true as const } : {}) } };
    const made = picture({ ...file, path: taken.path });
    /* a page of one's own that goes over a cut, as long as it says it is */
    if (as === 'transition') { const { time: _, ...page } = made.clip; return { kind: as, crossing: { kind: 'page', clip: page, ms: ms ?? 800, keyframes: {} } }; }
    /* a sticker of one's own is as large as one of the Library's, in its own shape, and gives the film none */
    return as === 'sticker' ? { kind: as, clip: { ...made.clip, box: libraryBox({ w: file.w || 1, h: file.h || 1 }, stage)! } } : { kind: as, ...made };
  }
}
