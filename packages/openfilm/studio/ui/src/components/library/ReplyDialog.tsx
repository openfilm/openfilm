/**
 * Replying to a post from where it is shown (the Posts feed, a post's card on the first page), as X's reply window:
 * where it was pressed, the post stays and the window comes up over it (River, 2026-12-05: going to the post's page
 * to answer it felt strange). Over the words, the post answered (its author's picture, name, when, what it says, its
 * picture small at the right), a line down from that picture to the person's own; "Replying to @name"; the words
 * (⌘↵ sends them); emoji; Reply. Sent, it closes and says so with View, which opens the post at its comments; the
 * card's count goes up at once (commentsApi.add). On the page's own colour, the page under it lightened as X's
 * (River, 2026-12-05: the menu's grey did not suit it). A press beside it, ×, or Esc closes it while it holds no words;
 * with words in it they ask first whether to throw them away (River, 2026-12-05: a press outside closes it when
 * nothing is written, else a second question; there are no drafts). Not signed in: the sign-in window asks first, this
 * one opening once they are.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Smile, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName } from '@/lib/library';
import { commentsApi } from '@/lib/community-social';
import { useOwnProfileSeen, usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, requireAccount } from '@/lib/sign-in-gate';
import { showPluginsLine } from '@/lib/plugins-window';
import { rememberEmoji } from '@/lib/emoji';
import { articleAbout, articleEntry, articleSub, articleTitle, postMedia, tutorialsApi, type CommunityTutorial } from '@/lib/community-tutorials';
import { EmojiPanel } from './CommentBox';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ago, useSocialSaid } from './CommunitySocial';
import { CardPicture } from './CardPicture';
import { Toast, useToast } from '../Toast';
import styles from './ReplyDialog.module.css';

const LIMIT = 1000;

/** The post opened at its comments: its page, then (once they are there) its comments in view. */
export function openAtComments(article: CommunityTutorial): void {
  const entry = articleEntry(article);
  showPluginsLine('tutorials', articleSub(article));
  let frames = 0;
  const look = () => {
    const at = document.getElementById(`comments-${entry}`);
    if (at) at.scrollIntoView({ block: 'start' });
    else if (++frames < 240) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/**
 * Reply for one post: `start` opens the window (asking for a sign-in first when no one is), `held` is the window and
 * what it says once sent, to be put anywhere in the card (both are fixed over the page).
 */
export function useReply(article: CommunityTutorial): { start: () => void; held: React.ReactNode } {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const toast = useToast();
  const start = () => { if (requireAccount('comment', () => setOpen(true))) setOpen(true); };
  const close = React.useCallback(() => setOpen(false), []);
  const sent = () => {
    setOpen(false);
    toast.show(t('articles.replied'), { label: t('articles.replyView'), run: () => openAtComments(article) });
  };
  return {
    start,
    held: <>{open ? <ReplyDialog article={article} onClose={close} onSent={sent} /> : null}<Toast toast={toast.current} /></>,
  };
}

/* a press, a key or a pointer in the window is the window's: not the card's under it in the tree (a portal's events
   go up the tree it was put in, and the card opens its post when pressed) */
const keep = (e: React.SyntheticEvent) => e.stopPropagation();

function ReplyDialog({ article, onClose, onSent }: { article: CommunityTutorial; onClose: () => void; onSent: () => void }) {
  const t = useT();
  const language = useLanguage();
  const sayError = useSocialSaid();
  const entry = articleEntry(article);
  const profile = usePublicMaker(article.owner);
  const me = useOwnProfileSeen()?.profile ?? null;
  const [body, setBody] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  /* asking whether to throw the words away */
  const [asking, setAsking] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [emojiAt, setEmojiAt] = React.useState<DOMRect | null>(null);
  const area = React.useRef<HTMLTextAreaElement>(null);
  const title = articleTitle(article, language);
  const about = articleAbout(article, language);
  /* as the feed shows it: a post whose first line was cut to be its title says it whole, once */
  const said = about && about !== title ? about : null;
  const titleShown = !(said && title.endsWith('…') && said.startsWith(title.slice(0, -1)));
  const name = profile?.displayName || (byOpenFilm(article.owner) ? 'OpenFilm' : makerName(article.owner));
  const handleShown = name.replace(/\s+/g, '').toLowerCase() !== article.owner.toLowerCase();
  const picture = postMedia(article) !== 'none';
  const ready = !busy && body.trim().length > 0;
  /* "Replying to {name}" with the name as a handle, in the accent */
  const [toBefore, toAfter = ''] = t('articles.replyingTo').split('{name}');

  /* the words grow with what is written, to a point */
  React.useLayoutEffect(() => {
    const el = area.current;
    if (el) { el.style.height = '0px'; el.style.height = `${Math.min(Math.max(el.scrollHeight, 96), Math.round(window.innerHeight * 0.45))}px`; }
  }, [body]);
  React.useEffect(() => { area.current?.focus(); }, []);

  /* leaving it (a press beside it, ×, Esc): at once with no words; with words, asked first. Not while it is sending */
  const leave = () => {
    if (busy) return;
    if (body.trim()) setAsking(true); else onClose();
  };
  const stay = () => { setAsking(false); requestAnimationFrame(() => area.current?.focus()); };
  /* Esc: the emoji, a menu or the sign-in window over it first; then the question (back to the words), then this */
  const latest = React.useRef({ leave, stay, asking });
  latest.current = { leave, stay, asking };
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[data-emoji-panel], [data-sign-in-ask], .of-menu')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (latest.current.asking) latest.current.stay(); else latest.current.leave();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const send = async () => {
    const words = body.trim();
    if (!words || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await commentsApi.add(entry, words);
      setBusy(false);
      onSent();
    } catch (e) {
      setBusy(false);
      /* the sign-in ran out: signed in again, it is sent */
      if (!askedToSignIn(e, 'comment', () => void send())) setProblem(sayError(e));
    }
  };
  const put = (text: string) => {
    const el = area.current;
    if (!el) return;
    const from = el.selectionStart, to = el.selectionEnd;
    const next = (body.slice(0, from) + text + body.slice(to)).slice(0, LIMIT);
    setBody(next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(from + text.length, from + text.length); });
  };

  return createPortal(
    <div className={styles.back} onClick={keep} onPointerDown={keep} onKeyDown={keep} data-reply-dialog={entry}
      onMouseDown={(e) => { keep(e); if (e.target === e.currentTarget && !asking) leave(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('social.reply')} className={styles.box}>
        <header className={styles.head}>
          <button type="button" className={styles.close} onClick={leave} aria-label={t('articles.replyClose')} title={t('articles.replyClose')} data-reply-close="">
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className={styles.post} data-reply-post="">
          <span className={styles.side}>
            <MakerPicture name={article.owner} size={40} avatar={profile?.avatar ?? null} fallback={<MakerMark name={article.owner} size={40} />} />
            <i className={styles.thread} aria-hidden />
          </span>
          <div className={styles.postMain}>
            <div className={styles.postHead}>
              <b>{name}</b>
              {handleShown ? <span>@{article.owner}</span> : null}
              {article.at ? <><span aria-hidden>·</span><time dateTime={article.at}>{ago(article.at, language)}</time></> : null}
            </div>
            <div className={styles.postBody}>
              <p className={styles.postText}>
                {titleShown ? <b>{title}</b> : null}
                {titleShown && said ? <br /> : null}
                {said}
              </p>
              {picture ? <span className={styles.thumb}><CardPicture src={tutorialsApi.cover(article)} look={article.look} lazy={false} /></span> : null}
            </div>
            <p className={styles.to}>{toBefore}<b>@{article.owner}</b>{toAfter}</p>
          </div>
        </div>
        <div className={styles.write}>
          <span className={styles.me} aria-hidden>{me?.avatar ? <img src={me.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={me?.name ?? '?'} size={40} />}</span>
          <textarea ref={area} value={body} rows={1} maxLength={LIMIT} placeholder={t('articles.replyPlaceholder')} onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} data-reply-words="" />
        </div>
        {problem ? <p role="alert" className={styles.problem}>{problem}</p> : null}
        <footer className={styles.foot}>
          <button type="button" className={styles.tool} aria-pressed={Boolean(emojiAt)} onClick={(e) => setEmojiAt(emojiAt ? null : e.currentTarget.getBoundingClientRect())}
            title={t('postComments.emoji')} aria-label={t('postComments.emoji')}>
            <Smile size={19} aria-hidden />
          </button>
          <span className={styles.count} data-near={body.length > 900 || undefined}>{body.length > 800 ? `${body.length}/${LIMIT}` : ''}</span>
          <button type="button" className={styles.send} disabled={!ready} onClick={() => void send()} data-reply-send="">
            {busy ? <Loader2 size={15} className={styles.spin} aria-hidden /> : null}{t('social.reply')}
          </button>
        </footer>
      </div>
      {emojiAt ? <EmojiPanel anchor={emojiAt} onClose={() => setEmojiAt(null)} onPick={(e) => { rememberEmoji(e); put(e); }} /> : null}
      {/* written to, and leaving: throw the words away, or back to them (a press beside the question is back to them) */}
      {asking ? (
        <div className={styles.askBack} onMouseDown={(e) => { if (e.target === e.currentTarget) stay(); }} data-reply-discard="">
          <div role="alertdialog" aria-modal="true" aria-labelledby="reply-discard-title" aria-describedby="reply-discard-text" className={styles.ask}>
            <h3 id="reply-discard-title">{t('articles.discardReplyTitle')}</h3>
            <p id="reply-discard-text">{t('articles.discardReplyText')}</p>
            <button type="button" className={styles.discard} onClick={onClose} autoFocus data-reply-discard-yes="">{t('articles.discardReply')}</button>
            <button type="button" className={styles.keepWriting} onClick={stay} data-reply-discard-no="">{t('articles.keepEditing')}</button>
          </div>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
