/**
 * The new tab: every editor's tab can be closed, and this is what is left. A search over the editors at its top, and
 * the editors under it as cards to open; one not here is looked for in the Community.
 */
import * as React from 'react';
import { Blocks, ChevronDown, ChevronRight, Clapperboard, Globe, MoreHorizontal, Search } from 'lucide-react';
import { useT } from '@/i18n';
import { HOST_PANEL_WIDTH, studioHost, workspaceOrigin } from '@/lib/host';
import { setWorkbenchOrder, setWorkbenchStart, useWorkbenchOrder, useWorkbenchStart, type Plugin } from '@/lib/plugins';
import type { DockRect } from '@/lib/workspace-dock';
import type { useProjectFrame } from '@/shell/ProjectFrame';
import { DOCK_GAP } from './PaneDivider';
import { openPlugins } from '@/lib/plugins-window';
import { PLUGIN_ICONS } from './WorkbenchMark';
import { usePluginWords } from './library/PluginsPane';
import { Popover } from './Popover';
import { ReorderList } from './settings/ReorderList';

/** Custom layouts can put the chat anywhere. Keep the picker in the largest area alongside it. */
function besideChat(root: DockRect, chat: DockRect): DockRect {
  const right = chat.left + chat.width + DOCK_GAP;
  const below = chat.top + chat.height + DOCK_GAP;
  const openings = [
    { ...root, width: chat.left - root.left - DOCK_GAP },
    { ...root, left: right, width: root.left + root.width - right },
    { ...root, height: chat.top - root.top - DOCK_GAP },
    { ...root, top: below, height: root.top + root.height - below },
  ];
  return openings.filter(box => box.width > 0 && box.height > 0)
    .sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? root;
}

export function NewWorkbenchPage({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const t = useT();
  const words = usePluginWords();
  const search = React.useRef<HTMLInputElement>(null);
  const titleId = React.useId();
  const [query, setQuery] = React.useState('');
  React.useLayoutEffect(() => { search.current?.focus({ preventScroll: true }); }, []);
  const { chat, freeGeometry, workspacePrefs, workspaceLeft } = frame;
  const customChat = freeGeometry?.panels.chat;
  const bounds = freeGeometry && customChat && chat?.open
    ? besideChat(freeGeometry.root, customChat)
    : {
      top: workspaceOrigin().top, bottom: 0,
      left: !freeGeometry && chat?.open && workspacePrefs.chatSide === 'left'
        ? `calc(${workspaceLeft}px + ${HOST_PANEL_WIDTH})` : workspaceLeft,
      right: !freeGeometry && chat?.open && workspacePrefs.chatSide === 'right' ? HOST_PANEL_WIDTH : 0,
    };
  const needle = query.trim().toLocaleLowerCase();
  const browser = frame.workModes.includes('browser') ? studioHost?.browser : undefined;
  const address = browser?.address(query);
  const searchLabel = t(browser ? 'canvas.newTabSearchUrl' : 'canvas.newTabSearch');
  const editors = frame.benchPlugins.filter(plugin => !needle || words(plugin).title.toLocaleLowerCase().includes(needle)
    || plugin.workbench!.toLocaleLowerCase().includes(needle));
  /* the Community's editors (its plugins, at the editors); with words typed, the Community searched for them */
  const editorsInCommunity = () => openPlugins({ line: 'plugins', sub: 'editors' });
  const community = () => (needle ? openPlugins({ line: 'plugins', query: query.trim() }) : editorsInCommunity());
  const visit = () => {
    if (!browser || !address) return;
    frame.pickNewWorkbench('browser');
    void browser.open(address).then((id) => {
      if (id === null) frame.toast.showError(t('canvas.newTabUrlFailed'));
    }, () => frame.toast.showError(t('canvas.newTabUrlFailed')));
  };

  return <div className="fixed inset-0 z-[34] bg-[var(--bg-panel)]" style={{ left: workspaceLeft }}>
    <section data-new-workbench-page data-studio-host-panel className="fixed overflow-auto"
      style={bounds} role="tabpanel" aria-labelledby={titleId} onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        if (query) { setQuery(''); return; }
        frame.closeNewWorkbenchTab();
      }}>
      <div className="flex min-h-full flex-col items-center px-6 pb-12 pt-[max(48px,16vh)]">
        <div className="w-full max-w-[640px]">
          <label className="flex h-[54px] items-center gap-3 rounded-full bg-[color-mix(in_srgb,var(--text)_11%,transparent)] px-[18px] text-[var(--text-muted)] focus-within:shadow-[inset_0_0_0_1px_var(--border-strong)]">
            <Search size={20} strokeWidth={1.6} className="shrink-0" aria-hidden />
            <input ref={search} type="search" value={query} data-new-workbench-search placeholder={searchLabel} aria-label={searchLabel}
              className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--text-muted)] [&::-webkit-search-cancel-button]:hidden"
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (address) visit();
                else if (editors[0]) frame.pickNewWorkbench(editors[0].workbench!);
                else if (needle) community();
              }} />
          </label>
          <div className="mb-3 mt-12 flex h-7 items-center justify-between">
            <h2 id={titleId} className="text-[15px] font-normal text-[var(--text-muted)]">{t('canvas.newTabOpen')}</h2>
            <EditorPreferences plugins={frame.benchPlugins} onCommunity={editorsInCommunity} onError={frame.toast.showError} />
          </div>
          {address ? (
            <button type="button" data-new-workbench-url onClick={visit}
              className="flex w-full items-center gap-3 rounded-xl bg-[var(--bg-field)] px-4 py-3 text-left hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
              <Globe size={19} className="shrink-0" aria-hidden />
              <span className="min-w-0">
                <span className="block text-[14px] text-[var(--text)]">{t('canvas.newTabVisit')}</span>
                <span className="block truncate text-[12px] text-[var(--text-muted)]" title={address}>{address}</span>
              </span>
            </button>
          ) : editors.length ? <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,140px),1fr))]">
            {editors.map(plugin => {
              const Icon = PLUGIN_ICONS[plugin.icon ?? ''] ?? Clapperboard;
              return <button key={plugin.id} type="button" data-mode-option={plugin.workbench}
                className="flex h-24 min-w-0 flex-col items-start justify-between rounded-[18px] bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-[26px] pb-[22px] pt-[24px] text-left text-[15px] text-[var(--text)] transition-colors hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                onClick={() => frame.pickNewWorkbench(plugin.workbench!)}>
                <Icon size={19} strokeWidth={1.5} aria-hidden />
                <span className="w-full truncate">{words(plugin).title}</span>
              </button>;
            })}
          </div> : <div className="flex flex-col items-start gap-2 text-[13px] text-[var(--text-muted)]">
            {needle && <p role="status">{t('canvas.newTabNoMatch')}</p>}
            <button type="button" className="rounded-md px-0 text-[var(--text)] underline-offset-2 hover:underline" onClick={community}>
              {needle ? t('canvas.newTabCommunity').replace('{query}', query.trim()) : t('canvas.newTabMore')}
            </button>
          </div>}
        </div>
      </div>
    </section>
  </div>;
}

