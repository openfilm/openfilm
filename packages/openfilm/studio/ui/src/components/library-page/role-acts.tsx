/** What can be done to a person, a thing or a place of one's films, from its page and from its menu alike. */
import { Shapes } from 'lucide-react';
import { SUBJECT_TYPES, roleActions, subjectFields, subjectType, type Role } from '@/lib/library-roles';
import { typeLabel } from '@/i18n/subjects';
import { say, sayError } from '@/lib/library-undo';
import type { ContextMenuEntry } from '../ContextMenu';
import { fillIn } from './words';

/** Gone, with a way back. */
export async function dropRole(role: Role, t: (key: string) => string): Promise<void> {
  try { await roleActions.drop(role.id); } catch { sayError(t('libraryPage.failed')); return; }
  say(fillIn(t('libraryPage.roleGone'), { name: role.name }), { undo: () => roleActions.back(role.id) });
}
/** The same subject types are offered by the editor and the context menu. */
export const kindEntry = (role: Role, t: (key: string) => string): ContextMenuEntry => ({
  id: 'kind', icon: <Shapes size={14} />, label: t('libraryPage.changeKind'),
  submenu: SUBJECT_TYPES.map((type) => ({ id: type, label: typeLabel(type, t), checked: type === subjectType(role), onSelect: () => { if (type !== subjectType(role)) void roleActions.change(role.id, subjectFields(type)).catch(() => sayError(t('libraryPage.failed'))); } })),
});
