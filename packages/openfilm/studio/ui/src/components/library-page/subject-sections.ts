import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { subjectWords, typeLabel } from '@/i18n/subjects';
import { showLibrarySpot } from '@/lib/library-kinds';
import { letGoAll } from '@/lib/library-picked';
import { SUBJECT_TYPES, type SubjectType } from '@/lib/library-roles';
import { cell } from './cell';
import { queryCell } from './desk';

// The desktop navigation can be rendered inside a project. Keep its selection
// independent from that project's compact subject picker.
const section = cell<SubjectType | ''>('', true);

export function selectSubjectSection(id: string) {
  const type = SUBJECT_TYPES.find((one) => one === id) ?? '';
  if (type !== section.get()) letGoAll('page');
  section.set(type);
  queryCell.set('', 'page');
  showLibrarySpot({ kind: 'role', at: '' }, 'page');
}

export function useSubjectSections() {
  const t = useT();
  const lang = useLanguage();
  const current = section.use();
  const items = React.useMemo(() => [
    { id: '', label: subjectWords(lang).all },
    ...SUBJECT_TYPES.map(id => ({ id, label: typeLabel(id, t, lang) })),
  ], [lang, t]);
  return { items, current, select: selectSubjectSection };
}
