/**
 * Which workbench the panes' place shows, on the top bar: one button saying which (its name, on a fill of its own so
 * it reads apart from the bar's icons), and a short menu of the workbenches of the plugins on (lib/plugins), in the
 * person's order, under its title and a "?" for how the workbench shown is used (components/WorkbenchGuide, which also
 * says the keys): each its mark (components/WorkbenchMark), its name and its key (⌥1, ⌥2…; Alt elsewhere). The keys
 * are the shell's (shell/workbenches). The top bar (shell/top-bar)
 * shows it when there are more than the edit and the canvas to pick from (those two alone are one button that goes
 * from one to the other).
 */
import * as React from 'react';
import { Check, CircleHelp } from 'lucide-react';
import { useT } from '@/i18n';
import type { Plugin } from '@/lib/plugins';
import { MAC } from '@/lib/keymap-store';
import { usePluginWords } from './library/PluginsPane';
import { Popover } from './Popover';
import { Tooltip } from './Tooltip';
import { WorkbenchMark } from './WorkbenchMark';

/** The key that shows the `n`th workbench (from 1), as this computer's keyboard writes it. */
export const workbenchKey = (n: number): string => `${MAC ? '⌥' : 'Alt+'}${n}`;

export function ModeSwitcher({ now, plugins, onPick, onGuide, disabled = false }: {
  /** the workbench shown */
  now: string;
  /** the plugins whose workbench can be shown, in their order */
  plugins: readonly Plugin[];
  onPick: (workbench: string) => void;
  /** what the workbench shown is for and how it is used (components/WorkbenchGuide) */
  onGuide?: () => void;
  disabled?: boolean;
}) {
  const t = useT();
  const words = usePluginWords();
  const [open, setOpen] = React.useState(false);
  const shown = plugins.find((p) => p.workbench === now) ?? plugins[0];
  if (!shown || plugins.length < 2) return null;
  return (
    <Popover open={open} onOpenChange={setOpen} align="end"
      trigger={(
        <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={t('canvas.workspaceLabel')} data-work-mode={now} disabled={disabled}
          onClick={() => setOpen(!open)}
          className="flex h-[26px] shrink-0 items-center rounded-md bg-[var(--bg-hover)] px-2.5 text-[12.5px] font-medium text-[var(--text)] outline-none transition hover:bg-[var(--bg-pressed)] focus-visible:shadow-[inset_0_0_0_1px_var(--accent)]">
          {words(shown).title}
        </button>
      )}>
      {/* the popup menu (globals.css .of-menu) */}
      <div role="menu" aria-label={t('canvas.workspaceLabel')} className="of-menu flex w-[184px] flex-col">
        {/* its title, and beside it how the workbench shown is used (with the keys that go from one to another) */}
        <div className="of-menu-header justify-between pr-0.5">
          <span>{t('canvas.workspaceLabel')}</span>
          {onGuide ? (
            <Tooltip label={t('guide.open').replace('{name}', words(shown).title)} side="bottom">
              <button type="button" role="menuitem" data-mode-guide aria-label={t('guide.open').replace('{name}', words(shown).title)}
                onClick={() => { setOpen(false); onGuide(); }}
                className="grid h-6 w-6 place-items-center rounded-[var(--menu-row-radius)] text-[var(--menu-muted)] outline-none transition hover:bg-[var(--menu-hover)] hover:text-[var(--menu-text)] focus-visible:shadow-[inset_0_0_0_1px_var(--accent)]">
                <CircleHelp size={14} />
              </button>
            </Tooltip>
          ) : null}
        </div>
        {plugins.map((p, i) => {
          const on = p === shown;
          return (
            <button key={p.id} type="button" role="menuitemradio" aria-checked={on} data-mode-option={p.workbench}
              onClick={() => { setOpen(false); if (!on && p.workbench) onPick(p.workbench); }} className="of-menu-item">
              {/* its mark, 20 px: the icon's box */}
              <WorkbenchMark plugin={p} size={20} />
              <span className="min-w-0 flex-1 truncate">{words(p).title}</span>
              {i < 9 ? <kbd className="of-menu-hint [font-family:inherit] tabular-nums">{workbenchKey(i + 1)}</kbd> : null}
              {/* the tick on the one shown; its room kept on the others, so the keys line up */}
              <Check aria-hidden className={on ? undefined : 'invisible'} />
            </button>
          );
        })}
      </div>
    </Popover>
  );
}
