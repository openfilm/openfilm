import * as React from 'react';
import { Lock } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import {
  inspectorChoice, inspectorPages, inspectorPlace, inspectorTabs,
  type InspectorKind, type InspectorPage,
} from '../lib/inspector-sections';
import styles from './InspectorWorkspace.module.css';
import fields from './inspector-fields.module.css';

type WorkspaceContext = {
  /** The tab shown: one of the inspector's own, or the key of one a plugin added. */
  active: string;
  /** The page of it shown, for a tab with several. */
  page?: InspectorPage;
  /** What stays over the page while it is scrolled is put here (the color's scopes); null until it is on the page. */
  above?: HTMLElement | null;
  register: (id: string) => void;
  remove: (id: string) => void;
};

export const InspectorReadOnly = React.createContext(false);

/** A tab a plugin added to the inspector (extend/: `cut.inspector`), after the inspector's own: its key, its name, what it shows. */
export interface AddedTab { key: string; label: string; content: React.ReactNode }
/** The tabs plugins added for what is in hand now (ProjectView gives them). */
export const AddedTabs = React.createContext<readonly AddedTab[]>([]);
/** Rows plugins added to a section of the inspector's own (ProjectView gives them), the section they are in by name. */
export interface AddedRows { key: string; within: string; content: React.ReactNode }
export const AddedToSections = React.createContext<readonly AddedRows[]>([]);
/** The rows added to section `id`, after its own. */
export function RowsAdded({ id }: { id: string }) {
  return <>{React.useContext(AddedToSections).filter((a) => a.within === id).map((a) => <div key={a.key} data-plugin-section={a.key}>{a.content}</div>)}</>;
}
export const InspectorWorkspaceContext = React.createContext<WorkspaceContext | null>(null);

/** Navigation remains available on locked tracks; only controls that change the object are disabled. */
export function InspectorEditable({ children }: { children: React.ReactNode }) {
  const locked = React.useContext(InspectorReadOnly);
  return <fieldset disabled={locked} className="contents">{children}</fieldset>;
}

/** Whether a section's tab and page are the ones shown. Outside a workspace (a file's properties) everything is. */
export function useSectionShown(id: string): boolean {
  const workspace = React.useContext(InspectorWorkspaceContext);
  if (!workspace) return true;
  const place = inspectorPlace(id);
  return place.tab === workspace.active && (!place.page || !workspace.page || place.page === workspace.page);
}

/** What was looked at last for each kind of thing: its tab, and each tab's page. */
const rememberedTabs = new Map<InspectorKind, string>();
const rememberedPages = new Map<string, InspectorPage>();
const sectionRequests = new Set<(id: string) => void>();
let pendingSection: string | null = null;

/** A command elsewhere (the picture's Mask) shows a section: its tab and its page. */
export function requestInspectorSection(id: string): void {
  pendingSection = id;
  for (const show of sectionRequests) show(id);
}

/** Arrow keys, Home and End along a row of tabs. */
function alongTabs(event: React.KeyboardEvent<HTMLElement>, count: number, now: number, go: (index: number) => void): void {
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (!count || (!delta && event.key !== 'Home' && event.key !== 'End')) return;
  event.preventDefault();
  event.stopPropagation();
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (now + delta + count) % count;
  go(index);
  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus();
}

/** Footage, a still or several of them: going from one to the next, the tab stays. Words, a sound, a card keep their own. */
const memoryOf = (kind: InspectorKind): InspectorKind => (kind === 'image' || kind === 'multiple' ? 'video' : kind);

/**
 * What is in hand, a tab for each thing one comes to do and, under the picture's and the color's, a page for each of
 * their tools. A thing with one tab only shows none.
 */
