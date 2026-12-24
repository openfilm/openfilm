/** What can be done to a person, a thing or a place of one's films, from its page and from its menu alike. */
import { Shapes } from 'lucide-react';
import { ROLE_KINDS, roleActions, type Role } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import type { ContextMenuEntry } from '../ContextMenu';
import { fillIn } from './words';

/** Gone, with a way back. */
export async function dropRole(role: Role, t: (key: string) => string): Promise<void> {
  try { await roleActions.drop(role.id); } catch { sayError(t('libraryPage.failed')); return; }
  say(fillIn(t('libraryPage.roleGone'), { name: role.name }), { undo: () => roleActions.back(role.id) });
}
/** What it is, chosen among the three. */
export const kindEntry = (role: Role, t: (key: string) => string): ContextMenuEntry => ({
  id: 'kind', icon: <Shapes size={14} />, label: t('libraryPage.changeKind'),
  submenu: ROLE_KINDS.map((kind) => ({ id: kind, label: t(`libraryPage.role_${kind}`), checked: kind === role.kind, onSelect: () => { if (kind !== role.kind) void roleActions.change(role.id, { kind }).catch(() => sayError(t('libraryPage.failed'))); } })),
});
