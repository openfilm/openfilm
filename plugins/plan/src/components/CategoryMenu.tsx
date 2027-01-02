/**
 * Change the type (panels.category): the two-level menu at the anchor — the eight types (a
 * swatch + the name) each opening its subcategories (icon + `abbr · name`, a check on the one it is now, a disabled
 * "manage subcategories" row last until there is something to manage), drawn by Studio's ContextMenu so the keys,
 * the flip at the edges and the submenu panel all behave as the editor's menus do. A pick saves two `set` ops (the
 * type and the subcategory), each with the value it came from.
 */
import { ContextMenu, type ContextMenuEntry } from 'openfilm/studio/ui';
import { planStore, usePlanStore, useTask } from '../lib/store';
import { useWords } from '../lib/words';
import { CATS, SUBS } from '../lib/cats';
import { catStyle } from '../lib/palette';
import { iconOf } from './task-ui';

export function CategoryMenu() {
  const plan = usePlanStore((s) => s.plan);
  const w = useWords();
  const panel = usePlanStore((s) => s.panels.category);
  const task = useTask(panel?.id ?? null);
  if (!panel || !plan || !task) return null;

  const items: ContextMenuEntry[] = CATS.map((cat) => ({
    id: cat.key,
    label: w(`cat.${cat.key}`),
    icon: (
      <span
        className="h-[11px] w-[11px] shrink-0 rounded-[3px]"
        style={{
          ...catStyle(cat.key),
          background: 'var(--pc2)',
          boxShadow: 'inset -3px 0 0 var(--pc4), inset 0 0 0 1px color-mix(in srgb, var(--pc4) 40%, transparent)',
        }}
        aria-hidden
      />
    ),
    submenu: [
      ...SUBS[cat.key].map((sub) => {
        const SubIcon = iconOf(sub.icon);
        return {
          id: `${cat.key}.${sub.key}`,
          label: `${w(`sub.${cat.key}.${sub.key}`)} · ${w(`subName.${cat.key}.${sub.key}`)}`,
          icon: <SubIcon size={15} strokeWidth={1.75} aria-hidden />,
          checked: task.cat === cat.key && task.sub === sub.key,
          onSelect: () => {
            void planStore.apply([
              { op: 'set', id: task.id, field: 'cat', from: task.cat, to: cat.key },
              { op: 'set', id: task.id, field: 'sub', from: task.sub, to: sub.key },
            ]);
          },
        };
      }),
      { id: `${cat.key}.sep`, separator: true },
      { id: `${cat.key}.new`, label: w('category.new'), disabled: true, hint: w('category.newHint') },
    ],
  }));

  return <ContextMenu x={panel.x} y={panel.y} items={items} onClose={() => planStore.close('category')} />;
}
