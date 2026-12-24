import React from 'react';
import { X } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { isTypingTarget, PANE_BAR, PANE_BTN, PANE_ICON, PANE_TITLE, Tooltip } from 'openfilm/studio/ui';
import workspace from './InspectorWorkspace.module.css';

/** A tab of the pane's bar: what it shows, picked there. */
export type InspectorTab = { id: string; label: string };

/**
 * The inspector's pane for anything that is not a film selection (a media file's properties). With `tabs` its bar
 * names its parts instead of its title, the one shown (`tab`) lit.
 */
export function InspectorPanel({ title, width, onClose, tabs, tab, onTab, flush = false, children }: {
  title: string; width: number; onClose: () => void; children: React.ReactNode;
  tabs?: readonly InspectorTab[]; tab?: string; onTab?: (id: string) => void;
  /** Its sections have their own margins (inspector-fields Section). */
  flush?: boolean;
}) {
  const t = useT();
  return (
    <aside aria-label={title} data-inspector-panel data-film-inspector className={`${workspace.skin} relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text)]`} style={{ width }} onKeyDown={event => {
      /* typing is the field's, Space and Enter a button's, the arrows a slider's; every other key is the editor's (⌘Z
         undoes the change a button or slider just made) */
      const el = event.target as Element;
      if (isTypingTarget(el) || ((event.key === ' ' || event.key === 'Enter') && el.closest('button, input, [role="button"]'))
        || (event.key.startsWith('Arrow') && el.closest('input[type="range"]'))) event.stopPropagation();
    }}>
      {tabs ? (
        /* tabs as the clip's inspector has them (components/InspectorWorkspace, the same bar); nothing else on it (the
           inspector is put away from the top bar's switch, as the clip's) */
        <div className={`${workspace.tabs} ${tabs.length < 5 ? workspace.few : ''}`} role="tablist" aria-label={title}>
          {tabs.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={x.id === tab} data-inspector-tab={x.id} onClick={() => onTab?.(x.id)}
              className={x.id === tab ? workspace.selectedTab : ''}>
              {x.label}
            </button>
          ))}
        </div>
      ) : (
        <div className={PANE_BAR}>
          <span className={`${PANE_TITLE} flex-1 px-1`}>{title}</span>
          <Tooltip label={t('plugin.cut.inspector.hide')} side="bottom">
            <button type="button" aria-label={t('plugin.cut.inspector.hide')} onClick={onClose} className={PANE_BTN}><X size={PANE_ICON} /></button>
          </Tooltip>
        </div>
      )}
      <div className={`${workspace.scroll} ${flush ? '' : 'px-4 pb-5'}`}>{children}</div>
    </aside>
  );
}
