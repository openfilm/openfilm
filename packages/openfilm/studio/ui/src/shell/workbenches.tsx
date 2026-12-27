/**
 * Which workbench the project's page shows, and the workbenches themselves: the element each plugin on brings
 * (components/surfaces elementTag), put where its plugin's manifest says (lib/work-modes; lib/blocks arrangementOf),
 * the shell naming none of them. The element of the workbench a project opens on (its manifest's `start`: the edit,
 * which draws its views, Motion and Color, too: their `view`) is put in the page with it, and draws its blocks where the
 * layout puts them (shell/arrangement); one kept in a box of its own (`kept`: the canvas) is put in its box once warmed
 * or shown, and kept there. Both stay for the project, hidden, while their plugins are off. Another plugin's workbench
 * with blocks of its own is laid out among the panels the same way while it is picked (its element put in the page
 * then, and kept for the project); one without takes the panes' place whole. Each is hidden under whatever else is
 * shown. The notice that no workbench is on is here too. The shell holds the editor choice by project, tells it in the
 * frame (shell/ProjectFrame), and tells which element is shown to the wiring (shell/frame), so it reaches that
 * workbench's first.
 *
 * Where these go (the room kept round them, a kept workbench's own frame where the panels float) is the layout's
 * (shell/layout).
 */
import { conversationInFront, FrontContext } from '@/lib/page-front';
import { conversationStart, openOn, useConversationPage, useShownConversation } from '@/lib/workbench-start';
import { awayNow, inAppWindow, ownWindow, useAway } from '@/lib/workbench-windows';
import { studioHost } from '@/lib/host';
import * as React from 'react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { afterPaintIdle } from '@/lib/after-paint-idle';
import { keyAction } from '@/lib/keymap-store';
import { useStudioPlugins, useWorkbenchStart } from '@/lib/plugins';
import { useAppMode, useChatHere } from '@/lib/app-mode';
import { usePluginsOf } from '@/lib/project-plugins';
import { baseOf, drawnBy, isKept, isWithPage, startOf, useWorkModes } from '@/lib/work-modes';
import { arrangementOf, arrangementSpecs } from '@/lib/blocks';
import { LoaderCircle } from 'lucide-react';
import { usePluginWords } from '@/components/PluginWords';
import { DOCK_GAP } from '@/components/PaneDivider';
import { activatePlugin, elementTag, elementTagNow, NOTE, PluginSurface } from '@/components/surfaces';
import { isTypingTarget } from '@/components/typing-target';
import { addTo } from '@/studio/hub';
import type { useProjectFrame } from './ProjectFrame';
import { usePublishShown, wiringStore } from './frame';

type NewWorkbenchTab = 'active' | 'inactive' | null;
/* the workbench a project shows, and the plugin's surface it was left on, kept on this computer by project
   (lib/workbench-start) */

/** An element the shell holds in the page itself: whether a plugin that brings it is on, and its module (null: none, or not known yet). */
interface Held { on: boolean; element: string | null; kept: boolean }
const NONE: Readonly<Record<string, string>> = {};
/** Whether two records hold the same values by the same keys. */
const sameRecord = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);

/**
 * The workbench shown in the project `projectId`, and files asked into the one shown. `canvasProject`: the project's
 * id once it was read (the kept workbenches are warmed after that); `showError`: the toast's; `rearranging`: whether
 * the page's panels are being rearranged (shell/layout writes it).
 */
