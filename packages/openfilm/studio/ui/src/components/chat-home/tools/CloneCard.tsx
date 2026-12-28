/** The cloning of one's own voice, over the voices in the window of all the tools. */
import { AudioLines, ChevronRight } from 'lucide-react';
import { useT } from '@/i18n';
import css from './CloneCard.module.css';

export function CloneCard({ onClone }: { onClone: () => void }) {
  const t = useT();
  return (
    <button type="button" className={css.card} data-clone="" onClick={onClone}>
      <span className={css.mark}><AudioLines strokeWidth={1.7} aria-hidden /></span>
      <span className={css.told}><b>{t('homeTools.cloneVoice')}</b><small>{t('homeTools.cloneNote')}</small></span>
      <ChevronRight strokeWidth={1.7} aria-hidden />
    </button>
  );
}
