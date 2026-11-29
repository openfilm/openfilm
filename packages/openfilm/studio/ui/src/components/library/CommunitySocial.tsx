/**
 * Liking, saving and the comments on one thing of the Community, as its page shows them: Like with how many do, Save
 * (to the person's Saved), and under the page what people said, the newest first, each with its answers. Writing
 * needs the person signed in to OpenFilm, and a comment their name in the Community: the box to write in is there for
 * everyone, as YouTube's is, and pressed with no account the sign-in window asks (lib/sign-in-gate), the box ready
 * once they are. Reading needs nothing.
 */
import { useCommunityService } from '@/lib/community-service';
import { ReportButton } from './ReportDialog';
import * as React from 'react';
import { Bookmark, Flag, Heart, Languages, LayoutGrid, MessageCircle, Trash2, Reply } from 'lucide-react';
import { said, type Words } from '@/lib/community-words';
import { useLanguage, useT } from '@/i18n';
import { refreshOwnProfile, useOwnProfileSeen } from '@/lib/community-profiles';
import { commentsApi, setLiked, setSaved, SocialError, useSocial, type CommunityComment } from '@/lib/community-social';
import { askedToSignIn, askSignIn } from '@/lib/sign-in-gate';
import { showPluginsLine } from '@/lib/plugins-window';
import { MakerMark } from './CommunityHome';

/* what the service said, in the person's words when it is one of its own */
export function useSocialSaid() {
  const t = useT();
  return (e: unknown) => {
    const code = e instanceof SocialError ? e.code : null;
    return code === 'sign-in' ? t('social.signIn') : code === 'profile_required' ? t('social.nameFirst') : code === 'rate_limited' ? t('social.tooMany')
      : e instanceof Error ? e.message : String(e);
  };
}

