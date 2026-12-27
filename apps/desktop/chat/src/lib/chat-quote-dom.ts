/**
 * DOM helpers for assistant text selection anchors, Range restoration, CSS Custom Highlight API rendering,
 * and clipboard copy fallback.
 */
import { anchorsInOneMessage, quoteDraftKey, type ChatQuoteAnchor, type ChatQuoteStoredAnchor } from './chat-quotes';

export interface SelectionCandidate {
  key: string;
  anchors: ChatQuoteAnchor[];
  text: string;
}

export const HIGHLIGHT_DRAFT = 'of-quote-draft';
export const HIGHLIGHT_ACTIVE = 'of-quote-active';
export const HIGHLIGHT_FLASH = 'of-quote-flash';

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
}

type HighlightCtor = new (...ranges: AbstractRange[]) => unknown;

function getHighlights(): { registry: HighlightRegistryLike; Ctor: HighlightCtor } | null {
  if (typeof window === 'undefined' || typeof CSS === 'undefined') return null;
  const registry = (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights;
  const Ctor = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  if (!registry || typeof Ctor !== 'function') return null;
  return { registry, Ctor };
}

export function canUseHighlights(): boolean {
  return getHighlights() !== null;
}

export function setNamedHighlight(name: string, ranges: readonly Range[]): void {
  const api = getHighlights();
  if (!api) return;
  if (ranges.length) api.registry.set(name, new api.Ctor(...ranges));
  else api.registry.delete(name);
}

export function clearNamedHighlight(name: string): void {
  const api = getHighlights();
  if (!api) return;
  api.registry.delete(name);
}

let flashTimer: ReturnType<typeof setTimeout> | null = null;

export function clearFlashHighlight(): void {
  if (flashTimer !== null) {
    clearTimeout(flashTimer);
    flashTimer = null;
  }
  clearNamedHighlight(HIGHLIGHT_FLASH);
}

export function clearAllQuoteHighlights(): void {
  clearFlashHighlight();
  clearNamedHighlight(HIGHLIGHT_DRAFT);
  clearNamedHighlight(HIGHLIGHT_ACTIVE);
}

/** Concatenated text of all Text nodes under `root`. */
export function plainText(root: Node): string {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let out = '';
  let node: Node | null;
  while ((node = walker.nextNode())) out += node.nodeValue || '';
  return out;
}

/** Character offset of `(node, offset)` within `plainText(root)`. Returns -1 if unreachable. */
export function pointOffset(root: Node, node: Node, offset: number): number {
  if (node.nodeType === Node.TEXT_NODE) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let total = 0;
    let cur: Node | null;
    while ((cur = walker.nextNode())) {
      if (cur === node) return total + offset;
      total += (cur.nodeValue || '').length;
    }
    return -1;
  }
  if (!root.contains(node) && root !== node) return -1;
  const target = node.childNodes[offset] ?? null;
  if (!target) {
    const last = node.lastChild;
    if (!last) return 0;
    if (last.nodeType === Node.TEXT_NODE) return pointOffset(root, last, (last.nodeValue || '').length);
    return pointOffset(root, last, last.childNodes.length);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let total = 0;
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    if (cur === target || target.contains(cur)) return total;
    total += (cur.nodeValue || '').length;
  }
  return total;
}

/** Builds a DOM Range inside `root` from plain-text character offsets `[start, end)`. */
export function rangeFromOffsets(root: Node, start: number, end: number): Range | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let cur: Node | null;
  let sn: Node | null = null;
  let so = 0;
  let en: Node | null = null;
  let eo = 0;
  while ((cur = walker.nextNode())) {
    const len = (cur.nodeValue || '').length;
    const next = pos + len;
    if (!sn && start >= pos && start < next) {
      sn = cur;
      so = start - pos;
    }
    if (!en && end > pos && end <= next) {
      en = cur;
      eo = end - pos;
      break;
    }
    pos = next;
  }
  if (!sn || !en) return null;
  const range = document.createRange();
  try {
    range.setStart(sn, so);
    range.setEnd(en, eo);
  } catch {
    return null;
  }
  return range;
}

/** Finds an assistant message element by attribute comparison (no CSS selector escaping issues). */
export function findMessageElement(root: ParentNode, messageId: string): HTMLElement | null {
  const nodes = root.querySelectorAll<HTMLElement>('[data-role="assistant"][data-message-id]');
  for (const el of nodes) {
    if (el.getAttribute('data-message-id') === messageId) return el;
  }
  return null;
}

/** Finds the `[data-selection-anchor="text"]` block by `messageId` and `blockIndex`. */
export function findAnchorBlock(root: ParentNode, messageId: string, blockIndex: number): HTMLElement | null {
  const msgEl = findMessageElement(root, messageId);
  if (!msgEl) return null;
  const blocks = msgEl.querySelectorAll<HTMLElement>('[data-selection-anchor="text"][data-block-index]');
  for (const block of blocks) {
    if (Number(block.getAttribute('data-block-index')) === blockIndex) return block;
  }
  return null;
}

/** Restores a DOM Range from an anchor and verifies exact quoted text match. */
export function restoreAnchorRange(
  root: ParentNode | null,
  anchor: Pick<ChatQuoteStoredAnchor, 'messageId' | 'blockIndex' | 'startOffset' | 'endOffset' | 'quotedText'>,
): Range | null {
  if (!root) return null;
  const block = findAnchorBlock(root, anchor.messageId, anchor.blockIndex);
  if (!block || !block.isConnected) return null;
  const range = rangeFromOffsets(block, anchor.startOffset, anchor.endOffset);
  if (!range || range.toString() !== anchor.quotedText) return null;
  return range;
}

