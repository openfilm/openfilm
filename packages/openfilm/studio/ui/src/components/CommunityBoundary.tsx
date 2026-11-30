/**
 * The Community's page held apart from the rest of the window: if something in it fails, the page says so where it is
 * (the desktop sidebar's page, lib/side-page) with the way back to the Community's first page, and the window, the
 * editor and the chat go on as they were (a page that failed never empties the whole window). Going elsewhere in the
 * Community tries again.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { showPluginsLine, usePluginsWindow } from '@/lib/plugins-window';
import { useSidePageHost } from '@/lib/side-page';

class Held extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(error: unknown) { console.error('[community] a page could not be shown', error); }
  override render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function CommunityBoundary({ children }: { children: React.ReactNode }) {
  const t = useT();
  const { open, line, page } = usePluginsWindow();
  const host = useSidePageHost();
  const said = open && host ? createPortal(
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 bg-[var(--bg-panel)] px-6 text-center">
      <p className="text-[14px] text-[var(--text-muted)]">{t('communityHome.pageFailed')}</p>
      <button type="button" className="side-page-quiet" onClick={() => showPluginsLine('featured')}>{t('communityHome.pageFailedBack')}</button>
    </div>, host) : null;
  return <Held key={`${open}:${line}:${page ?? ''}`} fallback={said}>{children}</Held>;
}
