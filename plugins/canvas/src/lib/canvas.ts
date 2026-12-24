/**
 * The project's canvas as kept (`.openfilm/canvas.json`, plugins/canvas/boards.mjs): notes, the project's files and what is
 * being made laid out on a board, in groups or not, and edges between them; what an undo goes back to, what a copy
 * makes, and what a node that makes something asks `get` for. The board itself is components/canvas.
 */
import { EFFECTS, STYLES } from './canvas-library.ts';
import { cameraOf, cameraWords } from './canvas-camera.ts';
import { presetOf } from './canvas-presets.ts';
import { pictureRefs } from '../../picture-refs.mjs';
import { pictureName } from './picture-mentions.ts';
import {
  frameRatio, GIF_FRAME_MS, GIF_FRAMES, lengthOf, MAKE_COUNTS, MAKE_KINDS, MAKE_MEDIA, modeOf, ratioOf, VIDEO_MODES, type MakeKind,
  type MakeOptions, type ModelSpec, type VideoMode,
} from 'openfilm/make';

/* what is made with `get`'s models: Studio's (`openfilm/make`), as the canvas's nodes ask it */
export {
  MAKE_KINDS, MAKE_COUNTS, GIF_FRAMES, GIF_FRAME_MS, VIDEO_MODES, MAKE_MEDIA, IMAGE_RATIOS, VIDEO_RATIOS, MAKE_SECONDS, lengthRange, lengthOf, frameRatio, ratioOf, modesFor, modeOf, receiptOf,
  type MakeKind, type MakeOptions, type VideoMode, type ModelSpec,
} from 'openfilm/make';

export interface CanvasNode {
  id: string;
  x: number;
  y: number;
  /** its card's size on the board, once sized (a file's follows its picture until resized) */
  w?: number;
  h?: number;
  /** the card's saved stacking layer */
  z?: number;
  /** a note: what it says */
  text?: string;
  /** a file of the project, project-relative */
  path?: string;
  /** a custom display title for a file, a making node or a note */
  title?: string;
  /** a group: its name; a group's or a note's color, one of GROUP_COLORS (a note: none, its card's own) */
  group?: string;
  color?: GroupColor;
  /** the group it is in (its x, y then from the group's corner) */
  parent?: string;
  /** a cut: what is wired into it, in its order, goes onto the timeline */
  cut?: true;
  /** who put it here, when not the person: an agent, in which of its conversations */
  by?: { agent: string; session?: string };
  /**
   * a node that makes something (MAKE_KINDS) with the person's services: what it is asked (`prompt`, and the words and
   * pictures wired into it), by which service and model (none: the person's choice in Settings) and its options; what
   * it made is `versions` (files in assets/, oldest first), the one shown its `path`
   */
  make?: MakeKind;
  prompt?: string;
  pictureRefs?: { name: string; from: string }[];
  via?: string;
  model?: string;
  opts?: MakeOptions;
  /** a way to ask for a picture that came with the canvas (lib/canvas-presets), its words put before the node's */
  preset?: string;
  versions?: string[];
  /** what it was asked when it last made one (inputsKey): when that is not what it would be asked now, it is stale */
  made?: string;
}

export const GROUP_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const;
export type GroupColor = typeof GROUP_COLORS[number];

/** `order`: where what it brings stands among what goes into `to` (lowest first; none: after those that have one) */
export interface CanvasEdge { id: string; from: string; to: string; order?: number }

export interface CanvasDoc { nodes: CanvasNode[]; edges: CanvasEdge[] }

/**
 * How big a card is drawn, at 100%: a picture's or a clip's is CARD_H high and as wide as its shape makes it (16:9,
 * MAKE_W); words, a sound and a cut are a box of their own. A new text is square until written in.
 */
export const CARD_H = 350;
export const NOTE_W = 350;
export const NOTE_H = 200;
export const AUDIO_W = 320;
export const CUT_W = 350;
export const MAKE_W = 622;
export const FILE_W = MAKE_W;

