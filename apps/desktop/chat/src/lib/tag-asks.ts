/**
 * What the composer asks when all that is in it is a tag: someone of one's films, a filter, a service one connected, a
 * part of the picture circled. A tag says what, never what is wanted of it, and an empty line after it does not say that this is still missing.
 *
 * Pure, so `node --test` runs it (../../../src/tag-asks.test.mjs).
 */
import type { Reference } from 'openfilm/studio-ui/lib/references.ts';

/** Kinds of the Library with a question of their own; anything else ready-made is asked where it goes and what like. */
const OWN: ReadonlySet<string> = new Set(['role', 'brand', 'connector', 'watched']);
/** What of the film's picture one points at, to have it changed. */
const SEEN: ReadonlySet<string> = new Set(['region', 'layer', 'subtitle']);

/** The question's key under `project`. `words`: what is written beside the tags; `last`: what the last of them points at
 * (none: a skill's, a file's). Null: something is said already, or there is nothing to ask about. */
export function askOf(words: string, tags: number, last: Pick<Reference, 'owner' | 'kind'> | undefined): string | null {
  if (!tags || words.trim()) return null;
  if (last?.kind === 'voice') return 'askVoice';
  if (last?.owner === 'library') return OWN.has(last.kind) ? `ask${last.kind[0]!.toUpperCase()}${last.kind.slice(1)}` : 'askReady';
  return !last ? null : SEEN.has(last.kind) ? 'askChange' : 'askOther';
}
