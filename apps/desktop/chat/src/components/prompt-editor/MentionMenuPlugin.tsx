'use client';

/**
 * Type `@` in the sentence to pick something and insert it.
 *
 * The host's providers decide what can be picked (see mention-menu). This plugin
 * recognizes the `@` (and `/`, for the providers it opens), places the menu above the composer, and replaces the
 * typed `@xxx` with a pill.
 *
 * Built on Lexical's LexicalTypeaheadMenuPlugin, which handles anchoring, repositioning
 * on scroll, arrow keys and Enter. Only the trigger is our own: Lexical's requires
 * whitespace or line start before `@`, which does not work in text without spaces
 * (Chinese, Japanese).
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useChatMenu } from '@/lib/chat-menu';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  LexicalTypeaheadMenuPlugin,
  MenuOption,
  type MenuTextMatch,
} from '@lexical/react/LexicalTypeaheadMenuPlugin';
import {
  $createTextNode,
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  KEY_ESCAPE_COMMAND,
  type LexicalEditor,
  type EditorState,
  type TextNode,
} from 'lexical';
import { FileText, Folder, Image as ImageIcon, Music, Search, Settings2, Video } from 'lucide-react';
import { PILL_ICON } from './PromptPill';
import { $createPromptReferenceNode } from './PromptReferenceNode';
import {
  buildMentionMenu,
  matchMentionTrigger,
  scoreMentionItem,
  type MentionEntry,
  type MentionProvider,
  type MentionTriggerChar,
} from './mention-menu';
import { chatLayer } from '@/lib/chat-layer';
import { onFocusLeft } from 'openfilm/studio-ui/lib/focus-left.ts';

export interface MentionMenuConfig {
  /** What `@` can pick, in menu group order. */
  providers: MentionProvider[];
  /** The menu's accessible name (it is a listbox). */
  label: string;
  /** Load the project's entries when an @ query starts, even if it has no matches yet. */
  onMention?: () => void;
}

/** Lexical requires options to subclass MenuOption (it attaches a ref for scrolling). */
class MentionMenuOption extends MenuOption {
  readonly entry: MentionEntry;

  constructor(entry: MentionEntry) {
    super(entry.item.id);
    this.entry = entry;
  }
}

