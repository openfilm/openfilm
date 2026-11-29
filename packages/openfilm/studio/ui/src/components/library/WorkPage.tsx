/**
 * A work's page in the Community, one layout for every kind, as Figma's resource pages are: what it is at the left
 * (its mark, its name, how many like and use it, whose it is, what to do with it) and it shown large at the right (a
 * film, its pictures, its things, its instructions); its tabs across under them; what the tab says beside its details
 * (whose, what it may do on this computer, its version, licence, how to share it, reporting it). Once its head is
 * scrolled away, a bar comes down at the top with its name and what to do, so the main button is never far.
 * Used by SkillPage (skills, others' plugins), PluginsPane (OpenFilm's plugins, packs) and ExamplesGallery (films).
 */
import * as React from 'react';
import { ArrowLeft, Bookmark, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Heart, Link2, Play, ScrollText, UserRound, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { setLiked, setSaved, useSocial } from '@/lib/community-social';
import { useCommunityService } from '@/lib/community-service';
import { usePublicMaker } from '@/lib/community-profiles';
import { makerName } from '@/lib/library';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { useSocialSaid } from './CommunitySocial';
import { useToast, Toast } from '../Toast';
import styles from './WorkPage.module.css';

export { styles as workStyles };

/** A fact of its head: a mark and a few words (its kind, how many like it, how many use it, its length). */
export interface WorkFact { key: string; icon?: LucideIcon | undefined; text: React.ReactNode }

/**
 * The page. `head`: what is said at its left; `media`: it shown large at its right (none: the head alone, across);
 * `tabs`: its parts across (none: a rule); `children`: the part shown; `side`: its details; `bar`: what to do, kept in
 * the bar at the top once the head is scrolled away (none: the head's main button is the page's only way).
 */
export function WorkPage({ data, head, media, tabs, side, bar, onBack, children, scrollKey }: {
  data?: Record<string, string>;
  head: {
    mark?: React.ReactNode; title: React.ReactNode; badges?: React.ReactNode; facts: ReadonlyArray<WorkFact | null | false>;
    maker?: React.ReactNode; actions: React.ReactNode; status?: React.ReactNode; notice?: React.ReactNode;
    /** its name as plain words, for the bar */
    name: string;
  };
  media?: React.ReactNode; tabs?: React.ReactNode; side?: React.ReactNode; bar?: React.ReactNode;
  /** a way back, outside the desktop's Community page (whose bar has its own) */
  onBack?: (() => void) | undefined;
  /** another work shown in the same page starts at its top */
  scrollKey?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const scroller = React.useRef<HTMLDivElement>(null);
  const actions = React.useRef<HTMLDivElement>(null);
  const [barShown, setBarShown] = React.useState(false);
  React.useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [scrollKey]);
  /* the bar comes down once the head's buttons have gone up out of sight, and goes once they are back */
  React.useEffect(() => {
    const root = scroller.current, watched = actions.current;
    if (!root || !watched || !bar) return undefined;
    const seen = new IntersectionObserver(([e]) => { if (e) setBarShown(!e.isIntersecting && e.boundingClientRect.top < (e.rootBounds?.top ?? 0) + 8); }, { root, threshold: 0 });
    seen.observe(watched);
    return () => seen.disconnect();
  }, [bar]);
  const facts = head.facts.filter((f): f is WorkFact => Boolean(f));
  return (
    <div ref={scroller} className={styles.scroll} {...data}>
      {bar ? (
        <div className={styles.bar} data-shown={barShown || undefined} aria-hidden={!barShown}>
          <div className={styles.barInner} data-work-bar="">
            {head.mark ? <span className={styles.barMark}>{head.mark}</span> : null}
            <span className={styles.barTitle}>{head.name}</span>
            <div className={styles.barActions}>{bar}</div>
          </div>
        </div>
      ) : null}
      <div className={styles.page}>
        {onBack ? <button type="button" className={styles.back} onClick={onBack}><ArrowLeft size={15} aria-hidden />{t('gallery.back')}</button> : null}
        <header className={styles.head} data-media={media ? '' : undefined} data-work-head="">
          <div className={styles.info}>
            {head.mark ? <span className={styles.mark}>{head.mark}</span> : null}
            <h1 className={styles.title}>{head.title}{head.badges}</h1>
            {facts.length ? (
              <div className={styles.facts} data-work-facts="">
                {facts.map((f) => { const Icon = f.icon; return <span key={f.key} data-work-fact={f.key}>{Icon ? <Icon size={15} strokeWidth={1.9} aria-hidden /> : null}{f.text}</span>; })}
              </div>
            ) : null}
            {head.maker ? <div className={styles.maker}>{head.maker}</div> : null}
            <div ref={actions} className={styles.actions} data-detail-actions="">{head.actions}</div>
            {head.status ? <p className={styles.status} data-work-status="">{head.status}</p> : null}
          </div>
          {media ? <div className={styles.media} data-work-media="">{media}</div> : null}
        </header>
        {head.notice ? <div className={styles.notice}>{head.notice}</div> : null}
        {tabs ? <div className={styles.tabs}>{tabs}</div> : <hr className={styles.rule} />}
        <div className={styles.body} data-side={side ? '' : undefined}>
          <div className={styles.main}>{children}</div>
          {side ? <aside className={styles.side} data-detail-aside="">{side}</aside> : null}
        </div>
      </div>
    </div>
  );
}

/** A main button: filled; `busy`, a turning ring before its words. */
export function WorkButton({ kind = 'primary', busy = false, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'danger'; busy?: boolean }) {
  return (
    <button type="button" {...props} disabled={props.disabled || busy} data-danger={kind === 'danger' || undefined}
      className={kind === 'primary' ? styles.primary : styles.secondary}>
      {busy ? <span aria-hidden className={styles.spin} /> : null}
      {children}
    </button>
  );
}

/** More to do with it, under ⋯ at the end of its buttons: its menu. */
export function WorkMore({ items, label }: { items: readonly ContextMenuEntry[]; label?: string }) {
  const t = useT();
  const [at, setAt] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  if (!items.length) return null;
  return (
    <>
      <button ref={button} type="button" className={styles.square} aria-label={label ?? t('work.more')} title={label ?? t('work.more')} aria-haspopup="menu" aria-expanded={Boolean(at)} data-work-more=""
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 6, top: r.top - 6 }); }}>
        <Ellipsis size={17} strokeWidth={2} aria-hidden />
      </button>
      {at ? <ContextMenu x={at.x} y={at.y} flipTo={at.top} trigger={button} items={items} onClose={() => setAt(null)} /> : null}
    </>
  );
}

