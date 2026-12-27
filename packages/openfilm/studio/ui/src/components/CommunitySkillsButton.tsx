import { Shapes } from 'lucide-react';
import { useT } from '@/i18n';
import { openPlugins } from '@/lib/plugins-window';

/** Open the skill catalog directly, releasing the tool menu or dialog's focus first. */
export function CommunitySkillsButton({ className, onLeave }: { className: string; onLeave?: () => void }) {
  const t = useT();
  return <button type="button" className={className} data-community-skills="" onClick={() => { onLeave?.(); openPlugins({ line: 'skills' }); }}>
    <Shapes size={14} aria-hidden />{t('libraryPage.communitySkills')}
  </button>;
}