/** Where a passage stands in the window, a rectangle for each run of its words; none when it is no longer there. */
export function anchorRects(root: ParentNode, anchors: readonly ChatQuoteStoredAnchor[]): DOMRect[] {
  return anchors.flatMap((a) => Array.from(restoreAnchorRange(root, a)?.getClientRects() ?? []))
    .filter((r) => r.width > 0 && r.height > 0);
}

/**
 * Extracts a validated selection candidate inside `viewport`.
 * Rejects selections outside assistant text anchors, across multiple messages, or mixing non-selectable UI.
 */
export function selectionToCandidate(viewport: HTMLElement): SelectionCandidate | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range0 = sel.getRangeAt(0);
  if (!viewport.contains(range0.commonAncestorContainer)) return null;
  const startEl = range0.startContainer.nodeType === Node.ELEMENT_NODE
    ? (range0.startContainer as Element)
    : range0.startContainer.parentElement;
  const hostAssistant = startEl?.closest('[data-role="assistant"][data-message-id]');
  if (!hostAssistant) return null;
  const endEl = range0.endContainer.nodeType === Node.ELEMENT_NODE
    ? (range0.endContainer as Element)
    : range0.endContainer.parentElement;
  const endAssistant = endEl?.closest('[data-role="assistant"][data-message-id]');
  if (!endAssistant || endAssistant !== hostAssistant) return null;
  if (startEl?.closest('[contenteditable="true"]')) return null;

  const allBlocks = Array.from(viewport.querySelectorAll<HTMLElement>('[data-selection-anchor="text"]'));
  const anchors: ChatQuoteAnchor[] = [];
  let rawJoined = '';

  for (let ri = 0; ri < sel.rangeCount; ri += 1) {
    const r = sel.getRangeAt(ri);
    for (const block of allBlocks) {
      if (!block.isConnected || !r.intersectsNode(block)) continue;
      const sub = document.createRange();
      try {
        sub.selectNodeContents(block);
        if (sub.compareBoundaryPoints(Range.START_TO_START, r) < 0) sub.setStart(r.startContainer, r.startOffset);
        if (sub.compareBoundaryPoints(Range.END_TO_END, r) > 0) sub.setEnd(r.endContainer, r.endOffset);
      } catch {
        continue;
      }
      const q = sub.toString();
      if (!q) continue;
      rawJoined += q;
      const full = plainText(block);
      const start = pointOffset(block, sub.startContainer, sub.startOffset);
      const end = pointOffset(block, sub.endContainer, sub.endOffset);
      if (start < 0 || end <= start || full.slice(start, end) !== q) continue;
      if (q.trim()) {
        const msgEl = block.closest('[data-role="assistant"][data-message-id]');
        if (!msgEl) continue;
        const messageId = msgEl.getAttribute('data-message-id') ?? '';
        const turnLabel = msgEl.getAttribute('data-turn-label') ?? '';
        const blockIndex = Number(block.getAttribute('data-block-index'));
        if (!messageId || !Number.isInteger(blockIndex) || blockIndex < 0) continue;
        anchors.push({
          messageId,
          turnLabel,
          blockIndex,
          startOffset: start,
          endOffset: end,
          quotedText: q,
        });
      }
    }
  }

  if (!anchors.length) return null;
  if (!anchorsInOneMessage(anchors)) return null;
  const compact = (s: string) => s.replace(/\s+/g, '');
  if (compact(rawJoined) !== compact(sel.toString())) return null;

  return {
    key: quoteDraftKey(anchors),
    anchors,
    text: anchors.map((a) => a.quotedText).join('\n…\n'),
  };
}

/**
 * Calls `found` once the quoted words are in the conversation: at once, or as the rows of their turn come, when it is
 * one not read yet (it is gone to first). False when they are no longer there.
 */
export function whenWordsHere(viewport: HTMLElement | null, anchors: readonly ChatQuoteStoredAnchor[], found: (ranges: Range[]) => void, tries = 20): boolean {
  if (!viewport || !anchors[0]) return false;
  const ranges = anchors.flatMap((anchor) => restoreAnchorRange(viewport, anchor) ?? []);
  if (ranges.length) { found(ranges); return true; }
  const { messageId } = anchors[0];
  const turn = [...viewport.querySelectorAll<HTMLElement>('[data-turn-id]')].find((el) => messageId.startsWith(`${el.dataset.turnId}:`));
  if (!turn || findMessageElement(viewport, messageId) || !tries) return false;
  if (tries === 20) turn.scrollIntoView({ block: 'start' });
  setTimeout(() => whenWordsHere(viewport, anchors, found, tries - 1), 100);
  return true;
}

/** Goes back to quoted words and lights them for a moment. False when they are no longer there. */
export function flashAnchors(viewport: HTMLElement | null, anchors: readonly ChatQuoteStoredAnchor[]): boolean {
  return whenWordsHere(viewport, anchors, (ranges) => {
    ranges[0]!.startContainer.parentElement?.scrollIntoView({ block: 'center' });
    setNamedHighlight(HIGHLIGHT_FLASH, ranges);
    if (flashTimer !== null) clearTimeout(flashTimer);
    flashTimer = setTimeout(clearFlashHighlight, 1500);
  });
}

/** Copies plain text with hidden-textarea `execCommand('copy')` fallback. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}
