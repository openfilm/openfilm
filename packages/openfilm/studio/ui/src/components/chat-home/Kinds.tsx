/** What tells the kinds of thing there is to do apart: what one has to start with (lib/scenes KINDS). */
import { Clapperboard, Flame, LayoutTemplate, Repeat2, Scissors, WandSparkles, type LucideIcon } from 'lucide-react';
import { useT } from '@/i18n';
import type { SceneKind } from '@/lib/scenes';
import styles from './ChatHome.module.css';

type Door = 'popular' | SceneKind;
const ICONS: Readonly<Record<Door, LucideIcon>> = { popular: Flame, edit: Scissors, template: LayoutTemplate, effect: WandSparkles, film: Clapperboard, remake: Repeat2 };

/** A kind's mark: its picture in its own colour, the same wherever it is named. */
export function KindMark({ kind, named = false }: { kind: Door; named?: boolean }) {
  const t = useT();
  const Icon = ICONS[kind];
  return <span className={styles.mark} data-kind={kind} data-named={named || undefined}><i aria-hidden><Icon strokeWidth={2} /></i>{named ? t(`chatHome.kind_${kind}`) : null}</span>;
}
