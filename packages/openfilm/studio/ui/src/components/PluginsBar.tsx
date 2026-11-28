/**
 * The plugins on the top bar, at its right, as a browser's extensions are: the buttons of each plugin the person pinned
 * there (`PinnedTools`, studio/hub `topBarTools`), and after them the plugins' menu (`PluginsMenu`): every plugin on
 * with buttons or a page of Settings, each with its buttons, a pin to put them on the bar or take them off, and its
 * Settings. However many plugins there are, the bar holds only what the person pinned (lib/toolbar-pins).
 */
import React from 'react';
import { Pin, PinOff, Puzzle, Settings2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { topBarTools, type TopBarTool } from '@/studio/hub';
import { usePlugins, type Plugin } from '@/lib/plugins';
import { openPlugins } from '@/lib/plugins-window';
import { setPinned, usePinned } from '@/lib/toolbar-pins';
import { Popover } from './Popover';
import { Tooltip } from './Tooltip';
import { PLUGIN_ICONS } from './WorkbenchMark';
import { inLanguage } from './SkillPage';
import { usePluginPages } from './settings/plugin-pages';
import surfaces from './ToolbarSurface.module.css';
import type { SettingsSection } from './settings/SettingsModal';

const BTN = 'flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';

const useTools = () => React.useSyncExternalStore(topBarTools.subscribe, topBarTools.get);

/** A plugin's button, drawn as the bar's own: an icon, or a few words. */
function ToolButton({ owner, tool, onDone }: { owner: string; tool: TopBarTool; onDone?: () => void }) {
  const Icon = tool.icon ? PLUGIN_ICONS[tool.icon] ?? Puzzle : null;
  return (
    <Tooltip label={tool.label} side="bottom">
      <button type="button" aria-label={tool.label} aria-pressed={tool.pressed} disabled={tool.disabled} data-plugin-tool={`${owner}:${tool.id}`}
        onClick={() => { tool.onClick(); onDone?.(); }}
        className={tool.text ? `flex h-[26px] shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50 ${tool.pressed ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`
          : `${BTN} disabled:opacity-50 ${tool.pressed ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
        {Icon ? <Icon size={tool.text ? 14 : 16} /> : null}
        {tool.text ?? (Icon ? null : tool.label)}
      </button>
    </Tooltip>
  );
}

/** The buttons of the plugins pinned on the bar, in the order they were pinned. */
export function PinnedTools() {
  const tools = useTools();
  const pinned = usePinned();
  return pinned.flatMap((owner) => (tools.get(owner) ?? []).map((tool) => <ToolButton key={`${owner}\u0000${tool.id}`} owner={owner} tool={tool} />));
}

/** A plugin by the name its buttons were put under: its id, or the uid of one someone made. */
const pluginOf = (plugins: readonly Plugin[], owner: string) => plugins.find((p) => p.id === owner || p.skill === owner);

/** The plugins' menu: each plugin on with buttons or a page of Settings. `onSettings`: Settings opened on a page. */
export function PluginsMenu({ onSettings }: { onSettings: (section: SettingsSection) => void }) {
  const t = useT();
  const language = useLanguage();
  const tools = useTools();
  const pinned = usePinned();
  const plugins = usePlugins();
  const pages = usePluginPages();
  const [open, setOpen] = React.useState(false);
  /* each plugin once: those with buttons (by the name they were put under), then those with a page only */
  const rows = React.useMemo(() => {
    const out: Array<{ owner: string; plugin: Plugin | undefined; tools: readonly TopBarTool[]; page: string | null }> = [];
    for (const [owner, list] of tools) {
      const plugin = pluginOf(plugins, owner);
      out.push({ owner, plugin, tools: list, page: plugin && pages.some((p) => p.id === plugin.id) ? plugin.id : null });
    }
    for (const p of pages) if (!out.some((row) => row.plugin?.id === p.id)) out.push({ owner: p.id, plugin: p, tools: [], page: p.id });
    return out;
  }, [tools, plugins, pages]);
  if (!rows.length) return null;
  const label = t('pluginsBar.title');
  const nameOf = (row: (typeof rows)[number]) => (row.plugin && inLanguage(row.plugin.title, language)) ?? row.owner;
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" placement="bottom" clampToViewport layer={10060}
      trigger={(
        <Tooltip label={open ? '' : label} side="bottom">
          <button type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-plugins-menu-trigger="" className={`${BTN} ${open ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
            <Puzzle size={16} />
          </button>
        </Tooltip>
      )}>
      <div role="dialog" aria-label={label} data-plugins-menu="" className={`${surfaces.surface} w-[300px] max-w-[calc(100vw-24px)] overflow-y-auto p-1.5`} style={{ maxHeight: 'var(--popover-max-h, 85vh)' }}>
        <p className="px-2.5 pb-1.5 pt-1 text-[12px] font-medium text-[var(--text-faint)]">{label}</p>
        {rows.map((row) => {
          const Icon = (row.plugin?.icon && PLUGIN_ICONS[row.plugin.icon]) || Puzzle;
          const on = pinned.includes(row.owner);
          const name = nameOf(row);
          return (
            <div key={row.owner} data-plugins-menu-row={row.owner} className="rounded-[8px] px-1 py-1 hover:bg-[var(--bg-hover)]">
              <div className="flex min-h-8 items-center gap-2 px-1.5">
                <Icon size={16} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--text)]">{name}</span>
                {row.tools.length ? (
                  <Tooltip label={on ? t('pluginsBar.unpin') : t('pluginsBar.pin')} side="bottom">
                    <button type="button" aria-pressed={on} aria-label={`${on ? t('pluginsBar.unpin') : t('pluginsBar.pin')}: ${name}`} data-plugins-menu-pin={row.owner}
                      onClick={() => setPinned(row.owner, !on)} className={`${BTN} ${on ? 'text-[var(--text)]' : ''}`}>
                      {on ? <PinOff size={14} /> : <Pin size={14} />}
                    </button>
                  </Tooltip>
                ) : null}
                {row.page ? (
                  <Tooltip label={t('pluginsBar.settings')} side="bottom">
                    <button type="button" aria-label={`${t('pluginsBar.settings')}: ${name}`} data-plugins-menu-settings={row.page}
                      onClick={() => { setOpen(false); onSettings(`plugin:${row.page}`); }} className={BTN}>
                      <Settings2 size={14} />
                    </button>
                  </Tooltip>
                ) : null}
              </div>
              {/* its buttons, here too: what is not pinned is a click away */}
              {row.tools.length ? (
                <div className="flex flex-wrap gap-1 pb-0.5 pl-7">
                  {row.tools.map((tool) => <ToolButton key={tool.id} owner={row.owner} tool={tool} onDone={() => setOpen(false)} />)}
                </div>
              ) : null}
            </div>
          );
        })}
        <div className="mt-1 border-t border-[var(--border)] pt-1">
          <button type="button" data-plugins-menu-manage="" onClick={() => { setOpen(false); openPlugins(); }}
            className="flex h-8 w-full items-center gap-2 rounded-[8px] px-2.5 text-left text-[13px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {t('pluginsBar.manage')}
          </button>
        </div>
      </div>
    </Popover>
  );
}
