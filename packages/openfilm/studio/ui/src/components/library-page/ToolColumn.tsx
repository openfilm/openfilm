import * as React from 'react';
import {
  BookOpen, CircleCheck, CircleMinus, Ellipsis, FileText, GraduationCap, Layers,
  Megaphone, MessageCircle, PenTool, Search, Send, SlidersHorizontal, UserRound,
  Users, Video, type LucideIcon,
} from 'lucide-react';
import { useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import type { ToolKind } from '@/lib/library-kinds';
import { clearPicked } from '@/lib/library-picked';
import { Column, ColumnPart, Row } from './Column';
import { ColumnFoot, COMMUNITY } from './ColumnFoot';
import { queryCell } from './desk';
import type { Chip } from './Frame';
import { KindMark } from './kind-mark';

const marks: Record<string, LucideIcon> = {
  own: UserRound, mine: UserRound, on: CircleCheck, off: CircleMinus, builtIn: Layers,
  find: Search, read: FileText, make: PenTool, send: Send,
  story: BookOpen, teach: GraduationCap, video: Video,
  chat: MessageCircle, character: Users, ad: Megaphone, other: Ellipsis,
};

function GenderMark({ female }: { female: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {female ? <><circle cx="12" cy="8.5" r="6.1" /><path d="M12 14.6V22M8.5 18.5h7" /></>
      : <><circle cx="9.5" cy="14.5" r="6.3" /><path d="M14 10l7-7m-6 0h6v6" /></>}
  </svg>;
}

/** Use the page's own filters in both the full column and the narrow toolbar. */
export function ToolColumn({ kind, chips, chip, onChip }: {
  kind: ToolKind; chips: readonly Chip[]; chip: string; onChip: (id: string) => void;
}) {
  const t = useT();
  const words = useColumnText();
  const box = React.useRef<HTMLDivElement>(null);
  const go = (id: string) => {
    if (kind !== 'voice' || !id) queryCell.set('');
    clearPicked();
    onChip(id);
  };
  const row = ({ id, label, count }: Chip) => {
    const Icon = marks[id];
    return <Row key={id} at={id} name={label} count={count} lit={chip === id} stop={chip === id} asked={false} onGo={() => go(id)}
      mark={id === 'f' || id === 'm' ? <GenderMark female={id === 'f'} /> : Icon ? <Icon size={16} strokeWidth={1.7} aria-hidden /> : <KindMark kind={kind} size={16} />} />;
  };
  const source = kind === 'skill' || kind === 'plugin';
  const primary = (item: Chip) => ['', 'mine', 'on', 'off'].includes(item.id);
  const gender = (item: Chip) => kind === 'voice' && (item.id === 'f' || item.id === 'm');
  const other = chips.filter(item => item.id !== COMMUNITY && !primary(item) && !gender(item));
  return (
    <Column of={kind} box={box} label={t(`libraryKinds.${kind}`)} go={go} foot={kind === 'voice' ? null : <ColumnFoot lit={chip} onGo={() => go(COMMUNITY)} onImported={go} />}>
      <div data-tool-heading="" aria-hidden="true"><SlidersHorizontal size={15} strokeWidth={1.7} />{t('libraryPage.filter')}</div>
      {chips.filter(primary).map(row)}
      {chips.some(gender) && <ColumnPart id="voice-gender" name={words('by_gender')}>{chips.filter(gender).map(row)}</ColumnPart>}
      {other.length > 0 && <ColumnPart id={`by:${kind}`} name={words(source ? 'by_source' : 'by_sound')}>{other.map(row)}</ColumnPart>}
    </Column>
  );
}
