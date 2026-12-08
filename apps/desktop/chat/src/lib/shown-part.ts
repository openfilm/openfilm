/**
 * Which part of the project Studio shows, told to a conversation's agent when it changes. A timeline of the film, or a
 * compound clip's film, is a project in a folder of this one (`timelines/Vertical/`); the chat stays the project's, and
 * what the person says while that is shown is about it. Kept with the conversation (`studioShown`: the folder its agent
 * was last told of, '' the project's own); told with the next message when what is shown is another. Reads nothing, so
 * `node --test` can use it.
 *
 * A conversation works on its own parts, whatever the person looks at (lib/part-tabs `held`; River, 2026-12-04: the
 * person may browse other timelines while it changes one): a message is for those, told with what Studio shows when the two
 * differ (partsNote), so "this one" still means what the person looks at.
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

/** A folder as said to the agent ('' the project's own). */
const said = (folder: string) => (folder ? `\`${folder}\`` : "the project's own folder");

/**
 * The note for the next message: the parts it is for (their folders; none: the one shown) and the one Studio shows,
 * told when either is another than at the last message; and what to keep with the conversation.
 */
export function partsNote(told: { shown?: string; meant?: readonly string[] }, meant: readonly string[], shown: string): { note: string; keep: { shown: string; meant?: string[] } } {
  const mine = [...new Set(meant)];
  const same = !mine.length || (mine.length === 1 && mine[0] === shown);
  const before = told.meant?.length ? told.meant : [told.shown ?? ''];
  /* what is shown is what it is for: as ever, unless it was for another before */
  if (same) {
    const plain = shownPartNote(told.shown, shown);
    if (plain.note || (before.length === 1 && before[0] === shown)) return { note: plain.note, keep: { shown } };
    return {
      note: `\n\n<studio_note>This message is about ${said(shown)}, the part Studio shows, no longer ${before.map(said).join(' and ')}.</studio_note>`,
      keep: { shown },
    };
  }
  if (told.shown === shown && before.length === mine.length && before.every((folder) => mine.includes(folder))) return { note: '', keep: { shown, meant: mine } };
  const inner = mine.find(Boolean);
  const up = inner ? '../'.repeat(inner.split('/').filter(Boolean).length) : '';
  const parts = `${mine.map(said).join(' and ')}${inner ? ` (a part of the project in a folder of its own, its files named from there: the project's \`assets/a.mp4\` is \`${up}assets/a.mp4\` in it)` : ''}`;
  /* the part first and firmly: with "this may mean the one shown", a quick model changed the one looked at (a real
     Codex turn, 2026-12-04); what is shown counts only when the message says so */
  const links = shown ? ` The links Studio gives into it start \`${shown}\`.` : '';
  return {
    note: `\n\n<studio_note>This message is for ${parts}, the part this conversation works on: make its changes there. Studio shows ${said(shown)}, which the person is looking at; change that one instead only if this message asks for it, such as "the one I'm looking at".${links}</studio_note>`,
    keep: { shown, meant: mine },
  };
}
