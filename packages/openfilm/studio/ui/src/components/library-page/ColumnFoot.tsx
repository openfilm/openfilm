/**
 * Subjects and materials keep their Add menu above the Community. Files have their own toolbar and two links instead.
 */
import * as React from 'react';
import { Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { COMMUNITY_ICON } from '../feature-kinds';
import { COMMUNITY, useLibrarySpot } from '@/lib/library-kinds';
import { ContextMenu } from '../ContextMenu';
import { useAdds } from './adds';
import type { ImportFilter } from './ImportTools';
import { Row } from './Column';
import css from './column.module.css';

/** The Community's row, and one's own at the top, by the places the arrows go to. */
export { COMMUNITY };
export const MINE = 'mine';

export function CommunityMark({ size = 16 }: { size?: number }) {
  return <COMMUNITY_ICON size={size} strokeWidth={1.8} aria-hidden />;
}

export function ColumnFoot({ lit, onGo, onImported }: {
  lit: string | null;
  onGo?: (() => void) | undefined;
  onImported?: (filter: ImportFilter) => void;
}) {
  const t = useT();
  const words = useColumnText();
  const { items, dialog } = useAdds(useLibrarySpot(), onImported);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  return <>
    {items.length > 0 && <button ref={trigger} type="button" className={css.row} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-asked={menu ? '' : undefined} data-library-add=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.left, /* always over it, as at a window's foot */ y: window.innerHeight, top: box.top - 4 }); }}>
      <span className={css.mark}><Plus size={16} strokeWidth={1.7} aria-hidden /></span><span className={css.name}>{t('libraryPage.add')}</span>
    </button>}
    {onGo && <Row at={COMMUNITY} name={words('community')} mark={<CommunityMark />} lit={lit === COMMUNITY} stop={lit === COMMUNITY} asked={false} onGo={onGo} />}
    {menu ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} trigger={trigger} items={items} onClose={() => setMenu(null)} /> : null}
    {dialog}
  </>;
}
