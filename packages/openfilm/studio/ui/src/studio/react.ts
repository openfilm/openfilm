/**
 * `openfilm/studio/react`: `openfilm/studio` for an element drawn with React. It uses the page's own React (the import
 * map's `react`), so an element that imports `react` by that name shares it; one that bundles its own React uses
 * `openfilm/studio` instead.
 */
import * as React from 'react';
import { blocks, onCommand, project, provide, topBar, type Command, type ProjectState, type TopBarTool, type Workbench } from './index';
import { usePluginsOf } from '@/lib/project-plugins';
import { ConversationScope } from '@/lib/page-front';
import { blockScope } from './blocks';

/** Words in the person's language, drawn again when it changes: `t('plugin.<id>.<key>')` for a plugin's own (addPluginWords). */
export { useLanguage, useT } from '@/i18n';

/** The project `id` as it is now, drawn again each time it changes; null until Studio has read it. */
export function useProject(id: string): ProjectState | null {
  const of = project(id);
  return React.useSyncExternalStore(of.subscribe, of.get);
}

/**
 * The plugins on in the project `id`, by their ids (OpenFilm's own, `cut`) and uids (one someone made, `alice/grade`),
 * in the person's order, drawn again as they are turned on and off: what a workbench that others add to draws of each
 * while it is on (Cut's plug-in points).
 */
export function usePluginsOn(id: string | null): readonly string[] {
  const plugins = usePluginsOf(id);
  const key = plugins.filter((p) => p.on).map((p) => p.id).join('\n');
  return React.useMemo(() => (key ? key.split('\n') : []), [key]);
}

/**
 * What the workbench `name` takes from others (`provide`), while the component is there; its functions as the latest
 * render gave them, and the files it shows (`opens`) as the render gave them. Pass null for a page kept behind another.
 */
export function useProvide(name: string | null, workbench: Workbench): void {
  const latest = React.useRef(workbench);
  latest.current = workbench;
  const opens = workbench.opens?.join('\n');
  React.useEffect(() => name == null ? undefined : provide(name, {
    add: (paths, options) => latest.current.add?.(paths, options),
    command: (command) => latest.current.command?.(command),
    settle: () => latest.current.settle?.(),
    restored: () => latest.current.restored?.(),
    describe: (link) => latest.current.describe?.(link) ?? null,
    reveal: (reference) => latest.current.reveal?.(reference),
    hover: (reference) => latest.current.hover?.(reference),
    draft: (references, numbers) => latest.current.draft?.(references, numbers),
    frame: (reference) => latest.current.frame?.(reference) ?? null,
    complete: (reference) => latest.current.complete?.(reference) ?? reference,
    ...(opens != null ? { opens: opens ? opens.split('\n') : [], show: (link: string) => latest.current.show?.(link) } : {}),
  }), [name, opens]);
}

/** Listen to the app's commands that are not the page's own while the component is there, with the latest `listener`. */
export function useCommand(listener: (command: Command) => void): void {
  const latest = React.useRef(listener);
  latest.current = listener;
  React.useEffect(() => onCommand((command) => latest.current(command)), []);
}

/** `owner`'s buttons on the top bar while the component is there (`tools`: the same list until they change). */
export function useTopBar(owner: string, tools: readonly TopBarTool[]): void {
  React.useEffect(() => { topBar.set(owner, { tools }); }, [owner, tools]);
  React.useEffect(() => () => topBar.set(owner, null), [owner]);
}

/**
 * The block `id` of the workbench `owner`, drawn by this component while it is there: the place to draw it in (a
 * portal's container: `createPortal(content, slot)`), and whether it is shown now. With the project named, in a
 * `ConversationScope` (an element laid out among the panels, one for each conversation), the place is that
 * conversation's own: kept behind another conversation's, what it draws waits out of sight, never under the one shown.
 */
export function useBlock(owner: string, id: string, projectId = ''): { slot: HTMLElement; shown: boolean } {
  const scope = blockScope(projectId, React.useContext(ConversationScope));
  React.useLayoutEffect(() => blocks.draw(owner, id, scope), [owner, id, scope]);
  const shown = React.useSyncExternalStore(blocks.subscribe, () => blocks.shown(owner, id, scope));
  return { slot: blocks.slot(owner, id, scope), shown };
}

/**
 * The services the person has and the models each makes, as they change (`useProviders`); the models on this computer
 * (`useLocalModels`); the voices to speak with (`useLibraryVoices`); a keyboard action's keys, as a hint says them
 * (`useKeyHint`).
 */
export { useProviders } from '@/lib/providers';
/** What a run would cost before it runs, asked again as the run changes (lib/quote): what a Make button says. */
export { useMediaQuote } from '@/lib/quote';
export { useLocalModels } from '@/lib/local-models';
export { useLibraryVoices } from '@/lib/library-voices';
/** The person's own voices (My voices: recordings kept on this computer), each with whether it is ready. */
export { usePrivateVoices } from '@/lib/private-voices';
export { useKeyHint } from '@/lib/keymap-store';
/** Whether the preview plays small copies of heavy footage, and how tall: one setting for every project. */
export { useProxyPrefs } from '@/lib/proxy-prefs';
/**
 * A project's video played as the page can (`useVideoPlayback`: its playable copy made when the browser cannot decode
 * it, and how far that is); the theme changed (`useThemeChanges`, a count that grows each time, for what draws with
 * the theme's colors).
 */
export { useVideoPlayback } from '@/lib/video-playback';
export { useThemeChanges } from '@/lib/theme-changes';
/** A project's pictures read one at a time as they come into view (`useMediaImages`); the project's frame and what a workbench tells it (`useFrame`, `usePublishWiring`), a value kept the same while it says the same (`useSteady`). */
export { useMediaImages } from '@/lib/media-queue';
export { useFrame, usePublishWiring, useSteady } from '@/shell/frame';
/** Whether a project's page is the one in front, of those kept in the window (lib/page-front): one behind tells and takes nothing.
 * An element laid out among the panels draws in a `ConversationScope` of its `conversation` attribute: one for each
 * conversation, those shown last kept behind the one in front, each drawing its blocks in places of its own
 * (`useBlock` with the project named; openfilm/studio `blockScope`). */
export { ConversationScope, usePageInFront } from '@/lib/page-front';
export { usePartTabs } from '@/lib/part-tabs';
/** The library's index and what the person added (`useLibraryIndex`, `useLibraryAdded`); a recording made (`useRecorder`); the sound of the library playing now (`useAssetPlaybackKey`). */
export { useLibraryAdded, useLibraryIndex } from '@/lib/library';
export { useLibraryWall } from '@/lib/library-wall';
/** A filter of the person's own, by what a film calls it (its table of colors, read from their library): it is in no index. */
export { useOwnFilter } from '@/lib/own-look';
export { useRecorder } from '@/components/RecordPane';
export { useAssetPlaybackKey } from '@/components/library/AudioList';
