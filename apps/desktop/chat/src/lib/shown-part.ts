/**
 * Which part of the project Studio shows, told to a conversation's agent when it changes. A timeline of the film, or a
 * compound clip's film, is a project in a folder of this one (`timelines/Vertical/`); the chat stays the project's, and
 * what the person says while that is shown is about it. Kept with the conversation (`studioShown`: the folder its agent
 * was last told of, '' the project's own); told with the next message when what is shown is another. Reads nothing, so
 * `node --test` can use it.
 */

/** The note for the next message (empty when the agent knows what is shown), and what to keep with the conversation now. */
export function shownPartNote(told: string | undefined, shown: string): { note: string; keep: string } {
  const before = told ?? '';
  if (before === shown) return { note: '', keep: shown };
  const up = '../'.repeat(shown.split('/').filter(Boolean).length);
  const said = shown
    ? `Studio now shows \`${shown}\` of this project, not its own folder: a part of the project in a folder of its own, its files named from there (the project's \`assets/a.mp4\` is \`${up}assets/a.mp4\` in it). What the person says is about what is shown there unless they say otherwise; the links Studio gives into it start \`${shown}\`.`
    : `Studio now shows the project's own folder again, no longer \`${before}\`.`;
  return { note: `\n\n<studio_note>${said}</studio_note>`, keep: shown };
}
