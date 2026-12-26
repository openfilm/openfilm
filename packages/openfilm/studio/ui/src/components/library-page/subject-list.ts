/** The list of a kind of subjects: which are in it, in what order, and which side of them is shown. The page has it (Subjects) and the column beside it (SubjectColumn). */
import * as React from 'react';
import { useLanguage, type Language } from '@/i18n';
import { useColumnText, type ColumnWord } from '@/i18n/library-columns';
import { subjectWord, type SubjectWord } from '@/i18n/subject-pages';
import { subjectType, type Role, type SubjectType } from '@/lib/library-roles';
import { cell } from './cell';

/** Those of a kind, as they stand in the list. */
export function listed(roles: readonly Role[], type: SubjectType | undefined, order: 'new' | 'name', query: string, lang: Language): readonly Role[] {
  const sought = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const of = roles.filter((role) => {
    if (type && subjectType(role) !== type) return false;
    if (!sought.length) return true;
    const said = [role.name, role.about, role.note, role.voice?.name, ...Object.values(role.facts ?? {}), ...(role.looks ?? []).map((one) => one.name)].join(' ').toLocaleLowerCase();
    return sought.every((one) => said.includes(one));
  });
  return order === 'name' ? [...of].sort((a, b) => a.name.localeCompare(b.name, lang, { numeric: true })) : of;
}

/** The sorts the ready-made ones of a kind come in, with how many are of each. */
export interface Sort { id: string; label: string; count: number }
export function useSorts(type: SubjectType | undefined, given: readonly Role[]): readonly Sort[] {
  const lang = useLanguage();
  return React.useMemo(() => {
    if (!type) return [];
    const many = new Map<string, number>();
    for (const { ready } of given) if (ready?.sort) many.set(ready.sort, (many.get(ready.sort) ?? 0) + 1);
    return [...many].map(([id, count]) => ({ id, count, label: subjectWord(lang, id as SubjectWord) }));
  }, [type, given, lang]);
}

/** The look shown of the subject that is opened, by the subject it is of: chosen on its sheet, or in the column beside it. */
export const lookCell = cell<{ of: string; look: string }>({ of: '', look: '' });

/**
 * Which side of each kind its page shows: one's own ('mine'), or what the Community has (''). It opens on one's own once
 * there is any of it; that is settled as they are read, so adding one from the Community does not turn the page.
 */
const sideOf = cell<Readonly<Record<string, string>>>({});
export const showSide = (type: string, side: 'mine' | ''): void => sideOf.set({ ...sideOf.get(), [type]: side });
/** `own`: how many are one's own; null: not read yet. */
export function useSide(type: string, own: number | null): 'mine' | '' {
  const chosen = sideOf.use()[type] as 'mine' | '' | undefined;
  const opens = own ? 'mine' : '';
  React.useEffect(() => { if (chosen === undefined && own !== null) showSide(type, opens); }, [chosen, own, type, opens]);
  return chosen ?? opens;
}
/** The two as buttons, where they do not stand in a column beside the page; the names are the page's where they do. */
export function useSides(type: string): { id: string; label: string }[] {
  const words = useColumnText();
  return [{ id: 'mine', label: words(`mine_${type || 'all'}` as ColumnWord) }, { id: '', label: words('community') }];
}
