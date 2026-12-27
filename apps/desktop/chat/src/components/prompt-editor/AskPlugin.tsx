/**
 * What is typed after a `/` or an `@` told to whoever draws the list of it (lib/host.ts `HostAsks`): the page round the
 * composer of Chat's home, and the card of tools of a conversation (`chars`: its `/` alone). The arrows, Enter, Tab and Escape are its while it is asked, before they are the words'.
 */
import React from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $getSelection, $isRangeSelection, $isTextNode, COMMAND_PRIORITY_CRITICAL,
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
  const trigger = matchMentionTrigger(node.getTextContent().slice(0, anchor.offset), chars);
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
  const asked = React.useRef('');
  React.useEffect(() => editor.registerUpdateListener(({ editorState }) => {
    /* the caret taken elsewhere, to the list itself, does not end it */
    const trigger = editorState.read(() => $askHere(chars)?.trigger ?? null), now = trigger ? trigger.replaceableString : '';
    if (now === asked.current) return;
    asked.current = now;
    latest.current.on(trigger ? { char: trigger.char, query: trigger.query } : null);
  }), [editor, chars]);
  React.useEffect(() => {
    const press = (event: KeyboardEvent | null, key: HostAskKey) => {
      if (!asked.current || event?.isComposing || editor.isComposing() || event?.metaKey || event?.ctrlKey || event?.altKey) return false;
      if (!latest.current.key(key)) return false;
      event?.preventDefault();
      event?.stopPropagation();
      return true;
    };
    const stops = [
      editor.registerCommand(KEY_ARROW_DOWN_COMMAND, (event) => press(event, 'down'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ARROW_UP_COMMAND, (event) => press(event, 'up'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ENTER_COMMAND, (event) => !event?.shiftKey && press(event, 'use'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_TAB_COMMAND, (event) => press(event, event.shiftKey ? 'previous' : 'next'), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ESCAPE_COMMAND, (event) => press(event, 'close'), COMMAND_PRIORITY_CRITICAL),
    ];
    return () => stops.forEach((stop) => stop());
  }, [editor]);
  return null;
}
