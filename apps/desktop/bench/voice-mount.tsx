import React from 'react';
import { createRoot } from 'react-dom/client';
import type { HostDraft } from 'openfilm/studio-ui/lib/host.ts';
import { HomeChat } from '../chat/src/components/HomeChat';
import { HomeComposer } from '../chat/src/components/HomeComposer';
import styles from 'openfilm/studio-ui/components/chat-home/ChatHome.module.css';

/** The composer of Chat's home, with a page round it that only keeps what is written (`more`: what it is given besides). */
function Home({ sent, more }: { sent: (text: string) => void; more: object }) {
  const [draft, setDraft] = React.useState<HostDraft>({ text: '', words: '', skills: [] });
  return <div className={styles.say} style={{ '--col': '430px', '--feed-width': '430px', '--on': 'var(--text)', '--on2': 'var(--text-muted)' } as React.CSSProperties}><HomeComposer draft={draft} onDraft={setDraft} placeholder="Say what you want" label="Message" sendLabel="Send" busy={false}
    onFiles={() => {}} onFolder={() => {}} onAssets={() => {}} onSend={() => sent(draft.text)} {...more} /></div>;
}

export function mountVoice(what: 'home' | 'chat', sent: (text: string) => void, more = {}) {
  const root = createRoot(document.getElementById('root')!);
  root.render(what === 'home' ? <Home sent={sent} more={more} /> : <HomeChat banners={null} />);
  return () => root.unmount();
}