/**
 * Liking and saving it, as Figma's page has them beside its main button: the heart with how many like it, the
 * bookmark. Nothing for a service with no Community.
 */
export function WorkSocial({ entry, compact = false }: { entry: string; /** the bar's: the heart alone */ compact?: boolean }) {
  const t = useT();
  const social = useSocial();
  const said = useSocialSaid();
  const service = useCommunityService();
  const [note, setNote] = React.useState<string | null>(null);
  if (service === 'unavailable') return null;
  const liked = social.liked.has(entry);
  const saved = social.saved.includes(entry);
  const likes = social.counts[entry]?.likes ?? 0;
  const language = useLanguage();
  const act = (run: () => Promise<void>) => { setNote(null); void run().catch((e) => setNote(said(e))); };
  return (
    <>
      <button type="button" className={styles.square} aria-pressed={liked} data-like="" data-social-like={liked ? 'on' : 'off'}
        aria-label={t(liked ? 'social.liked' : 'social.like')} title={t(liked ? 'social.liked' : 'social.like')} onClick={() => act(() => setLiked(entry, !liked))}>
        <Heart key={String(liked)} size={17} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />
        {likes ? <span>{compactCount(likes, language)}</span> : null}
      </button>
      {compact ? null : (
        <button type="button" className={styles.square} aria-pressed={saved} data-save="" data-social-save={saved ? 'on' : 'off'}
          aria-label={t(saved ? 'social.saved' : 'social.save')} title={t(saved ? 'social.saved' : 'social.save')} onClick={() => act(() => setSaved(entry, !saved))}>
          <Bookmark key={String(saved)} size={17} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} aria-hidden />
        </button>
      )}
      {note ? <span role="status" className="basis-full text-[12.5px] text-[var(--text-muted)]">{note}</span> : null}
    </>
  );
}

/** 1.2K, 3.4M (1547, 1.5万 in Chinese): a count as a card or a head says it, in the page's language. */
export function compactCount(n: number, language?: string): string {
  return new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

/** Read-only count for cards and details, with its unit available on hover and to assistive technology. */
export function WorkCount({ kind, value }: { kind: 'likes' | 'installs'; value: number | null }) {
  const t = useT();
  const language = useLanguage();
  const likes = kind === 'likes';
  const label = value === null
    ? t(likes ? 'communityHome.statLikesUnavailable' : 'communityHome.statInstallsUnavailable')
    : t(likes ? 'communityHome.statLikesTip' : 'assetDrawer.installs').replace('{n}', value.toLocaleString(language));
  const Icon = likes ? Heart : UserRound;
  if (value === null) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums" role="img" aria-label={label}
      title={label} data-work-count={kind}>
      <Icon size={12} strokeWidth={1.8} aria-hidden />{compactCount(value, language)}
    </span>
  );
}

