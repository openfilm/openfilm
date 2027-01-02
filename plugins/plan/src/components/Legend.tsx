/**
 * The legend at the board's top right: the eight task types, each in its colour, and the six states,
 * each with its icon or border. As light as the board's other chrome: a hairline float, no heavy box. A type's
 * swatch toggles the board's type filter; the states are only for reading.
 */
import type { LucideIcon } from 'lucide-react';
import {
  Captions, Check, Circle, Clapperboard, ClipboardList, Eye, LoaderCircle, Music, Scissors, Send, SlidersHorizontal,
  TriangleAlert, WandSparkles,
} from 'lucide-react';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { CATS, STATUS_ICON } from '../lib/cats';
import type { CategoryKey, Status } from '../lib/types';

/** Every lucide name the contract's modules mention (`cats.ts` holds them as strings), in one table. */
const ICONS: Record<string, LucideIcon> = {
  ClipboardList, Clapperboard, Scissors, WandSparkles, SlidersHorizontal, Music, Captions, Send,
  Circle, LoaderCircle, Check, TriangleAlert, Eye,
};
export const iconOf = (name: string): LucideIcon => ICONS[name] ?? Circle;

/** A state's icon and colour, as the board's cards show them: the same three signals on the legend. */
export const STATUS_COLOR: Record<Status, string> = {
  todo: 'var(--text-muted)',
  doing: 'var(--accent)',
  done: 'var(--ok)',
  stuck: 'var(--err)',
  review: 'var(--warn)',
};

export function StatusIcon({ status, size = 14 }: { status: Status; size?: number }) {
  const Icon = iconOf(STATUS_ICON[status]);
  return <Icon size={size} strokeWidth={1.75} className="shrink-0" style={{ color: STATUS_COLOR[status] }} />;
}

export function Legend() {
  const t = useWords();
  const hasPlan = usePlanStore((s) => s.plan != null);
  const view = usePlanStore((s) => s.view);
  const panels = usePlanStore((s) => s.panels);
  /* the right edge belongs to the outline and the right-hand panels while one is on: the legend steps out */
  if (!hasPlan || view.outline || panels.run || panels.presence || panels.inbox) return null;
  /* a swatch click: only that type on the board; clicking it again brings all types back */
  const pick = (key: CategoryKey) => {
    const on = view.catFilter.includes(key);
    planStore.setView({ catFilter: on ? view.catFilter.filter((c) => c !== key) : [...view.catFilter, key] });
  };
  const title = 'mb-1 text-[11px] font-semibold tracking-[0.02em] text-[var(--text-faint)]';
  const li = 'inline-flex items-center gap-1.5 whitespace-nowrap';

  return (
    <div className="pointer-events-auto absolute right-3 top-[48px] z-10 w-max rounded-[12px] border-[0.5px] border-[var(--dock-line)] bg-[var(--bg-raised)] px-3 py-2.5 text-[12px] text-[var(--text)] shadow-[0_8px_24px_-12px_rgba(0,0,0,0.25),0_1px_3px_rgba(0,0,0,0.06)]">
      <div className={title}>{t('legend.types')}</div>
      <div className="grid grid-cols-4 gap-x-3.5 gap-y-[3px]">
        {CATS.map(({ key, hue }) => {
          const on = view.catFilter.length === 0 || view.catFilter.includes(key);
          return (
            <button type="button" key={key} aria-pressed={!on} onClick={() => pick(key)}
              className={`${li} transition-opacity ${on ? '' : 'opacity-40'} hover:opacity-80`}>
              <span className="h-[11px] w-[11px] shrink-0 rounded-[3px]"
                style={{
                  background: `var(--plan-cat-${hue}-2)`,
                  boxShadow: `inset -3px 0 0 var(--plan-cat-${hue}-4), inset 0 0 0 1px color-mix(in srgb, var(--plan-cat-${hue}-4) 40%, transparent)`,
                }} />
              {t(`cat.${key}`)}
            </button>
          );
        })}
      </div>
      <div className={`${title} mt-1.5`}>{t('legend.status')}</div>
      <div className="grid grid-cols-2 gap-x-3.5 gap-y-1">
        <span className={li}><StatusIcon status="todo" />{t('status.todo')}</span>
        <span className={li}><StatusIcon status="doing" />{t('status.doing')}</span>
        <span className={li}><StatusIcon status="done" />{t('status.done')}</span>
        <span className={li}><StatusIcon status="stuck" />{t('status.stuck')}</span>
        <span className={li}><StatusIcon status="review" />{t('status.review')}</span>
        {/* ready: not a status but a marker, the card's ring of `--accent` */}
        <span className={li}>
          <span className="mx-0.5 h-3 w-3 shrink-0 rounded-[4px] shadow-[0_0_0_2px_var(--accent)]" />
          {t('common.ready')}
        </span>
      </div>
      <div className="mt-1 text-[11px] text-[var(--text-faint)]">{t('legend.hint')}</div>
    </div>
  );
}
