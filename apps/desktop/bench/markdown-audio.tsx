/** A real chat message, including a table from an older reply with an absolute link. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Markdown } from '../chat/src/components/Markdown';
import { ConversationMenuProvider } from '../chat/src/components/ConversationMenu';
import { ChatProjectContext } from '../chat/src/lib/developer';
import '../shell/shell.css';
import '../chat/src/chat.css';

function Fixture() {
  const project = (window as any).audioProject;
  const text = `[Voice A](assets/%E5%A3%B0%E9%9F%B3%20A.wav) [Large](assets/large.wav) [Missing](assets/missing.wav) [Parent](../outside.wav) [Encoded parent](%2e%2e/outside.wav) [Link](assets/link.wav) [Website](https://example.com/) [Remote](https://example.com/a.wav) [Outside](${project.path}-other/a.png) [Broken](assets/broken.wav) [Remote image](https://example.com/a.png) [Source](assets/source.html) [Removed](assets/removed.wav) [Linked image](assets/link.wav#image)

| File | Preview |
| --- | --- |
| A | [History](${project.path}/assets/声音 A.wav) |
| B | [Picture](assets/图 (1).png) |`;
  return <ChatProjectContext.Provider value={project.path}>
    <ConversationMenuProvider project={project} onAttach={target => { if (target.kind === 'file') (window as any).attached = target.path; }}>
      <div className="of-chat"><Markdown text={text} /></div>
      <div id="of-chat-layer" className="of-chat" />
    </ConversationMenuProvider>
  </ChatProjectContext.Provider>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