/** Someone's picture: their own when their Community page has one, else their mark (`fallback`). */
export function MakerPicture({ name, size = 24, avatar, fallback }: { name: string; size?: number; avatar?: string | null; fallback: React.ReactNode }) {
  const maker = usePublicMaker(avatar === undefined ? name : '');
  const src = avatar === undefined ? maker?.avatar : avatar;
  const [failed, setFailed] = React.useState<string | null>(null);
  if (!src || src === failed) return <>{fallback}</>;
  return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(src)} className="shrink-0 rounded-full bg-[var(--bg-field)] object-cover" style={{ width: size, height: size }} />;
}

/** The author and a link to their profile. */
export function WorkMaker({ name, shown, mark, onOpen, after }: {
  name: string; /** their name as it is said (a GitHub owner's own capitals) */ shown?: string | undefined;
  mark: React.ReactNode; onOpen?: (() => void) | undefined; after?: React.ReactNode;
}) {
  const profile = usePublicMaker(name);
  const body = (
    <>
      <MakerPicture name={name} size={24} avatar={profile?.avatar ?? null} fallback={mark} />
      <span className="truncate">{profile?.displayName || shown || makerName(name)}</span>
    </>
  );
  return (
    <div className="flex min-w-0 items-center gap-2" data-work-maker={name}>
      {onOpen ? <button type="button" onClick={onOpen} className="inline-flex min-w-0 items-center gap-2 rounded-full text-[14px] font-medium text-[var(--text)] hover:underline hover:underline-offset-4">{body}</button>
        : <span className="inline-flex min-w-0 items-center gap-2 text-[14px] font-medium text-[var(--text)]">{body}</span>}
      {after}
    </div>
  );
}

/** One of the details column's blocks: its heading, then what is in it. */
export function SideBlock({ title, children, data }: { title?: string; children: React.ReactNode; data?: string }) {
  return (
    <section className={styles.block} data-side-block={data}>
      {title ? <h3>{title}</h3> : null}
      {children}
    </section>
  );
}

/** A details row: an icon (or a picture), its words, a quieter line under them; `more`, a list folded under it. */
export interface SideRow { key: string; icon: LucideIcon | React.ReactNode; text: React.ReactNode; note?: React.ReactNode; more?: React.ReactNode; /** its mark green (nothing to worry about) or amber (something to know first) */ tone?: 'ok' | 'warn' | undefined }

/** Rows of what it is, each an icon and its words, as Figma's details list "For Figma", "Restricted network access". */
export function SideRows({ rows }: { rows: ReadonlyArray<SideRow | null | false> }) {
  const shown = rows.filter((r): r is SideRow => Boolean(r));
  if (!shown.length) return null;
  return (
    <ul className={styles.rows}>
      {shown.map((r) => {
        const Icon = typeof r.icon === 'function' || (typeof r.icon === 'object' && r.icon !== null && 'render' in (r.icon as object)) ? r.icon as LucideIcon : null;
        return (
          <li key={r.key} data-fact={r.key} data-tone={r.tone}>
            <span>{Icon ? <Icon size={16} strokeWidth={1.8} aria-hidden /> : r.icon as React.ReactNode}</span>
            <div>{r.more ? <Folded text={r.text} more={r.more} /> : r.text}{r.note ? <small>{r.note}</small> : null}</div>
          </li>
        );
      })}
    </ul>
  );
}

function Folded({ text, more }: { text: React.ReactNode; more: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className={styles.more} aria-expanded={open} onClick={() => setOpen(!open)}>{text}<ChevronDown size={14} aria-hidden /></button>
      {open ? more : null}
    </>
  );
}

/** The hosts a plugin's page may reach, as the details' folded list shows them. */
export function HostList({ hosts }: { hosts: readonly string[] }) {
  return <ul className={styles.hosts}>{hosts.map((h) => <li key={h}>{h}</li>)}</ul>;
}

