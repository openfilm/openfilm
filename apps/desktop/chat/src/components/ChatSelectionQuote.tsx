'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import {
  addOrGetDraftQuote,
  quoteDraftKey,
  quoteLabel,
  removeDraftQuote,
  setDraftQuoteComment,
  type ChatQuoteAnchor,
  type ChatQuoteDraftItem,
} from '@/lib/chat-quotes';
import {
  anchorRects,
  clearAllQuoteHighlights,
  copyTextToClipboard,
  findAnchorBlock,
  HIGHLIGHT_ACTIVE,
  HIGHLIGHT_DRAFT,
  restoreAnchorRange,
  selectionToCandidate,
  setNamedHighlight,
  whenWordsHere,
  type SelectionCandidate,
} from '@/lib/chat-quote-dom';
import { chatLayer } from '@/lib/chat-layer';

export interface ChatSelectionQuoteProps {
  /** The scrolling conversation container (`[data-conversation-viewport]`): only assistant text inside it is quotable. */
  viewport: HTMLElement | null;
  /** This conversation's comments, not sent yet. */
  items: ChatQuoteDraftItem[];
  onChange: (next: ChatQuoteDraftItem[]) => void;
  /** Sends right away with `drafts`; false when it could not, and they stay in the composer. */
  onSend: (drafts: ChatQuoteDraftItem[]) => boolean;
  onFocusComposer: () => void;
}

/** The comment being written: on a passage new to it (`id` null), or one of the composer's. */
interface Open { id: string | null; anchors: ChatQuoteAnchor[] }

const GAP = 8;
const BOX_WIDTH = 360;
/** What the box takes over its words, for the conversation to leave when it goes to them. */
const BOX_ROOM = 120;

const isUi = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.('[data-chat-selection-ui]'));
const isField = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]'));
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Keeps a floating element over the words it belongs to, wherever the conversation is scrolled, and under them when there
 * is no room: the bar over the middle of their first line, the box from the text's own edge. Out of sight with its
 * words, back with them.
 */
function useOnWords(
  ref: React.RefObject<HTMLElement | null>, viewport: HTMLElement | null, anchors: ChatQuoteAnchor[] | null,
  as: 'bar' | 'box', composer: React.RefObject<HTMLElement | null>,
): void {
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !viewport || !anchors) return undefined;
    /* chosen once: it does not jump to the other side of the words while the conversation is scrolled */
    let side: 'above' | 'below' | null = null;
    const place = () => {
      const col = viewport.getBoundingClientRect();
      const rects = anchorRects(viewport, anchors);
      const block = anchors[0] ? findAnchorBlock(viewport, anchors[0].messageId, anchors[0].blockIndex)?.getBoundingClientRect() : undefined;
      if (as === 'box') el.style.width = `${Math.min(BOX_WIDTH, block?.width || col.width - 32)}px`;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      let left: number;
      let top: number;
      let away = false;
      if (rects.length) {
        const first = Math.min(...rects.map((r) => r.top));
        const last = Math.max(...rects.map((r) => r.bottom));
        const fits = { above: first - GAP - h >= col.top + 4, below: last + GAP + h <= col.bottom - 4 };
        side ??= fits.above || !fits.below ? 'above' : 'below';
        top = side === 'above' ? first - GAP - h : last + GAP;
        away = last < col.top + 4 || first > col.bottom - 4;
        /* a passage longer than the conversation is tall */
        if (!away) top = Math.max(col.top + 4, Math.min(top, col.bottom - h - 4));
        if (as === 'bar') {
          const line = rects.filter((r) => r.top < first + 4);
          left = (Math.min(...line.map((r) => r.left)) + Math.max(...line.map((r) => r.right)) - w) / 2;
        } else left = block?.left ?? col.left + 16;
      } else {
        /* the words are no longer in the conversation: on the composer, where the comment is */
        const shell = composer.current?.closest('[data-prompt-shell]')?.getBoundingClientRect();
        left = shell?.left ?? col.left + 16;
        top = (shell?.top ?? col.bottom) - GAP - h;
      }
      el.style.left = `${Math.round(Math.max(col.left + 8, Math.min(left, col.right - w - 8)))}px`;
      el.style.top = `${Math.round(top)}px`;
      el.toggleAttribute('data-away', away);
    };
    place();
    const sizes = new ResizeObserver(place);
    for (const seen of [el, viewport, viewport.firstElementChild]) if (seen) sizes.observe(seen);
    viewport.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    return () => {
      sizes.disconnect();
      viewport.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    };
  }, [ref, viewport, anchors, as, composer]);
}

