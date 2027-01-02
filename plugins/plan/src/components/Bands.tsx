/**
 * The chrome drawn over the board itself, inside React Flow's viewport so it pans and zooms
 * with the cards: the dot background (0.8 dots, 20 apart, doubling apart before they crowd — the canvas's Dots
 * behaviour), the stage bands (vertical 1px dashed dividers, alternating tint, each band's name and its
 * done/total at the top left, the brief card not counted), and, in the collapsed view, the dashed frames round the
 * groups that stay open because a task of theirs is doing — the group's label "type · stage" at the frame's top
 * left, the "doing now, not folded · 1/3" note at its bottom right — and a milestone line for every column that
 * holds one (MilestoneLine).
 */
import { useId, type CSSProperties } from 'react';
import { useStore, ViewportPortal } from '@xyflow/react';
import { Target } from 'lucide-react';
import { isCategory } from '../lib/cats';
import { catStyle } from '../lib/palette';
import type { CategoryKey } from '../lib/types';
import { usePlanStore, useWords } from '../lib/store';
import { boardLayout } from '../lib/layout-adapter';
import { MilestoneLine } from './MilestoneLine';

/** How far apart the dots sit, on the screen, at a zoom: 20, doubled while they would be closer than 14. */
function dotGap(zoom: number) {
  let gap = 20;
  while (gap * zoom < 14) gap *= 2;
  return gap;
}

/** A group's type as the palette takes it (layout.mjs knows only a string; the file holds a CategoryKey). */
const catKey = (cat: string): CategoryKey => (isCategory(cat) ? cat : 'plan');

export function Bands() {
  const t = useWords();
  const plan = usePlanStore((s) => s.plan);
  const view = usePlanStore((s) => s.view);
  const tx = useStore((s) => s.transform[0]);
  const ty = useStore((s) => s.transform[1]);
  const zoom = useStore((s) => s.transform[2]);
  const paneW = useStore((s) => s.width);
  const paneH = useStore((s) => s.height);
  const dotsId = useId();
  if (!plan) return null;

  const lay = boardLayout(plan, view);
  const collapsed = view.collapsed;
  const x0 = -tx / zoom;
  const y0 = -ty / zoom;
  const w = paneW / zoom;
  const h = paneH / zoom;
  const gap = dotGap(zoom) / zoom;
  const z = zoom > 0 ? zoom : 1;

  /* one milestone line per column that holds a milestone task, first by id */
  const milestones = new Map<number, { id: string; x: number; label: string }>();
  for (const task of [...plan.tasks].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!task.milestone) continue;
    const box = lay.nodes[task.id];
    if (!box || milestones.has(box.col)) continue;
    milestones.set(box.col, { id: task.id, x: box.x + box.w / 2, label: t('board.milestoneLine', { task: task.title }) });
  }

  return (
    <ViewportPortal>
      <div aria-hidden style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'visible', pointerEvents: 'none', '--plan-zoom': zoom } as CSSProperties}>
        <svg width={1} height={1} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
          <defs>
            <pattern id={dotsId} width={gap} height={gap} patternUnits="userSpaceOnUse">
              <circle cx={gap / 2} cy={gap / 2} r={0.4 / zoom} style={{ fill: 'var(--plan-dot)' }} />
            </pattern>
          </defs>
          <rect x={x0} y={y0} width={w} height={h} fill={`url(#${dotsId})`} />
          {/* every second band takes a faint raised ground, so neighbouring stages read apart */}
          {lay.stages.map((band, i) => (
            i % 2 === 1 && band.x1 > band.x0 ? (
              <rect
                key={`tint-${i}`}
                x={band.x0}
                y={y0}
                width={band.x1 - band.x0}
                height={h}
                fill="color-mix(in srgb, var(--bg-raised) 55%, transparent)"
              />
            ) : null
          ))}
          {lay.stages.slice(0, -1).map((band, i) => (
            <line
              key={i}
              x1={band.x1}
              y1={y0}
              x2={band.x1}
              y2={y0 + h}
              vectorEffect="non-scaling-stroke"
              style={{ stroke: 'var(--plan-border-strong)', strokeWidth: 1, strokeDasharray: '5 4' }}
            />
          ))}
          {collapsed
            ? lay.groups.map((g) => (
                <rect
                  key={`${g.cat}-${g.stage}`}
                  x={g.x}
                  y={g.y}
                  width={g.w}
                  height={g.h}
                  rx={14}
                  vectorEffect="non-scaling-stroke"
                  style={{ ...(catStyle(catKey(g.cat)) as CSSProperties), fill: 'color-mix(in srgb, var(--pc1) 55%, transparent)', stroke: 'var(--pc4)', strokeWidth: 1.5, strokeDasharray: '6 4' }}
                />
              ))
            : null}
        </svg>
        {lay.stages.map((band, i) => (
          <span key={i} className="plan-band-title" style={{ left: band.x0 + 12 / z, top: 12 / z }}>
            {band.name}
            {!collapsed && band.total > 0 ? (
              <span className="plan-num">
                &nbsp;{t('common.of', { done: band.done, total: band.total })}
              </span>
            ) : null}
          </span>
        ))}
        {collapsed
          ? lay.groups.map((g) => {
              const tasks = g.tasks.map((id) => plan.tasks.find((x) => x.id === id)).filter(Boolean);
              const done = tasks.filter((x) => x?.status === 'done').length;
              const stage = plan.stages[g.stage] ?? '';
              return (
                <span key={`${g.cat}-${g.stage}`}>
                  <span className="plan-frame-label" style={{ left: g.x + 10 / z, top: g.y - 9 / z, ...(catStyle(catKey(g.cat)) as CSSProperties) }}>
                    <Target size={12 / z} />
                    {t('board.frameLabel', { cat: t(`cat.${g.cat}`), stage })}
                  </span>
                  <span className="plan-frame-note" style={{ left: g.x + g.w - 10 / z, top: g.y + g.h - 9 / z, transform: 'translateX(-100%)' }}>
                    {t('board.frameNote', { n: t('common.of', { done, total: tasks.length }) })}
                  </span>
                </span>
              );
            })
          : null}
        {[...milestones.values()].map((m) => (
          <MilestoneLine key={m.id} x={m.x} label={m.label} top={y0 + 40 / z} bottom={y0 + h - 60 / z} zoom={zoom} />
        ))}
      </div>
    </ViewportPortal>
  );
}
