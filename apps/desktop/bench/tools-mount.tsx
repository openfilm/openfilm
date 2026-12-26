// The chat as the window mounts it (shell/main.tsx): with the tools Studio draws beside what is written.
import { ConversationTools } from 'openfilm/studio-ui/components/chat-home/ConversationTools.tsx';
import { parts } from '../chat/src/lib/parts';

parts.ConversationTools = ConversationTools;
export { mount } from './stall-mount';
