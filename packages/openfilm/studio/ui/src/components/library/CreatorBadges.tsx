import * as React from 'react';
import { useLanguage } from '@/i18n';
import { keepsakeScope, useKeepsakeScope } from '@/lib/keepsakes';
import './badges/gallery.css';

/** No stored shelf or account credentials in the renderer. Rebuild on identity changes,
 * including a switch while a detail, an image or a selection write is in flight. */
export function CreatorBadges({ name, own }: { name: string; own: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const scope = useKeepsakeScope();
  const locale = useLanguage();
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!scope || !node) return;
    let disposed = false;
    let destroy: (() => void) | undefined;
    const query = own ? '' : '?who=' + encodeURIComponent(name);
    const fetchFor = async (path: string, signal: AbortSignal, pinned?: string[]) => {
      if (disposed || !scope || scope !== keepsakeScope() || (pinned && !own)) throw Error('Identity changed');
      const reply = await fetch('/api/community/badges' + path + query, {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
        headers: { 'x-openfilm-account': scope, ...(pinned ? { 'content-type': 'application/json' } : {}) },
        ...(pinned ? { method: 'PUT', body: JSON.stringify({ pinned }) } : {}),
      });
      if (!reply.ok || disposed || scope !== keepsakeScope()) throw Error('Badge request unavailable');
      return reply;
    };
    void import('./badges/gallery.js').then(({ mountCollection }) => {
      if (disposed) return;
      destroy = mountCollection(node, {
        locale, owner: own,
        read: async (pinned: string[] | undefined, signal: AbortSignal) => (await fetchFor('', signal, pinned)).json(),
        media: async (file: string, signal: AbortSignal) => (await fetchFor('/art/' + file, signal)).blob(),
      });
    }).catch(() => { /* The rest of the profile stays available. */ });
    return () => { disposed = true; destroy?.(); };
  }, [scope, name, own, locale]);
  return scope ? <div ref={ref} data-creator-badges="" /> : null;
}
