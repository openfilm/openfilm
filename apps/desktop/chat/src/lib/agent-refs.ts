/**
 * What an agent points at in its reply: a Markdown link to the project (lib/links in Studio), the same links the
 * person's references reach it as (`film.html#s3`, `film.html#t=12.5`, `.openfilm/canvas.json#n7`, `assets/music.mp3`).
 * The chat draws one as a pill named by the agent's words, with the mark, colour, card and picture the workbench that
 * shows its file gives it (Studio `describe`); until Studio has said, and for a link no workbench describes, a plain
 * pill of the link (its file, its moment or stretch, its part of the picture). It lights the thing in Studio under the
 * pointer and opens it when pressed.
 *
 * Pure: no React, no bridge, so `node --test` runs it (src/agent-refs.test.mjs).
 */
import type { PromptReference as StoredPromptReference } from '@openfilm/shared';
import type { Reference } from '../app-bridge';
import { plainReference } from 'openfilm/studio-ui/lib/references.ts';
import { refPill } from '../studio-refs.ts';

/** The reference a link to the project stands for until Studio says more of it; null for a link out of the project. */
export function refOfLink(href: string): Reference | null {
  return plainReference(href);
}

/** The pill for a reference an agent wrote: named by its words for it, else as the reference is. */
export function agentRefPill(reference: Reference, words?: string): StoredPromptReference {
  const pill = refPill(undefined, reference);
  return { ...pill, id: `agent:${pill.id}`, ...(words?.trim() ? { label: words.trim().slice(0, 200) } : {}) };
}
