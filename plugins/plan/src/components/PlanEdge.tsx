/**
 * The plan edge: right-out left-in, a rounded-orthogonal line 1.5 wide in the neutral edge colour
 * over a board-coloured underlay, with an 8 × 8 arrowhead — never coloured by a type (only a state colours it).
 * A wire whose source is stuck draws red and dashed; a proposed wire draws dashed in the accent. When a card is selected or hovered its whole
 * chain's wires go 2.5 wide in the source card's T4 and every other wire fades to 0.3; with the critical path on,
 * the path's wires go 2.5 in the lit colour instead and everything else fades. A merged summary edge shows ×n.
 */
import { useId, useMemo, type CSSProperties } from 'react';
import { useStore, type EdgeProps } from '@xyflow/react';
import { CAT_HUE, catVar } from '../lib/palette';
import { isCategory } from '../lib/cats';
import { usePlanStore } from '../lib/store';
import { boardLayout, litEdgeIds, orthPath, routeEdge } from '../lib/layout-adapter';
import type { PlanEdgeType } from './plan-nodes';

export function PlanEdge({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<PlanEdgeType>) {
  const marker = useId();
  const store = usePlanStore();
  const zoom = useStore((s) => s.transform[2]);
  const plan = store.plan;
  const critEdges = useMemo(() => {
    const set = new Set<string>();
    const chain = store.ready.critical;
    for (let i = 0; i + 1 < chain.length; i++) set.add(`${chain[i]}->${chain[i + 1]}`);
    return set;
  }, [store.ready.critical]);
  if (!plan || !data) return null;

  const lay = boardLayout(plan, store.view);
  const routed = routeEdge(
    data.source,
    data.target,
    data.sx ?? sourceX,
    data.sy ?? sourceY,
    data.tx ?? targetX,
    data.ty ?? targetY,
    lay.nodes,
  );
  const d = orthPath(routed.points);

  /* the source card's type, for the lit wire's colour: a task's, or a summary's from its id */
  const sourceTask = plan.tasks.find((x) => x.id === data.source);
  const sumCat = /^sum-([a-z]+)-\d+$/.exec(data.source)?.[1];
  const cat = sourceTask?.cat ?? (sumCat != null && isCategory(sumCat) ? sumCat : null);
  const stuck = sourceTask?.status === 'stuck';
  const proposed = data.kind === 'proposal';

  /* hover wins over the selection (see TaskCard): the chain under the mouse lights at once */
  const focus = store.hover ?? store.selection;
  const lit = focus != null && litEdgeIds(plan, focus).has(id);
  const dimmed = focus != null && !lit;

  let color = 'var(--plan-edge)';
  let width = 1.5;
  let dash: string | undefined;
  let opacity = 1;
  if (store.view.critical) {
    if (critEdges.has(id)) {
      color = 'var(--plan-crit)';
      width = 2.5;
    } else {
      opacity = 0.3;
    }
  } else if (lit && cat) {
    color = catVar(CAT_HUE[cat], 4);
    width = 2.5;
  } else if (stuck) {
    color = 'var(--err)';
    dash = '5 4';
  } else if (proposed) {
    color = 'var(--accent)';
    dash = '5 4';
  }
  if (dimmed && !store.view.critical) opacity = 0.3;

  return (
    <g pointerEvents="none" aria-hidden="true">
      <path
        d={d}
        fill="none"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        style={{ stroke: 'var(--plan-board)', strokeWidth: 2.8 }}
      />
      <g style={{ opacity }}>
        <path
          d={d}
          fill="none"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          markerEnd={`url(#${marker})`}
          style={{ stroke: color, strokeWidth: width, ...(dash ? { strokeDasharray: dash } : {}) }}
        />
        <defs>
          <marker id={marker} markerWidth="8" markerHeight="8" refX="7.2" refY="4" orient="auto">
            <path d="M0,0.8L7.2,4L0,7.2z" style={{ fill: color }} />
          </marker>
        </defs>
      </g>
      {data.times != null && data.times > 1 ? (
        <g style={{ '--plan-zoom': zoom } as CSSProperties}>
          <text className="plan-edge-label-halo" x={routed.labelX} y={routed.labelY + 3.5} textAnchor="middle">
            ×{data.times}
          </text>
          <text className="plan-edge-label" x={routed.labelX} y={routed.labelY + 3.5} textAnchor="middle">
            ×{data.times}
          </text>
        </g>
      ) : null}
    </g>
  );
}