/* the share marks of the places a link is shared to */
const X_MARK = <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.17h1.7L7.4 4.74H5.58l11.09 14.43Z" /></svg>;
const FACEBOOK_MARK = <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2a10 10 0 0 0-1.56 19.88v-7H7.9V12h2.54V9.8c0-2.5 1.49-3.89 3.78-3.89 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56V12h2.78l-.44 2.89h-2.34v7A10 10 0 0 0 12 2Z" /></svg>;
const THREADS_MARK = <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M17.4 11.2a7 7 0 0 0-.27-.12c-.16-2.92-1.75-4.6-4.43-4.61h-.04c-1.6 0-2.94.69-3.76 1.93l1.47 1.01c.62-.93 1.58-1.13 2.29-1.13h.03c.88 0 1.55.26 1.98.76.31.37.52.87.62 1.51a11 11 0 0 0-2.5-.12c-2.5.14-4.12 1.6-4.01 3.64.06 1.03.57 1.92 1.45 2.5.74.49 1.7.73 2.69.67 1.31-.07 2.34-.57 3.05-1.48.54-.69.88-1.58 1.04-2.71.62.38 1.09.88 1.34 1.48.43 1.02.46 2.7-.91 4.07-1.2 1.2-2.64 1.72-4.82 1.73-2.42-.02-4.25-.8-5.44-2.3-1.11-1.42-1.69-3.46-1.71-6.08.02-2.62.6-4.66 1.71-6.07 1.19-1.51 3.02-2.29 5.44-2.31 2.44.02 4.3.8 5.53 2.33.6.75 1.06 1.69 1.36 2.79l1.72-.46c-.37-1.36-.94-2.53-1.71-3.49C17.69 2.82 15.4 1.84 12.45 1.82h-.01c-2.94.02-5.2 1-6.71 2.92-1.35 1.71-2.04 4.09-2.07 7.07v.02c.03 2.98.72 5.36 2.07 7.07 1.51 1.92 3.77 2.9 6.71 2.92h.01c2.61-.02 4.46-.7 5.98-2.23 1.99-1.99 1.93-4.48 1.28-6.02-.47-1.1-1.36-1.99-2.58-2.57Zm-4.5 4.23c-1.09.06-2.23-.43-2.28-1.48-.04-.78.55-1.65 2.34-1.75l.61-.02c.65 0 1.27.06 1.83.18-.21 2.6-1.42 3.01-2.5 3.07Z" /></svg>;
const LINKEDIN_MARK = <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0Z" /></svg>;