export function useWorkbenchShown(projectId: string, canvasProject: string | undefined, showError: (message: string) => void, rearranging: React.RefObject<boolean>, hideEditor: boolean, front = true, windowProjectId = projectId) {
  /* behind the page in front (lib/page-front): it says nothing of what it shows, and takes no keys */
  const frontRef = React.useRef(front);
  frontRef.current = front;
  /* each conversation of the app's chat has its own: going to another shows the workbench it was left on, a new one
     the new tab (lib/workbench-start conversationStart) */
  /* by the project of the window's tab and its chat (on one of its timelines too: the chat's project is the one the
     timeline is of, so every conversation had the timeline's one before) */
  const conversation = useShownConversation(windowProjectId);
  const preferredStart = useWorkbenchStart();
  const [choice, setChoice] = React.useState(() => ({ projectId, conversation, ...conversationStart(windowProjectId, conversation, preferredStart) as { name: string | null; newTab: NewWorkbenchTab } }));
  if (choice.projectId !== projectId || choice.conversation !== conversation) setChoice({ projectId, conversation, ...conversationStart(windowProjectId, conversation, preferredStart) });
  /* the workbenches are the project's, on one of its timelines too: a timeline is Cut's, not a project with plugins of
     its own (its folder's own skills read, the project's missed, the one shown fell back to the start: River, 2026-12-08) */
  const studioModes = useWorkModes(windowProjectId);
  const studioPlugins = usePluginsOf(windowProjectId);
  /* Chat (lib/app-mode) shows one workbench, its own, and offers no other: what Studio was left on, its tabs and each
     conversation's choice stay as they were until the person is back. It is among the plugins in Studio even while Studio
     does not offer it, so its element is ready as they switch */
  const chatBench = useChatHere();
  const inChat = useAppMode().mode === 'chat' && chatBench != null;
  const plugins = React.useMemo(() => (chatBench ? [...studioPlugins.filter((p) => p.workbench !== chatBench.workbench), chatBench] : studioPlugins), [studioPlugins, chatBench]);
  const workModes = React.useMemo(() => (inChat ? [chatBench.workbench!] : studioModes), [inChat, chatBench, studioModes]);
  const inChatRef = React.useRef(inChat);
  inChatRef.current = inChat;
  const initialWorkbench = startOf(workModes, plugins, preferredStart);
  /* An existing choice takes precedence over the startup editor. In an editor's own window (lib/workbench-windows),
     its workbench alone, once its plugin is known */
  const own = ownWindow();
  /* the app's chat has not said its conversation yet (a project just opened): nothing is drawn until it has, so a new
     project does not draw the editor it opens on and then its first conversation's new tab over it (River,
     2026-12-08: "why does the screen flash when I click New"); a moment at most */
  const chatPending = useChatPending(windowProjectId, conversation, Boolean(own));
  /* each conversation on its own page (timeline): going to another shows the one it was left on */
  useConversationPage(projectId, windowProjectId, conversation, front, Boolean(own));
  const nowShown = own ? (workModes.includes(own.workbench) ? own.workbench : null)
    : choice.name != null && workModes.includes(choice.name) ? choice.name : initialWorkbench;
  const noBench = nowShown === null;
  const newWorkbenchTab = noBench || inChat ? null : choice.newTab;
  /* a conversation that has shown no workbench yet (a new one, on the new tab): the elements laid out among the
     panels are not put in under it, so one is first made for it when a workbench is picked */
  const unopened = (!own && !inChat && choice.name == null && newWorkbenchTab === 'active') || chatPending;
  /* the workbench whose element shows it (Motion and Color are the edit's: their manifests' `view`), told to the wiring
     and to the plugins as the one shown */
  const showing = nowShown == null ? null : drawnBy(nowShown, plugins);
  /* the workbench kept in a box of its own that is shown (the canvas: its manifest's `kept`); null: none is */
  const keptOpen = showing != null && isKept(showing, plugins) ? showing : null;
  /* a plugin's surface: shown in the place the shell holds for none of its own (neither put in the page with it nor kept) */
  const surface = nowShown != null && keptOpen == null && !isWithPage(nowShown, plugins) ? nowShown : null;

  /* what plays stops as another element is shown over it (the canvas over the edit) */
  const showingRef = React.useRef({ showing, plugins });
  showingRef.current = { showing, plugins };
  const windowProject = React.useRef(windowProjectId);
  windowProject.current = windowProjectId;
  const showWorkbench = React.useCallback((name: string, options?: { keepNewTab?: boolean }) => {
    if (rearranging.current || inChatRef.current) return;
    /* in an editor's own window, nothing but its workbench; in the main window, one in a window of its own is shown
       there, in front (its tab is there) */
    if (ownWindow()) return;
    if (awayNow(windowProject.current).has(name)) { studioHost?.windows?.show(windowProject.current, name); return; }
    const now = showingRef.current;
    if (now.showing != null && drawnBy(name, now.plugins) !== now.showing) wiringStore.get()?.pause?.();
    setChoice(previous => ({
      projectId, conversation, name,
      newTab: previous.newTab && (options?.keepNewTab ? previous.newTab : 'inactive'),
    }));
    openOn(windowProject.current, name, conversation);
  }, [projectId, conversation, rearranging]);
  const openNewWorkbenchTab = () => {
    if (rearranging.current || inChat) return;
    wiringStore.get()?.pause?.();
    setChoice(previous => ({ ...previous, name: nowShown, newTab: 'active' }));
  };
  const closeNewWorkbenchTab = () => setChoice(previous => ({ ...previous, newTab: null }));
  const pickNewWorkbench = (name: string) => {
    /* one in a window of its own: that window in front, the new tab left as it is */
    if (!ownWindow() && awayNow(windowProject.current).has(name)) { studioHost?.windows?.show(windowProject.current, name); return; }
    showWorkbench(name);
    closeNewWorkbenchTab();
  };
  const specs = arrangementSpecs(plugins);
  /* the arrangement laid out among the page's panels: the plugin's picked, when it has one of its own; else that of the
     workbench shown when its element is put in the page with it (the edit's, Motion's, Color's: each its own); else the
     one laid out under a kept workbench and any other plugin's surface (the edit's: lib/work-modes baseOf) */
  /* one someone made is laid out among the panels once its element may run; until then its surface says why not */
  const laidAmong = React.useCallback((workbench: string) => {
    const plugin = plugins.find((p) => p.workbench === workbench);
    return !plugin?.skill || plugin.element ? arrangementOf(workbench, plugins) : null;
  }, [plugins]);
  const surfaceArrangement = surface != null ? laidAmong(surface) : null;
  const base = baseOf(plugins);
  const among = surfaceArrangement != null ? surfaceArrangement
    : nowShown != null && surface == null && keptOpen == null ? arrangementOf(nowShown, plugins) ?? (showing === nowShown ? nowShown : base) : base;
  /* the workbenches put in the page with it and those kept are not shown: no workbench is on, or a plugin's surface is in their place */
  const away = noBench || surface != null;
  /* the workbenches to pick from on the top bar: with two, one button goes from one to the other; with more, a menu */
  const benchPlugins = React.useMemo(() => (inChat ? [] : studioPlugins.filter((p) => p.on && p.workbench)), [inChat, studioPlugins]);
  const pickBench = benchPlugins.length > 2;
  const toggleBench = benchPlugins.length === 2;
  /* the workbench shown, told to the wiring (shell/frame): what the shell reaches is that workbench's first */
  usePublishShown(showing, front);
  /*
   * The elements the shell holds in the page itself, by the workbench that draws them: the one put in the page with it
   * (Cut's, drawing its views too) and each kept in a box of its own (the canvas's). For each, whether a
   * plugin that brings it is on, and the module of the first on that has one; where a module is is known once Studio
   * has said it (`pluginsRead`): what this browser kept is of an earlier launch, whose addresses have changed.
   */
  const pluginsRead = useStudioPlugins() !== null;
  /*
   * The elements this page puts in at all (lib/workbench-windows): in an editor's own window, that editor's alone (none
   * other can be shown there); in the main window, none of those in windows of their own. A workbench is drawn in one
   * window at a time, so no project has two of one editor running, and every plugin's works the same out or in.
   */
  const inWindows = useAway(windowProjectId);
  const ownHead = own ? drawnBy(own.workbench, plugins) : null;
  const awayHeads = React.useMemo(() => new Set([...inWindows].map((name) => drawnBy(name, plugins))), [inWindows, plugins]);
  const drawsHere = React.useCallback((head: string) => (ownHead != null ? head === ownHead : !awayHeads.has(head)), [ownHead, awayHeads]);
  const held = React.useMemo(() => {
    const out = new Map<string, Held>();
    for (const p of plugins) {
      if (!p.workbench) continue;
      const head = drawnBy(p.workbench, plugins);
      if (!drawsHere(head)) continue;
      const kept = isKept(head, plugins);
      if (!kept && !isWithPage(head, plugins)) continue;
      const was = out.get(head) ?? { on: false, element: null, kept };
      out.set(head, { kept, on: was.on || p.on, element: was.element ?? (pluginsRead && p.on && p.element ? p.element : null) });
    }
    return out;
  }, [plugins, pluginsRead, drawsHere]);
  /* the elements of other plugins laid out among the page's panels (an arrangement of their own): put in the page once
     shown, and kept there for the project while their plugins are on, drawing their blocks where the layout puts them */
  const [shownAmong, setShownAmong] = React.useState<{ of: string; names: readonly string[] }>({ of: projectId, names: [] });
  const amongNames = React.useMemo(() => (shownAmong.of === projectId ? shownAmong.names.filter(drawsHere) : []), [shownAmong, projectId, drawsHere]);
  const surfaceHead = surface != null ? drawnBy(surface, plugins) : null;
  if (surfaceHead != null && surfaceArrangement === among && drawsHere(surfaceHead) && !amongNames.includes(surfaceHead)) {
    setShownAmong({ of: projectId, names: [...(shownAmong.of === projectId ? shownAmong.names : []), surfaceHead] });
  }
  const amongElements = React.useMemo(() => (pluginsRead ? amongNames.flatMap((name) => {
    const plugin = plugins.find((p) => p.on && p.workbench && p.element && drawnBy(p.workbench, plugins) === name);
    return plugin ? [{ name, element: plugin.element! }] : [];
  }) : []), [amongNames, plugins, pluginsRead]);
  /* an element put in the page stays there for this project, hidden, when its plugin is turned off: turned on again,
     it is as it was left (what is in hand, the playhead, the steps to undo), and what it has on the top bar stays */
  const [placed, setPlaced] = React.useState<{ of: string; elements: Readonly<Record<string, string>> }>({ of: projectId, elements: NONE });
  const placedNow = placed.of === projectId ? placed.elements : NONE;
  let placedNext = placedNow;
  for (const [head, { element }] of held) if (element && placedNext[head] !== element) placedNext = { ...placedNext, [head]: element };
  if (placed.of !== projectId || !sameRecord(placedNext, placed.elements)) setPlaced({ of: projectId, elements: placedNext });
  /* each plugin's module activated (its `activate({ plugin })`: what it gives the editor's places, its own settings
     among them) once its workbench's element is in the page, and a plugin that adds to a workbench in the page (its
     manifest's `extends`; Cut's plug-in points, plugins/cut/src/extend) once that one's is; the plugin on (one someone
     made, once it may run) */
  const elementIn = (name: string) => placedNext[name] != null || amongNames.includes(name);
  const extenders = JSON.stringify((pluginsRead ? plugins : []).flatMap((p) => (
    p.on && p.element && (!p.skill || p.runs) && ((p.workbench && elementIn(drawnBy(p.workbench, plugins))) || p.extends?.some(elementIn)) ? [[p.id, p.element]] : [])));
  React.useEffect(() => {
    for (const [plugin, url] of JSON.parse(extenders) as [string, string][]) {
      void activatePlugin(plugin, url).catch((e: unknown) => { console.warn(`The ${plugin} plugin's module did not load: ${url}`, e); });
    }
  }, [extenders]);
  /* warmed in place, then kept hidden under what is shown: showing it never reloads or refits it. Those put in their
     boxes for this project and the conversation shown (each conversation its own: one shown, at once; the others warmed
     again once the page has painted) */
  const keptOf = `${projectId}\n${conversation ?? ''}`;
  const [keptIn, setKeptIn] = React.useState<{ of: string; names: readonly string[] }>(() => ({ of: keptOf, names: keptOpen ? [keptOpen] : [] }));
  if (keptIn.of !== keptOf) setKeptIn({ of: keptOf, names: keptOpen ? [keptOpen] : [] });
  React.useEffect(() => {
    if (keptOpen) setKeptIn((was) => (was.of === keptOf && was.names.includes(keptOpen) ? was : { of: keptOf, names: [...(was.of === keptOf ? was.names : []), keptOpen] }));
  }, [keptOpen, keptOf]);
  const keptNames = React.useMemo(() => (keptIn.of === keptOf ? keptIn.names.filter(drawsHere) : []), [keptIn, keptOf, drawsHere]);
  /*
   * OpenFilm's own workbenches that are not in the page yet are warmed (their elements' modules loaded) once this
   * project has opened and the page has painted, while it is visible: a kept one is then put in its box, hidden. A
   * plugin someone made is loaded only when first shown. Each: its module, and the kept workbench it is (null: none).
   */
  const toWarm = JSON.stringify((pluginsRead ? plugins : []).flatMap((p) => {
    if (p.skill || !p.on || !p.workbench || !p.element) return [];
    const head = drawnBy(p.workbench, plugins);
    if (!drawsHere(head) || isWithPage(head, plugins)) return [];
    if (isKept(head, plugins)) return keptNames.includes(head) ? [] : [[p.element, head]];
    return p.workbench === surface ? [] : [[p.element, null]];
  }));
  React.useEffect(() => {
    if (!canvasProject || toWarm === '[]') return;
    let live = true;
    let cancel = () => {};
    const warm = () => {
      cancel();
      if (document.hidden) return;
      cancel = afterPaintIdle(() => {
        for (const [url, kept] of JSON.parse(toWarm) as [string, string | null][]) {
          void elementTag(url).then(() => {
            if (kept && live && !document.hidden) React.startTransition(() => setKeptIn((was) => (was.of !== keptOf || was.names.includes(kept) ? was : { of: keptOf, names: [...was.names, kept] })));
          }, () => {});
        }
      });
    };
    warm();
    document.addEventListener('visibilitychange', warm);
    return () => { live = false; cancel(); document.removeEventListener('visibilitychange', warm); };
  }, [canvasProject, toWarm, keptOf]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the workbench shown, and the one shown before it */
  const before = React.useRef<{ now: string | null; was: string | null }>({ now: nowShown, was: null });
  if (before.current.now !== nowShown) before.current = { now: nowShown, was: before.current.now };
  /* keymap `work-mode` (⌘E): back to the workbench shown before (else the next one); ⌥1, ⌥2… (Alt elsewhere): the
     workbenches in the top bar's order. Not while typing, nor over a dialog */
  const workModeRef = React.useRef<(event: KeyboardEvent) => boolean>(() => false);
  workModeRef.current = (event) => {
    if (hideEditor) return false;
    const names = benchPlugins.map((p) => p.workbench!);
    const digit = event.altKey && !event.metaKey && !event.ctrlKey && /^Digit[1-9]$/.test(event.code) ? Number(event.code.slice(5)) : 0;
    if (digit) {
      const name = names[digit - 1];
      if (name && (name !== nowShown || newWorkbenchTab === 'active')) showWorkbench(name);
      return Boolean(name);
    }
    if (keyAction(event) !== 'work-mode') return false;
    const was = before.current.was;
    const next = was && was !== nowShown && names.includes(was) ? was : names[(names.indexOf(nowShown ?? '') + 1) % Math.max(1, names.length)];
    if (next && next !== nowShown) showWorkbench(next);
    return true;
  };
  React.useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (!frontRef.current || event.defaultPrevented || event.repeat || isTypingTarget(el) || el?.closest?.('[role="dialog"]')) return;
      /* a dialog of a kept workbench's open (the canvas's redraw, a library): it has the keys until it closes */
      if (document.querySelector('[data-workspace-kept] [role="dialog"]')) return;
      if (workModeRef.current(event)) event.preventDefault();
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);
  /* files asked into a workbench (the library's "+" while one that takes files is shown in the library's place): one
     of Saved is brought into the project first, then they are its `add` (openfilm/studio addTo) */
  const requestFiles = React.useCallback(async (workbench: string, path: string, saved = false) => {
    try {
      let paths = [path];
      if (saved) {
        const taken = await api.takeSaved(projectId, path);
        paths = 'path' in taken ? [taken.path] : 'clip' in taken ? [taken.clip.src] : taken.clips.map(item => item.clip.src);
      }
      addTo(workbench, [...new Set(paths)]);
    } catch (error) { showError(error instanceof Error ? error.message : String(error)); }
  }, [projectId, showError]);

  /* whether a workbench draws its blocks in the page now: the element that draws it is there */
  const inPage = React.useCallback((workbench: string) => {
    const head = drawnBy(workbench, plugins);
    const own = held.get(head);
    return own ? Boolean(own.element ?? placedNext[head]) : amongElements.some((e) => e.name === head);
  }, [plugins, held, placedNext, amongElements]);

  return {
    conversation, chatPending, unopened, workModes, noBench, surface, showWorkbench, nowShown, initialWorkbench, showing, keptOpen, away,
    /* whether this is Chat, and the workbenches Studio offers here, whichever mode it is */
    inChat, studioModes,
    benchPlugins, pickBench, toggleBench, pluginsRead, held, placed: placedNext, keptNames,
    newWorkbenchTab, openNewWorkbenchTab, closeNewWorkbenchTab, pickNewWorkbench,
    requestFiles, specs, among, amongElements, inPage, surfaceArrangement,
    /* whether this window draws the workbench at all (see `drawsHere`) */
    drawnHere: (workbench: string) => drawsHere(drawnBy(workbench, plugins)),
    /* whether it is laid out among the panels now rather than in a surface place of its own */
    laidAmong: (workbench: string) => laidAmong(workbench) != null,
  };
}

