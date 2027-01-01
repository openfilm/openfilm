/**
 * Tabs in a desktop project window select the same workbench as the shell's keyboard shortcuts and native menu. A tab
 * goes into a window of its own (lib/workbench-windows), from its menu or dragged out of the window: it has no tab
 * here meanwhile, and is back where it was when that window closes.
 */
import * as React from 'react';
import { Plus, SquareArrowOutUpRight, X } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { menuStep } from '@/lib/menu-position';
import { workbenchTabsKey } from '@/lib/workbench-start';
import { canOwnWindow, useAway } from '@/lib/workbench-windows';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { workbenchNow, type Plugin } from '@/lib/plugins';
import { usePluginWords } from './PluginWords';
import { pluginIcon } from './WorkbenchMark';
import tabStyles from './ProjectTabs.module.css';
import styles from './DesktopWorkbenchTabs.module.css';

/** Store only the open editors and their order. The shell already remembers the active editor separately. */
function readTabs(key: string): string[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const names: unknown = JSON.parse(raw);
    return Array.isArray(names) ? [...new Set(names.filter((n): n is string => typeof n === 'string' && n.length > 0).map(workbenchNow))] : null;
  } catch { return null; }
}

function withTab(names: string[], name: string): string[] {
  return names.includes(name) ? names : [...names, name];
}

/** `names` with `name` moved to `index` (counted in the list without it). */
function moved(names: string[], name: string, index: number): string[] {
  const rest = names.filter(item => item !== name);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, name);
  return rest;
}

/**
 * The editors' tabs, of the conversation shown beside them (none: the project's). The editor shown always has one,
 * except while the new tab is in front: every tab can be closed, leaving the new tab alone, and the editor picked there
 * gets its tab back. A conversation with none kept yet starts with the editor it shows alone; the project's, with the
 * one a project opens on (`start`: its manifest says so, the edit).
 */
function useOpenTabs(projectId: string, conversation: string | null, now: string | null, picking: boolean, start: string | null) {
  const key = workbenchTabsKey(projectId, conversation);
  const first = conversation || !start ? [] : [start];
  const [names, setNames] = React.useState(() => readTabs(key) ?? first);
  const latest = React.useRef(names);
  const memoryOnly = React.useRef(false);
  const change = React.useCallback((update: (before: string[]) => string[]) => {
    const before = (!memoryOnly.current && readTabs(key)) || latest.current;
    const after = update(before);
    latest.current = after;
    setNames(after);
    if (after !== before && !memoryOnly.current) {
      try { localStorage.setItem(key, JSON.stringify(after)); } catch { memoryOnly.current = true; }
    }
  }, [key]);
  React.useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (memoryOnly.current || (event.key !== key && event.key !== null)) return;
      latest.current = readTabs(key) ?? (conversation || !start ? [] : [start]);
      setNames(latest.current);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key, conversation, start]);
  React.useLayoutEffect(() => {
    if (now && !picking) change(before => withTab(before, now));
  }, [change, now, picking]);
  return { names: now && !picking ? withTab(names, now) : names, change };
}

