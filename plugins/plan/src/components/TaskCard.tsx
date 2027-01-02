/**
 * The task card, 140 × 66: two rows — the status icon, the title, the owner at the right and a
 * milestone flag; the short status word and, at the right, the due calendar, the checklist count and
 * the subcategory's icon and abbreviation (the card is 140 wide, so the second row stays to what fits).
 * Every way the state shows — border, icon, word, badge, dot — comes at
 * once, and the whole card is the drag handle. Below zoom 0.6 it drops to a title-only bar.
 */
import { type CSSProperties } from 'react';
import { useStore, type NodeProps } from '@xyflow/react';
import { Calendar, Eye, Flag, Play, ShieldCheck, Sparkles, TriangleAlert } from 'lucide-react';
import { STATUS_ICON, subOf } from '../lib/cats';
import { catStyle } from '../lib/palette';
import { usePlanStore, useTask, useWords } from '../lib/store';
import { chainIds, ICON } from '../lib/layout-adapter';
import type { TaskNode } from './plan-nodes';

/** Below this zoom the cards go title-only. */
const LOD_ZOOM = 0.6;

export function TaskCard({ data }: NodeProps<TaskNode>) {
  const t = useWords();
  const store = usePlanStore();
  const task = useTask(data.id);
  const selected = usePlanStore((s) => s.selection === data.id);
  /* hover wins over the selection: the chain under the mouse lights at once (and reverts to the selected chain
     when the pointer leaves — the selection keeps its own, steady highlight). The other way round, one selection
     would silence every later hover, and the board would look lit everywhere but the card under the mouse. */
  const focus = usePlanStore((s) => s.hover ?? s.selection);
  const readyIds = usePlanStore((s) => s.ready.ready);
  const blockedBy = usePlanStore((s) => s.ready.blockedBy);
  const zoom = useStore((s) => s.transform[2]);
  if (!task) return null;

  const readyNow = readyIds.includes(task.id) && task.status === 'todo';
  const blockers = blockedBy[task.id] ?? [];
  const blocked = blockers.length > 0 && task.status === 'todo';
  const blocker = blockers.length > 0 ? store.plan?.tasks.find((x) => x.id === blockers[0]) : undefined;
  const word = readyNow
    ? t('common.ready')
    : blocked
      ? t('common.blocked', { task: blocker?.title ?? '' })
      : task.status === 'review'
        ? t('status.card.review')
        : task.milestone && task.status === 'todo'
          ? t('board.milestoneWait')
          : t(`status.${task.status}`);

  const dim = store.plan != null && focus != null && !chainIds(store.plan, focus).has(task.id);
  const checks = task.checklist?.length ? `${task.checklist.filter((c) => c.done).length}/${task.checklist.length}` : null;
  const sub = subOf(task.cat, task.sub);
  const StatusIco = ICON[STATUS_ICON[task.status]] ?? ICON.Circle;
  const SubIco = ICON[sub.icon] ?? ICON.Circle;
  const cls = [
    'plan-card',
    `st-${task.status}`,
    readyNow && 'is-ready',
    selected && 'is-selected',
    task.autoAccepted && 'is-retro',
    task.proposed && 'is-proposed',
    dim && 'dim',
    zoom < LOD_ZOOM && 'tiny',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={cls}
      style={catStyle(task.cat) as CSSProperties}
      onClick={(event) => {
        event.stopPropagation();
        store.select(task.id);
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        store.open('detail', { id: task.id });
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        store.open('context', { id: task.id, x: event.clientX, y: event.clientY });
      }}
      onMouseEnter={() => store.setHover(task.id)}
      onMouseLeave={() => store.setHover(null)}
    >
      <div className="plan-card-row1">
        <span className="plan-card-ico">
          <StatusIco size={14} />
        </span>
        <span className="plan-card-title">{task.title}</span>
        {task.owner === 'agent' ? (
          <span className="plan-card-own">
            <Sparkles size={13} />
          </span>
        ) : task.owner === 'me' || task.owner === 'external' || task.owner === 'outsource' ? (
          <span className="plan-card-own is-person">{task.owner === 'me' ? t('common.me') : t('common.external')}</span>
        ) : null}
        {task.milestone ? <Flag size={13} className="plan-card-flag" /> : null}
      </div>
      <div className="plan-card-row2">
        <span className="plan-card-status">{word}</span>
        <span className="plan-card-meta">
          {task.due ? <Calendar size={12} /> : null}
          {checks}
        </span>
        <span className="plan-card-sub">
          <SubIco size={11} />
          {t(`sub.${task.cat}.${sub.key}`)}
        </span>
      </div>
      {readyNow ? (
        <span className="plan-tag ready">
          <Play size={11} />
          {t('common.ready')}
        </span>
      ) : null}
      {task.status === 'stuck' ? (
        <span className="plan-tag stuck">
          <TriangleAlert size={11} />
          {task.why || t('status.stuck')}
        </span>
      ) : null}
      {task.status === 'review' ? (
        <span className="plan-tag review">
          <Eye size={11} />
          {t('common.reviewPending')}
        </span>
      ) : null}
      {task.autoAccepted ? (
        <span className="plan-tag auto">
          <ShieldCheck size={11} />
          {t('common.autoAccepted')}
        </span>
      ) : null}
      {task.proposed ? (
        <span className="plan-tag proposed">
          <Sparkles size={11} />
          {t('common.proposed')}
        </span>
      ) : null}
      {blocked ? <span className="plan-dot" /> : null}
    </div>
  );
}
