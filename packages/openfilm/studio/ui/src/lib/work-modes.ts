/**
 * Which ways of working a project offers: the workbenches of the plugins that are on (lib/plugins; the library's
 * Plugins tab), in the plugins' order: the edit (cutting the film), the canvas (making material), motion (layers and
 * keyframes), and any other a plugin brings (components/surfaces), those someone made among them (lib/project-plugins). The edit and
 * the canvas are on until the person says. With one on, the top bar has no switch between them; with none, a project
 * shows no workbench, only its library (and the app's chat).
 *
 * Studio in a browser (no app round it, lib/host) is the edit and the canvas alone: every other workbench is the
 * desktop app's (components/DesktopDialog says so).
 */
import { useMemo } from 'react';
import { studioHost } from './host.ts';
import type { Workbench } from './plugins.ts';
import { usePluginsOf } from './project-plugins.ts';

export type WorkMode = Workbench;

/** The workbenches Studio in a browser has. */
export const BROWSER_WORKBENCHES: readonly string[] = ['edit', 'canvas'];
/** Whether this workbench is offered here: every one in the app, the edit and the canvas in a browser. */
export const workbenchHere = (name: string): boolean => Boolean(studioHost) || BROWSER_WORKBENCHES.includes(name);

export function useWorkModes(projectId: string | null): readonly WorkMode[] {
  const plugins = usePluginsOf(projectId);
  return useMemo(() => {
    return plugins.flatMap((p) => (p.workbench && p.on && workbenchHere(p.workbench) ? [p.workbench] : []));
  }, [plugins]);
}
