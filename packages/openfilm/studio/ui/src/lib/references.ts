/**
 * References: what the person points at, as the app's chat has it. A pill in the message being written and in the
 * message sent, and for the agent a numbered link with a line of facts after the message. The app knows only this
 * shape: what a thing is, what it is called, what its picture is and what the agent is told about it are its plugin's
 * (plugins/README.md, References), OpenFilm's own as anyone's. So any plugin's things go into the chat as fully as a
 * clip of the film does.
 *
 * Pure, so `node --test` runs it (references.test.ts).
 */
import { boxOf, parseLink, timeOf } from './links.ts';

/**
 * A picture for a reference, for its pill and for the agent: `src`, an address the app can load (a still on Studio's
 * origin, a data: URL), or `viewer`, what its workbench shows right now, which the app takes as it hears of the
 * reference. `crop`, when only part of it is meant, is that part in pixels of `stage`, the size the picture shows.
 */
export interface ReferenceImage { src?: string; viewer?: boolean; crop?: { x: number; y: number; w: number; h: number }; stage?: { w: number; h: number } }

/** A reference's hover card: what it is (`title`), label and value rows, paragraphs; in the person's language. */
export interface ReferenceCard { title: string; rows: Array<[string, string]>; text?: string[] }

export interface Reference {
  /** what it is, the same each time it is pointed at: its link when it has one, else `<owner>:<kind>:<its own id>` */
  id: string;
  /**
   * Where it is: a path of the project and after `#` what in it (lib/links: an element's id, `t=`, `xywh=`), or an
   * https address for a thing outside the project. None for what is no place (a track without an id, a voice of a
   * service): the agent is told of it without a link, and its plugin shows it by its id.
   */
  link?: string;
  /** the plugin it is a thing of: `edit`, `canvas`, a plugin's uid (`local/grade`) */
  owner: string;
  /** what kind of thing it is, in its plugin's words (`clip`, `node`, `scope`) */
  kind: string;
  /** the pill's words */
  label: string;
  /** quieter words after them (a length, a service) */
  detail?: string;
  /** its mark: a name of lib/marks, or a data: picture of its plugin's own */
  icon?: string;
  /** the colour its mark sits on: a CSS colour or one of the page's colour variables */
  tone?: string;
  image?: ReferenceImage;
  card?: ReferenceCard;
  /**
   * What the agent is told of it after its link, one line: what it is, its numbers with their units, and how to go on
   * with it (the command to make it again with the same model). Written for an agent, in English.
   */
  facts: string;
  /** whether pressing its pill shows it in Studio; none: when it has a link */
  shows?: boolean;
  /** its plugin's own fields, kept with the pill and given back to its plugin to show or describe it */
  data?: Record<string, unknown>;
}

/** What is selected where the person works, for "@current selection", "@current time" and ⌘L. */
export interface ReferenceSelection {
  projectId: string;
  /** the things selected, in order */
  refs: Reference[];
  /** the stretch marked (the edit's range), when there is one */
  range?: Reference | null;
  /** where the person is now (the edit's playhead, its frame) */
  moment?: Reference | null;
}

/* limits for a reference a plugin gives: enough for any thing, short enough for a pill and a line of the prompt */
const MAX = { id: 512, link: 2048, owner: 128, kind: 32, label: 200, detail: 64, icon: 8192, tone: 64, facts: 2000, row: 300, rows: 20, text: 2000 } as const;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, max) : undefined;

/** Whether `link` names a thing a reference may point at: a thing of the project (lib/links) or an https address. */
export function referenceLinkOk(link: string): boolean {
  if (parseLink(link)) return true;
  try { return new URL(link).protocol === 'https:'; } catch { return false; }
}

/** A data: picture or a mark's name (lib/marks); anything else is not taken. */
const iconOk = (icon: string) => /^[a-z][a-z0-9-]{0,47}$/.test(icon) || /^data:image\/(?:svg\+xml|png|webp);/.test(icon);

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const boxOk = (b: unknown): b is { x: number; y: number; w: number; h: number } =>
  !!b && typeof b === 'object' && ['x', 'y', 'w', 'h'].every((k) => finite((b as Record<string, unknown>)[k]));

/**
 * A reference as a plugin gave it (openfilm/studio `chat.refer`), kept to the fields and sizes above, or null with
 * why. `owner` is the plugin that gave it, whatever it says.
 */