/** Brings a passage into sight with room for its box, if it is not already. */
function showWords(viewport: HTMLElement, anchors: readonly ChatQuoteAnchor[]): void {
  /* twice: a turn out of sight has only a guessed height until it is reached */
  for (let i = 0; i < 2; i += 1) {
    const rects = anchorRects(viewport, anchors);
    if (!rects.length) return;
    const col = viewport.getBoundingClientRect();
    const first = Math.min(...rects.map((r) => r.top));
    const last = Math.max(...rects.map((r) => r.bottom));
    if (first >= col.top + BOX_ROOM && last <= col.bottom - 12) return;
    const middle = (first + last) / 2 - (col.top + col.bottom) / 2;
    viewport.scrollTop += last - first + 2 * BOX_ROOM <= col.height ? middle : first - BOX_ROOM - col.top;
  }
}

/**
 * Quoting what the agent said, with a comment or without:
 * - words selected in a reply have a small bar: Quote, Copy;
 * - Quote opens one box right where the bar was, over the words: them again, and a line to say something of them; the
 *   box goes along with the words, and is where the comment is changed later;
 * - done, it is a capsule on the composer until the message is sent, which goes back to the words and opens the box, and
 *   its × takes it out. Its words are underlined, and pressing them opens it as well.
 */
export function ChatSelectionQuote({ viewport, items, onChange, onSend, onFocusComposer }: ChatSelectionQuoteProps) {
  const t = useT();
  const [picked, setPicked] = React.useState<SelectionCandidate | null>(null);
  const [copied, setCopied] = React.useState<boolean | null>(null);
  const [open, setOpen] = React.useState<Open | null>(null);
  const [text, setText] = React.useState('');
  const [over, setOver] = React.useState<string | null>(null);
  const seq = React.useRef(0);

  const rows = React.useRef<HTMLDivElement | null>(null);
  const bar = React.useRef<HTMLDivElement | null>(null);
  const box = React.useRef<HTMLDivElement | null>(null);
  const input = React.useRef<HTMLTextAreaElement | null>(null);
  /* what the page's own listeners read: the box closes and opens within one press */
  const now = React.useRef({ items, open, text, picked });
  now.current.items = items;
  now.current.text = text;
  now.current.picked = picked;

  const set = React.useCallback((next: Open | null) => { now.current.open = next; setOpen(next); }, []);
  const change = React.useCallback((next: ChatQuoteDraftItem[]) => { now.current.items = next; onChange(next); }, [onChange]);

  /** The box closes and its comment is in the composer. Left without a word, a new one was not meant. */
  const keep = React.useCallback((how: 'done' | 'send' | 'left') => {
    const cur = now.current.open;
    if (!cur) return;
    set(null);
    const comment = now.current.text;
    const had = now.current.items;
    const next = cur.id ? setDraftQuoteComment(had, cur.id, comment)
      : comment.trim() || how !== 'left' ? addOrGetDraftQuote(had, { anchors: cur.anchors, comment }, `cq-${seq.current += 1}-${Math.random().toString(36).slice(2, 7)}`).items
        : had;
    if (how === 'send' && onSend(next)) return;
    if (next !== had) change(next);
    if (how !== 'left') onFocusComposer();
  }, [set, change, onSend, onFocusComposer]);

  const cancel = React.useCallback(() => {
    if (!now.current.open) return;
    set(null);
    onFocusComposer();
  }, [set, onFocusComposer]);

  const edit = React.useCallback((item: ChatQuoteDraftItem) => {
    keep('left');
    setPicked(null);
    setText(item.comment);
    set({ id: item.id, anchors: item.anchors });
    if (viewport) whenWordsHere(viewport, item.anchors, () => showWords(viewport, item.anchors));
  }, [keep, set, viewport]);

  const quote = React.useCallback(() => {
    const c = now.current.picked;
    if (!c) return;
    const had = now.current.items.find((it) => it.key === quoteDraftKey(c.anchors));
    if (had) { edit(had); return; }
    setPicked(null);
    setText('');
    set({ id: null, anchors: c.anchors });
  }, [edit, set]);

  const copy = async () => {
    const c = picked;
    if (!c) return;
    setCopied(await copyTextToClipboard(c.text));
    setTimeout(() => {
      setCopied(null);
      setPicked((is) => (is === c ? null : is));
    }, 1000);
  };

  const remove = (id: string) => {
    if (now.current.open?.id === id) set(null);
    setOver(null);
    change(removeDraftQuote(now.current.items, id));
  };

  useOnWords(bar, viewport, picked?.anchors ?? null, 'bar', rows);
  useOnWords(box, viewport, open?.anchors ?? null, 'box', rows);

  React.useLayoutEffect(() => {
    const el = input.current;
    if (!open || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [open]);

  // The words in the conversation: underlined while their comment waits, marked while it is open or pointed at.
  React.useEffect(() => {
    if (!viewport) { clearAllQuoteHighlights(); return; }
    const marked = open?.anchors ?? items.find((it) => it.id === over)?.anchors ?? null;
    const ranges = (anchors: readonly ChatQuoteAnchor[]) => anchors.flatMap((a) => restoreAnchorRange(viewport, a) ?? []);
    setNamedHighlight(HIGHLIGHT_DRAFT, items.flatMap((it) => ranges(it.anchors)));
    setNamedHighlight(HIGHLIGHT_ACTIVE, marked ? ranges(marked) : []);
  }, [viewport, items, open, over]);
  React.useEffect(() => clearAllQuoteHighlights, []);

  // Pressing underlined words opens their comment.
  React.useEffect(() => {
    if (!viewport || !items.length) return undefined;
    const at = (e: MouseEvent) => now.current.items.find((it) => anchorRects(viewport, it.anchors)
      .some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom));
    const onClick = (e: MouseEvent) => {
      if (!window.getSelection()?.isCollapsed || (e.target as Element).closest('a, button')) return;
      const item = at(e);
      if (item) edit(item);
    };
    const onMove = (e: MouseEvent) => viewport.toggleAttribute('data-over-comment', e.buttons === 0 && Boolean(at(e)));
    viewport.addEventListener('click', onClick);
    viewport.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      viewport.removeEventListener('click', onClick);
      viewport.removeEventListener('mousemove', onMove);
      viewport.removeAttribute('data-over-comment');
    };
  }, [viewport, items.length, edit]);

  // Selecting, pressing elsewhere, and the keys (captured, so Esc here never stops a running turn).
  React.useEffect(() => {
    if (!viewport) return undefined;
    const look = () => { if (!now.current.open) { setCopied(null); setPicked(selectionToCandidate(viewport)); } };
    const onMouseUp = (e: MouseEvent) => { if (!isUi(e.target)) setTimeout(look, 0); };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.isComposing && (e.key === 'Shift' || e.key.startsWith('Arrow')) && !isField(e.target)) look();
    };
    const onSelection = () => { if (!now.current.open && window.getSelection()?.isCollapsed !== false) setPicked(null); };
    const onMouseDown = (e: MouseEvent) => { if (!isUi(e.target)) keep('left'); };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const mine = now.current.open ? cancel : now.current.picked ? () => { setPicked(null); window.getSelection()?.removeAllRanges(); } : null;
      if (e.key === 'Escape' && mine) mine();
      else if (e.key === 'Tab' && !now.current.open && now.current.picked && !isField(e.target)
        && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) quote();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('selectionchange', onSelection);
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('selectionchange', onSelection);
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [viewport, keep, cancel, quote]);

  return (
    <>
      {items.length > 0 ? (
        <div ref={rows} className="quote-chips" data-chat-selection-ui="" data-testid="quote-chips">
          {items.map((it) => (
            <span key={it.id} className="quote-chip" data-quote={it.id} data-open={open?.id === it.id || undefined}
              onMouseEnter={() => setOver(it.id)} onMouseLeave={() => setOver(null)}>
              <button type="button" className="quote-chip-open" onClick={() => edit(it)}
                title={[...it.anchors.map((a) => a.quotedText), it.comment].filter(Boolean).join('\n\n')}>
                <span className="quote-chip-words">{quoteLabel(it.anchors, it.comment ? 16 : 28)}</span>
                {it.comment ? <span className="quote-chip-said">{oneLine(it.comment)}</span> : null}
              </button>
              <button type="button" className="quote-chip-x" aria-label={t('chatQuote.remove')} title={t('chatQuote.remove')} onClick={() => remove(it.id)}>
                <X size={12} strokeWidth={2} aria-hidden />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {picked ? createPortal(
        <div ref={bar} className="sel-bar" role="toolbar" aria-label={t('chatQuote.toolbarLabel')} data-chat-selection-ui=""
          data-testid="chat-selection-toolbar" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" data-selection-action="quote" title={t('chatQuote.quoteTitle')} onClick={quote}>{t('chatQuote.quote')}</button>
          <i aria-hidden />
          <button type="button" data-selection-action="copy" aria-live="polite" onClick={() => { void copy(); }}>
            {t(copied === null ? 'chatQuote.copy' : copied ? 'chatQuote.copied' : 'chatQuote.copyFailed')}
          </button>
        </div>,
        chatLayer(),
      ) : null}

      {open ? createPortal(
        <div ref={box} className="quote-box" role="dialog" aria-label={t('chatQuote.quote')} data-chat-selection-ui="" data-testid="quote-box">
          <p>{open.anchors.map((a) => a.quotedText).join('\n')}</p>
          <div>
            <textarea ref={input} rows={1} value={text} placeholder={t('chatQuote.placeholder')} aria-label={t('chatQuote.placeholder')} data-testid="quote-input"
              onChange={(e) => {
                setText(e.target.value);
                if (viewport && box.current?.hasAttribute('data-away')) showWords(viewport, open.anchors);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                e.stopPropagation();
                keep(e.metaKey || e.ctrlKey ? 'send' : 'done');
              }} />
            <button type="button" data-testid="quote-done" title={t('chatQuote.doneTitle')} onClick={() => keep('done')}>{t('chatQuote.done')}</button>
          </div>
        </div>,
        chatLayer(),
      ) : null}
    </>
  );
}