function EditorPreferences({ plugins, onCommunity, onError }: {
  plugins: readonly Plugin[];
  onCommunity: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const words = usePluginWords();
  const order = useWorkbenchOrder();
  const preferred = useWorkbenchStart();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [draft, setDraft] = React.useState<Plugin[] | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panelId = React.useId();
  const label = t('canvas.newTabPreferences');
  /* the editor a project opens on (none chosen: chosen for it) */
  const startValue = plugins.some(plugin => plugin.workbench === preferred) ? preferred! : '';
  const startPlugin = plugins.find(plugin => plugin.workbench === startValue);
  const startTitle = startPlugin ? words(startPlugin).title : t('canvas.newTabStartupAutomatic');
  const save = async (update: Promise<boolean>) => {
    setSaving(true);
    if (!(await update)) onError(t('canvas.newTabSaveFailed'));
    setDraft(null);
    setSaving(false);
  };
  const reorder = (items: Plugin[]) => {
    const ids = items.map(plugin => plugin.id);
    const shown = new Set(ids);
    const slots = [...new Set([...order, ...plugins.map(plugin => plugin.id)])];
    let next = 0;
    void save(setWorkbenchOrder(slots.map(id => shown.has(id) ? ids[next++]! : id)));
  };

  return (
    <Popover open={open} onOpenChange={setOpen} align="end" placement="auto" clampToViewport
      onEscapeKeyDown={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }}
      trigger={<button ref={trigger} type="button" data-new-workbench-more aria-label={label} title={label}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined}
        className="-mr-1.5 grid h-7 w-7 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <MoreHorizontal size={18} aria-hidden />
      </button>}>
      {/* opened, the card has the focus (none of its lines lit until the keyboard moves to one) */}
      <div id={panelId} role="dialog" aria-label={label} data-editor-preferences="" tabIndex={-1} autoFocus
        className="of-menu max-h-[var(--popover-max-h)] w-[248px] max-w-[calc(100vw-24px)] overflow-y-auto outline-none">
        {/* which editor a project opens on: a line of the menu, what is chosen at its right; the system's own list to
            choose from lies over the whole line */}
        <label className="of-menu-item relative cursor-pointer has-[select:focus-visible]:bg-[var(--menu-hover)]" data-editor-start="">
          <span className="min-w-0 flex-1 truncate">{t('canvas.newTabStartup')}</span>
          <span className="of-menu-hint flex items-center gap-0.5">{startTitle}<ChevronDown size={14} aria-hidden /></span>
          <select value={startValue} aria-label={t('canvas.newTabStartup')}
            disabled={saving} onChange={event => void save(setWorkbenchStart(event.target.value || null))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
            <option value="">{t('canvas.newTabStartupAutomatic')}</option>
            {plugins.map(plugin => <option key={plugin.id} value={plugin.workbench}>{words(plugin).title}</option>)}
          </select>
        </label>
        <div className="of-menu-sep" />
        {/* their order: each a line with its mark, dragged whole (its grip at the right: ↑ ↓ with the keyboard) */}
        <div className="of-menu-header">{t('canvas.newTabOrder')}</div>
        <ReorderList variant="menu" items={draft ?? plugins} onChange={setDraft} onCommit={reorder} label={t('canvas.newTabOrder')}
          dragLabel={plugin => t('canvas.newTabDrag').replace('{name}', words(plugin).title)} disabled={saving}>
          {plugin => {
            const Icon = PLUGIN_ICONS[plugin.icon ?? ''] ?? Clapperboard;
            return <><span className="of-menu-icon"><Icon aria-hidden /></span><span className="min-w-0 flex-1 truncate">{words(plugin).title}</span></>;
          }}
        </ReorderList>
        <div className="of-menu-sep" />
        {/* more of them: the Community's plugins, at its editors */}
        <button type="button" className="of-menu-item" data-new-workbench-more-editors="" onClick={() => { setOpen(false); onCommunity(); }}>
          <span className="of-menu-icon"><Blocks aria-hidden /></span>
          <span className="min-w-0 flex-1 truncate">{t('canvas.newTabMore')}</span>
          <ChevronRight aria-hidden />
        </button>
      </div>
    </Popover>
  );
}
