/**
 * What the Community's pages share: what the service said, in the person's words; a work's words in the person's
 * language; a plain box to write in (Composer, a chat's). Reading needs nothing.
 */
import * as React from 'react';
import { Languages, Smile } from 'lucide-react';
import { rememberEmoji } from '@/lib/emoji';
import { EmojiPanel } from './CommentBox';
import { said, type Words } from '@/lib/community-words';
import { useLanguage, useT } from '@/i18n';
import { SocialError } from '@/lib/community-social';

/* what the service said, in the person's words when it is one of its own */
export function useSocialSaid() {
  const t = useT();
  return (e: unknown) => {
    const code = e instanceof SocialError ? e.code : null;
    return code === 'sign-in' ? t('social.signIn') : code === 'profile_required' ? t('social.nameFirst') : code === 'rate_limited' ? t('social.tooMany')
      : e instanceof Error ? e.message : String(e);
  };
}

/**
 * A work's words as the person reads them: in their language; when OpenFilm translated them, marked so, with the way
 * to its author's own words and back.
 */
export function SaidIn({ words, field, text, className, draw }: { words?: Words | undefined; field: 'about' | 'title' | 'description'; text: string; className?: string; /** how the words are drawn (a film's tags in them); as they are without */ draw?: (text: string) => React.ReactNode }) {
  const t = useT();
  const language = useLanguage();
  const [original, setOriginal] = React.useState(false);
  const shown = said(words, field, language, text);
  return (
    <span className={className} data-said={shown.machine ? (original ? 'original' : 'translated') : undefined}>
      {draw ? draw(original ? shown.original : shown.text) : original ? shown.original : shown.text}
      {shown.machine ? (
        <button type="button" onClick={() => setOriginal(!original)} data-said-toggle=""
          className="ml-2 inline-flex items-center gap-1 whitespace-nowrap align-baseline text-[12px] text-[var(--text-faint)] hover:text-[var(--text)]">
          <Languages size={12} aria-hidden />{original ? t('words.showTranslated') : t('words.translatedShowOriginal')}
        </button>
      ) : null}
    </span>
  );
}

export { ago } from '@/lib/relative-time';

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
  const [emojiAt, setEmojiAt] = React.useState<HTMLElement | null>(null);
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
          <button type="button" aria-pressed={Boolean(emojiAt)} onClick={(e) => setEmojiAt(emojiAt ? null : e.currentTarget)}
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