export function InspectorWorkspace({ kind, children, label }: {
  kind: InspectorKind;
  children: React.ReactNode;
  label?: string;
}) {
  const t = useT();
  const locked = React.useContext(InspectorReadOnly);
  const [preferred, setPreferred] = React.useState<string | undefined>(() => rememberedTabs.get(memoryOf(kind)));
  const [, turned] = React.useReducer((n: number) => n + 1, 0);
  const added = React.useContext(AddedTabs);
  /* how many sections go by each id: two may share one (a video's color, and what it had in CSS before) */
  const [counts, setCounts] = React.useState<ReadonlyMap<string, number>>(() => new Map());
  const sections = React.useMemo(() => new Set(counts.keys()), [counts]);
  const scroll = React.useRef<HTMLDivElement>(null);
  const [above, setAbove] = React.useState<HTMLElement | null>(null);
  const id = React.useId();
  const add = React.useCallback((key: string, by: 1 | -1) => setCounts((before) => {
    const next = new Map(before);
    const n = (next.get(key) ?? 0) + by;
    if (n > 0) next.set(key, n); else next.delete(key);
    return next;
  }), []);
  const register = React.useCallback((key: string) => add(key, 1), [add]);
  const remove = React.useCallback((key: string) => add(key, -1), [add]);
  const own = inspectorTabs([...sections]);
  const tabs: string[] = [...own, ...added.map((a) => a.key)];
  const active = preferred && tabs.includes(preferred) ? preferred : own[0] ?? 'picture';
  const pages = inspectorPages([...sections], active);
  const page = inspectorChoice(rememberedPages.get(active), pages);
  const labelOf = (tab: string) => added.find((a) => a.key === tab)?.label ?? t(`plugin.cut.inspector.workspace.tabs.${tab}`);
  const choose = (tab: string) => {
    setPreferred(tab);
    rememberedTabs.set(memoryOf(kind), tab);
    scroll.current?.scrollTo({ top: 0 });
  };
  const turnTo = (next: InspectorPage) => {
    rememberedPages.set(active, next);
    turned();
    scroll.current?.scrollTo({ top: 0 });
  };
  React.useEffect(() => {
    const reveal = (section: string) => {
      if (!sections.has(section)) return;
      pendingSection = null;
      const place = inspectorPlace(section);
      setPreferred(place.tab);
      rememberedTabs.set(memoryOf(kind), place.tab);
      if (place.page) { rememberedPages.set(place.tab, place.page); turned(); }
      requestAnimationFrame(() => {
        [...(scroll.current?.querySelectorAll<HTMLElement>('[data-section]') ?? [])]
          .find((element) => element.dataset.section === section)?.scrollIntoView({ block: 'nearest' });
      });
    };
    sectionRequests.add(reveal);
    if (pendingSection) reveal(pendingSection);
    return () => { sectionRequests.delete(reveal); };
  }, [sections, kind]);
  const context = React.useMemo(() => ({ active, ...(page ? { page } : {}), above, register, remove }), [active, page, above, register, remove]);

  return (
    <InspectorWorkspaceContext.Provider value={context}>
      <div className={`${styles.skin} ${styles.workspace}`} data-inspector-workspace role={label ? 'region' : undefined} aria-label={label}>
        {tabs.length > 1 ? (
          <div className={`${styles.tabs} ${tabs.length < 5 ? styles.few : ''}`} role="tablist" aria-label={t('plugin.cut.inspector.workspace.categories')}
            onKeyDown={(event) => alongTabs(event, tabs.length, tabs.indexOf(active), (index) => choose(tabs[index]!))}>
            {tabs.map((tab) => (
              <button key={tab} type="button" role="tab" id={`${id}-${tab}`} aria-controls={`${id}-content`}
                aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
                className={active === tab ? styles.selectedTab : ''} onClick={() => choose(tab)}
                {...(added.some((a) => a.key === tab) ? { 'data-plugin-tab': tab } : {})}>
                {labelOf(tab)}
              </button>
            ))}
          </div>
        ) : null}
        {locked ? <div role="status" data-inspector-locked className={styles.locked}><Lock size={12} aria-hidden />{t('plugin.cut.inspector.trackLocked')}</div> : null}
        {pages.length > 1 ? (
          <div className={styles.pages}>
            <div className={fields.seg} role="tablist" aria-label={labelOf(active)} data-inspector-pages={active}
              onKeyDown={(event) => alongTabs(event, pages.length, pages.indexOf(page!), (index) => turnTo(pages[index]!))}>
              <i aria-hidden className={fields.thumb} style={{ left: `calc(2px + ${pages.indexOf(page!)} * (100% - 4px) / ${pages.length})`, width: `calc((100% - 4px) / ${pages.length})` }} />
              {pages.map((one) => (
                <button key={one} type="button" role="tab" id={`${id}-${active}-${one}`} aria-controls={`${id}-content`} aria-selected={one === page} tabIndex={one === page ? 0 : -1}
                  onClick={() => turnTo(one)}>{t(`plugin.cut.inspector.workspace.pages.${one}`)}</button>
              ))}
            </div>
          </div>
        ) : null}
        <div ref={setAbove} className="contents" />
        <div className={styles.scroll} ref={scroll} id={`${id}-content`}
          role={tabs.length > 1 ? 'tabpanel' : undefined}
          aria-labelledby={tabs.length > 1 ? `${id}-${active}` : undefined}>
          {children}
          {added.map((a) => <div key={a.key} hidden={active !== a.key} data-plugin-section={a.key}>{a.content}</div>)}
        </div>
      </div>
    </InspectorWorkspaceContext.Provider>
  );
}