export function readReference(value: unknown, owner: string): { reference: Reference } | { error: string } {
  if (!value || typeof value !== 'object') return { error: 'a reference is an object' };
  const v = value as Record<string, unknown>;
  const label = text(v.label, MAX.label);
  if (!label) return { error: 'a reference needs a label' };
  const facts = text(v.facts, MAX.facts);
  if (!facts) return { error: 'a reference needs facts: what the agent is told of it' };
  const kind = text(v.kind, MAX.kind);
  if (!kind || !/^[a-z][a-z0-9-]*$/.test(kind)) return { error: 'a reference needs a kind: lowercase letters, digits and -' };
  const link = typeof v.link === 'string' && v.link.trim() ? v.link.trim() : undefined;
  if (link && (link.length > MAX.link || !referenceLinkOk(link))) return { error: `not a link to a thing of the project or an https address: ${link.slice(0, 80)}` };
  const ownId = text(v.id, MAX.id);
  if (!link && !ownId) return { error: 'a reference without a link needs an id' };
  const id = link ? referenceId(link) : `${owner}:${kind}:${ownId}`;
  const reference: Reference = { id, owner: owner.slice(0, MAX.owner), kind, label, facts, ...(link ? { link } : {}) };
  const detail = text(v.detail, MAX.detail);
  if (detail) reference.detail = detail;
  if (typeof v.icon === 'string' && v.icon.length <= MAX.icon && iconOk(v.icon)) reference.icon = v.icon;
  const tone = text(v.tone, MAX.tone);
  if (tone) reference.tone = tone;
  const image = v.image as Record<string, unknown> | undefined;
  if (image && typeof image === 'object') {
    const src = typeof image.src === 'string' && image.src.length <= MAX.link ? image.src : undefined;
    const viewer = image.viewer === true;
    if (src || viewer) {
      reference.image = { ...(src ? { src } : {}), ...(viewer ? { viewer } : {}) };
      if (boxOk(image.crop)) reference.image.crop = image.crop;
      const stage = image.stage as Record<string, unknown> | undefined;
      if (stage && finite(stage.w) && finite(stage.h)) reference.image.stage = { w: stage.w, h: stage.h };
    }
  }
  const card = v.card as Record<string, unknown> | undefined;
  if (card && typeof card === 'object') {
    const title = text(card.title, MAX.label) ?? label;
    const rows = Array.isArray(card.rows)
      ? card.rows.filter((row): row is [string, string] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'string')
        .slice(0, MAX.rows).map(([key, val]) => [key.slice(0, MAX.row), val.slice(0, MAX.row)] as [string, string])
      : [];
    const paragraphs = Array.isArray(card.text) ? card.text.filter((p): p is string => typeof p === 'string').slice(0, 4).map((p) => p.slice(0, MAX.text)) : [];
    reference.card = { title, rows, ...(paragraphs.length ? { text: paragraphs } : {}) };
  }
  if (typeof v.shows === 'boolean') reference.shows = v.shows;
  if (v.data && typeof v.data === 'object' && !Array.isArray(v.data)) {
    try {
      const data = JSON.parse(JSON.stringify(v.data)) as Record<string, unknown>;
      if (JSON.stringify(data).length <= 16_384) reference.data = data;
    } catch { /* not kept: it does not survive being stored */ }
  }
  return { reference };
}

/**
 * The id of what a link names: the link written one way (no `./`, no trailing `#`), so a link the agent writes and the
 * reference a workbench gives for the same thing are one pill.
 */