/** Sharing its page: its link copied, or it posted where people are (X, Facebook, Threads, LinkedIn). */
export function ShareRow({ url, title }: { url: string; title: string }) {
  const t = useT();
  const toast = useToast();
  const u = encodeURIComponent(url), words = encodeURIComponent(title);
  const places: Array<{ key: string; label: string; href: string; mark: React.ReactNode }> = [
    { key: 'x', label: 'X', href: `https://x.com/intent/post?url=${u}&text=${words}`, mark: X_MARK },
    { key: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${u}`, mark: FACEBOOK_MARK },
    { key: 'threads', label: 'Threads', href: `https://www.threads.net/intent/post?text=${words}%20${u}`, mark: THREADS_MARK },
    { key: 'linkedin', label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}`, mark: LINKEDIN_MARK },
  ];
  return (
    <div className={styles.share} data-share="">
      <button type="button" aria-label={t('work.copyLink')} title={t('work.copyLink')}
        onClick={() => { void navigator.clipboard.writeText(url).then(() => toast.show(t('work.linkCopied')), () => {}); }}>
        <Link2 size={16} strokeWidth={2} aria-hidden />
      </button>
      {places.map((p) => <a key={p.key} href={p.href} target="_blank" rel="noreferrer" aria-label={p.label} title={p.label}>{p.mark}</a>)}
      <Toast toast={toast.current} />
    </div>
  );
}

/** A quiet line at the details' foot (Report): its icon and words. */
export function QuietLink({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className={styles.quiet}>{children}</button>;
}

/** What a gallery shows: a picture, or a film that plays by itself, quiet and over again. */
export interface MediaItem { key: string; kind: 'image' | 'video'; src: string; poster?: string | undefined; fit?: 'cover' | 'contain' }

/**
 * It shown large, as a store's page shows its pictures: one at a time on a stage, the way to the one before and after
 * at its sides while pointed at (and the arrow keys), the others under it as small pictures to pick. With none,
 * `fallback` stands on the stage.
 */
export function MediaGallery({ items, fallback, ratio = '16 / 10' }: { items: readonly MediaItem[]; fallback?: React.ReactNode; ratio?: string }) {
  const t = useT();
  const [at, setAt] = React.useState(0);
  React.useEffect(() => { setAt(0); }, [items.map((i) => i.key).join('|')]);
  const shown = items[Math.min(at, items.length - 1)];
  const step = (by: number) => setAt((n) => (n + by + items.length) % items.length);
  return (
    <div style={{ '--ratio': ratio } as React.CSSProperties} data-media-gallery="">
      <div className={styles.stage} tabIndex={items.length > 1 ? 0 : -1}
        onKeyDown={(e) => { if (items.length < 2) return; if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } }}>
        {shown ? (shown.kind === 'video'
          ? <video key={shown.key} src={shown.src} poster={shown.poster} autoPlay muted loop playsInline data-fit={shown.fit} />
          : <img key={shown.key} src={shown.src} alt="" draggable={false} data-fit={shown.fit} />) : fallback}
        {items.length > 1 ? (
          <>
            <button type="button" className={styles.step} data-side="prev" aria-label={t('work.previous')} onClick={() => step(-1)}><ChevronLeft size={20} aria-hidden /></button>
            <button type="button" className={styles.step} data-side="next" aria-label={t('work.next')} onClick={() => step(1)}><ChevronRight size={20} aria-hidden /></button>
            <span className={styles.count}>{at + 1} / {items.length}</span>
          </>
        ) : null}
      </div>
      {items.length > 1 ? (
        <div className={styles.thumbs} role="tablist">
          {items.map((item, i) => (
            <button key={item.key} type="button" role="tab" className={styles.thumb} aria-current={i === at} aria-selected={i === at} onClick={() => setAt(i)}>
              {item.kind === 'video' ? (item.poster ? <img src={item.poster} alt="" /> : <video src={item.src} muted preload="metadata" />) : <img src={item.src} alt="" loading="lazy" />}
              {item.kind === 'video' ? <Play size={12} fill="currentColor" aria-hidden /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A stage of its own size for what is not a gallery (a film's player, a pack's things): its frame alone. */
export function MediaStage({ children, ratio = '16 / 10' }: { children: React.ReactNode; ratio?: string }) {
  return <div className={styles.stage} style={{ '--ratio': ratio } as React.CSSProperties}>{children}</div>;
}

/** Every skill's mark, one for all (Figma's skills share one): a rounded tile with a scroll of instructions in it. */
export function SkillTile({ size = 48 }: { size?: number }) {
  return (
    <span aria-hidden data-skill-tile="" className="relative inline-grid shrink-0 place-items-center text-[var(--text)]"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27), border: `${size >= 64 ? 1.5 : 1}px solid color-mix(in srgb, var(--text) 20%, transparent)`, background: 'color-mix(in srgb, var(--text) 3%, var(--bg-panel, var(--bg-raised)))' }}>
      <ScrollText size={Math.round(size * 0.42)} strokeWidth={size >= 64 ? 1.6 : 1.8} />
    </span>
  );
}

/** A skill's instructions as its picture, when it has none: a page of them under its name, fading at the foot. */
export function InstructionsPaper({ title, text }: { title: string; text: string | null }) {
  const body = (text ?? '').replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim().split('\n').slice(0, 40).join('\n');
  return (
    <div className={styles.paper} data-instructions-paper="">
      <span className={styles.paperHead}><ScrollText size={13} aria-hidden />SKILL.md</span>
      <h4>{title}</h4>
      <pre>{body || ' '}</pre>
    </div>
  );
}

/** A pack's things as its picture: the first large, four more beside it; its way to all of them in a corner. */
export function PackMosaic({ pictures, all, onAll }: { pictures: readonly React.ReactNode[]; all: string; onAll: () => void }) {
  const five = pictures.slice(0, 5);
  return (
    <div className={styles.mosaic} data-pack-mosaic="" style={five.length < 5 ? { gridTemplateColumns: five.length <= 1 ? '1fr' : five.length === 2 ? '1fr 1fr' : '2fr 1fr' } : undefined}>
      {five.map((p, i) => <div key={i}>{p}</div>)}
      <button type="button" className={styles.mosaicAll} onClick={onAll}>{all}<ChevronRight size={14} aria-hidden /></button>
    </div>
  );
}

/** One of OpenFilm's plugins with no pictures yet: its mark large on its own colours, what it does in chips under it. */
export function PluginPoster({ mark, glow, points }: { mark: React.ReactNode; glow: React.ReactNode; points: readonly string[] }) {
  return (
    <div className={styles.poster} data-plugin-poster="">
      <span className={styles.posterGlow} aria-hidden>{glow}</span>
      <span className={styles.posterMark}>{mark}</span>
      {points.length ? <div className={styles.posterChips}>{points.slice(0, 4).map((p) => <span key={p}>{p}</span>)}</div> : null}
    </div>
  );
}
