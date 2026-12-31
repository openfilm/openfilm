'use client';

import * as React from 'react';
import {
  parseInlineMarkdown,
  rescanMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownScan,
} from '@openfilm/shared/markdown';
import { app, type Reference } from '../app-bridge';
import { fileLink, parseLink } from 'openfilm/studio-ui/lib/links.ts';
import { assistantReference } from '@/lib/assistant-reference';
import { projectPath } from '@/lib/chat-file';
import { useT } from '@/i18n';
import { agentRefPill, refOfLink } from '@/lib/agent-refs';
import { ChatProjectContext } from '@/lib/developer';
import { PromptPill, PromptPillRevealContext } from './prompt-editor';
import { ConversationMenuContext, conversationMenuTrigger } from './ConversationMenu';

const linkStyle = 'break-all text-[var(--accent)] underline underline-offset-2 hover:opacity-80';

/**
 * Markdown in the conversation.
 *
 * This is speech, not a document page: the size matches the text rows around it (14px / 1.65, as tool rows and
 * thoughts), blocks sit close together, headings differ only by weight and a touch of size, with no anchors or
 * line numbers.
 */
export function Markdown({ text, muted = false, selectionAnchor = false }: { text: string; muted?: boolean; selectionAnchor?: boolean }) {
  const blocks = useMarkdownBlocks(text);
  if (!blocks.length) return null;
  return (
    <div className={`flex min-w-0 flex-col gap-2 text-[14px] leading-[1.65] ${muted ? 'text-[var(--text-faint)]' : 'text-[var(--text)]'}`}>
      {blocks.map((block, index) => <MarkdownRow key={index} block={block} blockIndex={index} selectionAnchor={selectionAnchor} />)}
    </div>
  );
}

/**
 * Incremental parsing, one cache per message.
 *
 * The text streams in token by token. Reparsing each frame isn't slow, but it makes new block objects, so every
 * memoized MarkdownRow re-renders: near the end of a long reply, each token re-renders dozens of blocks.
 * rescanMarkdown rescans only the part that can still change and keeps unchanged blocks as the same objects, so the
 * memo works.
 *
 * Writing the ref is caching, not state: the same text always parses the same, so an interrupted render can't
 * break it. Before continuing, the scan checks the old text is a prefix, and rescans everything if not.
 */
function useMarkdownBlocks(text: string): MarkdownBlock[] {
  const cache = React.useRef<MarkdownScan | null>(null);
  const rows = React.useRef<MarkdownBlock[]>([]);
  const next = rescanMarkdown(cache.current, text);
  if (next !== cache.current) {
    cache.current = next;
    rows.current = next.blocks.map((entry) => entry.block);
  }
  return rows.current;
}

