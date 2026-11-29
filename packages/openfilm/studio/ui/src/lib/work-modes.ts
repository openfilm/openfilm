/**
 * Which ways of working a project offers: the workbenches of the plugins that are on (lib/plugins; the library's
 * Plugins tab), in the person's order, those someone made among them (lib/project-plugins); and where the page has
 * each, as its plugin's manifest says (src/plugins.mjs placingOf), so the shell names none of them:
 *
 * - `start`: a project opens on it when none was chosen there (the first on that says so, else the first on), and its
 *   element is put in the page with the page (OpenFilm's cut);
 * - `view`: it is a view of another workbench, drawn by that one's element in an arrangement of its own, and shown as
 *   that one to the rest of the page (a grading room someone makes as a view of the cut, say);
 * - `kept`: its element is put in a box of its own over the panes once the project has opened, and kept there while
 *   another is shown (the canvas);
 * - `web`: Studio in a browser (no app round it, lib/host) offers it too; every other workbench is the desktop app's
 *   (components/DesktopDialog says so). OpenFilm's cut and canvas say so.
 *
 * With one on, the top bar has no switch between them; with none, a project shows no workbench, only its library (and
 * the app's chat).
 */
import { useMemo } from 'react';
import { studioHost } from './host.ts';
import type { Plugin, Workbench } from './plugins.ts';
import { usePluginsOf } from './project-plugins.ts';

export type WorkMode = Workbench;

/** What of a plugin these read: its workbench, whether it is on, and where the page has it. */
export type Placed = Pick<Plugin, 'workbench' | 'on' | 'start' | 'view' | 'kept' | 'web'>;

/** Whether a plugin's workbench is offered here: every one in the app; in a browser, those whose manifest says `web`. */
export const workbenchHere = (plugin: Pick<Plugin, 'web'>, inApp: boolean = Boolean(studioHost)): boolean => inApp || Boolean(plugin.web);

/** The plugin that brings the workbench `name`: one on first. */
const pluginOf = (name: string, plugins: readonly Placed[]): Placed | undefined =>
  plugins.find((p) => p.workbench === name && p.on) ?? plugins.find((p) => p.workbench === name);

/** The workbench whose element draws `name`: the one it is a view of (its manifest's `view`), else itself. */
export const drawnBy = (name: string, plugins: readonly Placed[]): string => pluginOf(name, plugins)?.view ?? name;

/** Whether the element that draws `name` is kept in a box of its own over the panes (its manifest's `kept`: the canvas). */
export const isKept = (name: string, plugins: readonly Placed[]): boolean => Boolean(pluginOf(drawnBy(name, plugins), plugins)?.kept);

/**
 * Whether the element that draws `name` is put in the page with the page (its workbench says `start`: the cut, with
 * its views), laid out among the panels.
 */
export const isWithPage = (name: string, plugins: readonly Placed[]): boolean => Boolean(pluginOf(drawnBy(name, plugins), plugins)?.start);

/** The workbench a project opens on, of those offered (`modes`, in the person's order): the first that says `start`, else the first. */
export const startOf = (modes: readonly string[], plugins: readonly Placed[], preferred?: string | null): string | null =>
  preferred && modes.includes(preferred) ? preferred : modes.find((name) => pluginOf(name, plugins)?.start) ?? modes[0] ?? null;

/**
 * The workbench whose arrangement is laid out among the panels under what has none there (a workbench kept in a box
 * of its own, a surface that takes the panes' place whole, none shown): the one put in the page with the page (the
 * cut's), on or not; none known yet: no arrangement (`''`).
 */
export const baseOf = (plugins: readonly Placed[]): string => plugins.find((p) => p.start && p.workbench)?.workbench ?? '';

export function useWorkModes(projectId: string | null): readonly WorkMode[] {
  const plugins = usePluginsOf(projectId);
  return useMemo(() => {
    return plugins.flatMap((p) => (p.workbench && p.on && workbenchHere(p) ? [p.workbench] : []));
  }, [plugins]);
}
