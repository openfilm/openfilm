import * as React from 'react';
import { useLanguage } from '@/i18n';
import { toolsIconLabels } from '@/i18n/tools-icon';
import { ContextMenu } from './ContextMenu';
import { ToolsGlyph, toolsIcons, toolsStyle, useToolsStyle } from './ToolsIcon';

/** Use the sidebar's usual press to navigate. Secondary click only changes the icon. */
export function ToolsButton({ children, ...props }: React.ComponentPropsWithoutRef<'button'>) {
  const words = toolsIconLabels[useLanguage()];
  const style = useToolsStyle();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button {...props} ref={trigger} title={words.hint} data-library-tools="" data-tools-icon={style}
      onContextMenu={event => {
        event.preventDefault();
        event.stopPropagation();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        setMenu({ x: left, y: bottom + 4 });
      }}>
      <ToolsGlyph id={style} />{children}
    </button>
    {menu && <ContextMenu {...menu} trigger={trigger}
      items={toolsIcons.map(id => ({ id, label: words[id], icon: <ToolsGlyph id={id} />, checked: style === id, onSelect: () => toolsStyle.set(id) }))}
      onClose={escape => { setMenu(null); if (escape) trigger.current?.focus(); }} />}
  </>;
}
