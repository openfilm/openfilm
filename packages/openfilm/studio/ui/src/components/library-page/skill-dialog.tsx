/**
 * A skill about to be used: the window the home (components/chat-home) opens on the same card, over the Library, with what is picked here
 * in it already. What it makes plays at its left; at its right is the little there is to give it, and one button.
 */
import * as React from 'react';
import { lookup } from '@/i18n';
import type { HeldFile } from '@/lib/held-files';
import { clearPicked } from '@/lib/library-picked';
import type { LibrarySkill } from '@/lib/library-skills';
import { SceneDialog } from '../chat-home/SceneDialog';
import { held } from './begin';
import { cell } from './cell';
import { useDesk, type Desk } from './desk';
import { hush } from './listen';
import { tellAgent } from './tell-agent';
import type { Thing, ThingOf } from './things';

const skillCell = cell<{ skill: LibrarySkill; held: readonly HeldFile[]; link: string } | null>(null);

/** Open it, with the files among these in hand, or a `link`. */
export async function openSkill(skill: LibrarySkill, things: readonly Thing[], link = ''): Promise<void> {
  hush();
  skillCell.set({ skill, link, held: await held(things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file')) });
}
/** Have the agent learn something one does often: said for the person, who finishes and sends it. */
export const teach = (desk: Pick<Desk, 'projectId'>): void => tellAgent(desk, lookup('libraryPage.sayTeach'), true);

export function SkillDialog() {
  const open = skillCell.use();
  const desk = useDesk();
  const from = React.useRef<HTMLElement | null>(null);
  if (!open) return null;
  const { skill } = open;
  const beside = (by: 1 | -1) => {
    const among = desk.order.current.flatMap((thing) => (thing.kind === 'skill' ? [thing.skill] : []));
    const at = among.indexOf(skill);
    const next = at < 0 ? undefined : among[at + by];
    return next ? () => skillCell.set({ ...open, skill: next }) : undefined;
  };
  return <SceneDialog card={{ scene: skill.scene, look: skill.look, ...(open.link ? { pasted: open.link } : {}) }} held={open.held} from={from} onClose={() => skillCell.set(null)} onPrevious={beside(-1)} onNext={beside(1)}
    onBegun={() => { skillCell.set(null); clearPicked(); }} />;
}
