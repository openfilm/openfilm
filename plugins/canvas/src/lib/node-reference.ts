/**
 * A node of a board as a reference for the app's chat (openfilm/studio `Reference`, plugins/README.md References), as
 * the canvas makes it, the same way any plugin makes its own: its link (the board's file and the node's id), its pill,
 * its card in the person's language (the canvas's own words, i18n/), and what the agent is told of it. Pure, so
 * `node --test` runs it (node-reference.test.ts).
 */
import { links, lookup, references, type Reference, type ReferenceImage } from 'openfilm/studio';

/**
 * A node of the board: its id there, what it is (`nodeKind`: note, file, group, cut, or what it makes: image, video,
 * sfx, music), its words (a note's `text`, a making node's `prompt`), its file (`path`: a file, or the version a making
 * node shows) and how many versions it made; a making node's `maker`: the service, model and options it makes with
 * (what the person set on it).
 */
export interface NodeRef {
  kind: 'node';
  id: string;
  nodeKind: string;
  label: string;
  text?: string;
  prompt?: string;
  path?: string;
  versions?: number;
  maker?: { via: string; model?: string; opts?: Record<string, string | number | boolean> };
  image?: ReferenceImage;
}

/** The canvas's plugin, whose things these are. */
export const NODE_OWNER = 'canvas';

const words = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);
const clipped = (text: string, max: number) => {
  const all = text.replace(/\s+/g, ' ').trim();
  return all.length > max ? `${all.slice(0, max - 1).trimEnd()}…` : all;
};
const quote = (text: string, max: number) => JSON.stringify(words(text, max));

/** What the agent is told of it, after its link. Not in the film: the canvas beside it, changed with `openfilm canvas apply`. */
export function nodeFactsOf(ref: NodeRef): string {
  return [
    `canvas node \`${ref.id}\` (${ref.nodeKind}${ref.nodeKind === 'note' || ref.nodeKind === 'file' || ref.nodeKind === 'group' ? '' : ' maker'})`,
    ref.text ? `text ${quote(ref.text, 300)}` : null,
    ref.prompt ? `prompt ${quote(ref.prompt, 300)}` : null,
    ref.nodeKind === 'group' ? `name ${quote(ref.label, 80)}` : null,
    ref.path ? `${ref.nodeKind === 'file' ? 'file' : 'shows'} ${ref.path}` : null,
    ref.versions ? `${ref.versions} version${ref.versions === 1 ? '' : 's'}` : null,
    /* what it makes with: an agent making it anew makes it the same way unless asked otherwise */
    ref.maker ? `makes with --via ${ref.maker.via}${ref.maker.model ? ` --model ${ref.maker.model}` : ''}${ref.maker.opts && Object.keys(ref.maker.opts).length ? ` (opts ${Object.entries(ref.maker.opts).map(([k, v]) => `${k} ${String(v)}`).join(', ')})` : ''}` : null,
  ].filter(Boolean).join(' · ');
}

/** A node of the board kept in `file` (the board's file in the project) as a reference for the app's chat. */
export function nodeReference(ref: NodeRef, file: string): Reference {
  const t = (path: string) => lookup(`plugin.canvas.references.${path}`);
  const rows: Array<[string, string]> = [];
  const row = (key: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined && value !== '') rows.push([t(key), String(value)]);
  };
  row('node', `${ref.id} · ${ref.nodeKind}`);
  row('words', ref.text ? `“${words(ref.text, 120)}”` : ref.prompt ? `“${words(ref.prompt, 120)}”` : null);
  row('path', ref.path);
  row('versions', ref.versions);
  row('model', ref.maker ? [ref.maker.via, ref.maker.model].filter(Boolean).join(' · ') : null);
  const link = `${file}#${encodeURIComponent(ref.id)}`;
  const { image, ...data } = ref;
  return {
    id: references.id(link),
    ...(links.parse(link) ? { link } : {}),
    owner: NODE_OWNER,
    kind: 'node',
    /* a node of the canvas: its words, or its file's name */
    label: clipped(ref.label, 40),
    icon: 'frame',
    ...(image ? { image } : {}),
    card: { title: t('title.node'), rows },
    facts: nodeFactsOf(ref),
    data: data as unknown as Record<string, unknown>,
  };
}
