import { useLayoutEffect, useRef } from 'react';
import { useLanguage } from '@/i18n';
import { onCommunityChange } from '@/lib/community-live';
import { keepsakeScope, useKeepsakeScope, watchKeepsakeScope } from '@/lib/keepsakes';
import { useOpenFilmAccount } from '@/lib/providers';
import './library/badges/inbox.css';
import './library/badges/unlock.css';

// A new badge stays in the title bar until its notice is opened or dismissed.
// Only the front page owns the title bar. Move the same inbox between its slots, including
// standalone editors and Home. A page change never starts a second poll or loses a reveal.
const slots = new Set<HTMLElement>();
let dock: HTMLElement | undefined;
function place() {
  if (!dock) return;
  const target = [...slots].find(el => !el.closest('[inert]') && el.getClientRects().length);
  if (!target) dock.remove();
  else if (dock.parentElement !== target) target.append(dock);
}

export function KeepsakeSlot({ at = 'bar' }: { at?: 'home' | 'editor' | 'bar' | 'chat' }) {
  const scope = useKeepsakeScope();
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !scope) return;
    slots.add(node);
    const watch = new ResizeObserver(place);
    watch.observe(node.parentElement ?? node);
    watch.observe(node);
    place();
    return () => { watch.disconnect(); slots.delete(node); place(); };
  }, [scope]);
  return scope ? <span ref={ref} className="of-inbox-slot" data-editor={at === 'editor' || undefined}
    data-home={at === 'home' || undefined} data-chat={at === 'chat' || undefined} /> : null;
}

export function KeepsakeNotice() {
  useOpenFilmAccount();
  const scope = useKeepsakeScope();
  const locale = useLanguage();
  useLayoutEffect(() => {
    if (!scope) return;
    let closed = false;
    let stop: (() => void) | undefined;
    const current = () => !closed && keepsakeScope() === scope;
    const end = () => { closed = true; stop?.(); stop = undefined; };
    const unsubscribe = watchKeepsakeScope(() => { if (!current()) end(); });
    void import('./library/badges/inbox.js').then(({ mountInbox }) => {
      if (!current()) return;
      const node = document.createElement('div');
      dock = node;
      place();
      const inbox = mountInbox(node, { locale, scope, current });
      const off = onCommunityChange(change => {
        if (change.change === 'badges') inbox.refresh();
      });
      stop = () => { off(); inbox.destroy(); node.remove(); if (dock === node) dock = undefined; };
    }).catch(() => { /* An unavailable optional chunk must never block the editor. */ });
    return () => { unsubscribe(); end(); };
  }, [scope, locale]);
  return null;
}
