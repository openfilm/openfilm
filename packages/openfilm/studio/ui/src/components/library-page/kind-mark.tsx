import type { LibraryKind } from '@/lib/library-kinds';
import { CategoryIcon } from '../library/icons';

const aliases: Partial<Record<LibraryKind, string>> = { files: 'media', fav: 'star' };

/** The sidebar, composer and library use the same marks as the category tabs. */
export function KindMark({ kind, on = false, size = 17 }: { kind: LibraryKind; on?: boolean; size?: number }) {
  return <CategoryIcon id={aliases[kind] ?? kind} on={on} size={size} />;
}
