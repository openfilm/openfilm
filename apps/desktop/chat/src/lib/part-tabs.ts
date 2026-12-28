/**
 * The chat's side of a project's parts as Studio's tabs show them (a film's timelines: Studio's lib/part-tabs). With
 * two or more, the tabs say which ones the message being written changes (App tells them: the one in front, or those
 * named) and its @ menu names them. The chat's own messages say nothing of them: the chat is any project's
 * (River, 2026-12-04: no "changed timeline 01" in its replies: the chat is for any project).
 */
import React from 'react';
import { app, type PartTab, type PartTabsShown } from '@/app-bridge';

/** The parts of `projectId` (the chat's project) as Studio shows them now; null while it has fewer than two. */
export function usePartTabsOfChat(projectId: string): PartTabsShown | null {
  const [parts, setParts] = React.useState<PartTabsShown | null>(() => app.partTabs?.() ?? null);
  React.useEffect(() => {
    setParts(app.partTabs?.() ?? null);
    return app.onPartTabs?.(setParts);
  }, [projectId]);
  return parts && parts.owner === projectId && parts.tabs.length > 1 ? parts : null;
}

/**
 * The parts a message is for (their ids). In Studio, where the conversation is as the tabs say it, whatever the person
 * looks at. In Chat (`seen`) there are no tabs to say it on: it is for the one the person sees as they send it.
 */
export function partsMeant(parts: PartTabsShown | null, seen: boolean): string[] {
  return parts?.tabs.filter((tab) => (seen ? tab.id === parts.shown : tab.aim)).map((tab) => tab.id) ?? [];
}

/** The parts a turn changed: those whose own file is among the files it changed, in the tabs' order. */
export function partsChanged(parts: PartTabsShown | null, files: ReadonlyArray<{ path: string }> | undefined): PartTab[] {
  if (!parts || !Array.isArray(files) || !files.length) return [];
  const paths = new Set<string>();
  for (const file of files) if (typeof file?.path === 'string') paths.add(file.path);
  return parts.tabs.filter((tab) => paths.has(tab.file));
}

/** The parts the conversation's last turn that changed any changed (one whose changes were undone left out). */
export function partsLastChanged(parts: PartTabsShown | null, turns: ReadonlyArray<{ fileChanges?: ReadonlyArray<{ path: string }>; changesUndone?: boolean }>): PartTab[] {
  for (let at = turns.length - 1; at >= 0; at--) {
    if (turns[at].changesUndone) continue;
    const changed = partsChanged(parts, turns[at].fileChanges);
    if (changed.length) return changed;
  }
  return [];
}
