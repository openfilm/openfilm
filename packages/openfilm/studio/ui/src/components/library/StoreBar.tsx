/**
 * The bar every store of the Community has, as the films' was drawn first (River, 2026-12-07: every sub-store as the films',
 * its banner its own): it stays at the top of the store's page, under its banner; All and the store's kinds as chips at its
 * left; at its right its menus (the filter, then the order, marks only), its search, then its Publish (River, 2026-12-08:
 * "筛选、排序、搜索、发布"). Each store draws its own banner; this bar is the same in all of them.
 */
import * as React from 'react';
import { Upload } from 'lucide-react';
import { StoreTools } from '../CommunityFrame';
import styles from './StoreBar.module.css';

export interface StoreChip { key: string; label: string; data?: Record<string, string> }

export function StoreBar({ label, chips, chosen, onChip, search, menus, publish }: {
  /** what the chips are of, for whoever cannot see them */
  label: string;
  /** All first, then the store's kinds */
  chips: readonly StoreChip[];
  chosen: string;
  onChip: (key: string) => void;
  /** the store's search (library/StoreSearch) */
  search?: React.ReactNode;
  /** the store's menus (its filter, its order), before its search */
  menus?: React.ReactNode;
  /** Publish one's own (none: nowhere to publish to) */
  publish?: { label: string; run: () => void; data?: Record<string, string> } | null;
}) {
  return (
    <div className={styles.bar} data-store-bar="">
      <div className={styles.chips} role="tablist" aria-label={label}>
        {chips.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={chosen === c.key} className={styles.chip} onClick={() => onChip(c.key)} {...c.data}>
            {c.label}
          </button>
        ))}
      </div>
      <div className={styles.menus}>
        {menus}
        {search ? <StoreTools field={search} /> : null}
        {publish ? <button type="button" className={styles.publish} onClick={publish.run} {...publish.data}><Upload size={15} aria-hidden />{publish.label}</button> : null}
      </div>
    </div>
  );
}