export function referenceId(link: string): string {
  return link.trim().replace(/^\.\//, '').replace(/#$/, '');
}

/*
 * A part of the project shown in Studio: a project in one of its folders (a timeline of its film, a compound clip's
 * film), `within` that folder as the project names it (`timelines/Vertical/`). Studio writes the part's links from the
 * part's own folder; the app's chat is the project's, and names its files from the project's folder.
 */
const ADDRESS = /^(?:[a-z][a-z0-9+.-]*:|[\\/#?])/i;
/** What the project's own workbenches keep in Studio's folder (a board): the project's whichever part is shown, and named alike in all. */
const KEPT = /^\.openfilm\//;
/** `within` as a link's path writes it, ending in `/`. */
const linkFolder = (within: string) => `${within.replace(/\/+$/, '').replace(/%/g, '%25').replace(/#/g, '%23')}/`;

/**
 * A link of the part shown, named from the project (`film.html#c3` → `timelines/Vertical/film.html#c3`,
 * `../../assets/a.mp4` → `assets/a.mp4`). An address (`https:`), or a path that leaves the project, stays as it is.
 */
export function linkOutOfPart(link: string, within: string): string {
  const text = link.trim().replace(/^\.\//, '');
  if (!within || !text || ADDRESS.test(text) || KEPT.test(text)) return link;
  const hash = text.indexOf('#');
  const parts: string[] = [];
  for (const part of `${linkFolder(within)}${hash < 0 ? text : text.slice(0, hash)}`.split('/')) {
    if (part === '..') { if (!parts.length) return link; parts.pop(); }
    else if (part && part !== '.') parts.push(part);
  }
  return `${parts.join('/')}${hash < 0 ? '' : text.slice(hash)}`;
}

/**
 * A link of the project as the part shown names it (`timelines/Vertical/film.html#c3` → `film.html#c3`); null for one
 * that is not in the part (the main film; a file of the project's, which `fileAroundPart` names). An address stays.
 */
export function linkIntoPart(link: string, within: string): string | null {
  const text = link.trim().replace(/^\.\//, '');
  if (!within || !text || ADDRESS.test(text) || KEPT.test(text)) return link;
  const folder = linkFolder(within);
  return text.startsWith(folder) && text.length > folder.length ? text.slice(folder.length) : null;
}

/**
 * The path of a file of the project as the part shown names it, as its library lists it: its own from its folder, the
 * project's media around it (`assets/a.mp4` → `../../assets/a.mp4`).
 */
export function fileAroundPart(path: string, within: string): string {
  const folder = within ? `${within.replace(/\/+$/, '')}/` : '';
  return path.startsWith(folder) ? path.slice(folder.length) : `${'../'.repeat(folder.split('/').length - 1)}${path}`;
}

/** A reference of the part shown, as the chat has it: its link (and so its id) named from the project. */
export function referenceOutOfPart<R extends Reference>(ref: R, within: string): R {
  if (!within || !ref.link) return ref;
  // Library folders are shared by every timeline. Their paths are always relative to the whole project.
  if (ref.owner === 'library' && ref.kind === 'folder') return ref;
  const link = linkOutOfPart(ref.link, within);
  return link === ref.link ? ref : { ...ref, link, ...(ref.id === referenceId(ref.link) ? { id: referenceId(link) } : {}) };
}

/** A reference of the chat's, as the part shown names it; null for one that is not in the part. */
export function referenceIntoPart<R extends Reference>(ref: R, within: string): R | null {
  if (!within || !ref.link) return ref;
  if (ref.owner === 'library' && ref.kind === 'folder') return ref;
  const link = linkIntoPart(ref.link, within);
  if (link === null) return null;
  return link === ref.link ? ref : { ...ref, link, ...(ref.id === referenceId(ref.link) ? { id: referenceId(link) } : {}) };
}

/** Whether two references are the same thing (the pill under the pointer in Studio, a pill already in the message). */
export function sameReference(a: Pick<Reference, 'id'>, b: Pick<Reference, 'id'>): boolean {
  return a.id === b.id;
}

/** A time as a pill shows it: m:ss.s. */
export function clock(t: number): string {
  /* rounded to tenths before it is split, so 59.96 is 1:00.0 */
  const tenths = Math.round(t * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}

/**
 * A reference for a link no plugin describes (a link the agent wrote to a file no workbench claims, a plugin that is
 * off): its file's name, and the moment, the stretch or the part of the picture after `#`. Null for what is not a
 * link to the project.
 */
export function plainReference(link: string): Reference | null {
  const read = parseLink(link);
  if (!read) return null;
  const name = read.path.split('/').pop() || read.path;
  const time = timeOf(read.fragment);
  const box = boxOf(read.fragment);
  const at = time ? ('at' in time ? clock(time.at) : `${clock(time.start)}–${clock(time.end)}`) : null;
  const id = referenceId(link);
  const facts = [
    `${read.path}`,
    time ? ('at' in time ? `at ${time.at.toFixed(3)} s` : `${time.start.toFixed(3)}–${time.end.toFixed(3)} s`) : null,
    box ? `part x=${Math.round(box.x)} y=${Math.round(box.y)} w=${Math.round(box.w)} h=${Math.round(box.h)}` : null,
    read.fragment && !time && !box ? `#${read.fragment}` : null,
  ].filter(Boolean).join(' · ');
  return {
    id,
    link: id,
    owner: '',
    kind: box ? 'region' : time ? ('at' in time ? 'time' : 'range') : read.fragment ? 'thing' : 'file',
    label: read.fragment && !time && !box ? decodeURIComponent(read.fragment) : name,
    ...(at ? { detail: at } : {}),
    icon: box ? 'crop' : time ? ('at' in time ? 'clock' : 'brackets') : read.fragment ? 'hash' : 'paperclip',
    facts,
  };
}

/** For a plugin's references (openfilm/studio `references`): a moment as the chat's clock says it, a link as a reference's id. */
export const references = { clock, id: referenceId } as const;
