/**
 * A workbench's app icon (components/AppIcon): the picture its folder brings (OpenFilm's own and anyone's alike), else
 * the default for a workbench.
 */
import { AudioLines, Box, Clapperboard, Film, FolderOpen, Globe, Layers, Palette, Projector, Scissors, Speech, Spline, Upload, Workflow, X, type LucideIcon } from 'lucide-react';
import { isConnector, type Plugin } from '@/lib/plugins';
import { AppIcon } from './AppIcon';
import { TOOL_ICONS } from './tool-kind-icons';

/** The marks a plugin's `icon` names (openfilm.json), drawn where a line of text needs one (a top bar's tool). */
const PLUGIN_ICONS: Record<string, LucideIcon> = {
  film: Film, folder: FolderOpen, scissors: Scissors, workflow: Workflow, clapperboard: Clapperboard, audio: AudioLines, palette: Palette, layers: Layers,
  projector: Projector, spline: Spline, box: Box, globe: Globe, speech: Speech, export: Upload, close: X,
};

type IconSource = Pick<Plugin, 'icon' | 'appIcon' | 'mcpServers' | 'commandLine'>;
const kindOf = (plugin: IconSource) => isConnector(plugin) ? 'connector' : 'plugin';
export const pluginIcon = (plugin: IconSource, name = plugin.icon) => PLUGIN_ICONS[name ?? ''] ?? TOOL_ICONS[kindOf(plugin)];

export function WorkbenchMark({ plugin, size = 36, className = '' }: { plugin: IconSource; size?: number; className?: string }) {
  return <AppIcon src={plugin.appIcon} kind={kindOf(plugin)} mark={pluginIcon(plugin)} size={size} className={className} />;
}