export function MentionMenuPlugin({ providers, label, onMention }: MentionMenuConfig) {
  const [editor] = useLexicalComposerContext();
  const [query, setQuery] = React.useState<string | null>(null);
  /* which character opened the menu: `@` points at things, `/` names a skill */
  const [char, setChar] = React.useState<MentionTriggerChar>('@');
  /* the characters some provider answers to */
  const chars = React.useMemo(() => [...new Set(providers.map((p) => p.trigger ?? '@'))], [providers]);
  const charsRef = React.useRef(chars);
  charsRef.current = chars;

  const options = React.useMemo(
    () => query == null ? [] : buildMentionMenu(providers, query, char).map((entry) => new MentionMenuOption(entry)),
    [providers, query, char],
  );

  /* These callbacks must be stable. The host re-renders often (20 times a second during
     playback) and Lexical uses them as effect dependencies, so new functions would
     re-subscribe every render. The trigger likewise depends only on the typed text, not
     on a new providers array. */
  const providersRef = React.useRef(providers);
  providersRef.current = providers;
  const onMentionRef = React.useRef(onMention);
  onMentionRef.current = onMention;
  const mentionAt = React.useRef<string | null>(null);
  const pending = React.useRef<{ state: EditorState; query: string; matched: boolean } | null>(null);


  const triggerFn = React.useCallback((text: string): MenuTextMatch | null => {
    const trigger = matchMentionTrigger(text, charsRef.current);
    if (trigger?.char !== '@') { mentionAt.current = null; pending.current = null; }
    if (!trigger) return null;
    const matched = providersRef.current.some(provider => (provider.trigger ?? '@') === trigger.char
      && (trigger.query || provider.emptyLimit !== 0)
      && provider.items.some(item => scoreMentionItem(item, trigger.query) !== null));
    if (trigger.char === '@' && onMentionRef.current) {
      // Offsets are local to a text node. Two successive pills can both start at offset zero.
      const selection = $getSelection();
      const at = `${$isRangeSelection(selection) ? selection.anchor.key : ''}:${trigger.leadOffset}`;
      pending.current = { state: editor.getEditorState(), query: trigger.query, matched };
      if (mentionAt.current !== at) {
        mentionAt.current = at;
        onMentionRef.current();
      }
    }
    /* No matches, no menu: an open menu takes the arrow keys, so an empty one would lock
       them while the user probably wants to move the caret. */
    if (!matched) return null;
    setChar(trigger.char);
    return {
      leadOffset: trigger.leadOffset,
      matchingString: trigger.query,
      replaceableString: trigger.replaceableString,
    };
  }, [editor]);

  /* Lexical checks the trigger only on editor updates, not when the file list arrives.
     Recheck the same caret only if the latest query gained or lost its first match. */
  React.useEffect(() => {
    const last = pending.current;
    if (!last || last.state !== editor.getEditorState() || !editor.getRootElement()?.matches(':focus')) return;
    const found = providers.some(provider => (provider.trigger ?? '@') === '@'
      && (last.query || provider.emptyLimit !== 0)
      && provider.items.some(item => scoreMentionItem(item, last.query) !== null));
    if (last.matched === found) return;
    editor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection) && selection.isCollapsed()) $setSelection(selection.clone());
    });
  }, [editor, providers]);

  const onClose = React.useCallback(() => {
    // Lexical also closes an empty menu while a source is still loading.
    if (pending.current && !pending.current.matched) return;
    mentionAt.current = null;
    pending.current = null;
  }, []);

  const onSelectOption = React.useCallback(
    (option: MentionMenuOption, nodeToReplace: TextNode | null, closeMenu: () => void) => {
      const { item } = option.entry;
      /* a thing to do (Manage skills): the typed `/…` goes, then it is done */
      if (item.action) {
        editor.update(() => { nodeToReplace?.remove(); closeMenu(); });
        item.select();
        return;
      }
      const picked = item.disabled ? null : item.select();
      const references = picked ? [picked].flat() : [];
      /* A disabled item yields nothing, but the menu still closes: an open menu takes
         Enter, so the next Enter would not send. Same when select() returns nothing
         (too many references). */
      if (!references.length) {
        closeMenu();
        return;
      }
      editor.update(() => {
        /* A space after each pill: the caret cannot enter a pill, so the next typed text
           needs somewhere to go apart from it. */
        const nodes = references.flatMap((reference) => [$createPromptReferenceNode(reference), $createTextNode(' ')]);
        // nodeToReplace is the typed `@xxx`; without it, insert at the caret.
        if (nodeToReplace) {
          nodeToReplace.replace(nodes[0]!);
          let last = nodes[0]!;
          for (const node of nodes.slice(1)) { last.insertAfter(node); last = node; }
        } else $insertNodes(nodes);
        (nodes.at(-1) as TextNode).select();
        closeMenu();
      });
      keepCaretInComposer(editor);
    },
    [editor],
  );

  return (
    <LexicalTypeaheadMenuPlugin<MentionMenuOption>
      options={options}
      onQueryChange={setQuery}
      onSelectOption={onSelectOption}
      onClose={onClose}
      triggerFn={triggerFn}
      /* The menu must get Enter first: the composer's Enter-to-send is HIGH, so without
         CRITICAL, Enter with the menu open would send the unfinished message. */
      commandPriority={COMMAND_PRIORITY_CRITICAL}
      menuRenderFn={(anchorRef, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) => (
        anchorRef.current && options.length > 0 && typeof document !== 'undefined'
          ? createPortal(
            <MentionMenu
              label={label}
              options={options}
              query={query ?? ''}
              search={providers.find((p) => p.id === options[0]?.entry.providerId && options.every((o) => o.entry.providerId === p.id))?.search}
              selectedIndex={selectedIndex}
              onPick={selectOptionAndCleanUp}
              onHighlight={setHighlightedIndex}
              shell={composerShell(editor.getRootElement())}
              editorRoot={editor.getRootElement()}
              onDismiss={() => editor.dispatchCommand(KEY_ESCAPE_COMMAND, new KeyboardEvent('keydown', { key: 'Escape' }))}
            />,
            chatLayer(),
          )
          : null
      )}
    />
  );
}

/**
 * After a pick (Enter, Tab or click), the caret must stay in the composer, after the
 * pill's space.
 *
 * The pick also re-renders the host, unmounts the menu and mounts the pill's remove
 * button. If any of that takes focus, the next keystrokes go to the page as editor
 * shortcuts. So once the frame settles, focus returns if it left; Lexical's focus
 * restores the stored selection, which is right after the pill.
 */
function keepCaretInComposer(editor: LexicalEditor): void {
  if (typeof window === 'undefined') return;
  window.requestAnimationFrame(() => {
    const root = editor.getRootElement();
    if (!root?.isConnected || !editor.isEditable()) return;
    if (root.ownerDocument.activeElement === root) return;
    editor.focus();
  });
}

/** The box the menu aligns to: the host's `data-prompt-shell`, or else the editor's parent. */
function composerShell(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  return root.closest<HTMLElement>('[data-prompt-shell]') ?? root.parentElement ?? root;
}

