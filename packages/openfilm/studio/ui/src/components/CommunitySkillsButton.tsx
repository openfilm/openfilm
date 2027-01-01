import { COMMUNITY_ICON } from './feature-kinds';
import { useT } from '@/i18n';
import { browseTools } from '@/lib/plugins-window';
import { withAccount } from '@/lib/sign-in-gate';

/** The composer can open its own All Tools dialog directly. */
export function CommunitySkillsButton({ className, onOpen }: { className: string; onOpen?: () => void }) {
  const t = useT();
  return <button type="button" className={className} data-community-skills="" onClick={() => withAccount('community', onOpen ?? (() => browseTools('skills')))}>
    <COMMUNITY_ICON size={14} aria-hidden />{t('libraryPage.communitySkills')}
  </button>;
}