const MarkdownRow = React.memo(function MarkdownRow({
  block,
  blockIndex,
  selectionAnchor,
}: {
  block: MarkdownBlock;
  blockIndex: number;
  selectionAnchor: boolean;
}) {
  const anchorFor = (subIndex = 0) => selectionAnchor
    ? { 'data-selection-anchor': 'text', 'data-block-index': blockIndex * 1000 + subIndex }
    : undefined;
  const anchorAttrs = anchorFor();
  if (block.kind === 'heading') {
    // No room for an h1 in a conversation: a heading only leads a few lines, a little top space is enough.
    const cls = block.level <= 2
      ? 'pt-1 text-[1.07em] font-semibold text-[var(--text)]'
      : 'pt-0.5 font-semibold text-[var(--text)]';
    return <p className={cls} {...anchorAttrs}>{inline(block.text)}</p>;
  }
  if (block.kind === 'paragraph') {
    // In chat a single newline is a line break (not a space as in CommonMark): three lines the model wrote
    // separately must not run into one sentence.
    return <p className="whitespace-pre-wrap break-words" {...anchorAttrs}>{inline(block.text)}</p>;
  }
  if (block.kind === 'quote') {
    return (
      <blockquote className="whitespace-pre-wrap break-words border-l-2 border-[var(--border)] pl-2.5 text-[var(--text-muted)]" {...anchorAttrs}>
        {inline(block.text)}
      </blockquote>
    );
  }
  if (block.kind === 'list') {
    const Tag = block.ordered ? 'ol' : 'ul';
    return (
      <Tag
        {...(block.ordered && block.start != null ? { start: block.start } : {})}
        className={`flex flex-col gap-0.5 pl-[18px] marker:text-[var(--text-faint)] ${
          block.ordered ? 'list-decimal' : 'list-disc'
        }`}
      >
        {block.lines.map((line, index) => (
          <li key={index} className="break-words" {...anchorFor(index + 1)}>{inline(line)}</li>
        ))}
      </Tag>
    );
  }
  if (block.kind === 'code') {
    // No syntax highlighting: code blocks in chat are mostly a few lines of commands, not worth a highlighter
    // in the bundle.
    return (
      <pre className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-2 font-mono text-[13.5px] leading-[1.55] text-[var(--text-muted)]">
        <code>{block.text}</code>
      </pre>
    );
  }
  if (block.kind === 'table') {
    const [head, ...body] = block.rows;
    return (
      <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
        <table className="w-full border-collapse text-left text-[14px]">
          {head ? (
            <thead className="bg-[var(--bg-field)]">
              <tr>
                {head.map((cell, index) => (
                  <th key={index} className="border-b border-[var(--border)] px-2 py-1 font-semibold">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {body.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-[var(--border)]/60 last:border-0">
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="px-2 py-1 text-[var(--text-muted)]">{inline(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return <hr className="border-[var(--border)]" />;
});

function inline(text: string): React.ReactNode[] {
  return inlinePieces(parseInlineMarkdown(text, { localFiles: true }));
}

function inlinePieces(pieces: MarkdownInline[]): React.ReactNode[] {
  return pieces.map((piece, index) => {
    if (piece.kind === 'code') {
      return (
        <code key={index} className="rounded bg-[var(--bg-field)] px-1 py-0.5 font-mono text-[0.88em]">
          {piece.text}
        </code>
      );
    }
    if (piece.kind === 'strong') return <strong key={index} className="font-semibold">{inlinePieces(piece.inline)}</strong>;
    if (piece.kind === 'em') return <em key={index} className="italic">{inlinePieces(piece.inline)}</em>;
    if (piece.kind === 'link') {
      const { href, text } = piece;
      if (/^https?:\/\//i.test(href)) return <WebLink key={index} href={href} text={text} />;
      const link = parseLink(href);
      // Canvas nodes are Studio references in project metadata, never preview files.
      if (link?.fragment && link.path === '.openfilm/canvas.json') return <AgentRefPill key={index} href={href} label={text} />;
      return <ChatFile key={`${index}:${href}`} href={href} text={text} />;
    }
    return <React.Fragment key={index}>{piece.text}</React.Fragment>;
  });
}

/*
 * What links name, as Studio's workbenches describe them (lib/agent-refs): asked once a link, kept a little while (a
 * clip renamed or another film opened is asked again), each pill told when its answer comes.
 */
const DESCRIBED_FOR_MS = 15_000;
const described = new Map<string, { at: number; reference: Reference | null; asked?: Promise<void> }>();
const describedListeners = new Set<() => void>();
function describeLink(href: string): void {
  const kept = described.get(href);
  if (kept && (kept.asked || Date.now() - kept.at < DESCRIBED_FOR_MS)) return;
  const ask = app?.describeInStudio;
  if (!ask) return;
  const asked = ask([href]).then(([reference]) => {
    described.set(href, { at: Date.now(), reference: reference ?? null });
    for (const listener of describedListeners) listener();
  }, () => { described.set(href, { at: Date.now(), reference: kept?.reference ?? null }); });
  described.set(href, { at: kept?.at ?? 0, reference: kept?.reference ?? null, asked });
}
function useDescribed(href: string): Reference | null {
  React.useEffect(() => { describeLink(href); }, [href]);
  return React.useSyncExternalStore(
    (listener) => { describedListeners.add(listener); return () => { describedListeners.delete(listener); }; },
    () => described.get(href)?.reference ?? null,
    () => null,
  );
}

/** A thing an agent pointed at: read-only, its hover card as a sent pill's, a click shows it in Studio. `label`: the agent's words for it. */
function AgentRefPill({ href, label: words }: { href: string; label?: string }) {
  const ctx = React.useContext(PromptPillRevealContext);
  const openMenu = React.useContext(ConversationMenuContext);
  const known = useDescribed(href);
  const ref = React.useMemo(() => known ?? refOfLink(href), [known, href]);
  const reference = React.useMemo(() => ref ? agentRefPill(ref, words) : null, [ref, words]);
  if (!ref || !reference) return <ProjectLink href={href} text={words ?? href} />;
  const reveal = ctx?.onReveal;
  const label = ctx?.revealLabel;
  const file = parseLink(href);
  const open = () => {
    assistantReference('click', /^\/projects\/([\w-]+)/.exec(location.pathname)?.[1] ?? '', '', [ref]);
    if (reveal) reveal(reference);
    else app?.openInStudio?.(href);
  };
  const menu = conversationMenuTrigger(openMenu, file && !file.fragment
    ? { kind: 'file', path: file.path, label: reference.label, open }
    : { kind: 'reference', reference: ref, open }, !reveal);
  return (
    <PromptPill
      reference={reference}
      card={ctx?.describe?.(reference) ?? null}
      menu={menu}
      {...(reveal && label ? { hint: label, title: `${reference.label} · ${label}` } : {})}
      {...(reveal ? {
        onClick: (event: React.MouseEvent) => {
          event.preventDefault();
          event.stopPropagation();
          open();
        },
      } : {})}
    />
  );
}

/** A link to a thing of the project (`film.html#<clip>`, `film.html#t=12.5`, a file): a click shows it in Studio. */
function ProjectLink({ href, text }: { href: string; text: string }) {
  const openMenu = React.useContext(ConversationMenuContext);
  const file = parseLink(href);
  const open = () => app?.openInStudio?.(href);
  return (
    <a
      href={href}
      onClick={(event) => { event.preventDefault(); open(); }}
      {...conversationMenuTrigger(openMenu, file && { kind: 'file', path: file.path, label: text, open })}
      className={linkStyle}
    >
      {text}
    </a>
  );
}

function WebLink({ href, text }: { href: string; text: string }) {
  const openMenu = React.useContext(ConversationMenuContext);
  // A turn may be running here, so opening a link always leaves the conversation in place.
  return <a href={href} target="_blank" rel="noopener noreferrer" className={linkStyle}
    {...conversationMenuTrigger(openMenu, { kind: 'link', href })}>{text}</a>;
}

function ChatFile({ href, text }: { href: string; text: string }) {
  const root = React.useContext(ChatProjectContext);
  const openMenu = React.useContext(ConversationMenuContext);
  const t = useT();
  const path = root && projectPath(href, root);
  const [status, setStatus] = React.useState<boolean | 'outside' | 'browser-off' | null>(null);
  React.useEffect(() => {
    if (!path) return;
    let live = true;
    setStatus(null);
    if (!app?.chatFile) { setStatus(false); return; }
    void app.chatFile(path, 'check').then(result => { if (live) setStatus(result); }, () => { if (live) setStatus(false); });
    return () => { live = false; };
  }, [path, root]);
  if (path && status === null) return <span>{text}</span>;
  if (!path || status === false || status === 'outside') return <span>{text} <span role="alert" className="text-[var(--err)]">
    {t(!path || status === 'outside' ? 'conversationMenu.outsideProject' : 'assets.previewFailed')}
  </span></span>;
  // Open ranges, regions and named objects in Studio. Only use the path checked by the host,
  // including for old absolute links, and keep the original encoded fragment.
  // A film's page is the film: Studio plays it, where a Browser tab would show its source.
  const hash = href.indexOf('#'), fragment = hash !== -1 && hash + 1 < href.length ? href.slice(hash) : '';
  if (fragment || /(?:^|\/)film\.html$/.test(path)) {
    return <AgentRefPill href={fileLink(path) + fragment} label={text} />;
  }
  const open = async () => {
    try { setStatus(await app?.chatFile(path, 'open') ?? false); }
    catch { setStatus(false); }
  };
  return <>
    <button type="button" onClick={open} className={linkStyle}
      {...conversationMenuTrigger(openMenu, { kind: 'file', path, label: text, open, preview: true })}>{text}</button>
    {status === 'browser-off' && <span role="alert"> <button type="button" className={linkStyle}
      onClick={() => app?.showExamples?.({ kind: 'community', tab: 'plugins' })}>{t('conversationMenu.enableBrowser')}</button></span>}
  </>;
}
