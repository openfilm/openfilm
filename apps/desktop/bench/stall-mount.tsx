import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../chat/src/App';

export function mount() {
  const project = { id: 'demo', path: '/demo', name: 'Demo' };
  createRoot(document.getElementById('root')!).render(<App initialProject={project} initialSelection={null} initialFfmpeg={true} />);
}
