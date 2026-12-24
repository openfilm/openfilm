/**
 * Parts of clips put on a film's timeline, after all that is seen in it.
 *
 * The film that is open in this window takes them by its own editor, where ⌘Z takes them off again as it does any edit.
 * Any other is written where it lies, by the action the editor gives for it (`cut.add`), and need not be opened.
 */
import { partNow } from '@/studio/parts';
import { actions } from './actions';
import type { Stretch } from './clip-stretch';
import type { WorkspaceResource } from './workspace-resources';

/** A file of the film's, and the part of it that is meant. */
export interface Piece { file: WorkspaceResource; part: Stretch }
/** How the film open here takes one (shell/frame `placePart`). */
export type PlacePart = (file: WorkspaceResource, range: { inMs: number; outMs: number }) => Promise<(() => Promise<void>) | null>;

/** A file with its part as film.html writes it: `assets/clip.mp4#t=3,6.5`. */
export const pieceOf = ({ file, part }: Piece): string => `${file.path}#t=${Number(part.from.toFixed(3))},${Number(part.to.toFixed(3))}`;

/** One after the other. → how many of them are on it, and the way back from that. */
export async function ontoTimeline(project: string, pieces: readonly Piece[], open?: PlacePart | undefined): Promise<{ placed: number; back: () => Promise<void> }> {
  if (open) {
    const ways: (() => Promise<void>)[] = [];
    for (const { file, part } of pieces) {
      const way = await open(file, { inMs: part.from * 1000, outMs: part.to * 1000 }).catch(() => null);
      if (way) ways.push(way);
    }
    return { placed: ways.length, back: async () => { for (const way of ways.slice().reverse()) await way(); } };
  }
  const answer = await actions.run(project, 'cut.add', { files: pieces.map(pieceOf), end: true }).catch(() => null);
  const clips = answer?.ok ? ((answer.data as { added?: { id: string }[] } | undefined)?.added ?? []).map((one) => one.id) : [];
  return {
    placed: clips.length,
    back: async () => {
      if (!clips.length) return;
      const takeOff = partNow('film.takeOff');
      if (!takeOff) throw new Error('what changes a film is not loaded');
      await takeOff(project, clips);
    },
  };
}