/** How long a project's page waits for the app's chat to say its conversation before it draws without one. */
const CHAT_WAIT_MS = 1500;
/** Whether the page waits for the app's chat to say which conversation is shown (none in Studio without it). */
function useChatPending(windowProjectId: string, conversation: string | null, own: boolean): boolean {
  const waits = Boolean(studioHost?.conversations) && !own && conversation == null;
  const [late, setLate] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => setLate(windowProjectId), CHAT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waits, windowProjectId]);
  return waits && late !== windowProjectId;
}

/** A place of the page's that takes no room of its own: what is put in it is laid out as its parent's. */
const PLACE = { display: 'contents' } as const;
/* how a workbench kept in the page is hidden while another is shown: with opacity too, as the canvas's library
   writes `visibility: visible` on each of its nodes */
const HIDDEN = { visibility: 'hidden', opacity: 0, zIndex: 0 } as const;
/* a conversation's element kept behind the one in front: laid out where it is (shown again as it was, no frame
   loading again), not seen */
const BEHIND = { display: 'contents', visibility: 'hidden' } as const;
/** how many conversations' elements are kept in the page, as a browser keeps its tabs: the ones shown last */
const KEEP_CONVERSATIONS = 4;

/**
 * The conversations whose elements are in the page: the one in front (unless it has shown none yet) and those shown
 * just before it, KEEP_CONVERSATIONS at most, in the order they came. Never moved: an element moved in the page loads
 * its frames again. None (null: the chat had not said its conversation yet, as a project opens) is no conversation of
 * its own: once one is shown, its element goes, and is not kept behind as another conversation's (River, 2026-12-08:
 * a new project's Cut shown twice, one above the other).
 */
