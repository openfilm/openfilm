/** No credentials or model calls. Exercise the actual desktop and Studio menus together. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { CanvasModelPicker, ModelPopover } from '../chat/src/components/ModelPopover';
import { useLocalAgents } from '../chat/src/state/local-agent-store';
import { setLanguage } from '../chat/src/i18n';
import home from 'openfilm/studio-ui/components/chat-home/ChatHome.module.css';
import '../shell/shell.css';
import '../chat/src/chat.css';

const model = 'deepseek/deepseek-v4.1-flash-1214';
const models = [
  { id: model, name: 'DeepSeek V4.1 Flash', shown: true, available: true, levels: ['low', 'high'], effort: 'high' },
  { id: 'other', name: 'Other model', shown: true, available: true },
];
useLocalAgents.setState({ picked: 'openfilm', prefs: {}, hydrated: true, roster: [
  { id: 'openfilm', name: 'OpenFilm', shown: true, status: 'ready',
    openfilm: { model, models, order: [], hidden: [], defaultOrder: [] } },
] });
setLanguage(location.search.slice(1));
createRoot(document.getElementById('root')!).render(
  <>
    <div className="of-chat" style={{ width: '100%', position: 'fixed', right: 0, bottom: 8, height: 'auto' }}>
      <div className={home.say} style={{ container: 'composer / inline-size' }} data-picker="home">
        <ModelPopover placement="top" compact />
      </div>
      <div data-picker="editor"><ModelPopover placement="top" /></div>
      <div data-picker="writing"><CanvasModelPicker /></div>
      <div data-picker="media"><CanvasModelPicker isolated /></div>
    </div>
    <div id="of-chat-layer" className="of-chat" />
  </>,
);
