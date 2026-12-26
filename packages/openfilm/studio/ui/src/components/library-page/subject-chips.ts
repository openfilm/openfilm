/** Beside a film the kinds of subjects are buttons over them, brands among them, in the order the sidebar has them in (components/LibraryNavigation). */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { typeLabel } from '@/i18n/subjects';
import { placed, useAssetOrder } from '@/lib/asset-order';
import type { Chip } from './Frame';
import { useDesk } from './desk';
import { showPart } from './parted';

const KINDS = ['person', 'avatar', 'place', 'object', 'product', 'brand', 'style', 'other'] as const;

export function useSubjectChips(): { chips: readonly Chip[]; onChip: (id: string) => void } {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const { subjects } = useAssetOrder();
  const chips = React.useMemo(() => [{ id: '', label: t('libraryPage.everything') }, ...placed(KINDS, subjects).map((id) => ({ id, label: id === 'brand' ? t('libraryKinds.brand') : typeLabel(id, t, lang) }))], [t, lang, subjects]);
  const onChip = React.useCallback((id: string) => {
    if (id === 'brand') { desk.go({ kind: 'brand', at: '' }); return; }
    showPart('role', id, 'film');
    desk.go({ kind: 'role', at: '' });
  }, [desk]);
  return { chips, onChip };
}
