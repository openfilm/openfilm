/**
 * Which workbench a project shows, remembered on this computer. Beside the app's chat, each conversation has its own
 * (the workbenches open in its tabs and the one in front, as it was left there: components/DesktopWorkbenchTabs and
 * shell/workbenches). A new conversation starts on the new tab (River, 2026-12-08: "after a new conversation the new tab opens by
 * default, not Cut"), unless its project was just made to start on one (a project started on the canvas: its first
 * conversation, once). One kept from before this (its tabs, but no workbench of its own) starts on the project's own
 * or, without the chat, the last chosen in its window. None remembered: the workbench its manifest says a project
 * opens on (lib/work-modes startOf).
 */
import * as React from 'react';
import { studioHost } from './host';
import { showProjectHere } from './navigate';
import { listedParts, ownerOfPart } from './part-tabs';
import { workbenchNow } from './plugins';

const key = (projectId: string, conversation?: string | null) => `openfilm.workbench:${projectId}${conversation ? `:${conversation}` : ''}`;

/** The workbench last shown with the conversation `conversation` of the project (none: the project's own); null: none remembered. */
export function lastWorkbench(projectId: string, conversation?: string | null): string | null {
  try {
    if (conversation) {
      const saved = localStorage.getItem(key(projectId, conversation));
      if (saved) return workbenchNow(saved);
    }
    const saved = localStorage.getItem(key(projectId));
    return saved ? workbenchNow(saved) : null;
  } catch { /* this window can still select a workbench without storage */ }
  return null;
}

/** Remember `workbench` as shown with the conversation (none: the project's own, its start in a new conversation). */
export function openOn(projectId: string, workbench: string, conversation?: string | null): void {
  try { localStorage.setItem(key(projectId, conversation), workbench); } catch { /* this window only */ }
}

/* a project made to start on a workbench (its first conversation takes it, once) */
const firstKey = (projectId: string) => `openfilm.workbench-first:${projectId}`;

/* and the template its canvas begins with, laid on the board and taken away there (plugins/canvas CanvasView takeFirstTemplate) */
const templateKey = (projectId: string) => `openfilm.canvas-first:${projectId}`;

/** A project just made starts on `workbench`: the project's own, and its first conversation's; the canvas, with `template` laid on it. */
export function startOn(projectId: string, workbench: string, template?: string): void {
  openOn(projectId, workbench);
  try {
    localStorage.setItem(firstKey(projectId), workbench);
    if (template) localStorage.setItem(templateKey(projectId), template);
  } catch { /* this window only */ }
}

/**
 * What the conversation `conversation` of the project shows as it is shown: the workbench (null: the one a project
 * opens on), and whether the new tab is in front of it (a conversation that never showed one). `preferred`: the
 * default startup editor the person set (the new tab's ⋯), a new conversation's; none set (null), the new tab
 * (River, 2026-12-08: the default startup editor is "无", there is no choosing one by itself).
 */
export function conversationStart(projectId: string, conversation: string | null, preferred: string | null = null): { name: string | null; newTab: 'active' | null } {
  if (!conversation) return { name: lastWorkbench(projectId), newTab: null };
  try {
    const own = localStorage.getItem(key(projectId, conversation));
    if (own) return { name: workbenchNow(own), newTab: null };
    /* one shown before this (its tabs kept): as it was */
    if (localStorage.getItem(workbenchTabsKey(projectId, conversation)) !== null) return { name: lastWorkbench(projectId), newTab: null };
    const first = localStorage.getItem(firstKey(projectId));
    if (first) {
      localStorage.removeItem(firstKey(projectId));
      openOn(projectId, first, conversation);
      return { name: first, newTab: null };
    }
  } catch { /* this window can still select a workbench without storage */ }
  if (preferred) return { name: preferred, newTab: null };
  return { name: null, newTab: 'active' };
}

/** Where a conversation's open workbench tabs are kept (none: the project's, Studio without the chat). */
export const workbenchTabsKey = (projectId: string, conversation?: string | null): string =>
  `openfilm.workbench-tabs:${projectId}${conversation ? `:${conversation}` : ''}`;