/** A card's width at CARD_H high for a shape ('16:9'). */
export function cardWidth(ratio: string | undefined, h = CARD_H): number {
  const [w, hh] = (ratio ?? '16:9').split(':').map(Number);
  return w && hh ? Math.round((h * w) / hh) : MAKE_W;
}

/** A making node's card, as it is drawn until resized: a sound's box, else its shape at CARD_H high. */
export function makeSize(make: MakeKind, ratio?: string): { w: number; h: number } {
  return MAKE_MEDIA[make] === 'audio' ? { w: AUDIO_W, h: CARD_H } : { w: cardWidth(ratio), h: CARD_H };
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The board as the server sent it: what is not a node or an edge is left out (it keeps the same rule). */
export function readCanvasDoc(raw: unknown): CanvasDoc {
  const doc = raw as { nodes?: unknown; edges?: unknown } | null;
  const nodes: CanvasNode[] = [];
  const ids = new Set<string>();
  for (const n of Array.isArray(doc?.nodes) ? doc.nodes as Array<Record<string, unknown>> : []) {
    if (!n || typeof n.id !== 'string' || ids.has(n.id) || !num(n.x) || !num(n.y)) continue;
    const box = { id: n.id, x: n.x, y: n.y, ...(num(n.w) ? { w: n.w } : {}), ...(num(n.h) ? { h: n.h } : {}),
      ...(num(n.z) && Number.isSafeInteger(n.z) && n.z > 0 ? { z: n.z } : {}) };
    const by = n.by as { agent?: unknown; session?: unknown } | undefined;
    const parent = {
      ...(typeof n.parent === 'string' ? { parent: n.parent } : {}),
      ...(by && typeof by.agent === 'string' && by.agent ? { by: { agent: by.agent, ...(typeof by.session === 'string' && by.session ? { session: by.session } : {}) } } : {}),
    };
    const make = MAKE_KINDS.find((k) => k === n.make);
    const title = typeof n.title === 'string' ? n.title.trim().slice(0, 120) : '';
    const named = title ? { title } : {};
    if (make) nodes.push({ ...box, ...parent, ...named, ...readMake(n), make });
    else if (n.cut === true) nodes.push({ ...box, ...parent, cut: true });
    else if (typeof n.path === 'string' && n.path) nodes.push({ ...box, ...parent, ...named, path: n.path });
    else if (typeof n.text === 'string') {
      const tint = GROUP_COLORS.find((c) => c === n.color && c !== 'gray');
      const earlier = Array.isArray(n.versions) ? n.versions.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
      nodes.push({ ...box, ...parent, ...named, text: n.text, ...(tint ? { color: tint } : {}), ...(earlier.length ? { versions: earlier } : {}) });
    }
    else if (typeof n.group === 'string') {
      const color = GROUP_COLORS.find((c) => c === n.color) ?? 'gray';
      nodes.push({ ...box, ...(parent.by ? { by: parent.by } : {}), group: n.group, color });
    }
    else continue;
    ids.add(n.id);
  }
  const edges = (Array.isArray(doc?.edges) ? doc.edges as Array<Record<string, unknown>> : [])
    .filter((e): e is { id: string; from: string; to: string; order?: unknown } => Boolean(e) && typeof e.id === 'string'
      && typeof e.from === 'string' && typeof e.to === 'string' && ids.has(e.from) && ids.has(e.to));
  return { nodes, edges: edges.map((e) => ({ id: e.id, from: e.from, to: e.to, ...(num(e.order) ? { order: e.order } : {}) })) };
}

/** A making node's own fields, as sent (its kind aside). */
function readMake(n: Record<string, unknown>): Omit<CanvasNode, 'id' | 'x' | 'y' | 'make'> {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const o = (n.opts && typeof n.opts === 'object' ? n.opts : {}) as Record<string, unknown>;
  const opts: MakeOptions = {
    ...(str(o.ratio) ? { ratio: o.ratio as string } : {}),
    ...(num(o.sec) ? { sec: o.sec } : {}),
    ...(o.frames === true ? { frames: true } : {}),
    ...(str(o.quality) ? { quality: o.quality as string } : {}),
    ...(VIDEO_MODES.find((m) => m === o.mode) ? { mode: o.mode as VideoMode } : {}),
    ...(str(o.size) ? { size: o.size as string } : {}),
    ...(o.transparent === true ? { transparent: true } : {}),
    ...(MAKE_COUNTS.find((c) => c === o.count && c > 1) ? { count: o.count as number } : {}),
    ...(o.format === 'gif' || o.format === 'svg' ? { format: o.format } : {}),
    ...(num(o.gifFrames) ? { gifFrames: o.gifFrames } : {}),
    ...(num(o.frameMs) ? { frameMs: o.frameMs } : {}),
    ...(str(o.mask) ? { mask: o.mask as string } : {}),
    ...(str(o.markup) ? { markup: o.markup as string } : {}),
    ...(str(o.voice) ? { voice: o.voice as string } : {}),
    ...(str(o.style) ? { style: o.style as string } : {}),
    ...(str(o.effect) ? { effect: o.effect as string } : {}),
    ...(str(o.camera) ? { camera: o.camera as string } : {}),
  };
  const versions = Array.isArray(n.versions) ? n.versions.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  const fields = {
    prompt: typeof n.prompt === 'string' ? n.prompt : '',
    pictureRefs: pictureRefs(n.prompt, n.pictureRefs),
    via: str(n.via), model: str(n.model), preset: str(n.preset),
    opts: Object.keys(opts).length ? opts : undefined,
    versions: versions.length ? versions : undefined,
    path: str(n.path) && versions.includes(n.path as string) ? n.path as string : versions.at(-1),
    made: str(n.made),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

/** What a board says, as one string: two boards that say the same are written once. */
export function canvasKey(doc: CanvasDoc): string {
  return JSON.stringify(doc);
}

/**
 * A board changed here (`ours`) and elsewhere since (`theirs`: an agent's steps, another window), both from `base`,
 * merged three ways as the history merges a board (board-merge.mjs mergeBoard): each node and wire by its id, as a
 * whole. One only one side changed (added, moved, rewritten, removed) is that side's; one both changed differently is
 * ours, the person's, so nothing they did in the meantime is undone. Nodes in our order, then those only theirs has; a
 * node whose group is gone is in none, a wire whose node is gone goes.
 */
export function mergeCanvasDocs(base: CanvasDoc, ours: CanvasDoc, theirs: CanvasDoc): CanvasDoc {
  /* compared as the board reads them, so a node written alike on both sides is alike */
  const [b, o, t] = [base, ours, theirs].map((doc) => readCanvasDoc(JSON.parse(canvasKey(doc))));
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const pick = <T,>(was: T | undefined, mine: T | undefined, other: T | undefined): T | undefined => {
    if (same(mine, was)) return other;
    if (same(other, was) || same(mine, other)) return mine;
    return mine;
  };
  const merge = <T extends { id: string }>(was: readonly T[], mine: readonly T[], other: readonly T[]): T[] => {
    const [B, O, T] = [was, mine, other].map((list) => new Map(list.map((item) => [item.id, item])));
    const out: T[] = [];
    for (const id of new Set([...O!.keys(), ...T!.keys(), ...B!.keys()])) {
      const v = pick(B!.get(id), O!.get(id), T!.get(id));
      if (v !== undefined) out.push(v);
    }
    return out;
  };
  const nodes = merge(b!.nodes, o!.nodes, t!.nodes);
  const groups = new Set(nodes.filter((n) => 'group' in n).map((n) => n.id));
  const ids = new Set(nodes.map((n) => n.id));
  return {
    nodes: nodes.map((n) => (n.parent && !groups.has(n.parent) ? (({ parent: _gone, ...rest }) => rest)(n) : n)),
    edges: merge(b!.edges, o!.edges, t!.edges).filter((e) => ids.has(e.from) && ids.has(e.to)),
  };
}

/** A new node's or edge's id. */
export function canvasId(prefix: 'n' | 'e'): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** How far back an undo goes. */
export const HISTORY_MAX = 100;

/** What an undo goes back to, and what a redo goes on to. */
export interface CanvasHistory { past: CanvasDoc[]; future: CanvasDoc[] }

export const emptyHistory = (): CanvasHistory => ({ past: [], future: [] });

/** The board as it was before a change, kept to go back to; a change made after an undo leaves nothing to redo. */
export function remember(history: CanvasHistory, before: CanvasDoc): CanvasHistory {
  const last = history.past.at(-1);
  if (last && canvasKey(last) === canvasKey(before)) return { past: history.past, future: [] };
  return { past: [...history.past, before].slice(-HISTORY_MAX), future: [] };
}

/** One step back from `now`: the board to show, and the history after it; null when there is none. */
export function undo(history: CanvasHistory, now: CanvasDoc): { doc: CanvasDoc; history: CanvasHistory } | null {
  const doc = history.past.at(-1);
  if (!doc) return null;
  return { doc, history: { past: history.past.slice(0, -1), future: [now, ...history.future] } };
}

/** One step forward again from `now` (after an undo); null when there is none. */
export function redo(history: CanvasHistory, now: CanvasDoc): { doc: CanvasDoc; history: CanvasHistory } | null {
  const [doc, ...rest] = history.future;
  if (!doc) return null;
  return { doc, history: { past: [...history.past, now], future: rest } };
}

/**
 * Copies of these nodes (a group's own with it) and of the edges between them, with new ids, moved by `offset`: what a
 * paste or a duplicate adds. A copy is a new node of its own, not linked to what it was copied from.
 */
export function copyOf(doc: CanvasDoc, ids: ReadonlySet<string>, offset: { x: number; y: number }): CanvasDoc {
  const taken = new Set(ids);
  for (const n of doc.nodes) if (n.parent && taken.has(n.parent)) taken.add(n.id);
  const fresh = new Map<string, string>();
  for (const id of taken) fresh.set(id, canvasId('n'));
  const nodes = doc.nodes.filter((n) => taken.has(n.id)).map((n) => {
    const inCopiedGroup = n.parent != null && taken.has(n.parent);
    /* a copy is the person's, whoever put the first one there */
    const { parent: _parent, by: _by, pictureRefs: refs, ...rest } = n;
    const copiedRefs = refs?.flatMap(({ name, from }) => fresh.has(from) ? [{ name, from: fresh.get(from)! }] : []);
    return {
      ...rest,
      id: fresh.get(n.id)!,
      ...(copiedRefs?.length ? { pictureRefs: copiedRefs } : {}),
      /* in a copied group: where it was in it; else moved by the offset, and out of a group not copied */
      ...(inCopiedGroup ? { parent: fresh.get(n.parent!)! } : { x: n.x + offset.x, y: n.y + offset.y, ...(n.parent ? { parent: n.parent } : {}) }),
    };
  });
  const edges = doc.edges.filter((e) => taken.has(e.from) && taken.has(e.to))
    .map((e) => ({ id: canvasId('e'), from: fresh.get(e.from)!, to: fresh.get(e.to)!, ...(e.order != null ? { order: e.order } : {}) }));
  return { nodes, edges };
}

/* ── what a making node is asked ── */

/** What is wired into a node, in its order: a note's words, a file's (or what a node made) path and what it is. */
export type MakeInput = { from: string; text: string } | { from: string; path: string; media: 'image' | 'video' | 'audio' };

/** What a file is, as the board knows it: a picture, a clip, a sound; anything else is not an input. */
export type MediaOf = (path: string) => 'image' | 'video' | 'audio' | null;

/** A group owns one wire. Its members follow the board's saved order, independent of position and stacking.
 * An explicit wire wins over a group reference to the same card, including its place in the order. */
export function wireSources(doc: CanvasDoc, id: string) {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const into = doc.edges.filter((e) => e.to === id).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const direct = new Set(into.map((e) => e.from));
  const sources: { edge: CanvasEdge; node: CanvasNode }[] = [];
  for (const edge of into) {
    const source = byId.get(edge.from);
    if (!source || source.id === id) continue;
    if (source.group == null) { sources.push({ edge, node: source }); continue; }
    for (const node of doc.nodes) {
      if (node.parent !== source.id || node.id === id || node.group != null || node.cut || direct.has(node.id)) continue;
      sources.push({ edge, node });
      direct.add(node.id);
    }
  }
  return sources;
}

/** Keep the references when ungrouping, without splitting wires from other groups. */
export function separateGroupEdges(doc: CanvasDoc, groups: ReadonlySet<string>): CanvasEdge[] {
  const targets = new Set(doc.edges.filter((e) => groups.has(e.from)).map((e) => e.to));
  const kept = doc.edges.filter((e) => !groups.has(e.to) && !targets.has(e.to));
  for (const to of targets) {
    if (groups.has(to)) continue;
    const members = new Map<string, CanvasNode[]>();
    for (const { edge, node } of wireSources(doc, to)) {
      if (!groups.has(edge.from)) continue;
      const list = members.get(edge.id) ?? [];
      list.push(node);
      members.set(edge.id, list);
    }
    let order = 0;
    for (const edge of doc.edges.filter((e) => e.to === to).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
      if (groups.has(edge.from)) {
        for (const node of members.get(edge.id) ?? []) kept.push({ id: canvasId('e'), from: node.id, to, order: order++ });
      } else kept.push({ ...edge, order: order++ });
    }
  }
  return kept;
}

/** What is wired into `id`, in the order its edges say (then as they were drawn). */
export function inputsOf(doc: CanvasDoc, id: string, mediaOf: MediaOf): MakeInput[] {
  const inputs: MakeInput[] = [];
  for (const { node: n } of wireSources(doc, id)) {
    if (n.make) { if (n.path) inputs.push({ from: n.id, path: n.path, media: MAKE_MEDIA[n.make] }); continue; }
    if (n.path != null) {
      const media = mediaOf(n.path);
      if (media) inputs.push({ from: n.id, path: n.path, media });
    } else if (n.text != null && n.text.trim()) inputs.push({ from: n.id, text: n.text.trim() });
  }
  return inputs;
}

const shortHash = (said: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < said.length; i++) hash = Math.imul(hash ^ said.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
};
/** What is wired into a node, in a few characters. */
const fedKey = (inputs: readonly MakeInput[]): string => shortHash(JSON.stringify(inputs.map((i) => ('text' in i ? ['t', i.text] : ['f', i.path]))));

const keyWith = (node: CanvasNode, opts: MakeOptions, inputs: readonly MakeInput[]): string => {
  const said = JSON.stringify([node.make, node.prompt ?? '', node.via ?? '', node.model ?? '', opts,
    inputs.map((i) => ('text' in i ? ['t', i.text] : ['f', i.path])), ...(node.preset ? [node.preset] : [])]);
  return `${shortHash(said)}-${fedKey(inputs)}`;
};

/**
 * What a node is asked, in a few characters: the same when nothing it is asked has changed. Two parts: all it is asked
 * (its own words and settings with what is wired in), then what is wired in alone. Of the node as it is on the board
 * (not `askedNode`), its settings as a saved board reads them, whatever order they were picked in.
 */
export function inputsKey(node: CanvasNode, inputs: readonly MakeInput[]): string {
  return keyWith(node, readMake({ opts: node.opts }).opts ?? {}, inputs);
}

/**
 * A making node as its service is asked: what is named with @ in its words (a subject, a picture or clip wired in, by
 * its name) said as the reference it is, by its place among the pictures or clips wired in; a clip from a first frame
 * in that frame's shape, and a voice-over in `voice`, unless one was picked. The node itself is left as it is.
 */
export function askedNode<N extends CanvasNode>(node: N, inputs: readonly MakeInput[], { nameOf, sizeOf, spec, voice, versionsOf }:
  { nameOf: (id: string) => string; versionsOf?: (id: string) => string[] | undefined; sizeOf: (path: string) => { w?: number; h?: number } | undefined; spec?: ModelSpec; voice?: string }): N {
  const asked = { ...node };
  if (asked.prompt?.includes('@')) {
    const labels = new Map<string, string | null>();
    const pictures = new Map<string, string>();
    const add = (label: string, text: string) => {
      if (!asked.prompt!.includes('@' + label)) return;
      labels.set(label, labels.has(label) && labels.get(label) !== text ? null : text);
    };
    for (const media of ['image', 'video'] as const) {
      const refs = inputs.filter(i => 'media' in i && i.media === media);
      refs.forEach((input, k) => {
        const name = nameOf(input.from);
        if (!name) return;
        const text = `${name} (reference ${media === 'image' ? 'picture' : 'clip'} ${k + 1})`;
        add(name, text);
        if (media !== 'image' || !('path' in input)) return;
        pictures.set(input.from, text);
        // Older boards kept only the filename. A previous version can identify
        // its card too, but never guess between two matching cards.
        if (asked.prompt!.includes(`@${name} [`)) {
          for (const path of new Set([input.path, ...(versionsOf?.(input.from) ?? [])])) {
            add(pictureName(name, path.split('/').pop()!), text);
            add(pictureName(name, path), text);
          }
        }
      });
    }
    // A detached card must not silently redirect its mention to a namesake.
    for (const ref of node.pictureRefs ?? []) labels.set(ref.name, pictures.get(ref.from) ?? null);
    const names = [...labels.keys()].sort((a, b) => b.length - a.length);
    const prompt = asked.prompt;
    let result = '', at = 0;
    for (let i = prompt.indexOf('@'); i >= 0; i = prompt.indexOf('@', at)) {
      result += prompt.slice(at, i);
      const name = names.find(n => prompt.startsWith(n, i + 1));
      at = i + 1 + (name?.length ?? 0);
      const replacement = name && !prompt.startsWith(' [', at) ? labels.get(name) : null;
      result += replacement ?? prompt.slice(i, at);
    }
    asked.prompt = result + prompt.slice(at);
  }
  if (node.make === 'video' && !node.opts?.ratio) {
    const of = (media: string) => inputs.filter((i) => 'media' in i && i.media === media);
    const way = modeOf(node.opts, spec, of('image').length, of('video').length > 0, of('audio').length > 0);
    const first = of('image')[0];
    const frame = (way === 'first' || way === 'firstLast') && first && 'path' in first ? sizeOf(first.path) : undefined;
    const shape = frame && frameRatio(frame.w, frame.h, spec);
    if (shape) asked.opts = { ...node.opts, ratio: shape };
  }
  if (node.make === 'tts' && !node.opts?.voice && voice) asked.opts = { ...node.opts, voice };
  return asked;
}

/**
 * Whether what a node last made was made from what it would not be asked now (it made nothing: it is not). `asked`: the
 * node as its service is asked (`askedNode`), which is what boards saved by earlier versions keep the key of.
 */
export function isStale(node: CanvasNode, inputs: readonly MakeInput[], asked: CanvasNode = node): boolean {
  return Boolean(node.make && node.path && node.made && node.made !== inputsKey(node, inputs) && node.made !== keyWith(asked, asked.opts ?? {}, inputs));
}

/**
 * Whether what is wired into a node changed since it last made one: what the person changed in the node itself, they
 * know; a picture changed upstream, they may not. A node made before its key had two parts: not said.
 */
export function inputsChanged(node: CanvasNode, inputs: readonly MakeInput[]): boolean {
  const fed = node.make && node.path && node.made ? node.made.split('-')[1] : undefined;
  return Boolean(fed && fed !== fedKey(inputs));
}

/**
 * What `openfilm media get` is asked for a node: the words wired in, then its own; a picture made from the pictures wired in
 * (`--ref`); a clip from them (its first and last frames, or references), or from a clip or a recording wired in when
 * its model makes it so; each within what the node's model makes (`spec`). `unused`: what is wired in that it cannot
 * use.
 */
export function makeRequest(node: CanvasNode & { make: MakeKind }, inputs: readonly MakeInput[], name: string, spec?: ModelSpec):
  { verb: MakeKind; args: Record<string, string | string[]>; unused: number } {
  /* a preset's words first, then the words wired in, then the node's own */
  const look = node.opts ?? {};
  const chosen = [STYLES.find((x) => x.id === look.style)?.words, EFFECTS.find((x) => x.id === look.effect)?.words, look.camera ? cameraWords(cameraOf(look.camera)) : ''].filter(Boolean).join(', ');
  const words = [presetOf(node.preset)?.prompt ?? '', chosen, ...inputs.flatMap((i) => ('text' in i ? [i.text] : [])), (node.prompt ?? '').trim()].filter(Boolean).join('\n\n');
  const pictures = inputs.flatMap((i) => ('media' in i && i.media === 'image' ? [i.path] : []));
  const clips = inputs.flatMap((i) => ('media' in i && i.media === 'video' ? [i.path] : []));
  const sounds = inputs.flatMap((i) => ('media' in i && i.media === 'audio' ? [i.path] : []));
  /* as `openfilm media get` is given them: words, as on its command line */
  const opts = node.opts ?? {};
  /* a voice-over: its words spoken in its voice; nothing wired in but words is used */
  if (node.make === 'tts') return { verb: 'tts', args: { out: name, text: words, ...(spec?.workflowAudio ? {} : { voice: opts.voice ?? '' }) }, unused: pictures.length + clips.length + sounds.length };
  const args: Record<string, string | string[]> = { out: name, prompt: words };
  const videoMode = node.make === 'video' ? modeOf(opts, spec, pictures.length, clips.length > 0, sounds.length > 0) : undefined;
  const seconds = lengthOf(node.make, opts.sec, spec, videoMode);
  let used = 0;
  if (node.make === 'image') {
    args.ratio = ratioOf(opts.ratio, spec);
    if (opts.quality && spec?.qualities?.includes(opts.quality)) args.quality = opts.quality;
    if (opts.size && spec?.sizes?.includes(opts.size)) args.size = opts.size;
    if (opts.transparent && spec?.transparent) args.transparent = 'true';
    /* a GIF (its frames, each so long) or an SVG, as the model makes them */
    if (opts.format && spec?.formats?.includes(opts.format)) {
      args.format = opts.format;
      if (opts.format === 'gif') { args.frames = String(opts.gifFrames ?? GIF_FRAMES); args['frame-ms'] = String(opts.frameMs ?? GIF_FRAME_MS); }
    }
    const refs = pictures.slice(0, spec?.refs ?? pictures.length);
    if (refs.length) { args.ref = refs; used = refs.length; }
    /* the first picture wired in redrawn where the mask leaves it clear, or where the changes are drawn on it */
    if (refs.length && opts.mask && spec?.mask && args.format !== 'gif' && args.format !== 'svg') args.mask = opts.mask;
    else if (refs.length && opts.markup && spec?.markup && args.format !== 'svg') args.markup = opts.markup;
  }
  if (node.make === 'video') {
    const fromClip = spec?.needs === 'clip';
    if (fromClip && clips[0]) { args.video = clips[0]; used += 1; }
    else if (spec?.needs === 'audio' && sounds[0]) { args.audio = sounds[0]; used += 1; }
    /* a clip made from a clip or a recording is as long as it */
    if (seconds !== null && !used) args.duration = String(seconds);
    if (opts.ratio && !spec?.needs) args['aspect-ratio'] = ratioOf(opts.ratio, spec);
    if (opts.size && spec?.sizes?.includes(opts.size)) args.resolution = opts.size;
    if (spec?.needs) {
      /* a person speaking a recording: from a picture of them */
      if (spec.needs === 'audio' && pictures[0]) { args['first-frame'] = pictures[0]; used += 1; }
      else if (spec.refs && pictures.length) { const refs = pictures.slice(0, spec.refs); args['input-reference'] = refs; used += refs.length; }
    } else {
      const mode = videoMode;
      const videos = mode === 'omni' ? clips.slice(0, Number(spec?.clip ?? 0)) : [];
      const audio = mode === 'omni' ? sounds.slice(0, Number(spec?.voice ?? 0)) : [];
      const refs = pictures.slice(0, spec?.refs ?? pictures.length);
      if ((mode === 'first' || mode === 'firstLast') && pictures[0]) {
        args['first-frame'] = pictures[0];
        used += 1;
        if (mode === 'firstLast' && pictures[1]) { args['last-frame'] = pictures[1]; used += 1; }
      } else if ((mode === 'refs' || mode === 'omni') && refs.length) { args['input-reference'] = refs; used += refs.length; }
      if (videos.length) { args.video = videos.length === 1 ? videos[0]! : videos; used += videos.length; }
      if (audio.length) { args.voice = audio.length === 1 ? audio[0]! : audio; used += audio.length; }
    }
  } else if (seconds !== null) args.sec = String(seconds);
  return { verb: node.make, args, unused: pictures.length + clips.length + sounds.length - used };
}

/** when the last name was given: the next is later, so nodes made in the same moment never share a file */
let lastNamed = 0;

/** A name for what a node makes next: from its words (or its preset's name), and when, so no two are the same. */
export function makeName(node: CanvasNode & { make: MakeKind }, now = Date.now()): string {
  const words = (node.prompt ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 4);
  const preset = (node.preset ?? '').replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase();
  lastNamed = Math.max(now, lastNamed + 1);
  return `${words.length ? words.join('-') : preset || node.make}-${lastNamed.toString(36)}`;
}

/** The edge's place among what goes into its node: after every other one there. */
export function nextOrder(doc: CanvasDoc, to: string): number {
  return doc.edges.filter((e) => e.to === to).reduce((max, e) => Math.max(max, (e.order ?? -1) + 1), 0);
}

/** The edges into `to` numbered again from 0 in their order, `first` (when given) at the front. */
export function reorder(doc: CanvasDoc, to: string, first?: string): CanvasEdge[] {
  const into = doc.edges.map((e, i) => ({ e, i })).filter(({ e }) => e.to === to)
    .sort((a, b) => Number(b.e.id === first) - Number(a.e.id === first) || (a.e.order ?? Infinity) - (b.e.order ?? Infinity) || a.i - b.i);
  const place = new Map(into.map(({ e }, i) => [e.id, i]));
  return doc.edges.map((e) => (place.has(e.id) ? { ...e, order: place.get(e.id)! } : e));
}

/** A node with what it just made: its newest version, shown, and what it was asked for it. */
export function withVersion<N extends Pick<CanvasNode, 'versions' | 'path' | 'made'>>(node: N, made: { path: string; made: string }): N {
  return { ...node, versions: [...(node.versions ?? []).filter((v) => v !== made.path), made.path], path: made.path, made: made.made };
}
