import { useSyncExternalStore } from 'react';
import { Aperture, BriefcaseBusiness, createLucideIcon, Layers, Orbit, PencilRuler, Shapes, SlidersHorizontal, SquareSlash, WandSparkles } from 'lucide-react';
import { kept } from '../lib/sidebar-state.ts';

/** The ruler and pencil angle apart so they remain separate at 16 px. */
const ToolKit = createLucideIcon('ToolKit', [
  ['path', { key: 'ruler', d: 'M5.4 11.5 4.1 4.8a.9.9 0 0 1 .72-1.06l4.27-.8a.9.9 0 0 1 1.05.71l1.5 7.85M4.65 7l1.6-.32' }],
  ['path', { key: 'pencil', d: 'M14.4 11.5l2.4-6.7 2.7-2.1.6 3.35-2 5.45' }],
  ['path', { key: 'tray', d: 'M2.5 11.5h19l-1 7.05A2.5 2.5 0 0 1 18 20.7H6a2.5 2.5 0 0 1-2.5-2.15zM10 15.5h4' }],
]);

const icons = {
  classic: SquareSlash, kit: ToolKit, ruler: PencilRuler, aperture: Aperture, orbit: Orbit,
  case: BriefcaseBusiness, layers: Layers, shapes: Shapes, sliders: SlidersHorizontal, wand: WandSparkles,
};
export type ToolsStyle = keyof typeof icons;
export const toolsIcons = Object.keys(icons) as ToolsStyle[];
export const toolsStyle = kept<ToolsStyle>('openfilm.sidebar.tools-icon', raw => toolsIcons.find(id => id === raw) ?? 'classic', id => id);

export function useToolsStyle() {
  return useSyncExternalStore(toolsStyle.subscribe, toolsStyle.get, toolsStyle.get);
}

export function ToolsGlyph({ id }: { id: ToolsStyle }) {
  const Icon = icons[id];
  // The original SquareSlash uses Lucide's standard stroke in both composers.
  return <Icon size={16} strokeWidth={id === 'classic' ? 2 : 1.7} aria-hidden />;
}

/** The same preference drives the sidebar and both composers. */
export function ToolsIcon() {
  return <ToolsGlyph id={useToolsStyle()} />;
}