const noConversations = () => () => {};
/**
 * The conversation the app's chat shows beside the project `projectId` (null: none, Studio without the chat, or the
 * chat not up yet): what the workbenches are remembered with.
 */
export function useShownConversation(projectId: string): string | null {
  const host = studioHost?.conversations;
  return React.useSyncExternalStore(host ? host.subscribe : noConversations, () => {
    const list = host?.get();
    return list?.projectId === projectId && list.current ? list.current : null;
  });
}

/* the page (one of the project's timelines, or it) each conversation was last on, and the conversation last shown in
   front with each project, so a page brought to the front is told from another conversation shown */
const pageKey = (projectId: string, conversation: string) => `openfilm.workbench-page:${projectId}:${conversation}`;
const lastShown = new Map<string, string>();

/** Start a continuation on the same page, with independent tabs and playhead from then on. */
export function continueConversationView(projectId: string, from: string, to: string) {
  try {
    for (const makeKey of [key, workbenchTabsKey, pageKey]) {
      const value = localStorage.getItem(makeKey(projectId, from));
      if (value !== null) localStorage.setItem(makeKey(projectId, to), value);
    }
  } catch { /* storage unavailable, as in conversationStart */ }
  window.dispatchEvent(new CustomEvent('openfilm:continue-conversation', { detail: { from, to } }));
}

/**
 * Each conversation of the app's chat on a page of its own (River, 2026-12-08: "会话1做时间线1，会话2做时间线2"):
 * another conversation shown goes to the page it was left on, a new one to the project's own (as a project opens);
 * a page shown with a conversation is that conversation's. `projectId`: the page's; `windowProjectId`: the project of
 * the window's tab and its chat; `front`: the page in front. Nothing in an editor's window of its own (`own`).
 */
export function useConversationPage(projectId: string, windowProjectId: string, conversation: string | null, front: boolean, own: boolean): void {
  React.useEffect(() => {
    if (!front || !conversation || own) return;
    const was = lastShown.get(windowProjectId);
    lastShown.set(windowProjectId, conversation);
    if (was !== conversation) {
      let want: string | null = null;
      try { want = localStorage.getItem(pageKey(windowProjectId, conversation)); } catch { /* the project's own */ }
      const listed = listedParts(windowProjectId);
      if (!want || (want !== windowProjectId && listed && !listed.includes(want))) want = windowProjectId;
      if (want !== projectId) { void showProjectHere(want); return; }
    }
    try { localStorage.setItem(pageKey(windowProjectId, conversation), projectId); } catch { /* this window only */ }
  }, [projectId, windowProjectId, conversation, front, own]);
}

/* the project a timeline's page is of, as last read (a page opened again is told it before it is read) */
const ofKey = (page: string) => `openfilm.page-of:${page}`;

/**
 * The project of the window's tab and its chat for the page of `projectId`: one of a project's timelines is still that
 * project's, before the page is read too (`outer`: the project read says it is in, null none; undefined: not read
 * yet). Until it was read, a timeline's page took itself for a project of its own: no conversation, its own workbench
 * tabs, the project's after (River, 2026-12-08: "why do the top tabs change when I switch timelines? timelines all belong to the Cut plugin").
 * Known from the parts listed here (its project's Cut lists them), else from the last time it was read.
 */
export function useWindowProject(projectId: string, outer: string | null | undefined): string {
  React.useEffect(() => {
    if (outer === undefined) return;
    try {
      if (outer) localStorage.setItem(ofKey(projectId), outer);
      else localStorage.removeItem(ofKey(projectId));
    } catch { /* known from the parts listed */ }
  }, [projectId, outer]);
  if (outer !== undefined) return outer ?? projectId;
  const listed = ownerOfPart(projectId);
  if (listed) return listed;
  try { return localStorage.getItem(ofKey(projectId)) || projectId; } catch { return projectId; }
}
