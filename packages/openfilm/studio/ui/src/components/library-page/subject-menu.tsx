/** The menus of subjects and brands where they are more than any thing's: of ready-made ones, and one's own given to the Community. */
import { Minus, PanelsTopLeft, Plus, Undo2, Upload } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { Work } from '@/lib/community-share';
import { subjectType } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { useDesk } from './desk';
import { canGiveSubject, publishSubject, type Given } from './new-role';
import { wordsIn } from './subject-acts';
import { addReady } from './subject-ready';
import { useTake } from './Take';
import type { Thing } from './things';

const isGiven = (thing: Thing): thing is Given => thing.kind === 'role' || thing.kind === 'brand';
export const isReadyMade = (thing: Thing): boolean => (thing.kind === 'role' && Boolean(thing.role.ready)) || (thing.kind === 'brand' && Boolean(thing.brand.ready));

/** Ready-made ones: opened, and put among one's own; several of them at once. */
export function ReadyMenu({ things, onClose, ...at }: { things: readonly Thing[]; x: number; y: number; align?: 'end'; flipTo?: number; onClose: () => void }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const one = things.length === 1 ? things[0]! : null;
  const take = useTake(one);
  const all = async () => {
    const n = await addReady(things.filter(isGiven).map((thing) => (thing.kind === 'role' ? thing.role : thing.brand)));
    if (n) say(wordsIn(lang)('addedMany', { n })); else sayError(t('libraryPage.failed'));
  };
  return <ContextMenu {...at} onClose={onClose} items={one && take ? [
    ...(desk.order.current.length ? [{ id: 'open', icon: <PanelsTopLeft size={14} />, label: t('libraryPage.openIt'), onSelect: () => desk.open(one) }] : []),
    { id: 'take', icon: take.own ? <Minus size={14} /> : <Plus size={14} />, label: t(take.own ? 'homeTools.unkeepIt' : 'homeTools.keepIt'), disabled: take.busy, onSelect: () => void take.turn() },
  ] : [{ id: 'take', icon: <Plus size={14} />, label: t('homeTools.keepIt'), onSelect: () => void all() }]} />;
}

/** 发布到社区, or taken back while it waits for its review. */
export function giveEntries(thing: Thing | null, standing: { work: Work } | null, t: (key: string) => string, takeBack: (work: string) => void): ContextMenuEntry[] {
  if (!thing || !isGiven(thing) || !canGiveSubject(thing)) return [];
  const { state, pending, latest } = standing?.work ?? {};
  if (latest && (state === 'reviewing' || pending === 'reviewing')) return [{ id: 'take-back', icon: <Undo2 size={14} />, label: t('homeTools.takeBack'), onSelect: () => takeBack(latest) }];
  return [{ id: 'publish', icon: <Upload size={14} />, label: t(state === 'listed' ? 'homeTools.publishNext' : 'homeTools.toCommunity'), onSelect: () => publishSubject(thing.kind === 'brand' ? 'brand' : subjectType(thing.role), thing) }];
}
