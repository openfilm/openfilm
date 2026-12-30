import * as React from 'react';
import { useLanguage, type Language } from '@/i18n';
import { ContextMenu } from './ContextMenu';
import { ToolsGlyph, toolsIcons, toolsStyle, useToolsStyle, type ToolsStyle } from './ToolsIcon';

const labels: Record<Language, Record<ToolsStyle | 'hint', string>> = {
  'zh-CN': { hint: '右键更换工具图标', classic: '默认', kit: '工具盒', ruler: '铅笔与尺子', aperture: '光圈', orbit: '轨道', case: '手提箱', layers: '图层', shapes: '几何组合', sliders: '调节杆', wand: '魔法棒' },
  en: { hint: 'Right-click to change the Tools icon', classic: 'Default', kit: 'Tool kit', ruler: 'Pencil and ruler', aperture: 'Aperture', orbit: 'Orbit', case: 'Briefcase', layers: 'Layers', shapes: 'Shapes', sliders: 'Sliders', wand: 'Magic wand' },
  ja: { hint: '右クリックでツールのアイコンを変更', classic: 'デフォルト', kit: '道具箱', ruler: '鉛筆と定規', aperture: '絞り', orbit: '軌道', case: 'ブリーフケース', layers: 'レイヤー', shapes: '図形', sliders: 'スライダー', wand: '魔法の杖' },
  ko: { hint: '우클릭하여 도구 아이콘 변경', classic: '기본값', kit: '도구 상자', ruler: '연필과 자', aperture: '조리개', orbit: '궤도', case: '서류 가방', layers: '레이어', shapes: '도형', sliders: '슬라이더', wand: '마법 지팡이' },
  es: { hint: 'Clic derecho para cambiar el icono de Herramientas', classic: 'Predeterminado', kit: 'Caja de herramientas', ruler: 'Lápiz y regla', aperture: 'Diafragma', orbit: 'Órbita', case: 'Maletín', layers: 'Capas', shapes: 'Formas', sliders: 'Controles', wand: 'Varita mágica' },
};

/** Use the sidebar's usual press to navigate. Secondary click only changes the icon. */
export function ToolsButton({ children, ...props }: React.ComponentPropsWithoutRef<'button'>) {
  const words = labels[useLanguage()];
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
