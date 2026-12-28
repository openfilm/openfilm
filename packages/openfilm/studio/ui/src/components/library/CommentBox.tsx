/**
 * The box a comment is written in. A comment (`comment`), in a box: words first; under them, at the left, emoji
 * (lib/emoji, the ones used last first) and Aa, which opens the formatting bar over the words (bold, italic,
 * strikethrough, a link, lists, a quote, code: Markdown, written as it is typed, shown as it reads); Cancel and Comment
 * at the right. A reply (`reply`), on a line: the person's picture, one line underlined that grows as it is written,
 * the name answered already in it (@name), emoji under it, Cancel and Reply. `line`: a first comment on such a line
 * too (a work's comments, library/WorkComments): the picture at 40, the line, Cancel and Comment; `formatting` gives a
 * line Aa beside its emoji, the formatting bar over the line when on. Aa is off each time a box opens. Words and emoji
 * only for now: no pictures, no clips (River, 2026-11-30). ⌘↵ sends it; Esc with nothing more in it puts it away.
 *
 * A press anywhere else puts it away too, its words kept (`draft`, where): the row it opened from shows them
 * (`draftOf`), and opened again they are in it (River, 2026-12-27). Cancel lets them go.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Bold, Code, Italic, Link2, List, ListOrdered, Loader2, Smile, Strikethrough, TextQuote, Type } from 'lucide-react';
import { useT } from '@/i18n';
import { useOwnProfileSeen } from '@/lib/community-profiles';
import { EMOJI, EMOJI_GROUPS, GROUP_MARK, recentEmoji, rememberEmoji, type EmojiGroup } from '@/lib/emoji';
import { MakerMark } from './CommunityHome';
import styles from './CommentBox.module.css';

/** Words written and not sent yet, by where they were written, while the app is open. */
const drafts = new Map<string, string>();
export const draftOf = (at: string): string => drafts.get(at) ?? '';

/** The emoji, by kind, in a panel over the box (the reply window has it too, ReplyDialog). `anchor`: its button, which closes it again. */
export function EmojiPanel({ anchor, onPick, onClose }: { anchor: HTMLElement; onPick: (emoji: string) => void; onClose: () => void }) {
  const t = useT();
  const [group, setGroup] = React.useState<EmojiGroup>('recent');
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    /* pressed on its own button, the button closes it: closed here first, that press would open it again */
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [anchor, onClose]);
  const list = group === 'recent' ? recentEmoji() : EMOJI[group];
  /* over the button when there is room above it, else under it; inside the window */
  const height = 300, width = 332;
  const at = anchor.getBoundingClientRect();
  const top = at.top - height - 8 > 8 ? at.top - height - 8 : Math.min(at.bottom + 8, window.innerHeight - height - 8);
  const left = Math.max(8, Math.min(at.left, window.innerWidth - width - 8));
  return createPortal(
    <div ref={box} className={styles.emoji} style={{ top, left, width, height }} role="dialog" aria-label={t('postComments.emoji')} data-emoji-panel="">
      <div className={styles.emojiTabs} role="tablist">
        {EMOJI_GROUPS.map((g) => (
          <button key={g} type="button" role="tab" aria-selected={group === g} title={t(`postComments.emoji_${g}`)} aria-label={t(`postComments.emoji_${g}`)} onClick={() => setGroup(g)}>{GROUP_MARK[g]}</button>
        ))}
      </div>
      <p className={styles.emojiTitle}>{t(`postComments.emoji_${group}`)}</p>
      <div className={styles.emojiGrid}>
        {list.map((e) => <button key={e} type="button" onClick={() => onPick(e)} aria-label={e} data-emoji={e}>{e}</button>)}
      </div>
    </div>,
    document.body,
  );
}