function useKeptConversations(projectId: string, conversation: string | null, shown: boolean): ReadonlyArray<string | null> {
  const kept = React.useRef<{ projectId: string; order: ReadonlyArray<string | null>; recent: ReadonlyArray<string | null> }>({ projectId, order: [], recent: [] });
  return React.useMemo(() => {
    if (kept.current.projectId !== projectId) kept.current = { projectId, order: [], recent: [] };
    if (conversation != null && kept.current.order.includes(null)) {
      kept.current = { projectId, order: kept.current.order.filter((c) => c != null), recent: kept.current.recent.filter((c) => c != null) };
    }
    if (!shown) return kept.current.order;
    const recent = [...kept.current.recent.filter((c) => c !== conversation), conversation];
    const gone = new Set(recent.slice(0, Math.max(0, recent.length - KEEP_CONVERSATIONS)));
    const order = [...kept.current.order.filter((c) => !gone.has(c)), ...(kept.current.order.includes(conversation) ? [] : [conversation])];
    kept.current = { projectId, order, recent: recent.filter((c) => !gone.has(c)) };
    return order;
  }, [projectId, conversation, shown]);
}

/* the class says it is told of another conversation, and stays (PluginElement) */
const observesConversation = (tag: string): boolean => (customElements.get(tag) as { observedAttributes?: readonly string[] } | undefined)?.observedAttributes?.includes('conversation') ?? false;

