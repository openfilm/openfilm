/**
 * A kind's mark, before its name wherever the Library lists its kinds (components/LibraryNavigation). They are the
 * drawings the Community and a project's own assets name the same things with (library/icons), so a sticker looks the
 * same in all three; a skill has the one mark it has everywhere (feature-kinds). `on`: the kind shown, drawn solid.
 */
import type { LibraryKind } from '@/lib/library-kinds';
import { SKILL_ICON as Skill } from '../feature-kinds';
import { CategoryIcon } from '../library/icons';

const DRAWING: Readonly<Record<Exclude<LibraryKind, 'skill'>, string>> = {
  files: 'media', role: 'role', brand: 'brand', fav: 'star',
  template: 'template', music: 'music', sound: 'sound', text: 'text', sticker: 'sticker', effect: 'effect', transition: 'transition', filter: 'filter',
  voice: 'voice', plugin: 'plugin', connector: 'connector',
};

export function KindMark({ kind, on = false, size = 17 }: { kind: LibraryKind; on?: boolean; size?: number }) {
  return kind === 'skill' ? <Skill size={size - 1} strokeWidth={on ? 2.3 : 1.7} aria-hidden /> : <CategoryIcon id={DRAWING[kind]} on={on} size={size} />;
}
