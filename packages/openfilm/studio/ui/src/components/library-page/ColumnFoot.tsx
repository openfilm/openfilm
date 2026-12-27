/**
 * What stands at the foot of the column on every kind's page, always in sight and always the same two: what adds to the
 * kind in front of one, with its menu over it, and the Community under that, where more of the kind is had from (for
 * one's files, the websites one goes to for pictures).
 */
import * as React from 'react';
import { Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { useLibrarySpot } from '@/lib/library-kinds';
import { ContextMenu } from '../ContextMenu';
import { useAdds } from './adds';
import { ColumnMark } from './asset-marks';
import { Row } from './Column';
import css from './column.module.css';

/** The Community's row, and one's own at the top, by the places the arrows go to. */
export const COMMUNITY = 'community';
export const MINE = 'mine';

export function ColumnFoot({ at = COMMUNITY, lit, title, onGo }: { /** the place of the Community's row */ at?: string; lit: string | null; title?: string | undefined; onGo: () => void }) {
  const t = useT();
  const words = useColumnText();
  const { items, dialog } = useAdds(useLibrarySpot());
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  return <>
    <button ref={trigger} type="button" className={css.row} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-asked={menu ? '' : undefined} data-library-add=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.left, /* always over it, as at a window's foot */ y: window.innerHeight, top: box.top - 4 }); }}>
      <span className={css.mark}><Plus size={16} strokeWidth={1.7} aria-hidden /></span><span className={css.name}>{t('libraryPage.add')}</span>
    </button>
    <Row at={at} name={words('community')} title={title} mark={<ColumnMark name="sites" />} lit={lit === at} stop={lit === at} asked={false} onGo={onGo} />
    {menu ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} trigger={trigger} items={items} onClose={() => setMenu(null)} /> : null}
    {dialog}
  </>;
}
