/**
 * The creator studio's own parts, the same on each of its pages (CreatorStudio: the dashboard and Comments; MyWorks: a
 * work's page): a card with its name and the way to all of it, a strip of numbers (a studio's key metrics), a line for
 * nothing yet, what people said on some works read at once, and the threads of comments, as YouTube Studio's Comments
 * lists them: who said it, when, what; Reply, the replies folded under it, Delete (one's own) or Report; the work it is
 * on at the right.
 */
import React from 'react';
import { ChevronDown, ChevronRight, Flag, Trash2 } from 'lucide-react';
import { ReplyIcon, type IconComponent } from '../ReplyIcon';
import { useLanguage, useT } from '@/i18n';
import { showPluginsLine } from '@/lib/plugins-window';
import type { Work } from '@/lib/community-share';
import { commentsApi, type CommunityComment } from '@/lib/community-social';
import { cached, readCached } from '@/lib/community-cache';
import { MakerMark } from './CommunityHome';
import { Composer, ago } from './CommunitySocial';
import { ReportButton } from './ReportDialog';
import type { WorkLook } from './MyWorks';
import styles from './CreatorStudio.module.css';

/* 1.2K, 38.4K: counts as people read them at a glance */
export const compact = (n: number, language: string) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** A section of a page: its name (and how many it holds, when said), the way to all of it, what it holds. */
export function Card({ title, count, all, children, data }: { title: string; count?: number | undefined; all?: (() => void) | undefined; children: React.ReactNode; data?: string }) {
  const t = useT();
  return (
    <section className={styles.card} data-studio-card={data}>
      <header>
        <h2>{title}{count ? <i>{count}</i> : null}</h2>
        {all ? <button type="button" onClick={all}>{t('communityHome.seeAll')}<ChevronRight size={15} aria-hidden /></button> : null}
      </header>
      {children}
    </section>
  );
}

/** Nothing here yet: its mark and a line. */
export function Quiet({ icon: Icon, text }: { icon: IconComponent; text: string }) {
  return <p className={styles.quietBox}><Icon size={18} strokeWidth={1.6} aria-hidden /><span>{text}</span></p>;
}

/** Numbers, each its word over it (null: not counted: —) and a line under it when there is one to say; one with a place of its own goes there when pressed. */
export function Metrics({ label, items }: { label: string; items: ReadonlyArray<{ key: string; label: string; value: number | null; note?: string | undefined; go?: (() => void) | undefined }> }) {
  const language = useLanguage();
  return (
    <section className={styles.metrics} aria-label={label}>
      {items.map(({ key, label: word, value, note, go }) => {
        const inner = <><span>{word}</span><b>{value === null ? '—' : compact(value, language)}</b>{note ? <small>{note}</small> : null}</>;
        return go ? <button key={key} type="button" className={styles.metric} onClick={go} data-studio-stat={key}>{inner}</button>
          : <div key={key} className={styles.metric} data-studio-stat={key}>{inner}</div>;
      })}
    </section>
  );
}

/** A comment on one of the person's works, with the work and where it is listed. */
export interface Said { comment: CommunityComment; entry: string; work: Work }
type Comments = { comments: CommunityComment[]; count: number };
/* every work's comments together, the newest first, none taken down */
const together = (lists: Said[][]) => lists.flat().filter((x) => !x.comment.removed).sort((a, b) => (a.comment.createdAt < b.comment.createdAt ? 1 : -1));
/**
 * What people said on the person's live works, the newest first: what was read last at once (lib/community-cache), each
 * work's read again under it (`stamp`: after an answer or a removal, at once).
 */
