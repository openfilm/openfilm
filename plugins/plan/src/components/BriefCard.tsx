/**
 * The brief card: the plan's ground rules, sitting alone at the top of column 0. In the plan type's
 * colour, a book where a task's status icon would be, the word "settled" and the read-before-work badge in the
 * type's own colour — it is not a task: no wires, no progress, not folded, not draggable, and clicking it opens the
 * brief in the detail panel.
 */
import { type CSSProperties } from 'react';
import { type NodeProps } from '@xyflow/react';
import { BookOpen } from 'lucide-react';
import { catStyle } from '../lib/palette';
import { usePlanStore, useWords } from '../lib/store';
import type { BriefNode } from './plan-nodes';

export function BriefCard({ data }: NodeProps<BriefNode>) {
  const t = useWords();
  const store = usePlanStore();
  const selected = usePlanStore((s) => s.selection === data.id);
  const dim = usePlanStore((s) => {
    const focus = s.hover ?? s.selection;
    return focus != null && focus !== data.id;
  });
  return (
    <div
      className={`plan-card is-brief${selected ? ' is-selected' : ''}${dim ? ' dim' : ''}`}
      style={catStyle('plan') as CSSProperties}
      onClick={(event) => {
        event.stopPropagation();
        store.open('detail', { id: data.id });
      }}
    >
      <div className="plan-card-row1">
        <span className="plan-card-ico">
          <BookOpen size={14} />
        </span>
        <span className="plan-card-title">{t('common.brief')}</span>
      </div>
      <div className="plan-card-row2">
        <span className="plan-card-status">{t('board.briefDone')}</span>
        <span className="plan-card-sub">
          <BookOpen size={11} />
          {t('sub.plan.brief')}
        </span>
      </div>
      <span className="plan-tag brief">
        <BookOpen size={11} />
        {t('common.briefNote')}
      </span>
    </div>
  );
}