export function DesktopWorkbenchTabs({ projectId, pageProjectId = projectId, conversation = null, now, initialWorkbench, plugins, onPick, newTab, onOpenNewTab, onCloseNewTab, onChatAlone, disabled = false }: {
  projectId: string;
  /** the project the page shows (one of `projectId`'s timelines, or it): what a window of its own opens on */
  pageProjectId?: string;
  /** the conversation shown beside them (the app's chat): its own tabs */
  conversation?: string | null;
  now: string | null;
  initialWorkbench: string | null;
  plugins: readonly Plugin[];
  onPick: (name: string, options?: { keepNewTab?: boolean }) => void;
  newTab: 'active' | 'inactive' | null;
  onOpenNewTab: () => void;
  onCloseNewTab: () => void;
  /** every workbench gone into windows of their own: the chat alone (true); one back while none is shown: the editor again (false) */
  onChatAlone?: (alone: boolean) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const words = usePluginWords();
  const { names, change } = useOpenTabs(projectId, conversation, now, newTab === 'active', initialWorkbench);
  // Keep temporarily disabled or still-loading plugin names in storage. Only available editors get a tab, and none
  // of those in windows of their own.
  const available = new Map(plugins.map(plugin => [plugin.workbench, plugin]));
  const away = useAway(projectId);
  const tabs = names.flatMap(name => {
    const plugin = available.get(name);
    return plugin && !away.has(name) ? [{ name, title: words(plugin).title, Icon: pluginIcon(plugin) }] : [];
  });
  /* the one shown gone into a window of its own: the tab beside it comes forward; none left, the new tab, and the chat
     alone in the window. One back from its window while none is shown here: shown again */
  const awayKey = [...away].sort().join('\n');
  const wasAway = React.useRef(away);
  React.useLayoutEffect(() => {
    const before = wasAway.current;
    wasAway.current = away;
    const back = [...before].find(name => !away.has(name) && available.has(name));
    if (back && newTab === 'active') { onPick(back); onChatAlone?.(false); return; }
    if (!now || !away.has(now) || newTab === 'active') return;
    const here = (name: string) => !away.has(name) && available.has(name);
    const at = names.indexOf(now);
    const next = names.slice(at + 1).find(here) ?? names.slice(0, Math.max(0, at)).reverse().find(here);
    if (next) { onPick(next); return; }
    onOpenNewTab();
    onChatAlone?.(true);
  }, [now, awayKey, newTab]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a tab into a window of its own: from its menu, or dragged out of the window and dropped there (`at`, in the screen's px) */
  const toWindow = (name: string, at?: { x: number; y: number }) => {
    if (disabled || !canOwnWindow()) return;
    studioHost?.windows?.open({ projectId, page: pageProjectId, workbench: name, at: at ?? null });
  };
  const [menu, setMenu] = React.useState<{ name: string; x: number; y: number; inline?: boolean } | null>(null);
  /* the pointer left the page while a tab is dragged (where it is dropped is read from the drop itself, when it says) */
  const leftPage = React.useRef(false);
  const newTabTitle = t('canvas.newWorkbenchTab');
  const list = React.useRef<HTMLDivElement>(null);
  const newTabButton = React.useRef<HTMLButtonElement>(null);
  const newTabActive = newTab === 'active';
  const wasNewTabActive = React.useRef(false);
  React.useLayoutEffect(() => {
    const selected = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    selected?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (wasNewTabActive.current && !newTabActive && document.activeElement === document.body) selected?.focus();
    wasNewTabActive.current = newTabActive;
  }, [now, tabs.length, newTabActive]);
  const focus = (name: string) => list.current?.querySelector<HTMLButtonElement>(`[data-workbench-tab="${CSS.escape(name)}"]`)?.focus();
  const removeTabs = (removed: Set<string>) => {
    change(before => before.filter(name => !removed.has(name)));
    for (const name of removed) studioHost?.workbenchClosed?.(name);
  };
  const close = (index: number) => {
    if (disabled) return;
    const name = tabs[index].name;
    const adjacent = tabs[index + 1] ?? tabs[index - 1];
    removeTabs(new Set([name]));
    /* the last one closed: the new tab is all that is left, in front (its search takes the keys) */
    if (!adjacent) { onOpenNewTab(); return; }
    if (now === name) onPick(adjacent.name, { keepNewTab: newTabActive });
    if (newTabActive) newTabButton.current?.focus();
    else focus(now === name || !now ? adjacent.name : now);
  };
  /* a tab dragged along the strip to another place: where it would land, before the tab at `index` */
  const [dragging, setDragging] = React.useState<{ name: string; index: number | null } | null>(null);
  const DRAG_TYPE = 'application/x-openfilm-workbench-tab';
  const dropAt = (event: React.DragEvent<HTMLElement>, index: number) => {
    if (!dragging || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const box = event.currentTarget.getBoundingClientRect();
    const at = index + Number(event.clientX > box.left + box.width / 2);
    if (dragging.index !== at) setDragging({ ...dragging, index: at });
  };
  /* a tab dropped nowhere that takes it, out of the window: into a window of its own there */
  const dragEnd = (event: React.DragEvent, name: string) => {
    setDragging(null);
    if (event.dataTransfer.dropEffect !== 'none' || !studioHost?.windows) return;
    const { screenX: x, screenY: y } = event;
    const known = x !== 0 || y !== 0;
    const out = known ? x < window.screenX || x >= window.screenX + window.outerWidth || y < window.screenY || y >= window.screenY + window.outerHeight : leftPage.current;
    if (out) toWindow(name, known ? { x, y } : undefined);
  };
  React.useEffect(() => {
    if (!dragging) return undefined;
    leftPage.current = false;
    const over = () => { leftPage.current = false; };
    const leave = (event: DragEvent) => { if (!event.relatedTarget) leftPage.current = true; };
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    return () => { window.removeEventListener('dragover', over, true); window.removeEventListener('dragleave', leave, true); };
  }, [dragging?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const drop = (event: React.DragEvent) => {
    if (!dragging || dragging.index === null) return;
    event.preventDefault();
    const from = tabs.findIndex(tab => tab.name === dragging.name);
    const to = dragging.index > from ? dragging.index - 1 : dragging.index;
    setDragging(null);
    if (from < 0 || to === from) return;
    /* the place among the open tabs, kept among the names stored (some of them have no tab now) */
    const target = tabs.filter(tab => tab.name !== dragging.name)[to]?.name;
    change(before => moved(before, dragging.name, target ? before.filter(item => item !== dragging.name).indexOf(target) : before.length));
  };
  const tabKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    const count = tabs.length + Number(newTab !== null);
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Delete') {
      event.preventDefault();
      if (index < tabs.length) close(index);
      else if (tabs.length) onCloseNewTab();
      return;
    }
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = menuStep(index, -1, count); break;
      case 'ArrowRight': next = menuStep(index, 1, count); break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    const tab = tabs[next];
    if (tab) {
      onPick(tab.name);
      focus(tab.name);
    } else {
      onOpenNewTab();
      newTabButton.current?.focus();
    }
  };
  const menuTab = menu ? tabs.findIndex(tab => tab.name === menu.name) : -1;
  const right = menuTab >= 0 ? tabs.slice(menuTab + 1) : [];
  const left = menuTab >= 0 ? tabs.slice(0, menuTab) : [];
  const closeGroup = (targets: typeof tabs, includingNew: boolean) => {
    if (disabled || !menu || menuTab < 0) return;
    const removed = new Set(targets.map((tab) => tab.name));
    removeTabs(removed);
    if ((now && removed.has(now)) || (includingNew && newTabActive)) onPick(menu.name, { keepNewTab: !includingNew && newTabActive });
    if (includingNew && newTab) onCloseNewTab();
    if (!includingNew && newTabActive) newTabButton.current?.focus();
    else focus(now && !removed.has(now) && !newTabActive ? now : menu.name);
  };
  const menuEntries: ContextMenuEntry[] = menu && menuTab >= 0 ? [
    ...(canOwnWindow() ? [{
      id: 'window', icon: <SquareArrowOutUpRight size={14} aria-hidden />, label: t('canvas.openInWindow'),
      onSelect: () => toWindow(menu.name),
    }, { id: 'window-sep', separator: true as const }] : []),
    { id: 'close', icon: <X size={14} aria-hidden />, label: t('desktopNavigation.closeTab'), onSelect: () => close(menuTab) },
    { id: 'close-left', label: t('workbenchTabs.closeLeft'), disabled: !left.length, onSelect: () => closeGroup(left, false) },
    { id: 'close-right', label: t('workbenchTabs.closeRight'), disabled: !right.length && !newTab, onSelect: () => closeGroup(right, true) },
    { id: 'close-others', label: t('workbenchTabs.closeOthers'), disabled: !left.length && !right.length && !newTab, onSelect: () => closeGroup([...left, ...right], true) },
  ] : [];
  /* Ask before mounting the DOM menu. Even one frame of overlap makes the Browser hide its page.
     Look up the action again on selection in case the tabs changed while the menu was open. */
  const tabMenu = studioHost?.windows?.tabMenu;
  const currentEntries = React.useEffectEvent(() => menuEntries);
  React.useEffect(() => {
    if (!menu || menu.inline || !tabMenu) return;
    const items = currentEntries().map(entry => 'separator' in entry ? null : { id: entry.id, label: entry.label, disabled: entry.disabled });
    let cancelled = false;
    void tabMenu({ x: menu.x, y: menu.y, items }).catch(() => false as const).then(id => {
      if (cancelled) return;
      if (id === false) { setMenu({ ...menu, inline: true }); return; }
      setMenu(null);
      const chosen = currentEntries().find(entry => entry.id === id);
      if (chosen && !('separator' in chosen) && !chosen.disabled) chosen.onSelect?.();
    });
    return () => { cancelled = true; };
  }, [menu, tabMenu]);
  if (!now || (!tabs.length && !newTab)) return null;
  /* where the dragged tab would land, unless that is where it is */
  const from = dragging ? tabs.findIndex(tab => tab.name === dragging.name) : -1;
  const marker = dragging?.index != null && dragging.index !== from && dragging.index !== from + 1 ? dragging.index : null;
  return <div className={styles.strip} data-workbench-tabs>
    <div ref={list} className={tabStyles.list} role="tablist" aria-label={t('canvas.workspaceLabel')}>
      {tabs.map(({ name, title, Icon }, index) => {
        const selected = name === now && !newTabActive;
        const closeLabel = t('projectTabs.closeNamed').replace('{name}', title);
        return <div className={`${tabStyles.tab} ${selected ? tabStyles.active : ''}`} data-active={selected || undefined} key={name}
          data-drop={marker === index ? 'before' : marker === index + 1 && index === tabs.length - 1 ? 'after' : undefined}
          data-dragging={dragging?.name === name || undefined} draggable={!disabled}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData(DRAG_TYPE, name);
            setDragging({ name, index: null });
          }}
          onDragOver={event => dropAt(event, index)} onDrop={drop} onDragEnd={event => dragEnd(event, name)}
          onContextMenu={event => {
            event.preventDefault();
            event.stopPropagation();
            if (!disabled) setMenu({ name, x: event.clientX, y: event.currentTarget.getBoundingClientRect().bottom + 4 });
          }}>
          <button type="button" className={tabStyles.select} role="tab" aria-selected={selected} data-workbench-tab={name}
            tabIndex={selected ? 0 : -1} disabled={disabled} title={title}
            onClick={() => { if (!selected) onPick(name); }} onKeyDown={event => tabKey(event, index)}>
            <Icon size={13} aria-hidden /><span className={tabStyles.name}>{title}</span>
          </button>
          <button type="button" className={tabStyles.close} disabled={disabled} tabIndex={-1} draggable={false}
            data-close-workbench={name} aria-label={closeLabel} title={closeLabel} onClick={() => close(index)}><X size={12} aria-hidden /></button>
        </div>;
      })}
      {newTab && <div className={`${tabStyles.tab} ${newTabActive ? tabStyles.active : ''}`}
        onDragOver={event => { if (dragging && tabs.length) { event.preventDefault(); if (dragging.index !== tabs.length) setDragging({ ...dragging, index: tabs.length }); } }} onDrop={drop}>
        <button ref={newTabButton} type="button" className={tabStyles.select} role="tab" aria-selected={newTabActive}
          data-new-workbench-tab tabIndex={newTabActive ? 0 : -1} disabled={disabled}
          onClick={onOpenNewTab} onKeyDown={event => tabKey(event, tabs.length)}>
          <Plus size={13} aria-hidden /><span className={tabStyles.name}>{newTabTitle}</span>
        </button>
        <button type="button" className={tabStyles.close} disabled={disabled || !tabs.length} tabIndex={-1} data-close-new-workbench
          aria-label={t('projectTabs.closeNamed').replace('{name}', newTabTitle)} onClick={onCloseNewTab}><X size={12} aria-hidden /></button>
      </div>}
    </div>
    <button type="button" className={tabStyles.add} data-add-workbench disabled={disabled}
      aria-label={newTabTitle} title={newTabTitle} onClick={onOpenNewTab}><Plus size={16} aria-hidden /></button>
    {menu && (!tabMenu || menu.inline) && menuEntries.length ? <ContextMenu x={menu.x} y={menu.y} items={menuEntries} onClose={() => setMenu(null)} /> : null}
  </div>;
}
