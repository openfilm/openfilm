/** What Studio draws in the chat, handed over as the chat is mounted (apps/desktop/shell): the tools beside what is written. */
import type { ComponentType } from 'react';
import type { ConversationToolsProps } from 'openfilm/studio-ui/lib/conversation-tools.ts';

export interface ChatParts { ConversationTools?: ComponentType<ConversationToolsProps> }
export const parts: ChatParts = {};
