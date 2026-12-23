'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import {
  addOrGetDraftQuote,
  removeDraftQuote,
  setDraftQuoteComment,
  type ChatQuoteAnchor,
  type ChatQuoteDraftItem,
} from '@/lib/chat-quotes';
import {
  clearAllQuoteHighlights,
  copyTextToClipboard,
  findAnchorBlock,
  flashAnchorInViewport,
  HIGHLIGHT_ACTIVE,
  HIGHLIGHT_DRAFT,
  restoreAnchorRange,
  selectionToCandidate,
  setNamedHighlight,
  type SelectionCandidate,
} from '@/lib/chat-quote-dom';
import { chatLayer } from '@/lib/chat-layer';

type OriginRect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>;

interface PopState {
  mode: 'new' | 'edit';
  quoteId?: string;
  anchors: ChatQuoteAnchor[];
  text: string;
  originRect: OriginRect;
  returnToList: boolean;
}

interface BadgeBox {
  id: string;
  num: number;
  left: number;
  top: number;
  title: string;
}

export interface ChatSelectionQuoteProps {
  /** The scrolling conversation container (`[data-conversation-viewport]`): only assistant text inside it is quotable. */
  viewport: HTMLElement | null;
  /** In-memory draft quotes for this conversation (not persisted across reloads). */
  items: ChatQuoteDraftItem[];
  onChange: (next: ChatQuoteDraftItem[]) => void;
  /** Sends right away with `drafts` (already carrying the comment just typed in the popover). */
  onSend: (drafts: ChatQuoteDraftItem[]) => boolean;
  onFocusComposer: () => void;
}

const ICON_COMMENT = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 14.5a2 2 0 0 1-2 2H8l-4.5 3.5V5.5a2 2 0 0 1 2-2H18a2 2 0 0 1 2 2Z" />
    <path d="M8 8.5h8M8 12h5" />
  </svg>
);
const ICON_COMMENT_ADD = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
    <path d="M12 7v6M9 10h6" />
  </svg>
);
const ICON_QUOTE = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 7h10v4H7zM7 15h7" />
  </svg>
);
const ICON_COPY = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);
const ICON_LOCATE = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
  </svg>
);

function rectLike(r: DOMRect): OriginRect {
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}

function isUiTarget(target: EventTarget | null): boolean {
  return Boolean(target && (target as Element).closest?.('[data-chat-selection-ui="true"]'));
}

function inInputField(target: EventTarget | null): boolean {
  return Boolean(target && (target as Element).closest?.('input, textarea, [contenteditable="true"]'));
}

function sameBadges(a: BadgeBox[], b: BadgeBox[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i]!;
    return x.id === y.id && x.num === y.num && x.left === y.left && x.top === y.top && x.title === y.title;
  });
}

/**
 * Selection quote & comment for assistant replies:
 * - selection toolbar [评论 / 引用 / 复制] above selected assistant text;
 * - comment popover (title, quote excerpt, textarea, 取消 / 立即发送 ⌘↵ / 放入输入框 ↵, no hint text);
 * - one pill above the composer ("N 条评论" + ×) and its list popover (locate, edit, remove one, clear all);
 * - draft underlines via CSS Custom Highlight and numbered badges in the left gutter (cleared after send).
 */