/**
 * A plugin's element in the page: its module (`url`) loaded (components/surfaces elementTag) once the frame is told
 * with its places (`ready`), and one element of it put in a place that takes no room, told the project by
 * `project-id`. Before it while the module loads: `loading`; if it cannot be loaded: `failed`. Another module whose
 * element has the same tag (two plugins that bring one workbench, as the edit's and Motion's do) keeps the element
 * there; it is taken out when this is. Another conversation shown (`conversation`) has an element of its own, unless its
 * class observes that attribute (`static observedAttributes = ['conversation']`): what it shows is the project's, not a
 * conversation's (Screening), so it stays as it is, playing on, and is only told.
 */
function PluginElement({ url, projectId, plugin, conversation, behind = false, ready, loading, failed }: {
  url: string; projectId: string; plugin?: string; conversation?: string | null;
  /** another conversation's, kept behind the one in front: hidden, taking no pointer or focus (AmongPanes) */
  behind?: boolean;
  ready: boolean; loading: React.ReactNode; failed: (error: string) => React.ReactNode;
}) {
  const host = React.useRef<HTMLDivElement>(null);
  const put = React.useRef<{ tag: string; projectId: string; conversation: string | null; element: HTMLElement } | null>(null);
  /* a module loaded already (the canvas warmed): its element is put in at once, with nothing said meanwhile */
  const [state, setState] = React.useState<'loading' | 'shown' | { error: string }>(() => (elementTagNow(url) ? 'shown' : 'loading'));
  React.useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    elementTag(url).then((tag) => {
      if (!live || !host.current) return;
      const now = put.current, of = conversation ?? null;
      const same = now?.tag === tag && now.projectId === projectId;
      if (same && now.conversation !== of && observesConversation(tag)) {
        now.conversation = of;
        if (of == null) now.element.removeAttribute('conversation'); else now.element.setAttribute('conversation', of);
      } else if (!same || now.conversation !== of) {
        now?.element.remove();
        const element = document.createElement(tag);
        element.setAttribute('project-id', projectId);
        if (plugin) element.setAttribute('plugin', plugin);
        if (conversation) element.setAttribute('conversation', conversation);
        host.current.append(element);
        put.current = { tag, projectId, conversation: of, element };
      }
      setState('shown');
    }, (e) => { if (live) setState({ error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [url, projectId, plugin, conversation, ready]);
  React.useEffect(() => () => { put.current?.element.remove(); put.current = null; }, []);
  return (
    <>
      {behind ? null : state === 'loading' ? loading : typeof state === 'object' ? failed(state.error) : null}
      <div ref={host} style={behind ? BEHIND : PLACE} inert={behind || undefined} />
    </>
  );
}

/**
 * The elements laid out among the page's panels (the one put in the page with it, the edit's, and a plugin's with
 * blocks of its own: lib/blocks), where the panes are: one for each conversation of the app's chat, made as it is
 * shown (told it by `conversation`), so what each holds (the playhead, the selection, the steps to undo) is that
 * conversation's and not another's (River, 2026-12-08: "the Cut plugin's state in every conversation… they are independent"); none under the new tab
 * of a conversation that has shown none yet. Put in the page as soon as a plugin laid out there is on and
 * Studio has said where its module is, and taken out when none is on. Until it is drawn (Studio not yet saying where
 * its module is, the module loading: seconds on a slow computer as the app opens), its name says so in the panes'
 * place, in the panels' colour, not the bare lines between them. One that cannot be loaded, or that this build has
 * nothing of, says so there too.
 */
export function AmongPanes({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const t = useT();
  const words = usePluginWords();
  const { projectId, conversation, unopened, held, pluginsRead, placed, amongElements, benchPlugins, places } = frame;
  const failed = (error: string) => <p className={NOTE} style={{ gridArea: 'main' }}>{`${t('assetDrawer.surfaceFailed')}\n\n${error}`}</p>;
  const loading = (name: string) => (
    <div key={`${name}-loading`} data-host-panel="" className="relative z-[1] flex min-h-0 min-w-0 bg-[var(--dock-line)]"
      style={{ gridArea: 'main', paddingTop: inAppWindow() ? 0 : DOCK_GAP, ...places.among }}>
      <div className="relative min-h-0 min-w-0 flex-1 bg-[var(--bg-panel)]">
        <BenchLoading title={words({ id: name, ...benchPlugins.find((p) => p.workbench === name) }).title} />
      </div>
    </div>
  );
  /* each conversation's own, those shown last kept behind the one in front as a browser keeps its tabs: going back to
     one shows it at once, as it was, where making it again flashed the whole editor (River, 2026-12-08: "就和chrome一样") */
  const kept = useKeptConversations(projectId, conversation, !unopened);
  const front = React.useContext(FrontContext);
  React.useLayoutEffect(() => { if (front) conversationInFront.set(conversation); }, [front, conversation]);
  return (
    <>
      {kept.map((of) => {
        const behind = unopened || of !== conversation;
        return (
          <React.Fragment key={of ?? ''}>
            {[...held].filter(([, own]) => !own.kept).map(([name, own]) => {
              /* one put in the page before stays while its plugin is off (hidden under what is shown: the panes know) */
              const element = own.element ?? placed[name];
              return !own.on && !element ? null
                : !element ? (behind ? null : pluginsRead ? <p key={name} className={NOTE} style={{ gridArea: 'main' }}>{t('assetDrawer.surfaceMissing')}</p> : loading(name))
                  : <PluginElement key={name} url={element} projectId={projectId} plugin={name} conversation={of} behind={behind} ready loading={own.on ? loading(name) : null} failed={failed} />;
            })}
          </React.Fragment>
        );
      })}
      {/* the elements of other plugins laid out among the panels: each draws its blocks into their slots. Only the
          conversation in front's: they draw with useBlock in the places of the page, most naming no conversation
          (no ConversationScope round their own root), so one kept behind would draw into the slots of the one shown.
          Not keyed by the conversation: PluginElement says whether going to another makes it again */}
      {unopened ? null : amongElements.map(({ name, element: url }) => <PluginElement key={name} url={url} projectId={projectId} plugin={name} conversation={conversation} ready loading={null} failed={failed} />)}
    </>
  );
}

/**
 * The editor's place while the app's chat reads which conversation is shown (useChatPending): the project is opening,
 * said where its editor will be, as a workbench's box says its name while its module loads. Left empty, the place was a
 * grey window for a moment (River, 2026-12-12: "switching projects, the right side often shows a grey thing with
 * nothing in it", then "click and it goes at once; what has not loaded yet holds its place with a loading hint").
 */
export function EditorPending({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const t = useT();
  return (
    <div data-host-panel="" className="relative z-[4] flex min-h-0 min-w-0 bg-[var(--dock-line)]"
      style={{ gridArea: 'main', paddingTop: inAppWindow() ? 0 : DOCK_GAP, ...frame.places.among }}>
      <div className="relative min-h-0 min-w-0 flex-1 bg-[var(--bg-panel)]">
        <BenchLoading title={t('projects.opening')} />
      </div>
    </div>
  );
}

/** A workbench's box while its element's module loads: its name, as its plugin says it. */
function BenchLoading({ title }: { title: string }) {
  return (
    <div data-workspace-loading="" role="status" aria-busy="true"
      className="absolute inset-0 z-40 flex items-center justify-center gap-2 bg-[var(--bg-panel)] text-[13px] text-[var(--text-muted)]">
      <LoaderCircle size={15} className="animate-spin motion-reduce:animate-none" />
      <span>{title}</span>
    </div>
  );
}

/**
 * What takes the panes' place, drawn in the page's grid after the element among them: the plugin's surface picked
 * (while it is shown), the notice that no workbench is on, and the box of each workbench kept in a box of its own (the
 * canvas's) with its element (kept there once warmed or opened, hidden while it is not shown). They are drawn once the
 * project was read, where the layout says (shell/layout), with a workbench in the page or none.
 */
export function InPanesPlace({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const t = useT();
  const words = usePluginWords();
  const {
    projectId, conversation, loaded, failure, slots,
    surface, surfaceArrangement, benchPlugins, noBench, away, keptOpen, keptNames, held, placed, pluginsRead,
    places, drawnHere, laidAmong,
  } = frame;
  /* the surfaces shown, by project and conversation (each conversation its own) */
  const visitedOf = `${projectId}\n${conversation ?? ''}`;
  const [visited, setVisited] = React.useState<{ project: string; names: string[] }>({ project: visitedOf, names: [] });
  const names = visited.project === visitedOf ? visited.names : [];
  const currentSurface = surface != null && surfaceArrangement == null ? surface : null;
  if (currentSurface && !names.includes(currentSurface)) setVisited({ project: visitedOf, names: [...names, currentSurface] });
  if (!loaded || failure) return null;
  /* how the window is laid out round these: the room the layout keeps round the panes with the arrangement among them
     shown, or the kept workbench shown (none where the panels float), and its own frame where they float */
  const room = keptOpen != null ? places.kept[keptOpen]?.room ?? places.among : places.among;
  return (
    <>
      {/* a plugin's own surface in the panes' place, as a kept workbench is: they stay laid out as they were, hidden
          under it. One with an arrangement of its own is laid out among the panels instead (shell/arrangement) */}
      {names.map((id) => {
        const plugin = benchPlugins.find((item) => item.workbench === id);
        /* one shown here before it could run (or before Studio said it may) and laid out among the panels since: its
           element is there, drawing its blocks; a second here would draw them again */
        if (!plugin || !drawnHere(id) || laidAmong(id)) return null;
        const shown = currentSurface === id;
        return (
          <div key={`${id}\n${conversation ?? ''}`} data-workspace-surface={id} data-host-panel="" aria-hidden={!shown} inert={!shown}
            className="relative z-[3] flex min-h-0 min-w-0 bg-[var(--dock-line)]"
            style={{ gridArea: 'main', paddingTop: inAppWindow() ? 0 : DOCK_GAP, ...room, ...(shown ? null : { display: 'none' }) }}>
            <div className="relative flex min-h-0 min-w-0 flex-1 bg-[var(--bg-panel)]">
              <PluginSurface id={id} page={plugin.page} files={plugin.files} inApp={plugin.inApp} element={plugin.element} projectId={projectId} folder={loaded.project.path} />
            </div>
          </div>
        );
      })}
      {/* no workbench on (once Studio has said which are): where one would be says so, over the panes (and a kept
          workbench), which stay as they were */}
      {noBench && pluginsRead ? (
        <div data-workspace-empty data-host-panel="" className="relative z-[3] flex min-h-0 min-w-0 items-center justify-center bg-[var(--bg-panel)] px-8 text-center text-[13px] leading-relaxed text-[var(--text-muted)]"
          style={{ gridArea: 'main', ...room }}>
          <p className="max-w-[360px]">{t('assetDrawer.noPluginsOn')}</p>
        </div>
      ) : null}
      {/* each kept workbench in the panes' place: they stay laid out as they were, hidden under it; the gaps round it
          are the panes' lines (the one under the top bar, the one by the chat) */}
      {[...held].filter(([name, own]) => own.kept && (keptNames.includes(name) || keptOpen === name) && (own.on || placed[name])).map(([name, own]) => {
        const shown = keptOpen === name && !away;
        const element = own.element ?? placed[name];
        const title = words({ id: name, ...benchPlugins.find((p) => p.workbench === name) }).title;
        return (
          <div key={`${name}\n${conversation ?? ''}`} data-workspace-kept={name} data-host-panel="" className="relative z-[2] flex min-h-0 min-w-0 bg-[var(--dock-line)]" aria-hidden={!shown} inert={!shown}
            style={{ gridArea: 'main', paddingTop: inAppWindow() ? 0 : DOCK_GAP, ...places.kept[name]?.room, ...places.kept[name]?.frame, ...(shown ? null : HIDDEN) }}>
            <div className="relative min-h-0 min-w-0 flex-1 bg-[var(--bg-panel)]">
              {element ? (
                <PluginElement url={element} projectId={projectId} plugin={name} conversation={conversation} ready={Boolean(slots)} loading={<BenchLoading title={title} />}
                  failed={(error) => <p className={NOTE}>{`${t('assetDrawer.surfaceFailed')}\n\n${error}`}</p>} />
              ) : pluginsRead ? <p className={NOTE}>{t('assetDrawer.surfaceMissing')}</p> : <BenchLoading title={title} />}
            </div>
          </div>
        );
      })}
    </>
  );
}