/** Like and Save for one thing; its comments' count leads to them. `entry`: as the Community names it. */
export function SocialActions({ entry, comments = true }: { entry: string; comments?: boolean }) {
  const t = useT();
  const social = useSocial();
  const said = useSocialSaid();
  const service = useCommunityService();
  const [note, setNote] = React.useState<string | null>(null);
  const liked = social.liked.has(entry);
  const saved = social.saved.includes(entry);
  const counts = social.counts[entry];
  const act = (run: () => Promise<void>) => { setNote(null); void run().catch((e) => setNote(said(e))); };
  /* a service with no Community: nothing to like or save there */
  if (service === 'unavailable') return null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-social={entry}>
      {/* as a maker's page shows them (Figma's): the bookmark and the heart beside the main button, the heart with how
          many like it; Save (into the Library) is the page's own main button, not here */}
      <button type="button" aria-pressed={saved} onClick={() => act(() => setSaved(entry, !saved))} data-social-save={saved ? 'on' : 'off'}
        aria-label={t(saved ? 'social.saved' : 'social.save')} title={t(saved ? 'social.saved' : 'social.save')}
        className={`grid h-8 w-8 place-items-center rounded-lg border transition ${saved ? 'border-transparent bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>
        <Bookmark size={15} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} aria-hidden />
      </button>
      <button type="button" aria-pressed={liked} onClick={() => act(() => setLiked(entry, !liked))} data-social-like={liked ? 'on' : 'off'}
        aria-label={t(liked ? 'social.liked' : 'social.like')} title={t(liked ? 'social.liked' : 'social.like')}
        className={`inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition ${liked ? 'border-transparent bg-[color-mix(in_srgb,#ff3b5c_16%,transparent)] text-[#ff5c76]' : 'border-[var(--border)] text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>
        <Heart size={15} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />
        {counts?.likes ? <span className="tabular-nums">{counts.likes.toLocaleString()}</span> : null}
      </button>
      {comments ? (
        <a href={`#comments-${entry}`} onClick={(e) => { e.preventDefault(); document.getElementById(`comments-${entry}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
          className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">
          <MessageCircle size={14} strokeWidth={2} aria-hidden />{(counts?.comments ?? 0).toLocaleString()}
        </a>
      ) : null}
      {note ? <span role="status" className="text-[12.5px] text-[var(--text-muted)]">{note}</span> : null}
    </div>
  );
}

/**
 * A work's words as the person reads them: in their language; when OpenFilm translated them, marked so, with the way
 * to its author's own words and back (as Airbnb shows a translated listing).
 */
export function SaidIn({ words, field, text, className }: { words?: Words | undefined; field: 'about' | 'title' | 'description'; text: string; className?: string }) {
  const t = useT();
  const language = useLanguage();
  const [original, setOriginal] = React.useState(false);
  const shown = said(words, field, language, text);
  return (
    <span className={className} data-said={shown.machine ? (original ? 'original' : 'translated') : undefined}>
      {original ? shown.original : shown.text}
      {shown.machine ? (
        <button type="button" onClick={() => setOriginal(!original)} data-said-toggle=""
          className="ml-2 inline-flex items-center gap-1 whitespace-nowrap align-baseline text-[12px] text-[var(--text-faint)] hover:text-[var(--text)]">
          <Languages size={12} aria-hidden />{original ? t('words.showTranslated') : t('words.translatedShowOriginal')}
        </button>
      ) : null}
    </span>
  );
}

/**
 * One's own work, on its page: what its maker does there in place of Get, Save and Like, as YouTube shows a video's
 * owner Analytics and Edit video: managing it in 作品管理 (its details, versions, a new version, taking it down), its
 * likes and comments counted beside it, read only.
 */
export function OwnWorkActions({ entry }: { entry: string }) {
  const t = useT();
  const social = useSocial();
  const counts = social.counts[entry];
  return (
    <div className="flex flex-wrap items-center gap-2" data-own-work={entry}>
      <button type="button" onClick={() => showPluginsLine('publish', entry)} data-own-work-manage=""
        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--text)] px-3.5 text-[13px] font-medium text-[var(--bg-raised)] transition hover:opacity-90">
        <LayoutGrid size={14} aria-hidden />{t('ownWork.manage')}
      </button>
      <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 text-[13px] tabular-nums text-[var(--text-muted)]" title={t('social.likes')}>
        <Heart size={14} strokeWidth={2} aria-hidden />{(counts?.likes ?? 0).toLocaleString()}
      </span>
      <a href={`#comments-${entry}`} onClick={(e) => { e.preventDefault(); document.getElementById(`comments-${entry}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
        className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">
        <MessageCircle size={14} strokeWidth={2} aria-hidden />{(counts?.comments ?? 0).toLocaleString()}
      </a>
      <span className="ml-1 rounded-full bg-[var(--bg-field)] px-2.5 py-1 text-[12px] text-[var(--text-muted)]">{t('ownWork.yours')}</span>
    </div>
  );
}

/* "3 minutes ago", in the person's language */
export function ago(iso: string, language: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const f = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(s) >= size) return f.format(Math.round(s / size), unit);
  }
  return f.format(Math.round(s), 'second');
}

/** What people said about one thing, the newest first, each with its answers; the way to say something. */
export function CommentsSection({ entry, inTab = false }: { entry: string; /** under a work page's Comments tab, which names them and counts them: no heading of its own */ inTab?: boolean }) {
  const t = useT();
  const said = useSocialSaid();
  const service = useCommunityService();
  const [list, setList] = React.useState<CommunityComment[] | null>(null);
  const [count, setCount] = React.useState(0);
  /* who they are in the Community, as the account menu has it (read again at most once a minute; another account, its own) */
  const seen = useOwnProfileSeen();
  React.useEffect(() => { void refreshOwnProfile(); }, []);
  const me = seen?.profile?.name ?? null;
  /* the box is theirs to write in once they are signed in with a Community page; before, pressing it asks for that */
  const locked = !(seen?.signedIn && me);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const unlock = () => askSignIn('comment', { then: () => box.current?.focus() });
  const [error, setError] = React.useState<string | null>(null);
  const read = React.useCallback(() => commentsApi.list(entry).then((r) => { setList(r.comments); setCount(r.count); }, () => setList([])), [entry]);
  React.useEffect(() => { void read(); }, [read]);
  const post = async (body: string, parent?: string) => {
    setError(null);
    try { await commentsApi.add(entry, body, parent); await read(); return true; } catch (e) {
      /* the sign-in ran out: signed in again, what they wrote is still there to post */
      if (!askedToSignIn(e, 'comment')) setError(said(e));
      return false;
    }
  };
  const remove = async (id: string) => {
    setError(null);
    try { await commentsApi.remove(entry, id); await read(); } catch (e) { setError(said(e)); }
  };
  if (service === 'unavailable') return null;
  return (
    <section id={`comments-${entry}`} className={inTab ? 'mt-6 max-w-[760px]' : 'mt-10 scroll-mt-6'} data-comments={entry}>
      {inTab ? null : <h2 className="mb-3 text-[15px] font-semibold text-[var(--text)]">{t('social.comments')}{count ? <span className="ml-2 font-normal text-[var(--text-faint)]">{count.toLocaleString()}</span> : null}</h2>}
      <Composer onPost={(body) => post(body)} placeholder={t('social.commentPlaceholder')} inputRef={box} {...(locked ? { onLocked: unlock } : {})} />
      {error ? <p role="status" className="mt-2 text-[13px] text-[var(--warn)]">{error}</p> : null}
      {list === null ? null : list.length ? (
        <ol className="mt-5 flex flex-col gap-5">
          {list.map((c) => (
            <li key={c.id}>
              <Comment comment={c} mine={c.author.name === me} entry={entry} onRemove={remove} locked={locked}
                onReply={c.removed ? null : (body) => post(body, c.id)} />
              {c.replies?.length ? (
                <ol className="mt-3 flex flex-col gap-3 border-l border-[var(--border)] pl-4 ml-4">
                  {c.replies.map((r) => <li key={r.id}><Comment comment={r} mine={r.author.name === me} entry={entry} onRemove={remove} onReply={null} /></li>)}
                </ol>
              ) : null}
            </li>
          ))}
        </ol>
      ) : <p className="mt-4 text-[13px] text-[var(--text-faint)]">{t('social.noComments')}</p>}
    </section>
  );
}

/**
 * A box to write a comment in, and Post. `onLocked`: not theirs to write in yet (no account, or no Community page):
 * pressing it or typing in it asks for that instead (the sign-in window), nothing typed.
 */
export function Composer({ onPost, placeholder, autoFocus = false, onCancel, onLocked, inputRef }: {
  onPost: (body: string) => Promise<boolean>; placeholder: string; autoFocus?: boolean; onCancel?: () => void; onLocked?: () => void; inputRef?: React.Ref<HTMLTextAreaElement>;
}) {
  const t = useT();
  const [body, setBody] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const send = async () => {
    if (!body.trim()) return;
    setBusy(true);
    if (await onPost(body.trim())) setBody('');
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-2" data-comment-composer>
      <textarea ref={inputRef} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} rows={2} autoFocus={autoFocus} placeholder={placeholder}
        readOnly={Boolean(onLocked)} data-comment-locked={onLocked ? '' : undefined}
        onMouseDown={onLocked ? (e) => { e.preventDefault(); onLocked(); } : undefined}
        onKeyDown={(e) => {
          if (onLocked) { if (e.key.length === 1 || e.key === 'Enter') { e.preventDefault(); onLocked(); } return; }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
        }}
        className="min-h-[64px] w-full resize-y rounded-[10px] border border-[var(--border)] bg-transparent px-3 py-2 text-[13.5px] leading-[20px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[color-mix(in_srgb,var(--text)_36%,transparent)]" />
      <div className="flex items-center justify-end gap-2">
        {onCancel ? <button type="button" onClick={onCancel} className="h-8 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('communityHome.cancel')}</button> : null}
        <button type="button" disabled={busy || !body.trim()} onClick={() => void send()}
          className="h-8 rounded-full bg-[var(--text)] px-4 text-[13px] font-semibold text-[var(--bg-raised)] transition hover:opacity-90 disabled:opacity-40">{t('social.post')}</button>
      </div>
    </div>
  );
}

/** The language some words read as, as the Community's translator guesses it: kana Japanese, hangul Korean, Han Chinese, Spanish by its marks, else English. */
const readsAs = (text: string) => (/[\u3040-\u30ff]/.test(text) ? 'ja' : /[\uac00-\ud7af]/.test(text) ? 'ko' : /[\u4e00-\u9fff]/.test(text) ? 'zh' : /[ñáéíóúü¿¡]/i.test(text) ? 'es' : 'en');

export function Comment({ comment, mine, entry, onRemove, onReply, locked = false }: {
  comment: CommunityComment; mine: boolean; entry: string; onRemove: (id: string) => Promise<void>; onReply: ((body: string) => Promise<boolean>) | null;
  /** not theirs to answer yet: Reply asks them to sign in, the answer's box open once they are */
  locked?: boolean;
}) {
  const t = useT();
  const language = useLanguage();
  const [replying, setReplying] = React.useState(false);
  /* said in another language than the reader's: put into theirs when they ask, the original a press away (it is not translated by itself) */
  const [translated, setTranslated] = React.useState<{ text: string | null; shown: boolean; busy: boolean; failed: boolean }>({ text: null, shown: false, busy: false, failed: false });
  if (comment.removed) return <p className="text-[13px] italic text-[var(--text-faint)]" data-comment={comment.id}>{t('social.removed')}</p>;
  const foreign = readsAs(comment.body) !== language.split('-')[0];
  const translate = () => {
    if (translated.text) { setTranslated((now) => ({ ...now, shown: !now.shown })); return; }
    setTranslated((now) => ({ ...now, busy: true, failed: false }));
    void commentsApi.translate([comment.body], language).then(([text]) => {
      setTranslated(text && text !== comment.body ? { text, shown: true, busy: false, failed: false } : { text: null, shown: false, busy: false, failed: true });
    }, (e: unknown) => {
      setTranslated((now) => ({ ...now, busy: false }));
      if (!askedToSignIn(e, 'comment', translate)) setTranslated((now) => ({ ...now, failed: true }));
    });
  };
  const who = comment.author;
  const toAuthor = () => showPluginsLine(`author:${who.name}`);
  return (
    <div className="flex gap-3" data-comment={comment.id}>
      <button type="button" onClick={toAuthor} className="mt-0.5 h-8 w-8 flex-none overflow-hidden rounded-full" aria-label={who.displayName}>
        {who.avatar ? <img src={who.avatar} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <MakerMark name={who.name} size={32} />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
          <button type="button" onClick={toAuthor} className="font-medium text-[var(--text)] hover:underline">{who.displayName || who.name}</button>
          <span className="text-[var(--text-faint)]">@{who.name}</span>
          <span className="text-[var(--text-faint)]">· {ago(comment.createdAt, language)}</span>
        </p>
        <p className="mt-1 whitespace-pre-wrap break-words text-[13.5px] leading-[20px] text-[var(--text)]" data-comment-translated={translated.shown || undefined}>{translated.shown && translated.text ? translated.text : comment.body}</p>
        {translated.shown && translated.text ? <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{t('social.translatedBy')}</p> : null}
        {translated.failed ? <p role="status" className="mt-0.5 text-[11.5px] text-[var(--warn)]">{t('social.translateFailed')}</p> : null}
        <div className="mt-1.5 flex items-center gap-3 text-[12px] text-[var(--text-muted)]">
          {onReply ? <button type="button" onClick={() => (locked ? askSignIn('comment', { then: () => setReplying(true) }) : setReplying(true))} className="inline-flex items-center gap-1 hover:text-[var(--text)]"><Reply size={12} aria-hidden />{t('social.reply')}</button> : null}
          {foreign ? <button type="button" onClick={translate} disabled={translated.busy} className="inline-flex items-center gap-1 hover:text-[var(--text)] disabled:opacity-50" data-comment-translate><Languages size={12} aria-hidden />{t(translated.shown ? 'social.seeOriginal' : 'social.translate')}</button> : null}
          {mine ? <button type="button" onClick={() => void onRemove(comment.id)} className="inline-flex items-center gap-1 hover:text-[var(--text)]" data-comment-remove><Trash2 size={12} aria-hidden />{t('social.delete')}</button>
            : <ReportButton entry={entry} comment={comment.id} className="inline-flex items-center gap-1 hover:text-[var(--text)]"><Flag size={12} aria-hidden />{t('social.report')}</ReportButton>}
        </div>
        {replying && onReply ? (
          <div className="mt-2.5">
            <Composer autoFocus placeholder={t('social.replyPlaceholder').replace('{name}', who.displayName || who.name)} onCancel={() => setReplying(false)}
              onPost={async (body) => { const ok = await onReply(body); if (ok) setReplying(false); return ok; }} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
