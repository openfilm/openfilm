/**
 * The collapsed view's summary card, 200 × 112: one per (type × stage) group, in the group type's
 * colour on the type's row. Inside: the progress ring and the done/total count, up to two unfinished tasks with
 * their status icons (a stuck one shows its reason), and the "open the n tasks" line at the foot. The badge above
 * says what needs a person, best first: stuck in red, waiting for review in amber, else can-start in the accent.
 * Clicking it unfolds the board in place and selects the group's first task that can start.
 */
import { type CSSProperties } from 'react';
import { type NodeProps } from '@xyflow/react';
import { Play, Plus, TriangleAlert, Eye } from 'lucide-react';
import { STATUS_ICON } from '../lib/cats';
import { catStyle } from '../lib/palette';
import { usePlanStore, useWords } from '../lib/store';
import { ICON } from '../lib/layout-adapter';
import type { SummaryNode } from './plan-nodes';

const RING_R = 10;

export function SummaryCard({ data }: NodeProps<SummaryNode>) {
  const t = useWords();
  const store = usePlanStore();
  const plan = usePlanStore((s) => s.plan);
  const readyIds = usePlanStore((s) => s.ready.ready);
  const tasks = plan ? data.tasks.map((id) => plan.tasks.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => Boolean(x)) : [];
  const done = tasks.filter((x) => x.status === 'done').length;
  const total = tasks.length;
  const stuckCount = tasks.filter((x) => x.status === 'stuck').length;
  const reviewCount = tasks.filter((x) => x.status === 'review').length;
  const readyCount = tasks.filter((x) => readyIds.includes(x.id)).length;
  const open = tasks.filter((x) => x.status !== 'done');
  const lines = (open.length ? open : tasks.slice(0, 1)).slice(0, 2);
  const allDone = total > 0 && done === total;
  const ring = 2 * Math.PI * RING_R;

  const expand = () => {
    store.setView({ collapsed: false });
    const firstReady = readyIds.find((id) => data.tasks.includes(id)) ?? data.tasks[0];
    if (firstReady) store.select(firstReady);
  };

  return (
    <div
      className={`plan-sum${allDone ? ' st-done' : ''}`}
      style={catStyle(data.cat) as CSSProperties}
      onClick={(event) => {
        event.stopPropagation();
        expand();
      }}
    >
      <div className="plan-sum-head">
        <span className="plan-ring" aria-hidden>
          <svg viewBox="0 0 22 22">
            <circle className="plan-ring-rail" cx="11" cy="11" r={RING_R} />
            <circle
              className="plan-ring-fill"
              cx="11"
              cy="11"
              r={RING_R}
              strokeDasharray={`${(ring * done) / Math.max(1, total)} ${ring}`}
            />
          </svg>
        </span>
        <span className="plan-sum-name">{t(`cat.${data.cat}`)}</span>
        <span className="plan-sum-count">{t('common.of', { done, total })}</span>
      </div>
      {lines.map((x) => {
        const Ico = ICON[STATUS_ICON[x.status]] ?? ICON.Circle;
        return (
          <div key={x.id} className={`plan-sum-line${x.status === 'doing' ? ' is-doing' : ''}`} style={x.status === 'done' ? { opacity: 0.6 } : undefined}>
            <Ico size={12} />
            {x.title}
            {x.status === 'stuck' && x.why ? ` · ${x.why}` : ''}
          </div>
        );
      })}
      <div className="plan-sum-foot">
        <Plus size={11} />
        {t('board.openGroup', { n: total })}
      </div>
      {stuckCount > 0 ? (
        <span className="plan-tag stuck">
          <TriangleAlert size={11} />
          {t('board.sumStuck', { n: stuckCount })}
        </span>
      ) : reviewCount > 0 ? (
        <span className="plan-tag review">
          <Eye size={11} />
          {t('board.sumReview', { n: reviewCount })}
        </span>
      ) : readyCount > 0 ? (
        <span className="plan-tag ready">
          <Play size={11} />
          {t('board.sumReady', { n: readyCount })}
        </span>
      ) : null}
    </div>
  );
}