/** A file's broad type from its extension, only to pick an icon, so images and audio look different. */
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|heic|bmp)$/i;
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv|avi)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
function fileIcon(label: string): React.ComponentType<{ size?: number; className?: string }> {
  if (IMAGE_EXT.test(label)) return ImageIcon;
  if (VIDEO_EXT.test(label)) return Video;
  if (AUDIO_EXT.test(label)) return Music;
  return FileText;
}

/**
 * The menu.
 *
 * Placed above the whole composer, left-aligned and as wide (at most 360), not at the
 * caret, where it would cover the text just typed. Below only when there is no room
 * above. A click anywhere outside the menu and the editor closes it, since an open menu
 * takes the arrow keys and Enter.
 */
function MentionMenu({
  label,
  options,
  query,
  search,
  selectedIndex,
  onPick,
  onHighlight,
  shell,
  editorRoot,
  onDismiss,
}: {
  label: string;
  options: MentionMenuOption[];
  /** what is typed after the trigger: the menu's search, said at its top when the group has one (`search`) */
  query: string;
  /** the group's search line, while nothing is typed (MentionProvider `search`); none: its title as usual */
  search?: string;
  selectedIndex: number | null;
  onPick: (option: MentionMenuOption) => void;
  onHighlight: (index: number) => void;
  shell: HTMLElement | null;
  editorRoot: HTMLElement | null;
  onDismiss: () => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [style, setStyle] = React.useState<React.CSSProperties | null>(null);
  useChatMenu(true);

  React.useLayoutEffect(() => {
    if (!shell) return undefined;
    const place = () => {
      const r = shell.getBoundingClientRect();
      /* a menu of names over lines about them (the skills) reads them whole at 400 */
      const width = Math.min(search != null ? 400 : 360, Math.max(260, r.width));
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const gap = 8;
      const roomAbove = r.top - gap - 8;
      const roomBelow = window.innerHeight - r.bottom - gap - 8;
      const up = roomAbove >= Math.min(320, roomBelow) || roomAbove >= 200;
      setStyle({
        position: 'fixed',
        left,
        width,
        maxHeight: Math.max(160, Math.min(340, up ? roomAbove : roomBelow)),
        ...(up ? { bottom: window.innerHeight - r.top + gap } : { top: r.bottom + gap }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [shell, search]);

  /* Capture phase: some elements stop pointerdown before it bubbles to window. A click
     into an iframe sends no event but blurs the window, which also counts as outside (lib/focus-left). */
  const dismissRef = React.useRef(onDismiss);
  dismissRef.current = onDismiss;
  React.useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || editorRoot?.contains(target)) return;
      dismissRef.current();
    };
    window.addEventListener('pointerdown', outside, true);
    /* not for another app taking the focus (a screenshot tool) */
    const stopLeft = onFocusLeft(() => dismissRef.current());
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      stopLeft();
    };
  }, [editorRoot]);

  /* The arrow keys' row kept in view. Lexical scrolls only a menu inside its own anchor (`#typeahead-menu`), and this
     one is in the chat layer, so past the rows that fit, the selection went on below the menu's edge. */
  React.useEffect(() => {
    if (selectedIndex == null) return;
    const row = options[selectedIndex]?.ref?.current;
    /* back at the first row: its group's title too */
    if (selectedIndex === 0) row?.parentElement?.scrollTo({ top: 0 });
    else {
      /* the first row of a later group: its title too, above it */
      if (options[selectedIndex]!.entry.firstOfGroup) row?.previousElementSibling?.scrollIntoView({ block: 'nearest' });
      row?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex, options]);

  if (!style) return null;
  /* the group's action (Manage skills) at the foot, under the list that scrolls */
  const footerAt = options.findIndex((option) => option.entry.footer);
  const row = (option: MentionMenuOption, index: number) => {
    const { item } = option.entry;
    const selected = index === selectedIndex;
    const common = {
      role: 'option' as const,
      /* Lexical points aria-activedescendant at this id (its own renderer uses the same scheme), so screen readers
         follow the keyboard selection. */
      id: `typeahead-item-${index}`,
      'aria-selected': selected,
      'aria-disabled': item.disabled ? true : undefined,
      ref: option.setRefElement,
      onMouseEnter: () => onHighlight(index),
      /* Keep focus in the editor on mouse down, so typing continues after the pick. */
      onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
      onClick: () => onPick(option),
      'data-active': selected && !item.disabled ? '' : undefined,
    };
    if (option.entry.footer) {
      return (
        <div {...common} className="of-menu-item cursor-pointer text-[var(--menu-muted)]">
          <span className="of-menu-icon"><Settings2 aria-hidden /></span>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
        </div>
      );
    }
    const Icon = item.icon === 'folder' ? Folder : item.icon === 'audio' ? Music : item.icon === 'image' ? ImageIcon : item.kind === 'file' ? fileIcon(item.label) : PILL_ICON[item.kind];
    if (option.entry.detailed) {
      /* a name over a line about it: the skill's tile, its name and where it comes from, then what it does */
      return (
        <div {...common} data-two-line="" className={`of-menu-item !items-start ${item.disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
          <span className={`mt-[2px] flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--menu-line)] ${selected && !item.disabled ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--bg-field)]'}`}>
            <Icon size={15} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{item.label}</span>
              {item.badge ? <span className="shrink-0 rounded-[5px] border border-[var(--menu-line)] px-1.5 text-[11px] leading-[16px] text-[var(--menu-muted)]">{item.badge}</span> : null}
            </span>
            {item.disabled && item.disabledHint ? <span className="of-menu-sub truncate" title={item.disabledHint}>{item.disabledHint}</span>
              : item.detail ? <span className="of-menu-sub truncate" title={item.detail}>{item.detail}</span> : null}
          </span>
        </div>
      );
    }
    return (
      <div {...common} className={`of-menu-item ${item.disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
        {/* a line of the menu, its 24 px tile in place of the icon's box */}
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-md ${selected && !item.disabled ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--bg-field)]'}`}>
          {item.image ? <img src={item.image} alt="" className="h-full w-full object-cover" /> : <Icon size={13} />}
        </span>
        {/* A disabled item keeps its full name and the hint shrinks instead. */}
        <span className={`truncate ${item.disabled || item.describes ? 'max-w-[60%] shrink-0' : 'min-w-0 flex-1'}`}>{item.label}</span>
        {/* Disabled: why. Otherwise: the file size or timecode. */}
        {item.disabled && item.disabledHint ? (
          <span className="of-menu-hint min-w-0 flex-1 truncate text-right" title={item.disabledHint}>
            {item.disabledHint}
          </span>
        ) : item.detail && item.describes ? (
          <span className="of-menu-hint min-w-0 flex-1 truncate" title={item.detail}>{item.detail}</span>
        ) : item.detail ? (
          <span className="of-menu-hint tabular-nums">
            {item.detail}
          </span>
        ) : null}
      </div>
    );
  };
  return (
    <div
      ref={ref}
      role="listbox"
      aria-label={label}
      /* Marks the open mention menu. */
      data-prompt-menu=""
      style={style}
      /* the popup menu (Studio's globals.css .of-menu): the list pads itself, the key hints run under it edge to edge */
      className="of-menu z-[10000] flex flex-col overflow-hidden p-0"
    >
      {/* the group's search: what is typed after `/` finds one (the composer is where it is typed) */}
      {search != null ? (
        <div aria-hidden className="flex shrink-0 items-center gap-2 border-b !border-[var(--menu-line)] px-[calc(var(--menu-pad)+var(--menu-row-px))] py-2 text-[var(--menu-muted)]">
          <Search size={14} className="shrink-0" />
          <span className={`min-w-0 flex-1 truncate ${query ? 'text-[var(--menu-text)]' : ''}`}>{query || search}</span>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-[var(--menu-pad)]">
        {options.map((option, index) => {
          if (option.entry.footer) return null;
          const { groupLabel, firstOfGroup } = option.entry;
          return (
            <React.Fragment key={option.key}>
              {firstOfGroup && index > 0 ? <div role="presentation" className="of-menu-sep" /> : null}
              {/* the group's title; a group with its search line has it said there */}
              {firstOfGroup && search == null ? (
                <div role="presentation" className="of-menu-header">
                  {groupLabel}
                </div>
              ) : null}
              {row(option, index)}
            </React.Fragment>
          );
        })}
      </div>
      {footerAt >= 0 ? (
        <div className="shrink-0 border-t !border-[var(--menu-line)] p-[var(--menu-pad)]">{row(options[footerAt]!, footerAt)}</div>
      ) : null}
      {/* Key hints: the menu is keyboard-first */}
      <div aria-hidden className="flex shrink-0 items-center gap-3 border-t !border-[var(--menu-line)] px-[calc(var(--menu-pad)+var(--menu-row-px))] py-1.5 text-[11px] text-[var(--menu-muted)]">
        <span><Kbd>↑</Kbd><Kbd>↓</Kbd></span>
        <span><Kbd>↵</Kbd></span>
        <span className="ml-auto"><Kbd>esc</Kbd></span>
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="mr-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-[var(--border)] bg-[var(--bg-field)] px-1 font-sans text-[10.5px] text-[var(--text-muted)]">
      {children}
    </kbd>
  );
}
