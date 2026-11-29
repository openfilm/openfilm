import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import styles from './CommunityHome.module.css';

export interface BrowseChoice<K extends string = string> { key: K; label: string; count?: number }

export function BrowseTabs<K extends string>({ label, choices, value, onChange, panel, variant }: {
  label: string; choices: readonly BrowseChoice<K>[]; value: K; onChange: (key: K) => void; panel: string; variant?: 'search' | 'capsule';
}) {
  const language = useLanguage();
  const tabStyle = variant === 'search' ? styles.searchTabs : variant === 'capsule' ? styles.categoryCapsules : styles.browseTags;
  return (
    <div role="tablist" aria-label={label} className={tabStyle}>
      {choices.map(({ key, label: name, count }, i) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} aria-controls={panel}
          tabIndex={value === key ? 0 : -1} onClick={() => onChange(key)}
          onKeyDown={event => {
            const last = choices.length - 1;
            const next = { ArrowLeft: i ? i - 1 : last, ArrowRight: i === last ? 0 : i + 1, Home: 0, End: last }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            onChange(choices[next]!.key);
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
          }}><span>{name}</span>{count == null ? null : <span className={styles.searchTabCount}>{count.toLocaleString(language)}</span>}</button>
      ))}
    </div>
  );
}

export function Shelf({ title, all, children }: {
  title: string; all: () => void; children: React.ReactNode;
}) {
  return (
    <section className={styles.shelf} data-community-shelf={title}>
      <header>
        <h2><button type="button" className={styles.shelfLink} onClick={all}>{title}<ChevronRight size={17} aria-hidden /></button></h2>
      </header>
      {children}
    </section>
  );
}

export function ShelfCards({ cards, grid }: { cards: readonly React.ReactNode[]; grid: string }) {
  const t = useT();
  return cards.length ? <div className={grid}>{cards}</div> : <p className={styles.shelfEmpty}>{t('communityHome.emptyCategory')}</p>;
}
