/**
 * The switch between writing and the canvas, and the stage under it, where one gives way to the other. Both are always
 * there, the one away unseen and out of reach, so nothing is made or loaded as one switches. The canvas's first card is
 * the composer's own surface narrowed: it stands under the composer as wide as it is, and as the words fade it draws in
 * to make room for the templates. Nothing around the stage moves.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { MODES, useHomeMode, type HomeMode } from './home-mode';
import styles from './ChatHome.module.css';

export function ModeSwitch({ mode, group }: { mode: HomeMode; group: string }) {
  const t = useT();
  const now = useHomeMode(mode);
  return (
    <div role="tablist" className={styles.modes} aria-label={t('homePage.mode')} data-mode={now}>
      {MODES.map((id) => (
        <button key={id} type="button" role="tab" id={`${group}-${id}`} data-home-mode={id}
          aria-selected={now === id} tabIndex={now === id ? 0 : -1} aria-controls={`${group}-${id}-panel`}
          onClick={() => mode.set(id)} onKeyDown={(event) => {
            if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 'chat' : event.key === 'End' ? 'canvas' : id === 'chat' ? 'canvas' : 'chat';
            mode.set(next);
            document.getElementById(`${group}-${next}`)?.focus();
          }}>
          {t(id === 'chat' ? 'homePage.chat' : 'homePage.canvas')}
        </button>
      ))}
    </div>
  );
}

/* the canvas's cards stand over the place to write, as high as it is just now: what is under them never moves */
export function Stage({ mode, group, chat, canvas, sheets, children }: { mode: HomeMode; group: string; chat: React.ReactNode; canvas: React.ReactNode; /** what the canvas's cards are made of (Home.module.css .sheets) */ sheets: { className: string | undefined }; children?: React.ReactNode }) {
  const now = useHomeMode(mode);
  const panel = (id: typeof MODES[number]) => ({
    role: 'tabpanel', id: `${group}-${id}-panel`, 'aria-labelledby': `${group}-${id}`,
    'data-away': now === id ? undefined : '', inert: now !== id,
  });
  return (
    <div className={styles.stage} data-stage={now}>
      <div {...sheets} className={`${styles.canvas} ${sheets.className}`} {...panel('canvas')}>{canvas}</div>
      <div className={styles.writing} {...panel('chat')}>{chat}</div>
      {children}
    </div>
  );
}
