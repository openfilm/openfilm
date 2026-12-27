/**
 * What is typed after a `/` or an `@` told to whoever draws the list of it (lib/host.ts `HostAsks`): the page round the
 * composer of Chat's home, and the card of tools of a conversation (`chars`: its `/` alone). The arrows, Enter, Tab and Escape are its while it is asked, before they are the words'.
 */
import React from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $getSelection, $isRangeSelection, $isTextNode, COMMAND_PRIORITY_CRITICAL,
  BEFORE_INPUT_COMMAND, CLICK_COMMAND, COMPOSITION_START_COMMAND, DROP_COMMAND, HISTORIC_TAG, KEY_DOWN_COMMAND, PASTE_COMMAND, mergeRegister,
  KEY_ARROW_DOWN_COMMAND, KEY_ARROW_UP_COMMAND, KEY_ENTER_COMMAND, KEY_ESCAPE_COMMAND, KEY_TAB_COMMAND,
  type LexicalEditor, type TextNode,
} from 'lexical';
import type { HostAskKey, HostAsks } from 'openfilm/studio-ui/lib/host.ts';
import { matchMentionTrigger, type MentionTrigger } from './mention-menu';

/** The ask the caret stands at the end of, and the words it is in. */
const BOTH = ['/', '@'] as const;
function $askHere(chars: readonly ('/' | '@')[] = BOTH): { node: TextNode; trigger: MentionTrigger } | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const { anchor } = selection, node = anchor.getNode();
  if (!$isTextNode(node) || !node.isSimpleText()) return null;
  const text = node.getTextContent();
  const trigger = matchMentionTrigger(text.slice(0, anchor.offset), chars);
  if (trigger?.replaceableString === '/' && anchor.offset < text.length && text[anchor.offset] !== ' ') return null;
  // A line break or reference after the text node is not the end of the prompt.
  if (trigger?.replaceableString === '/' && anchor.offset === text.length && node.getNextSibling()) return null;
  return trigger ? { node, trigger } : null;
}

/** Taken out at once: whoever asked reads the words without it right after. */
export function takeAsk(editor: LexicalEditor): void {
  editor.update(() => {
    const here = $askHere();
    if (here) here.node.spliceText(here.trigger.leadOffset, here.trigger.replaceableString.length, '', true);
  }, { discrete: true });
}

export function AskPlugin({ asks, chars = BOTH }: { asks: HostAsks; chars?: readonly ('/' | '@')[] }) {
  const [editor] = useLexicalComposerContext();
  const latest = React.useRef(asks);
  latest.current = asks;
  React.useEffect(() => {
    let asked = '', slashKey = false, typed = false;
    let active: { key: string; at: number; end: number } | null = null;
    const cancel = () => {
      slashKey = typed = false;
      active = null;
      if (asked.startsWith('/')) {
        asked = '';
        latest.current.on(null);
      }
      return false;
    };
    const update = editor.registerUpdateListener(({ editorState, dirtyLeaves, dirtyElements, tags }) => {
      if (tags.has(HISTORIC_TAG) || editor.isComposing()) cancel();
      const changed = dirtyLeaves.size > 0 || dirtyElements.size > 0;
      const here = editorState.read(() => {
        const match = $askHere(chars);
        if (!match) return null;
        const { node, trigger } = match;
        return { key: node.getKey(), trigger, space: node.getTextContent()[trigger.leadOffset + 1] === ' ' };
      });
      let trigger = here?.trigger;
      if (here && trigger?.char === '/') {
        const { key, space } = here, at = trigger.leadOffset, end = at + trigger.replaceableString.length;
        if (typed && changed && trigger.replaceableString === '/') {
          active = { key, at, end: end + Number(space) };
        } else if (!active || active.key !== key || active.at !== at || (!changed && end > active.end)) {
          trigger = undefined;
        } else if (changed) active.end = end;
      }
      if (changed) typed = false;
      if (trigger?.char !== '/') active = null;
      const now = trigger?.replaceableString ?? '';
      if (now === asked) return;
      asked = now;
      latest.current.on(trigger ? { char: trigger.char, query: trigger.query } : null);
    });
    const press = (event: KeyboardEvent | null, key: HostAskKey) => {
      if (!asked || event?.isComposing || editor.isComposing() || event?.metaKey || event?.ctrlKey || event?.altKey) return false;
      if (key === 'close' && active) cancel(); // Dismiss without taking the slash out of the prompt.
      else if (!latest.current.key(key)) return false;
      event?.preventDefault();
      event?.stopPropagation();
      return true;
    };
    return mergeRegister(
      update,
      // A text match alone cannot distinguish typing from paste, restored drafts or caret moves.
      editor.registerCommand(KEY_DOWN_COMMAND, (event) => {
        // Browsers can coalesce selectionchange when the caret moves out and back in one frame.
        if (active) {
          const selection = window.getSelection();
          if (!selection?.isCollapsed || !editor.getElementByKey(active.key)?.contains(selection.anchorNode)
            || selection.anchorOffset <= active.at || selection.anchorOffset > active.end) cancel();
        }
        slashKey = event.key === '/' && !event.isComposing && !event.ctrlKey && !event.metaKey;
        typed = false;
        return false;
      }, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(BEFORE_INPUT_COMMAND, (event) => {
        typed = slashKey && event.inputType === 'insertText' && event.data === '/' && !event.isComposing && !editor.isComposing();
        slashKey = false;
        return false;
      }, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(CLICK_COMMAND, cancel, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(COMPOSITION_START_COMMAND, cancel, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(PASTE_COMMAND, cancel, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(DROP_COMMAND, cancel, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ARROW_DOWN_COMMAND, (event) => press(event, 'down'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ARROW_UP_COMMAND, (event) => press(event, 'up'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ENTER_COMMAND, (event) => !event?.shiftKey && press(event, 'use'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_TAB_COMMAND, (event) => press(event, event.shiftKey ? 'previous' : 'next'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ESCAPE_COMMAND, (event) => press(event, 'close'), COMMAND_PRIORITY_CRITICAL),
    );
  }, [editor, chars]);
  return null;
}