export function useCommentsOn(works: Work[], look: (w: Work) => WorkLook, stamp = 0): Said[] | null {
  const pairs = works.map((w) => ({ work: w, entry: look(w).entry ?? w.entry })).filter((p): p is { work: Work; entry: string } => Boolean(p.entry));
  const key = pairs.map((p) => p.entry).join('|');
  const kept = () => {
    const lists = pairs.map((p) => cached<Comments>(`comments:${p.entry}`)?.comments.map((comment) => ({ comment, entry: p.entry, work: p.work })));
    return lists.every(Boolean) ? together(lists as Said[][]) : null;
  };
  const [items, setItems] = React.useState<Said[] | null>(kept);
  React.useEffect(() => {
    let live = true;
    setItems((now) => kept() ?? now);
    void Promise.all(pairs.map((p) => readCached(`comments:${p.entry}`, () => commentsApi.list(p.entry))
      .then((r) => r.comments.map((comment) => ({ comment, entry: p.entry, work: p.work })), () => cached<Comments>(`comments:${p.entry}`)?.comments.map((comment) => ({ comment, entry: p.entry, work: p.work })) ?? [])))
      .then((lists) => { if (live) setItems(together(lists)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the works or the stamp change, not the look's identity
  }, [key, stamp]);
  return items;
}

/** Whether the person answered a comment (one of its replies is theirs). */
export const answered = (comment: CommunityComment, me: string | null) => Boolean(me && comment.replies?.some((r) => r.author.name === me && !r.removed));

/** Someone's picture, round (their letter on their colour when they have none). */
function Face({ who, size }: { who: CommunityComment['author']; size: number }) {
  return (
    <button type="button" className={styles.face} style={{ width: size, height: size }} onClick={() => showPluginsLine(`author:${who.name}`)} aria-label={who.displayName || who.name}>
      {who.avatar ? <img src={who.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={who.name} size={size} />}
    </button>
  );
}

/**
 * Threads of comments (see above). `showWork`: the work each is on at the right (the Comments page; not on a work's own
 * page). `onChanged`: something was said or taken back: read them again. `onProblem`: why it could not be.
 */
export function CommentThreads({ items, me, look, showWork = true, onChanged, onProblem }: {
  items: Said[]; me: string | null; look: (w: Work) => WorkLook; showWork?: boolean; onChanged: () => void; onProblem: (said: string) => void;
}) {
  return (
    <ol className={styles.threads}>
      {items.map((item) => <Thread key={item.comment.id} item={item} me={me} look={look} showWork={showWork} onChanged={onChanged} onProblem={onProblem} />)}
    </ol>
  );
}

function Thread({ item, me, look, showWork, onChanged, onProblem }: { item: Said; me: string | null; look: (w: Work) => WorkLook; showWork: boolean; onChanged: () => void; onProblem: (said: string) => void }) {
  const t = useT();
  const language = useLanguage();
  const { comment, entry, work } = item;
  const [replying, setReplying] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const replies = (comment.replies ?? []).filter((r) => !r.removed);
  const fail = (e: unknown) => onProblem(e instanceof Error ? e.message : String(e));
  const reply = async (body: string) => {
    try { await commentsApi.add(entry, body, comment.id); setReplying(false); setOpen(true); onChanged(); return true; } catch (e) { fail(e); return false; }
  };
  const remove = (id: string) => { void commentsApi.remove(entry, id).then(onChanged, fail); };
  const l = look(work);
  const who = comment.author;
  const mine = who.name === me;
  return (
    <li className={styles.thread} data-studio-comment={comment.id}>
      <Face who={who} size={40} />
      <div className={styles.threadBody}>
        <p className={styles.threadHead}>
          <b>{who.displayName || who.name}</b><span>@{who.name}</span><span>· {ago(comment.createdAt, language)}</span>
          {mine ? <i>{t('communityHome.peopleYou')}</i> : null}
        </p>
        <p className={styles.threadText}>{comment.body}</p>
        <div className={styles.threadActions}>
          {me ? <button type="button" onClick={() => setReplying(!replying)} data-thread-reply=""><ReplyIcon size={14} aria-hidden />{t('social.reply')}</button> : null}
          {replies.length ? (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={styles.threadToggle}>
              <ChevronDown size={14} aria-hidden style={{ transform: open ? 'rotate(180deg)' : undefined }} />{t(open ? 'studio.hideReplies' : 'studio.replies').replace('{n}', String(replies.length))}
            </button>
          ) : null}
          {mine ? <button type="button" onClick={() => remove(comment.id)}><Trash2 size={13} aria-hidden />{t('social.delete')}</button>
            : <ReportButton entry={entry} comment={comment.id}><Flag size={13} aria-hidden />{t('social.report')}</ReportButton>}
        </div>
        {replying ? (
          <div className={styles.threadComposer}>
            <Composer autoFocus placeholder={t('social.replyPlaceholder').replace('{name}', who.displayName || who.name)} onCancel={() => setReplying(false)} onPost={reply} />
          </div>
        ) : null}
        {open && replies.length ? (
          <ol className={styles.threadReplies}>
            {replies.map((r) => (
              <li key={r.id} className={styles.reply} data-studio-reply={r.id}>
                <Face who={r.author} size={28} />
                <div className={styles.threadBody}>
                  <p className={styles.threadHead}>
                    <b>{r.author.displayName || r.author.name}</b><span>· {ago(r.createdAt, language)}</span>
                    {r.author.name === me ? <i>{t('communityHome.peopleYou')}</i> : null}
                  </p>
                  <p className={styles.threadText}>{r.body}</p>
                  {r.author.name === me ? <div className={styles.threadActions}><button type="button" onClick={() => remove(r.id)}><Trash2 size={13} aria-hidden />{t('social.delete')}</button></div> : null}
                </div>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
      {showWork ? (
        <button type="button" className={styles.threadWork} onClick={() => showPluginsLine('publish', l.entry ?? work.entry ?? work.key)} title={l.title}>
          <span className={styles.thumb}>{l.cover}</span>
          <span>{l.title}</span>
        </button>
      ) : null}
    </li>
  );
}
