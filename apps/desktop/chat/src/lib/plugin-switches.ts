/**
 * What the person turned on and off in OpenFilm since a conversation's last message, told to its agent with the next.
 * A plugin or skill switched closes the agents' sessions (apps/desktop src/local-agents-ipc.mjs refreshSkills), and the
 * next message takes each up again with what is on then; this says what changed, so the agent uses what it was given
 * and leaves what it no longer has. Kept with the conversation: the names of OpenFilm's skills its agent had at its last
 * message (`openfilmSkills`). Reads nothing, so `node --test` can use it.
 */

/** One of OpenFilm's skills an agent is given now: its name and how people see it (its title, by language). */
export interface GivenSkill { name: string; shown?: { title?: Record<string, string> } }

/**
 * The note for the next message (empty when nothing changed, or at the conversation's first, when the agent's own list
 * says what it has), and what to keep with the conversation now.
 */
export function switchesNote(before: readonly string[] | undefined, now: readonly GivenSkill[]): { note: string; keep: string[] } {
  const keep = [...new Set(now.map((s) => s.name))].sort();
  if (!before) return { note: '', keep };
  const on = keep.filter((name) => !before.includes(name));
  const off = [...before].filter((name) => !keep.includes(name)).sort();
  if (!on.length && !off.length) return { note: '', keep };
  const named = (name: string) => {
    const title = now.find((s) => s.name === name)?.shown?.title?.en;
    return title && title.toLowerCase() !== name ? `${title} (skill \`${name}\`)` : `\`${name}\``;
  };
  const said = [
    on.length ? `turned on ${on.map(named).join(', ')}: ${on.length > 1 ? 'their skills are' : 'its skill is'} yours now, read ${on.length > 1 ? 'them' : 'it'} before you use what ${on.length > 1 ? 'they teach' : 'it teaches'}` : '',
    off.length ? `turned off ${off.map((name) => `\`${name}\``).join(', ')}: what ${off.length > 1 ? 'those skills' : 'that skill'} taught is not yours to use any more` : '',
  ].filter(Boolean).join('; and ');
  return { note: `\n\n<studio_note>Since your last message the person ${said}.</studio_note>`, keep };
}
