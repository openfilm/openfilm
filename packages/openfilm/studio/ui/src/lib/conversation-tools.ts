/** The tools where a conversation is written (components/chat-home/ConversationTools), as the app's chat has them: what each of the two gives the other. */
import type * as React from 'react';
import type { ComposerAsk, HostAskKey, NamedSkill } from './host.ts';

/** A skill there is in a conversation besides the tools of every one: the agent's own, or (`ours`) its project's. */
export interface OwnSkill extends NamedSkill { ours?: boolean }
/** What is being written, as the tools reach it. */
export interface ConversationWords {
  focus: () => void;
  /** words after what is there */
  write: (words: string) => void;
  /** what was typed after a `/` taken out again */
  take: () => void;
  attach: (files: File[]) => void;
}
/** What is typed after a `/`, told to the card; whether a key was the card's. */
export interface ToolsTyped { on: (ask: ComposerAsk | null) => void; key: (key: HostAskKey) => boolean }
export interface ToolsButton { ref: React.Ref<HTMLButtonElement>; 'aria-haspopup': 'dialog'; 'aria-expanded': boolean; onPointerEnter: () => void; onMouseDown: (event: React.MouseEvent) => void; onClick: () => void }

export interface ConversationToolsProps {
  own: readonly OwnSkill[]; onOwn: (skill: OwnSkill) => void;
  control: ConversationWords;
  typed: React.Ref<ToolsTyped>;
  /** the button they are opened by, drawn as the others beside it */
  button: (props: ToolsButton) => React.ReactNode;
}