export function CommentBox({ placeholder, draft, onPost, onClose, autoFocus = true, reply = null, line = false, formatting = false }: {
  placeholder: string;
  /** where its words are kept until they are sent */
  draft: string;
  /** its words: true once it is said */
  onPost: (body: string) => Promise<boolean>;
  /** put away: cancelled, or a press elsewhere */
  onClose: () => void;
  autoFocus?: boolean;
  /** a reply: the name answered, written at its start ('' answers with no name first) */
  reply?: string | null;
  /** a first comment on a line (the picture at 40, one line underlined), not in the box */
  line?: boolean;
  /** on a line, Aa beside the emoji too (the box always has it) */
  formatting?: boolean;
}) {
  const t = useT();
  const area = React.useRef<HTMLTextAreaElement>(null);
  const answering = reply !== null;
  const lineForm = answering || line;
  const start = reply ? `@${reply} ` : '';
  const [body, setBody] = React.useState(() => draftOf(draft) || start);
  const [busy, setBusy] = React.useState(false);
  const [format, setFormat] = React.useState(false);
  const [emojiAt, setEmojiAt] = React.useState<HTMLElement | null>(null);
  const me = useOwnProfileSeen()?.profile ?? null;

  /* the box grows with what is written, to a point (a reply's line from one line) */
  React.useLayoutEffect(() => { const el = area.current; if (el) { el.style.height = '0px'; el.style.height = `${Math.min(Math.max(el.scrollHeight, lineForm ? 24 : 66), 340)}px`; } }, [body, lineForm]);
  /* it opens with the caret at the end of what is in it (a reply's name, words kept from before) */
  React.useEffect(() => { if (autoFocus) { const el = area.current; el?.focus(); el?.setSelectionRange(body.length, body.length); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* what is chosen in the words replaced by `text`, the caret (or a part of `text`) chosen after */
  const put = (text: string, choose?: [number, number]) => {
    const el = area.current;
    if (!el) return;
    const from = el.selectionStart, to = el.selectionEnd;
    const next = body.slice(0, from) + text + body.slice(to);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      const [a, b] = choose ? [from + choose[0], from + choose[1]] : [from + text.length, from + text.length];
      el.setSelectionRange(a, b);
    });
  };
  const chosen = () => { const el = area.current; return el ? body.slice(el.selectionStart, el.selectionEnd) : ''; };
  /* the words chosen between marks (or a word to write there, chosen) */
  const wrap = (mark: string, end = mark, empty = '') => {
    const words = chosen() || empty;
    put(`${mark}${words}${end}`, [mark.length, mark.length + words.length]);
  };
  /* each line chosen begun with a mark (a list's numbered one by one) */
  const lines = (mark: (n: number) => string) => {
    const el = area.current;
    if (!el) return;
    const from = body.lastIndexOf('\n', el.selectionStart - 1) + 1;
    const toAt = body.indexOf('\n', el.selectionEnd);
    const to = toAt < 0 ? body.length : toAt;
    const block = body.slice(from, to).split('\n').map((line, i) => `${mark(i + 1)}${line}`).join('\n');
    el.setSelectionRange(from, to);
    put(block);
  };
  const link = () => {
    const words = chosen() || t('postComments.linkWords');
    const text = `[${words}](https://)`;
    put(text, [words.length + 3, text.length - 1]);
  };

  /* something said besides the name it answers */
  const said = body.trim().length > 0 && body.trim() !== start.trim();
  React.useEffect(() => { if (said) drafts.set(draft, body); else drafts.delete(draft); }, [draft, body, said]);
  const cancel = () => { drafts.delete(draft); onClose(); };
  /* a press elsewhere puts it away, once what was pressed has done its work: put away as the pointer goes down, the page
     would move under it. One that began in the box (words chosen, let go outside) is not elsewhere; one that closes
     the emoji closes them alone */
  const box = React.useRef<HTMLDivElement>(null);
  const now = React.useRef({ emoji: emojiAt, onClose });
  now.current = { emoji: emojiAt, onClose };
  React.useEffect(() => {
    let elsewhere = false;
    let timer = 0;
    const down = (e: PointerEvent) => { elsewhere = !now.current.emoji && !box.current?.contains(e.target as Node); };
    const click = () => { if (elsewhere) timer = window.setTimeout(() => now.current.onClose()); elsewhere = false; };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('click', click, true);
    return () => { window.clearTimeout(timer); window.removeEventListener('pointerdown', down, true); window.removeEventListener('click', click, true); };
  }, []);
  const ready = !busy && said;
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    if (await onPost(body.trim())) { drafts.delete(draft); setBody(start); }
    setBusy(false);
  };
  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
    if (e.key === 'Escape' && !said) { e.preventDefault(); cancel(); }
  };
  const emojiButton = (
    <button type="button" className={styles.tool} aria-pressed={Boolean(emojiAt)} onClick={(e) => setEmojiAt(emojiAt ? null : e.currentTarget)} title={t('postComments.emoji')} aria-label={t('postComments.emoji')} data-comment-emoji=""><Smile size={lineForm ? 19 : 17} /></button>
  );
  const emojiPanel = emojiAt ? <EmojiPanel anchor={emojiAt} onClose={() => setEmojiAt(null)} onPick={(e) => { rememberEmoji(e); put(e); }} /> : null;
  const aaButton = (
    <button type="button" className={styles.tool} aria-pressed={format} onClick={() => setFormat(!format)} title={t('postComments.format')} aria-label={t('postComments.format')} data-comment-aa=""><Type size={lineForm ? 18 : 17} /></button>
  );
  const tool = (label: string, icon: React.ReactNode, run: () => void) => (
    <button type="button" className={styles.tool} onClick={run} title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()}>{icon}</button>
  );
  const bar = (
    <div className={styles.bar} role="toolbar" aria-label={t('postComments.format')} data-comment-format="">
      {tool(t('postComments.bold'), <Bold size={16} />, () => wrap('**', '**', t('postComments.boldWords')))}
      {tool(t('postComments.italic'), <Italic size={16} />, () => wrap('*', '*', t('postComments.italicWords')))}
      {tool(t('postComments.strike'), <Strikethrough size={16} />, () => wrap('~~', '~~', t('postComments.strikeWords')))}
      <span className={styles.rule} aria-hidden />
      {tool(t('postComments.link'), <Link2 size={16} />, link)}
      {tool(t('postComments.bullets'), <List size={16} />, () => lines(() => '- '))}
      {tool(t('postComments.numbers'), <ListOrdered size={16} />, () => lines((n) => `${n}. `))}
      <span className={styles.rule} aria-hidden />
      {tool(t('postComments.quote'), <TextQuote size={16} />, () => lines(() => '> '))}
      {tool(t('postComments.code'), <Code size={16} />, () => wrap('`', '`', 'code'))}
    </div>
  );

  /* a reply, or a first comment on a line: the person's picture (24 for a reply, 40 else), one line */
  if (lineForm) {
    const size = answering ? 24 : 40;
    return (
      <div ref={box} className={styles.reply} style={{ '--me': `${size}px` } as React.CSSProperties} data-comment-composer="" data-reply={answering ? '' : undefined} data-line={answering ? undefined : ''}>
        <span className={styles.replyMe} aria-hidden>{me?.avatar ? <img src={me.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={me?.name ?? '?'} size={size} />}</span>
        <div className={styles.replyWords}>
          {formatting && format ? bar : null}
          <textarea ref={area} value={body} rows={1} onChange={(e) => setBody(e.target.value)} maxLength={1000} placeholder={placeholder} onKeyDown={keys} />
          <div className={styles.replyFoot}>
            <div className={styles.lineTools}>{emojiButton}{formatting ? aaButton : null}</div>
            <span className={styles.count} data-near={body.length > 900 || undefined}>{body.length > 800 ? `${body.length}/1000` : ''}</span>
            <button type="button" className={styles.ghost} onClick={cancel}>{t('communityHome.cancel')}</button>
            <button type="button" className={styles.send} disabled={!ready} onClick={() => void send()} data-comment-send="">{busy ? <Loader2 size={14} className={styles.spin} aria-hidden /> : null}{t(answering ? 'social.reply' : 'postComments.comment')}</button>
          </div>
        </div>
        {emojiPanel}
      </div>
    );
  }

  return (
    <div ref={box} className={styles.box} data-comment-composer="" data-format={format || undefined}>
      {format ? bar : null}
      <textarea ref={area} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} placeholder={placeholder} onKeyDown={keys} />
      <div className={styles.foot}>
        <div className={styles.tools}>
          {emojiButton}
          {aaButton}
        </div>
        <span className={styles.count} data-near={body.length > 900 || undefined}>{body.length > 800 ? `${body.length}/1000` : ''}</span>
        <button type="button" className={styles.ghost} onClick={cancel}>{t('communityHome.cancel')}</button>
        <button type="button" className={styles.send} disabled={!ready} onClick={() => void send()} data-comment-send="">{busy ? <Loader2 size={14} className={styles.spin} aria-hidden /> : null}{t('postComments.comment')}</button>
      </div>
      {emojiPanel}
    </div>
  );
}
