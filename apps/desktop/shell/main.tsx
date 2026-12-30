/**
 * The app's window: Studio's editor, as the open-source Studio is (its App, unchanged), and the chat in the column
 * Studio leaves for it (lib/host.ts `panel`). One page, one theme, one layer of dialogs over both.
 */
import { host, ownWindow, ready } from './bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from 'openfilm/studio-ui/App.tsx';
import { ConversationTools } from 'openfilm/studio-ui/components/chat-home/ConversationTools.tsx';
import { FocusNav } from 'openfilm/studio-ui/components/FocusNav.tsx';
import { SignInDialog } from 'openfilm/studio-ui/components/SignInDialog.tsx';
import { applyStudioHost } from 'openfilm/studio-ui/lib/host.ts';
import { mountChat } from '../chat/src/mount';
import { HomeComposer } from '../chat/src/components/HomeComposer';
import { CanvasModelPicker, canvasWritingModel } from '../chat/src/components/ModelPopover';
import { loadWritingMenu, watchWritingMenu, writingMenu } from '../chat/src/lib/writing-menu';
import { currentAgent, useLocalAgents } from '../chat/src/state/local-agent-store';
import { firstTime } from 'openfilm/studio-ui/lib/first-time.ts';
import './shell.css';
import '../chat/src/chat.css';

host.composer = HomeComposer;
host.chooseFestivalChat = () => {
  const state = useLocalAgents.getState();
  const agent = state.roster?.find(a => a.id === 'openfilm' && a.shown && a.status === 'ready');
  const model = agent?.openfilm?.models.find(m => m.id === 'deepseek/deepseek-v4.1-flash-1214' && m.shown && m.available);
  if (!model) return false;
  state.setPref('openfilm', 'model', model.id);
  state.pick('openfilm');
  return true;
};
host.canvasWriting = {
  Picker: CanvasModelPicker,
  selection: canvasWritingModel,
  menu: { read: writingMenu, subscribe: watchWritingMenu, load: loadWritingMenu },
};
/* someone new is shown round (Studio's components/first): with the agent the chat works with, and told when something was
   marked on the picture for it */
host.firstTime = {
  agent: () => { useLocalAgents.getState().hydrate(); return currentAgent(useLocalAgents.getState()); },
  pick: (id) => { useLocalAgents.getState().hydrate(); useLocalAgents.getState().pick(id); },
};
const { refer } = host;
if (refer) host.refer = (reference, instead) => { if (reference.kind === 'region') firstTime.did('ring'); refer(reference, instead); };
// Wait for the per-page recovery choice before the first editor can start decoding.
void ready.then(() => {
  applyStudioHost();
  createRoot(document.getElementById('root')!).render(<StrictMode><FocusNav /><App /><SignInDialog /></StrictMode>);
  /* an editor in a window of its own (src/workbench-windows.mjs) has no chat: the main window's is the project's */
  if (!ownWindow) void mountChat(document.getElementById('of-chat')!, { ConversationTools });
});
