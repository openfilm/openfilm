import { DESKTOP_TITLEBAR_HEIGHT } from 'openfilm/studio-ui/lib/workspaces.ts';

/**
 * The window's buttons sit above anything a lightbox draws. Follow the right inset
 * Studio sets for this window (applyStudioHost), including on Windows and Linux.
 */
export function previewTop(root: Element = document.documentElement): string {
  return root.hasAttribute('data-host-titlebar-right')
    ? `${DESKTOP_TITLEBAR_HEIGHT + 8}px`
    : 'max(1rem, var(--inset-titlebar-h, 0px))';
}
