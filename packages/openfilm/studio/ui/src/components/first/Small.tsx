import * as React from 'react';
import { useLanguage } from '@/i18n';
import type { AppMode } from '@/lib/app-mode';
import { useDark } from '../chat-home/use-look';
import flight from './previews/flight.webm';
import takeoff from './previews/takeoff.jpg';
import css from './Small.module.css';

// apps/desktop/bench/guide-previews.mjs captures the same project and frame in both modes.
const screens = import.meta.glob('./previews/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export function WorkspacePreview({ mode }: { mode: AppMode }) {
  const language = useLanguage();
  const theme = useDark() ? 'dark' : 'light';
  const [finished, setFinished] = React.useState(false);

  return <div className={css.window} data-first-preview={mode} aria-hidden="true">
    {(['chat', 'studio'] as const).map(view => (
      <img key={view} alt="" hidden={view !== mode} draggable={false}
        src={screens[`./previews/${language}-${theme}-${view}.webp`] ?? screens[`./previews/en-${theme}-${view}.webp`]} />
    ))}
    {/* One silent reveal. Switching workspaces keeps the same frame, even mid-flight. */}
    <video autoPlay muted playsInline disablePictureInPicture poster={takeoff}
      data-finished={finished || undefined} onEnded={() => setFinished(true)}>
      <source src={flight} type="video/webm" media="(prefers-reduced-motion: no-preference)" onError={() => setFinished(true)} />
    </video>
  </div>;
}
