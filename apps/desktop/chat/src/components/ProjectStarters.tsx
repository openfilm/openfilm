'use client';

/**
 * The greeting and shortcuts shown before a project conversation has any messages. In Chat
 * (openfilm/studio-ui/lib/app-mode) it says what one does there, a film beside it or not yet, and no plugins to add.
 */
import React from 'react';
import { Shapes } from 'lucide-react';
import { LibraryIcon } from 'openfilm/studio-ui/components/LibraryIcon.tsx';
import { useAppMode } from 'openfilm/studio-ui/lib/app-mode.ts';
import { useT } from '@/i18n';
import { app } from '../app-bridge';

export function ProjectStarters({ compact = false, assetsOpen = false }: { compact?: boolean; assetsOpen?: boolean }) {
  const t = useT();
  const plain = useAppMode().mode === 'chat';
  const cards = [
    ...(app.showExamples && !plain ? [{ id: 'community', icon: <Shapes size={14} strokeWidth={1.75} aria-hidden />, name: t('starter.communityName'), note: t('starter.communityNote'), open: () => app.showExamples?.({ kind: 'plugins' }) }] : []),
    { id: 'library', icon: <LibraryIcon size={14} />, name: t('project.assets'), note: t('starter.libraryNote'), open: () => app.setAssetsOpen(!assetsOpen) },
  ];
  return (
    <div className="mx-auto flex w-full max-w-[360px] flex-col items-center py-2 text-center" data-project-starters="">
      {!compact && <>
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[var(--text)]">{t(plain ? 'starter.plainTitle' : 'starter.title')}</h2>
        <p className="mb-4 mt-1.5 text-[13px] leading-[19px] text-[var(--text-muted)]">{t(plain ? 'starter.plainSubtitle' : 'starter.subtitle')}</p>
      </>}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {cards.map((card) => (
          <button key={card.id} type="button" onClick={card.open} title={card.note} data-starter-hint={card.id}
            aria-pressed={compact && card.id === 'library' ? assetsOpen : undefined}
            className={compact ? 'openfilm-composer-tool' : 'inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-field)] px-3.5 text-[13px] text-[var(--text)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'}>
            <span className="text-[var(--text-muted)]">{card.icon}</span>
            {card.name}
          </button>
        ))}
      </div>
    </div>
  );
}
