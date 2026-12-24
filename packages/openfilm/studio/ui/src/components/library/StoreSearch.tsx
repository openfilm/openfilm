/**
 * A store's own search, as the Community's first page has its search (River, 2026-12-08: every search so, not straight
 * to the results): what is typed shows the store's matches under the field (library/PluginsPane QuickSearch, its kind
 * alone), each opened from there; Enter or 查看全部结果 asks for them all, and only then the store's page is narrowed to
 * them (`onAsk`). Emptied, the page is whole again.
 */
import * as React from 'react';
import { useCommunitySearch } from '@/lib/community-search';
import { SidePageSearch } from '../SidePage';
import { CommunitySearchMenu, type SearchRow } from './CommunitySearchMenu';
import type { QuickKind } from './PluginsPane';
import { QuickSearch } from './LazyPluginsPane';

/* the most matches shown under the field */
const SHOWN = 6;

export function StoreSearch({ asked, onAsk, placeholder, kind, local, projectId = null }: {
  /** what the store's page is narrowed to now */
  asked: string;
  /** asked for (Enter, 查看全部结果), or '' when the field is emptied */
  onAsk: (words: string) => void;
  placeholder: string;
  /** the store's kind, its matches from the Community's search shown under the field */
  kind?: QuickKind;
  /** or what the page itself finds (the posts, which the Community's search does not hold) */
  local?: { title: string; rows: (words: string) => SearchRow[] };
  projectId?: string | null;
}) {
  const [typed, setTyped] = React.useState(asked);
  /* asked for elsewhere (another store shown, the search let go): the field says it */
  React.useEffect(() => { setTyped(asked); }, [asked]);
  const [open, setOpen] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);
  const results = useCommunitySearch(open && kind ? typed.trim() : '');
  const anchor = React.useCallback(() => field.current?.closest('label') ?? null, []);
  const ask = () => {
    const words = typed.trim();
    if (!words) return;
    setOpen(false);
    onAsk(words);
    field.current?.blur();
  };
  const change = (value: string) => {
    setTyped(value);
    setOpen(Boolean(value.trim()));
    if (!value.trim() && asked) onAsk('');
  };
  const keys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); ask(); }
    else if (event.key === 'ArrowDown' && open) { event.preventDefault(); document.querySelector<HTMLElement>('[data-community-search-menu] [data-search-row]')?.focus(); }
    /* Esc: the matches put away first, then (the field's own) what is typed */
    else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
  };
  return (
    <>
      <SidePageSearch value={typed} onChange={change} placeholder={placeholder} maxLength={120} inputRef={field} onKeyDown={keys}
        onFocus={() => { if (typed.trim()) setOpen(true); }} />
      {!open || !typed.trim() ? null : kind ? <React.Suspense fallback={null}><QuickSearch anchor={anchor} results={results} projectId={projectId} only={kind} onSeeAll={ask}
        onClose={() => setOpen(false)} /></React.Suspense>
        : local ? <CommunitySearchMenu anchor={anchor} term={typed.trim()} groups={[{ key: 'local', title: local.title, rows: local.rows(typed.trim()).slice(0, SHOWN) }]}
          pending={false} failed={false} retry={() => {}} onSeeAll={ask} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
