/** A skill about to be used: Chat's home (components/chat-home) comes up with it picked, and with what is picked here in hand. */
import { lookup } from '@/i18n';
import { handToChat } from '@/lib/chat-hand';
import { clearPicked } from '@/lib/library-picked';
import type { LibrarySkill } from '@/lib/library-skills';
import { sideHistory } from '@/lib/side-history';
import { held } from './begin';
import type { Desk } from './desk';
import { hush } from './listen';
import { tellAgent } from './tell-agent';
import type { Thing, ThingOf } from './things';

/** Use it, with the files among these in hand, or a `link`. */
export async function openSkill(skill: LibrarySkill, things: readonly Thing[], link = ''): Promise<void> {
  hush();
  const files = await held(things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file'));
  clearPicked();
  handToChat({ files, words: link, uses: { id: `scene:${skill.scene.id}`, look: skill.look } });
  sideHistory.open({ page: 'home' });
}
/** Have the agent learn something one does often: said for the person, who finishes and sends it. */
export const teach = (desk: Pick<Desk, 'projectId'>): void => tellAgent(desk, lookup('libraryPage.sayTeach'), true);
