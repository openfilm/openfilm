/**
 * Liking and saving one thing of the Community, as its page shows them: Like with how many do, Save (to the person's
 * Saved), the way to its comments (library/WorkComments for a work, library/PostComments for a post); its words in the
 * person's language; a plain box to write in (Composer, a chat's). Reading needs nothing.
 */
import { useCommunityService } from '@/lib/community-service';
import * as React from 'react';
import { Bookmark, Heart, Languages, Smile } from 'lucide-react';
import { rememberEmoji } from '@/lib/emoji';
import { EmojiPanel } from './CommentBox';
import { ReplyIcon } from '../ReplyIcon';
import { said, type Words } from '@/lib/community-words';
import { useLanguage, useT } from '@/i18n';
import { setLiked, setSaved, SocialError, useSocial } from '@/lib/community-social';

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
          <ReplyIcon size={14} strokeWidth={2} aria-hidden />{(counts?.comments ?? 0).toLocaleString()}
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

/* "3 minutes ago", in the person's language */
export function ago(iso: string, language: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const f = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(s) >= size) return f.format(Math.round(s / size), unit);
  }
  return f.format(Math.round(s), 'second');
}

/**
 * A box to write a comment in, emoji, and Post. `onLocked`: not theirs to write in yet (no account, or no Community page):
 * pressing it or typing in it asks for that instead (the sign-in window), nothing typed.
 */
export function Composer({ onPost, placeholder, autoFocus = false, onCancel, onLocked, inputRef }: {
  onPost: (body: string) => Promise<boolean>; placeholder: string; autoFocus?: boolean; onCancel?: () => void; onLocked?: () => void; inputRef?: React.Ref<HTMLTextAreaElement>;
}) {
  const t = useT();
  const [body, setBody] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [emojiAt, setEmojiAt] = React.useState<DOMRect | null>(null);
  const area = React.useRef<HTMLTextAreaElement | null>(null);
  const field = (el: HTMLTextAreaElement | null) => {
    area.current = el;
    if (typeof inputRef === 'function') inputRef(el);
    else if (inputRef) (inputRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
  };
  /* an emoji put where the caret is, the caret after it */
  const put = (words: string) => {
    const el = area.current;
    const from = el?.selectionStart ?? body.length, to = el?.selectionEnd ?? body.length;
    setBody((body.slice(0, from) + words + body.slice(to)).slice(0, 1000));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(from + words.length, from + words.length); });
  };
  const send = async () => {
    if (!body.trim()) return;
    setBusy(true);
    if (await onPost(body.trim())) setBody('');
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-2" data-comment-composer>
      <textarea ref={field} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} rows={2} autoFocus={autoFocus} placeholder={placeholder}
        readOnly={Boolean(onLocked)} data-comment-locked={onLocked ? '' : undefined}
        onMouseDown={onLocked ? (e) => { e.preventDefault(); onLocked(); } : undefined}
        onKeyDown={(e) => {
          if (onLocked) { if (e.key.length === 1 || e.key === 'Enter') { e.preventDefault(); onLocked(); } return; }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
        }}
        className="min-h-[64px] w-full resize-y rounded-[10px] border border-[var(--border)] bg-transparent px-3 py-2 text-[13.5px] leading-[20px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[color-mix(in_srgb,var(--text)_36%,transparent)]" />
      <div className="flex items-center justify-end gap-2">
        {onLocked ? null : (
          <button type="button" aria-pressed={Boolean(emojiAt)} onClick={(e) => setEmojiAt(emojiAt ? null : e.currentTarget.getBoundingClientRect())}
            title={t('postComments.emoji')} aria-label={t('postComments.emoji')} data-comment-emoji=""
            className="mr-auto grid h-8 w-8 place-items-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <Smile size={17} aria-hidden />
          </button>
        )}
        {onCancel ? <button type="button" onClick={onCancel} className="h-8 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('communityHome.cancel')}</button> : null}
        <button type="button" disabled={busy || !body.trim()} onClick={() => void send()}
          className="h-8 rounded-full bg-[var(--text)] px-4 text-[13px] font-semibold text-[var(--bg-raised)] transition hover:opacity-90 disabled:opacity-40">{t('social.post')}</button>
      </div>
      {emojiAt ? <EmojiPanel anchor={emojiAt} onClose={() => setEmojiAt(null)} onPick={(e) => { rememberEmoji(e); put(e); }} /> : null}
    </div>
  );
}
