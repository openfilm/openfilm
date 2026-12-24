/**
 * The bar every store of the Community has, as the films' was drawn first (River, 2026-12-07: every sub-store as the films',
 * its banner its own): it stays at the top of the store's page, under its banner; All and the store's kinds as chips at its
 * left; at its right its menus (the filter, then the order, marks only), its search, then its Publish (that order is
 * River's, 2026-12-08).
 *
 * Always one line at the page's top, its chips scrolling and its tools folding as the window narrows (components/OneLineBar). Each store
 * draws its own banner (or its name large); this bar is the same in all of them: the films', the creators', the plugins',
 * the skills' and an asset kind's (River, 2026-12-19: the other pages the same).
 */
import * as React from 'react';
import { Upload } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { useCommunityService } from '@/lib/community-service';
import { PublishMenu, StoreTools, type CommunityMenuItem } from '../CommunityFrame';
import { OneLineBar } from '../OneLineBar';
import { Tooltip } from '../Tooltip';
import styles from './StoreBar.module.css';

export interface StoreChip<K extends string = string> { key: K; label: string; /** how many it holds, after its name */ count?: number; data?: Record<string, string> }

/* the most the kinds ask for before the search folds: more of them scroll beside the whole tools */
const ROOM = 360;

export function StoreBar<K extends string>({ label, chips, chosen, onChip, panel, search, searchLabel, menus, publish, className }: {
  /** what the chips are of, for whoever cannot see them */
  label: string;
  /** All first, then the store's kinds */
  chips: readonly StoreChip<K>[];
  chosen: K;
  onChip: (key: K) => void;
  /** the id of what the chips show (their tabpanel) */
  panel?: string;
  /** the store's search (library/StoreSearch) */
  search?: React.ReactNode;
  /** the search's name, its mark's tip while the bar is too narrow for the field */
  searchLabel?: string;
  /** the store's menus (its filter, its order), before its search */
  menus?: React.ReactNode;
  /** Publish one's own: at once (`run`), or a menu of what may be published (`items`, as a store's head had it); none:
      nowhere to publish to */
  publish?: { label: string; run: () => void; data?: Record<string, string> } | { label: string; items: readonly CommunityMenuItem[] } | null;
  /** its room above and below in the page (its sides are its own) */
  className?: string;
}) {
  const language = useLanguage();
  /* no Community service here: nothing to publish to by a menu (as StoreTools) */
  const service = useCommunityService();
  /* the chip Tab reaches: the one chosen, else the first */
  const reached = chips.some((c) => c.key === chosen) ? chosen : chips[0]?.key;
  return (
    <OneLineBar {...(className ? { className } : {})} data-store-bar="" row={{ role: 'tablist', 'aria-label': label, 'data-store-chips': '' }}
      room={ROOM} kept={chosen} menus={menus} search={search ? <StoreTools field={search} /> : null} searchLabel={searchLabel}
      publish={publish && !('items' in publish && service === 'unavailable') ? (compact) => ('items' in publish ? <PublishMenu label={publish.label} items={publish.items} page compact={compact} /> : (
        <Tooltip label={compact ? publish.label : ''} side="bottom">
          <button type="button" className={styles.publish} data-compact={compact || undefined} onClick={publish.run} aria-label={compact ? publish.label : undefined} {...publish.data}>
            <Upload size={15} aria-hidden /><span>{publish.label}</span>
          </button>
        </Tooltip>
      )) : null}>
      {chips.map((c, i) => (
        <button key={c.key} type="button" role="tab" aria-selected={chosen === c.key} aria-controls={panel} tabIndex={reached === c.key ? 0 : -1}
          className={styles.chip} onClick={() => onChip(c.key)} {...c.data}
          onKeyDown={(event) => {
            /* the arrows, Home and End go through the chips, as a row of tabs */
            const last = chips.length - 1;
            const next = ({ ArrowLeft: i ? i - 1 : last, ArrowRight: i === last ? 0 : i + 1, Home: 0, End: last } as Record<string, number>)[event.key];
            if (next === undefined) return;
            event.preventDefault();
            onChip(chips[next]!.key);
            event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
          }}>
          {c.label}{c.count == null ? null : <span className={styles.count}>{c.count.toLocaleString(language)}</span>}
        </button>
      ))}
    </OneLineBar>
  );
}
