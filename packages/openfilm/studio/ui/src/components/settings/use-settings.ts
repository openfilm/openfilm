import React from 'react';
import { lazyPage } from '../../lib/lazy-page';
import { PageLoadFailure } from '../PageLoadFailure';
import { studioHost } from '../../lib/host';
import type { SettingsPlace } from './SettingsModal';

/** Listen for Settings at launch. Load its panels and build the search index only when opened. */
export const SettingsModal = lazyPage(() => import('./SettingsModal').then((m) => m.SettingsModal),
  ({ onClose }, retry) => React.createElement(PageLoadFailure, { onClose, retry }));

/** Asked of any page by `openSettings` (studio/index.ts) where no project's frame is there to open them (the home). */
export const OPEN_SETTINGS_EVENT = 'openfilm:open-settings';

/**
 * Both editor and launcher follow the native Settings command; each page has its own dialog. A page with no project
 * (the home, its Community) opens it on `OPEN_SETTINGS_EVENT` too, on the section asked for. `front`: of the pages
 * kept in the window (a project's timelines, lib/page-front), only the one in front opens it, so it opens once.
 */
export function useSettings(front = true) {
  const [section, setSection] = React.useState<SettingsPlace | null>(null);
  const frontRef = React.useRef(front);
  frontRef.current = front;
  React.useEffect(() => studioHost?.settings?.onOpen(() => { if (frontRef.current) setSection('account'); }), []);
  React.useEffect(() => {
    const open = (e: Event) => { if (frontRef.current) setSection(((e as CustomEvent<SettingsPlace | undefined>).detail) ?? 'account'); };
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, []);
  /* gone behind: what it had open is closed, not shown again when it comes back */
  React.useEffect(() => { if (!front) setSection(null); }, [front]);
  return [section, setSection] as const;
}
