/**
 * The marks under a post (reply, like, how many saw it, save, share), drawn as X draws them wherever a post shows (a
 * card on the Community's home, the timeline, a post's own page): each mark in a ring of its own that only the
 * pointer tints, in that mark's colour, its count beside the ring rather than in it, and what it does said under it
 * (Tooltip) once the pointer rests (River, 2026-12-06: the hover touched the edges; see how X does it). The ring stays inside
 * the row, so no tint ever reaches a card's edge.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { ShareIcon } from '../ShareIcon';
import { useShareMenu } from '../ShareButton';
import { Tooltip } from '../Tooltip';
import styles from './PostActs.module.css';

export type PostActTone = 'reply' | 'like' | 'views' | 'save' | 'share';

/**
 * One mark. With `onClick` a button (pressed, as like and save are once on, in its colour); without, what it counts
 * (how many saw it), its tooltip the whole number.
 */
export function PostAct({ tone, label, tip, icon, count, pressed, onClick, size = 'md', className = '', data, menu }: {
  tone: PostActTone;
  /** what it does (or counts), said to screen readers, and under it unless `tip` says otherwise */
  label: string;
  tip?: string;
  icon: React.ReactNode;
  /** beside the ring; none (null, or no count yet) leaves the ring alone */
  count?: React.ReactNode;
  pressed?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** md: a card's and the timeline's ring (34); lg: a post's own page (38) */
  size?: 'md' | 'lg';
  className?: string;
  /** data attributes to find it by */
  data?: Record<string, string>;
  /** it opens a menu, open now or not */
  menu?: { open: boolean };
}) {
  const inner = (
    <>
      <span className={styles.ring} aria-hidden>{icon}</span>
      {count != null && count !== '' ? <span className={styles.count}>{count}</span> : null}
    </>
  );
  const shared = { className: `${styles.act} ${className}`, 'data-tone': tone, 'data-size': size, ...data };
  return (
    <Tooltip side="bottom" label={tip ?? label}>
      {onClick ? (
        <button type="button" {...shared} aria-pressed={pressed} aria-label={label} onClick={onClick}
          aria-haspopup={menu ? 'menu' : undefined} aria-expanded={menu ? menu.open : undefined}>{inner}</button>
      ) : (
        <span {...shared} role="img" aria-label={tip ?? label}>{inner}</span>
      )}
    </Tooltip>
  );
}

/** Share as a post's mark: the same menu as Share everywhere (components/ShareButton), opening under it at its right. */
export function PostShare({ url, title, size = 'md', className, data }: {
  url: string; title: string; size?: 'md' | 'lg'; className?: string;
  /** `data-share`'s value */
  data: string;
}) {
  const t = useT();
  const share = useShareMenu(url, title);
  return (
    <>
      <PostAct tone="share" label={t('work.share')} icon={<ShareIcon size={size === 'lg' ? 19 : 17} />} size={size} className={className}
        onClick={(e) => share.toggle(e.currentTarget, true)} menu={{ open: share.open }} data={{ 'data-share': data }} />
      {share.held}
    </>
  );
}
