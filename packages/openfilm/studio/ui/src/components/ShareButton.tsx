/**
 * Sharing anything of the Community, the same everywhere (a post, a film, a plugin or a skill, a profile): a pill with
 * the share mark (ShareIcon) and the word (`bare`, a film's page, and in a post's row of marks, library/PostActs, the mark alone), opening a menu:
 * copy its link, or post it where people are (X, Facebook, Threads, LinkedIn). The link copied is said in a toast of its own.
 */
import React from 'react';
import { Link2 } from 'lucide-react';
import { useT } from '@/i18n';
import { ContextMenu } from './ContextMenu';
import { ShareIcon } from './ShareIcon';
import { Toast, useToast } from './Toast';
import styles from './ShareButton.module.css';

/* the share marks of the places a link is shared to */
const X_MARK = <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.17h1.7L7.4 4.74H5.58l11.09 14.43Z" /></svg>;
const FACEBOOK_MARK = <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2a10 10 0 0 0-1.56 19.88v-7H7.9V12h2.54V9.8c0-2.5 1.49-3.89 3.78-3.89 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56V12h2.78l-.44 2.89h-2.34v7A10 10 0 0 0 12 2Z" /></svg>;
const THREADS_MARK = <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M17.4 11.2a7 7 0 0 0-.27-.12c-.16-2.92-1.75-4.6-4.43-4.61h-.04c-1.6 0-2.94.69-3.76 1.93l1.47 1.01c.62-.93 1.58-1.13 2.29-1.13h.03c.88 0 1.55.26 1.98.76.31.37.52.87.62 1.51a11 11 0 0 0-2.5-.12c-2.5.14-4.12 1.6-4.01 3.64.06 1.03.57 1.92 1.45 2.5.74.49 1.7.73 2.69.67 1.31-.07 2.34-.57 3.05-1.48.54-.69.88-1.58 1.04-2.71.62.38 1.09.88 1.34 1.48.43 1.02.46 2.7-.91 4.07-1.2 1.2-2.64 1.72-4.82 1.73-2.42-.02-4.25-.8-5.44-2.3-1.11-1.42-1.69-3.46-1.71-6.08.02-2.62.6-4.66 1.71-6.07 1.19-1.51 3.02-2.29 5.44-2.31 2.44.02 4.3.8 5.53 2.33.6.75 1.06 1.69 1.36 2.79l1.72-.46c-.37-1.36-.94-2.53-1.71-3.49C17.69 2.82 15.4 1.84 12.45 1.82h-.01c-2.94.02-5.2 1-6.71 2.92-1.35 1.71-2.04 4.09-2.07 7.07v.02c.03 2.98.72 5.36 2.07 7.07 1.51 1.92 3.77 2.9 6.71 2.92h.01c2.61-.02 4.46-.7 5.98-2.23 1.99-1.99 1.93-4.48 1.28-6.02-.47-1.1-1.36-1.99-2.58-2.57Zm-4.5 4.23c-1.09.06-2.23-.43-2.28-1.48-.04-.78.55-1.65 2.34-1.75l.61-.02c.65 0 1.27.06 1.83.18-.21 2.6-1.42 3.01-2.5 3.07Z" /></svg>;
const LINKEDIN_MARK = <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0Z" /></svg>;

/**
 * Share's menu, for any button that opens it (ShareButton; a post's share mark, library/PostActs): `toggle` opens it under
 * the button pressed (at its left, or at its right with `end`) or closes it, `held` is the menu and its toast, put
 * beside the button.
 */
export function useShareMenu(url: string, title: string) {
  const t = useT();
  const toast = useToast();
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number; end: boolean } | null>(null);
  const u = encodeURIComponent(url), words = encodeURIComponent(title);
  const out = (href: string) => () => { window.open(href, '_blank', 'noopener,noreferrer'); };
  const copy = () => { void navigator.clipboard?.writeText(url).then(() => toast.show(t('work.linkCopied')), () => {}); };
  const toggle = (button: HTMLElement, end = false) => {
    const r = button.getBoundingClientRect();
    setMenu(menu ? null : { x: end ? r.right : r.left, y: r.bottom + 6, top: r.top, end });
  };
  const held = (
    <>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} align={menu.end ? 'end' : 'start'} flipTo={menu.top} onClose={() => setMenu(null)} items={[
          { id: 'copy', label: t('work.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: copy },
          { id: 'rule', separator: true },
          { id: 'x', label: 'X', icon: X_MARK, onSelect: out(`https://x.com/intent/post?url=${u}&text=${words}`) },
          { id: 'facebook', label: 'Facebook', icon: FACEBOOK_MARK, onSelect: out(`https://www.facebook.com/sharer/sharer.php?u=${u}`) },
          { id: 'threads', label: 'Threads', icon: THREADS_MARK, onSelect: out(`https://www.threads.net/intent/post?text=${words}%20${u}`) },
          { id: 'linkedin', label: 'LinkedIn', icon: LINKEDIN_MARK, onSelect: out(`https://www.linkedin.com/sharing/share-offsite/?url=${u}`) },
        ]} />
      ) : null}
      <Toast toast={toast.current} />
    </>
  );
  return { open: Boolean(menu), toggle, held };
}

export function ShareButton({ url, title, label, size = 'md', bare = false, className = '', data }: {
  url: string; title: string;
  /** the word on it (Share, unless a place says what is shared: Share profile) */
  label?: string;
  /** 30, 32 or 36 high, beside pills of that height */
  size?: 'sm' | 'md' | 'lg';
  /** the mark alone, round, its word said by the pointer */
  bare?: boolean;
  className?: string;
  /** a data attribute's value to find it by (`data-share`) */
  data?: string;
}) {
  const t = useT();
  const share = useShareMenu(url, title);
  return (
    <>
      <button type="button" className={`${styles.share} ${className}`} data-size={size} data-bare={bare || undefined} data-share={data ?? ''} aria-haspopup="menu" aria-expanded={share.open}
        {...(bare ? { title: label ?? t('work.share'), 'aria-label': label ?? t('work.share') } : {})} onClick={(e) => share.toggle(e.currentTarget)}>
        <ShareIcon size={size === 'lg' ? 17 : 16} aria-hidden />{bare ? null : label ?? t('work.share')}
      </button>
      {share.held}
    </>
  );
}
