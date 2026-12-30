import { AudioLines, Blocks, BookOpenText, Plug, type LucideIcon } from 'lucide-react';
import type { ToolKind } from '../lib/library-kinds.ts';

/** Shared by Studio and desktop chat. A service's own logo can still identify a specific account. */
export const TOOL_ICONS = {
  skill: BookOpenText,
  connector: Plug,
  plugin: Blocks,
  voice: AudioLines,
} satisfies Record<ToolKind, LucideIcon>;