export function ChatSelectionQuote({ viewport, items, onChange, onSend, onFocusComposer }: ChatSelectionQuoteProps) {
  const t = useT();
  const [candidate, setCandidate] = React.useState<SelectionCandidate | null>(null);
  const [pop, setPop] = React.useState<PopState | null>(null);
  const [commentValue, setCommentValue] = React.useState('');
  const [listOpen, setListOpen] = React.useState(false);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [pulse, setPulse] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [badges, setBadges] = React.useState<BadgeBox[]>([]);

  const pillRef = React.useRef<HTMLDivElement | null>(null);
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  const popRef = React.useRef<HTMLDivElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const idSeq = React.useRef(0);
  const toastTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulseTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const popNow = React.useRef(pop);
  popNow.current = pop;

  const nextId = React.useCallback(() => {
    idSeq.current += 1;
    return 'cq-' + idSeq.current + '-' + Math.random().toString(36).slice(2, 7);
  }, []);

  const showToast = React.useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      toastTimer.current = null;
      setToast(null);
    }, 2000);
  }, []);

  const pulsePill = React.useCallback(() => {
    setPulse(true);
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => {
      pulseTimer.current = null;
      setPulse(false);
    }, 900);
  }, []);

  React.useEffect(() => () => {
    clearAllQuoteHighlights();
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
  }, []);

  // Named highlights: draft underlines for stored items, active band for the hovered/open quote.
  React.useEffect(() => {
    if (!viewport) {
      clearAllQuoteHighlights();
      return;
    }
    const stored: Range[] = [];
    const active: Range[] = [];
    const activeItem = activeId ? items.find((it) => it.id === activeId) : undefined;
    const activeAnchors = pop ? pop.anchors : activeItem ? activeItem.anchors : null;
    for (const it of items) {
      for (const a of it.anchors) {
        if (activeAnchors && (activeAnchors === it.anchors || activeItem?.id === it.id)) continue;
        const r = restoreAnchorRange(viewport, a);
        if (r) stored.push(r);
      }
    }
    for (const a of activeAnchors ?? []) {
      const r = restoreAnchorRange(viewport, a);
      if (r) active.push(r);
    }
    setNamedHighlight(HIGHLIGHT_DRAFT, stored);
    setNamedHighlight(HIGHLIGHT_ACTIVE, active);
  }, [viewport, items, pop, activeId]);

  // Badges in the left gutter: recomputed on draft changes, scroll and resize (highlights follow scroll on their own).
  const computeBadges = React.useCallback((): BadgeBox[] => {
    if (!viewport || !items.length) return [];
    const colRect = viewport.getBoundingClientRect();
    const out: BadgeBox[] = [];
    items.forEach((it, idx) => {
      const firstA = it.anchors[0];
      const r = firstA ? restoreAnchorRange(viewport, firstA) : null;
      if (!r) return;
      const rects = Array.from(r.getClientRects()).filter((rc) => rc.width > 0 && rc.height > 0 && rc.height < 48);
      if (!rects.length) return;
      const first = rects.reduce((a, b) => (b.top < a.top - 0.5 || (Math.abs(b.top - a.top) <= 0.5 && b.left < a.left) ? b : a), rects[0]!);
      if (first.bottom < colRect.top || first.top > colRect.bottom) return;
      const blockEl = findAnchorBlock(viewport, firstA!.messageId, firstA!.blockIndex);
      const lineLeft = blockEl ? blockEl.getBoundingClientRect().left : first.left;
      const left = Math.max(colRect.left - 4, lineLeft - 17);
      const title = it.comment
        ? t('chatQuote.badgeTitleWithComment').replace('{comment}', it.comment)
        : t('chatQuote.badgeTitle');
      out.push({ id: it.id, num: idx + 1, left: Math.round(left), top: Math.round(first.top + 2), title });
    });
    return out;
  }, [viewport, items, t]);

  React.useLayoutEffect(() => {
    const update = () => setBadges((prev) => {
      const next = computeBadges();
      return sameBadges(prev, next) ? prev : next;
    });
    update();
    const late = setTimeout(update, 120);
    viewport?.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      clearTimeout(late);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [viewport, computeBadges]);

  // Position floating boxes in layout effect before paint (no flicker, measured real width/height).
  React.useLayoutEffect(() => {
    const el = toolbarRef.current;
    if (!el || !candidate || !viewport) return;
    const col = viewport.getBoundingClientRect();
    const w = el.offsetWidth || 212;
    const h = el.offsetHeight || 36;
    let left = candidate.firstRect.left - 4;
    left = Math.max(col.left + 12, Math.min(left, col.right - w - 12));
    let top = candidate.firstRect.top - h - 8;
    if (top < col.top + 8) top = candidate.lastRect.bottom + 8;
    top = Math.max(col.top + 8, Math.min(top, window.innerHeight - h - 8));
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
    el.style.visibility = 'visible';
  }, [candidate, viewport]);

  React.useLayoutEffect(() => {
    const el = popRef.current;
    if (!el || !pop || !viewport) return;
    const col = viewport.getBoundingClientRect();
    const w = el.offsetWidth || 344;
    const h = el.offsetHeight || 210;
    const r = pop.originRect;
    let left = Math.max(col.left + 14, Math.min(r.left, col.right - w - 14, window.innerWidth - w - 16));
    left = Math.max(14, left);
    let top = r.bottom + 10;
    if (top + h > window.innerHeight - 24) top = r.top - h - 10;
    top = Math.max(col.top + 12, Math.min(top, window.innerHeight - h - 16));
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
    el.style.visibility = 'visible';

    const input = textareaRef.current;
    if (input) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }, [pop, viewport]);

  React.useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || !listOpen || !viewport) return;
    const col = viewport.getBoundingClientRect();
    const w = el.offsetWidth || 444;
    const h = el.offsetHeight || 220;
    const pill = pillRef.current?.getBoundingClientRect();
    const anchorTop = pill ? pill.top : col.bottom;
    const anchorLeft = pill ? pill.left : col.left + 14;
    let left = Math.max(col.left + 8, Math.min(anchorLeft, col.right - w - 12, window.innerWidth - w - 16));
    left = Math.max(16, left);
    let top = anchorTop - h - 8;
    if (top < col.top + 8) top = Math.min(window.innerHeight - h - 16, anchorTop + (pill ? pill.height + 8 : 0));
    top = Math.max(col.top + 8, top);
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
    el.style.visibility = 'visible';
  }, [listOpen, items, viewport]);

  // Clear the pill popovers if the draft empties (e.g. after send).
  React.useEffect(() => {
    if (!items.length && listOpen) setListOpen(false);
  }, [items.length, listOpen]);

  const openEditFor = React.useCallback((item: ChatQuoteDraftItem, originRect: OriginRect, returnToList: boolean) => {
    setCandidate(null);
    setListOpen(false);
    setActiveId(item.id);
    setCommentValue(item.comment);
    setPop({
      mode: 'edit',
      quoteId: item.id,
      anchors: item.anchors,
      text: item.anchors.map((a) => a.quotedText).join('\n…\n'),
      originRect,
      returnToList,
    });
  }, []);

  const cancelPop = React.useCallback(() => {
    const cur = popNow.current;
    if (!cur) return;
    popNow.current = null;
    setPop(null);
    setActiveId(null);
    window.getSelection()?.removeAllRanges();
    if (cur.returnToList && items.length > 0) setListOpen(true);
    else onFocusComposer();
  }, [items.length, onFocusComposer]);

  const clearAll = React.useCallback(() => {
    onChange([]);
    setListOpen(false);
    setActiveId(null);
    setCandidate(null);
    popNow.current = null;
    setPop(null);
    window.getSelection()?.removeAllRanges();
    clearAllQuoteHighlights();
  }, [onChange]);

  const handleQuote = React.useCallback(() => {
    if (!candidate) return;
    const c = candidate;
    const { items: next, item, existed } = addOrGetDraftQuote(items, { anchors: c.anchors }, nextId());
    window.getSelection()?.removeAllRanges();
    setCandidate(null);
    onChange(next);
    pulsePill();
    if (existed) {
      const origin = pillRef.current?.getBoundingClientRect() ?? c.lastRect;
      openEditFor(item, origin, false);
      showToast(t('chatQuote.toastDuplicate'));
    } else {
      onFocusComposer();
      showToast(t('chatQuote.toastAdded'));
    }
  }, [candidate, items, nextId, onChange, pulsePill, openEditFor, onFocusComposer, showToast, t]);

  const handleComment = React.useCallback(() => {
    if (!candidate) return;
    const c = candidate;
    setCandidate(null);
    setListOpen(false);
    setActiveId(null);
    setCommentValue('');
    setPop({ mode: 'new', anchors: c.anchors, text: c.text, originRect: rectLike(c.lastRect), returnToList: false });
  }, [candidate]);

  const handleCopy = React.useCallback(async () => {
    if (!candidate) return;
    const text = candidate.text;
    const ok = await copyTextToClipboard(text);
    window.getSelection()?.removeAllRanges();
    setCandidate(null);
    showToast(ok ? t('chatQuote.toastCopied').replace('{n}', String(text.length)) : t('chatQuote.toastCopyFailed'));
  }, [candidate, showToast, t]);

  const savePop = React.useCallback((sendNow: boolean) => {
    const cur = popNow.current;
    if (!cur) return;
    const comment = commentValue;
    const next = cur.mode === 'edit' && cur.quoteId
      ? setDraftQuoteComment(items, cur.quoteId, comment)
      : addOrGetDraftQuote(items, { anchors: cur.anchors, comment }, nextId()).items;
    const returnToList = cur.returnToList;
    popNow.current = null;
    setPop(null);
    setActiveId(null);
    window.getSelection()?.removeAllRanges();
    if (sendNow) {
      setListOpen(false);
      if (!onSend(next)) {
        onChange(next);
        showToast(t('chatQuote.sendBlocked'));
        onFocusComposer();
      }
      return;
    }
    onChange(next);
    if (returnToList && next.length > 0) setListOpen(true);
    else onFocusComposer();
  }, [commentValue, items, nextId, onChange, onSend, onFocusComposer, showToast, t]);

  const removeOne = React.useCallback((id: string) => {
    const next = removeDraftQuote(items, id);
    onChange(next);
    if (activeId === id) setActiveId(null);
    if (!next.length) setListOpen(false);
  }, [items, onChange, activeId]);

  // Selection, outside click, Escape / Tab keys (capture so Esc never stops a running turn while our UI is open).
  React.useEffect(() => {
    const onMouseUp = (e: MouseEvent) => {
      if (isUiTarget(e.target) || !viewport) return;
      setTimeout(() => {
        if (popNow.current) return;
        setCandidate(selectionToCandidate(viewport));
      }, 0);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (popNow.current || !viewport || e.isComposing) return;
      if (e.key === 'Shift' || e.key.indexOf('Arrow') === 0) {
        if (inInputField(e.target)) return;
        setCandidate(selectionToCandidate(viewport));
      }
    };
    const onSelChange = () => {
      if (popNow.current) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) setCandidate(null);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (isUiTarget(e.target)) return;
      const cur = popNow.current;
      if (cur) cancelPop();
      if (listOpen && !(e.target as Element | null)?.closest?.('.quote-pill')) setListOpen(false);
      if (candidate && !(viewport && e.target instanceof Node && viewport.contains(e.target))) setCandidate(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        if (popNow.current) {
          e.preventDefault();
          e.stopPropagation();
          cancelPop();
          return;
        }
        if (listOpen) {
          e.preventDefault();
          e.stopPropagation();
          setListOpen(false);
          return;
        }
        if (candidate) {
          e.preventDefault();
          e.stopPropagation();
          setCandidate(null);
          window.getSelection()?.removeAllRanges();
          return;
        }
        return;
      }
      if (!popNow.current && !listOpen && candidate && !inInputField(e.target)
        && e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        handleQuote();
      }
    };
    const onScroll = () => { if (candidate) setCandidate(null); };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('selectionchange', onSelChange);
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    viewport?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('selectionchange', onSelChange);
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      viewport?.removeEventListener('scroll', onScroll);
    };
  }, [viewport, candidate, listOpen, cancelPop, handleQuote]);

  const locateAnchor = (anchor: ChatQuoteAnchor | undefined) => {
    if (!flashAnchorInViewport(viewport, anchor)) showToast(t('chatQuote.toastLocateMissing'));
  };

  const openList = () => {
    if (!items.length) return;
    setCandidate(null);
    setListOpen((open) => !open);
  };

  const popover = pop ? createPortal(
    <div
      ref={popRef}
      className="comment-pop"
      style={{ left: 0, top: 0, visibility: 'hidden' }}
      role="dialog"
      aria-label={pop.mode === 'edit' ? t('chatQuote.editCommentTitle') : t('chatQuote.commentDialogLabel')}
      data-chat-selection-ui="true"
      data-testid="quote-comment-popover"
      data-mode={pop.mode}
    >
      <div className="cp-head">
        <span>{pop.mode === 'edit' ? t('chatQuote.editDialogTitle') : t('chatQuote.commentDialogTitle')}</span>
        <button type="button" className="cp-close" onClick={cancelPop} aria-label={t('chatQuote.close')}>×</button>
      </div>
      <div className="cp-quote">{pop.text}</div>
      <textarea
        ref={textareaRef}
        className="quote-comment-input"
        data-testid="quote-comment-input"
        value={commentValue}
        onChange={(e) => setCommentValue(e.target.value)}
        placeholder={t('chatQuote.commentPlaceholder')}
        aria-label={t('chatQuote.commentInputLabel')}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            if (e.metaKey || e.ctrlKey) {
              e.preventDefault();
              e.stopPropagation();
              savePop(true);
            } else if (!e.shiftKey && !e.altKey) {
              e.preventDefault();
              e.stopPropagation();
              savePop(false);
            }
          }
        }}
      />
      <div className="cp-foot">
        <button type="button" className="cp-btn ghost" data-cp-action="cancel" onClick={cancelPop}>{t('chatQuote.cancel')}</button>
        <button type="button" className="cp-btn secondary" data-cp-action="send-now" onClick={() => savePop(true)}>{t('chatQuote.sendNow')}</button>
        <button type="button" className="cp-btn primary" data-cp-action="save-draft" onClick={() => savePop(false)}>{t('chatQuote.putInComposer')}</button>
      </div>
    </div>,
    chatLayer(),
  ) : null;

  const listPopover = listOpen && items.length > 0 ? createPortal(
    <div
      ref={listRef}
      className="quote-list-pop"
      style={{ left: 0, top: 0, visibility: 'hidden' }}
      role="dialog"
      aria-label={t('chatQuote.listDialogLabel')}
      data-chat-selection-ui="true"
      data-testid="quote-list-popover"
    >
      <div className="ql-head">
        <span>{t('chatQuote.listTitle').replace('{n}', String(items.length))}</span>
        <button type="button" className="ql-clear" data-ql-action="clear-all" onClick={() => { clearAll(); showToast(t('chatQuote.toastCleared')); }}>
          {t('chatQuote.clearAll')}
        </button>
        <button type="button" className="cp-close" onClick={() => setListOpen(false)} aria-label={t('chatQuote.closeList')}>×</button>
      </div>
      <div className="ql-body">
        {items.map((it, idx) => {
          const labels = Array.from(new Set(it.anchors.map((a) => a.turnLabel).filter(Boolean))).join('、');
          const srcText = it.anchors.length > 1
            ? t('chatQuote.sourceMulti').replace('{n}', String(it.anchors.length)).replace('{labels}', labels)
            : t('chatQuote.sourceSingle').replace('{label}', it.anchors[0]?.turnLabel || t('chatQuote.turnFallback'));
          const qtext = it.anchors.map((a) => a.quotedText).join('\n…\n');
          return (
            <div
              key={it.id}
              className={'draft-card' + (it.id === activeId ? ' active' : '')}
              data-list-quote-card={it.id}
              onMouseEnter={() => setActiveId(it.id)}
              onMouseLeave={() => setActiveId(null)}
              onClick={(e) => {
                const actEl = (e.target as Element | null)?.closest?.('[data-act]');
                const act = actEl?.getAttribute('data-act') ?? 'edit';
                if (act === 'remove') {
                  e.stopPropagation();
                  removeOne(it.id);
                  showToast(t('chatQuote.toastDeleted'));
                } else if (act === 'locate') {
                  e.stopPropagation();
                  locateAnchor(it.anchors[0]);
                } else {
                  openEditFor(it, rectLike(e.currentTarget.getBoundingClientRect()), true);
                }
              }}
            >
              <div className="dc-head">
                <span className="dc-num">{idx + 1}</span>
                <span className="dc-src">{srcText}</span>
                <div className="dc-actions">
                  <button type="button" className="dc-btn" data-act="locate" title={t('chatQuote.locateTitle')}>
                    {ICON_LOCATE}{t('chatQuote.locate')}
                  </button>
                  <button type="button" className="dc-btn" data-act="edit" title={t('chatQuote.editCommentTitle')}>
                    {it.comment ? t('chatQuote.editComment') : t('chatQuote.writeComment')}
                  </button>
                  <button
                    type="button"
                    className="dc-btn close"
                    data-act="remove"
                    title={t('chatQuote.removeOneTitle')}
                    aria-label={t('chatQuote.removeOneAria').replace('{n}', String(idx + 1))}
                  >×</button>
                </div>
              </div>
              <div className="dc-quote" title={qtext}>{qtext}</div>
              {it.comment ? (
                <div className="dc-comment" data-act="edit" title={t('chatQuote.clickToEditComment')}>
                  <span className="cmt-label">{t('chatQuote.commentLabel')}</span>
                  <span>{it.comment}</span>
                </div>
              ) : (
                <button type="button" className="dc-addcmt" data-act="edit">{t('chatQuote.addCommentCta')}</button>
              )}
            </div>
          );
        })}
      </div>
    </div>,
    chatLayer(),
  ) : null;

  return (
    <>
      {items.length > 0 ? (
        <div className="draft-pill-wrap" data-chat-selection-ui="true">
          <div
            ref={pillRef}
            className={'quote-pill' + (listOpen ? ' active' : '') + (pulse ? ' pulse' : '')}
            data-testid="quote-comment-pill"
            data-quote-count={items.length}
          >
            <button
              type="button"
              className="quote-pill-main"
              title={t('chatQuote.pillMainTitle')}
              aria-label={t('chatQuote.pillMainAria').replace('{n}', String(items.length))}
              aria-expanded={listOpen}
              data-testid="quote-pill-main"
              onClick={openList}
            >
              {ICON_COMMENT}
              <span className="quote-pill-label">{t('chatQuote.pillCount').replace('{n}', String(items.length))}</span>
            </button>
            <button
              type="button"
              className="quote-pill-x"
              title={t('chatQuote.clearAll')}
              aria-label={t('chatQuote.clearAllAria')}
              data-testid="quote-pill-clear"
              onClick={(e) => { e.stopPropagation(); clearAll(); showToast(t('chatQuote.toastCleared')); }}
            >×</button>
          </div>
        </div>
      ) : null}

      {candidate ? createPortal(
        <div
          ref={toolbarRef}
          className="sel-toolbar"
          style={{ left: 0, top: 0, visibility: 'hidden' }}
          role="toolbar"
          aria-label={t('chatQuote.toolbarLabel')}
          data-chat-selection-ui="true"
          data-testid="chat-selection-toolbar"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button type="button" className="sel-btn" data-selection-action="comment" title={t('chatQuote.commentTitle')} onClick={handleComment}>
            {ICON_COMMENT_ADD}{t('chatQuote.comment')}
          </button>
          <button type="button" className="sel-btn accent" data-selection-action="quote" title={t('chatQuote.quoteTitle')} onClick={handleQuote}>
            {ICON_QUOTE}{t('chatQuote.quote')}
          </button>
          <div className="sel-sep" />
          <button type="button" className="sel-btn" data-selection-action="copy" title={t('chatQuote.copyTitle')} onClick={() => { void handleCopy(); }}>
            {ICON_COPY}{t('chatQuote.copy')}
          </button>
        </div>,
        chatLayer(),
      ) : null}

      {popover}
      {listPopover}

      {badges.length ? createPortal(
        <div className="badge-layer" data-chat-selection-ui="true">
          {badges.map((b) => (
            <button
              key={b.id}
              type="button"
              className="quote-badge"
              style={{ left: b.left, top: b.top }}
              title={b.title}
              data-quote-badge={b.id}
              onMouseEnter={() => setActiveId(b.id)}
              onMouseLeave={() => setActiveId(null)}
              onClick={(e) => {
                e.stopPropagation();
                const it = items.find((x) => x.id === b.id);
                if (!it) return;
                const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                openEditFor(it, rectLike(rect), false);
              }}
            >
              {b.num}
            </button>
          ))}
        </div>,
        chatLayer(),
      ) : null}

      {toast ? createPortal(
        <div className="quote-toast show" role="status" data-testid="quote-toast">{toast}</div>,
        chatLayer(),
      ) : null}
    </>
  );
}
