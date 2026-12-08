// @ts-check
/**
 * The media library's action (its plugin.json `actions`, src/actions.mjs in openfilm): `get`, which an agent calls as a
 * tool and a person or a script runs as `openfilm media get`: media for the project, the person's own and OpenFilm's free
 * library first, else made by a service the person connected (which says what it costs, and makes it once told yes).
 */
import { getMedia, keptNote } from 'openfilm/plugin-command';

/**
 * @param {Record<string, unknown>} input its `what` (the kind of media: music, image, voice…), and its options as the
 *   kind takes them (`prompt`, `seconds`…; `via` and `model` for one run; `yes` once the person agreed to what it costs)
 * @param {{ say: (line: string) => void, cwd: string }} context
 */
export async function get(input, { say, cwd }) {
  const { what, ...options } = input;
  const words = [...(typeof what === 'string' && what ? [what] : []),
    ...Object.entries(options).flatMap(([name, value]) => [value].flat().flatMap((one) => (one === true ? [`--${name}`] : one === false || one == null ? [] : [`--${name}`, String(one)])))];
  const got = await getMedia(words, say);
  /* what the person changed in Studio meanwhile, said once as the last line, which an output cut to its end still has
     (the desktop app's own agent has it in the result of its step instead: keptNote gives none here) */
  const note = await keptNote(cwd).catch(() => null);
  if (note) await note.said();
  return { ok: got.code === 0, lines: [...got.lines, ...(note ? [note.line] : [])], ...(got.code === 2 ? { usage: true } : {}) };
}
