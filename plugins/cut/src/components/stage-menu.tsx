/**
 * The stage's context menus (FilmStageSelect asks for one on a right-click): what was hit decides the
 * list. A layer inside a page, a whole clip (the same actions as its block on the timeline), several layers boxed
 * together; and after them on every menu, Show… / Unlock… for the layers that cannot be clicked any more. Items that
 * cannot run stay, grayed, with the reason.
 *
 * Layer changes are overrides (the editor writes film.html), a delete too (lib/layer-delete); a copy of layers is
 * pasted as new elements of a page (lib/layer-clipboard); the clip's actions are the editor's, passed in.
 */
import type * as React from 'react';
import {
  BringToFront, ClipboardPaste, Copy as CopyIcon, CopyPlus, CornerLeftUp, Crop as CropIcon, Download, Eye, EyeOff, HardDriveUpload,
  FolderOpen, ImageIcon, ImageUp, Layers, Lock, RotateCcw, Scissors, Search, SendToBack, SquareDashed, Trash2, Type as TypeIcon, Unlock,
} from 'lucide-react';

import type { ContextMenuEntry } from 'openfilm/studio/ui';
import type { FilmDoc, StageElement } from '@openfilm/film/page';
import type { OverrideGeometry } from '../lib/film-overrides';
import { currentKeymap, hintOf, MAC, shortcutHint } from 'openfilm/studio';
import type { AlignEdge } from '../lib/stage-gesture';
import { recoverableLayers, type RecoverableLayer } from '../lib/stage-layers';

/** What the stage itself does for its menu, and where it was opened. */
/**
 * Bringing a layer to the front of what it overlaps or sending it to the back (plugins/film/server/stage.js `arrange`),
 * worked out when asked: the overrides to write (a target in the page and its style), or why there is nothing to do.
 */
export interface StageArrangeResult {
  edits: Array<{ target: { at: string; n?: number }; style: Record<string, string | number> }>;
  reason: 'alone' | 'already' | 'blocked' | null;
}
export type StageArrange = (to: 'front' | 'back') => Promise<StageArrangeResult | null>;

export interface StageMenuContext {
  /** Type the line in place; only for a layer with words. */
  editText?: () => void;
  /** Bring the layer to the front of what it overlaps / send it to the back (see StageArrange); null when it cannot be. */
  arrange: StageArrange | null;
  /** Where the menu was opened (stage overlay px). */
  at: { x: number; y: number };
  /** The layers boxed or Shift-clicked together (two or more). */
  multi?: readonly StageElement[];
  /** Line them up with an edge / middle of their union box (one save). */
  align?: (edge: AlignEdge) => void;
  /** Space three or more evenly across or down (one save), under Align. */
  distribute?: (axis: 'x' | 'y') => void;
  /** Crop the video or still in hand in place (C); only for one that can be. */
  crop?: () => void;
  /** A whole clip's Mask: the shapes, the one on it checked (the picture's own: they open its Mask section). */
  mask?: readonly ContextMenuEntry[];
  /** The layer (or a layer around it) is locked. */
  locked?: boolean;
}

/** A whole clip's actions: the editor's (the timeline runs the same ones), for the clip at `clipLoc`. */
export interface StageClipActions {
  /** A still selected as a whole clip. */
  source?(clipLoc: string): SourceActions | null;
  /** Whether the clip's track is locked: nothing that changes the clip runs, as on the timeline. */
  isLocked(clipLoc: string): boolean;
  /** Whether the playhead is over the clip (Split cuts there). */
  canSplit(clipLoc: string): boolean;
  split(clipLoc: string): void;
  copy(clipLoc: string): void;
  /** Whether anything was copied. */
  canPaste(): boolean;
  /** Paste at the playhead on the clip's track. */
  paste(clipLoc: string): void;
  /** A copy right after it on the same track. */
  duplicate(clipLoc: string): void;
  /** Its track to the top / bottom of the stack. */
  bringToFront(clipLoc: string): void;
  sendToBack(clipLoc: string): void;
  /** Back to where it lands by default (its box removed). */
  resetTransform(clipLoc: string): void;
  exportClip?(clipId: string): void;
  remove(clipLoc: string): void;
}

export interface StageMenuActions {
  /** A layer's override changed (`null` removes it: reset). */
  editOverride(element: StageElement, patch: OverrideGeometry | null): void;
  /** Several layers' overrides at once: one save, one undo step. */
  editOverrides(list: ReadonlyArray<{ element: StageElement; patch: OverrideGeometry | null }>): void;
  /** Layers deleted from their clips (lib/layer-delete): one save, one undo step; without it a layer has no Delete. */
  deleteLayers?(elements: readonly StageElement[]): void;
  /** Layers copied (lib/layer-clipboard); without it a layer has no Copy. Paste is the clip's (it pastes what was copied). */
  copyLayers?(elements: readonly StageElement[]): void;
  /** Select the layer at `loc` in the clip at `clipLoc` (a parent). */
  selectParent(loc: string, clipLoc?: string): void;
  /** Select the whole clip (as on the timeline). */
  selectClip(clipLoc: string): void;
  /** Say something short to the person (why an action did nothing). */
  notify?(message: string): void;
  /** The whole clip's actions; without them a clip's menu is empty. */
  clip?: StageClipActions;
  /** Another file in a picture's place; without it a picture has no Replace. */
  picture?: StagePictureActions;
}

/** Finding a file leaves the current selection in the editor in place. */
export interface SourceActions {
  inMedia?: () => void;
  inFiles?: () => void;
}

export function sourceEntries(source: SourceActions, t: T): ContextMenuEntry[] {
  return [
    { id: 'show-in-media', label: t('plugin.cut.timeline.menuShowInMedia'), icon: <Search size={14} />, disabled: !source.inMedia, hint: t('plugin.cut.timeline.menuNoFile'), onSelect: source.inMedia },
    { id: 'show-in-files', label: t('projects.revealFolder'), icon: <FolderOpen size={14} />, disabled: !source.inFiles, hint: t(source.inMedia ? 'resourceCenter.sourceOffline' : 'plugin.cut.timeline.menuNoFile'), onSelect: source.inFiles },
  ];
}

/** Finding or replacing the picture a layer draws (an <img>, a box painted with one image). */
export interface StagePictureActions {
  source?(src: string): SourceActions | null;
  /** The project's pictures, by their place in the project, each with where its thumbnail is read from. */
  pictures(): Array<{ path: string; name: string; url?: string }>;
  /** One from this computer, brought into the project: its place there (null: none picked). */
  pickFromComputer?(): Promise<string | null>;
  /** `path` (in the project) drawn in the layer's place; null: its own again. */
  put(element: StageElement, path: string | null): void;
}

/** A picture's thumbnail in a menu, where its icon goes: wider than an icon, so the pictures read apart. */
export function pictureThumb(url: string | undefined): React.ReactNode {
  return url
    ? <img src={url} alt="" draggable={false} loading="lazy" className="h-[14px] w-[22px] shrink-0 rounded-[2px] object-cover" />
    : <ImageIcon size={14} />;
}

/** The pictures a layer's Replace offers: the project's, one from this computer, and its own again once replaced. */
export function replacePictureEntries(el: StageElement, actions: StagePictureActions, t: (path: string) => string): ContextMenuEntry[] {
  const picture = el.picture;
  if (!picture) return [];
  const list = actions.pictures().slice(0, 40);
  const pick = actions.pickFromComputer;
  const out: ContextMenuEntry[] = list.map((f) => ({ id: `picture:${f.path}`, label: f.name, icon: pictureThumb(f.url), onSelect: () => actions.put(el, f.path) }));
  if (pick) {
    if (out.length) out.push({ id: 'picture-sep', separator: true });
    out.push({
      id: 'picture-computer', label: t('plugin.cut.inspector.templatePictureComputer'), icon: <HardDriveUpload size={14} />,
      onSelect: () => { void pick().then((path) => { if (path) actions.put(el, path); }); },
    });
  }
  if (picture.changed) {
    out.push({ id: 'picture-own-sep', separator: true });
    out.push({ id: 'picture-own', label: t('plugin.cut.stageMenu.pictureOwn'), icon: <RotateCcw size={14} />, onSelect: () => actions.put(el, null) });
  }
  return out;
}

type T = (path: string) => string;

/** Entries with separators only between groups (never first, last or twice). */
function list() {
  const out: ContextMenuEntry[] = [];
  let n = 0;
  return {
    out,
    push: (entry: ContextMenuEntry) => out.push(entry),
    sep: () => { if (out.length && !('separator' in out[out.length - 1]!)) out.push({ id: `sep-${n++}`, separator: true }); },
    done: () => { while (out.length && 'separator' in out[out.length - 1]!) out.pop(); return out; },
  };
}

/** Copy and Paste for layers: the layers copied, and what was copied last (layers or clips) pasted over their clip. */
function copyPasteEntries(
  layers: readonly StageElement[],
  actions: { copyLayers?: StageMenuActions['copyLayers']; clip?: Pick<StageClipActions, 'isLocked' | 'canPaste' | 'paste'> },
  t: T,
): ContextMenuEntry[] {
  const copy = actions.copyLayers;
  const clip = actions.clip;
  const clipLoc = layers[0]?.clipLoc;
  const out: ContextMenuEntry[] = [];
  if (copy) out.push({ id: 'copy-layers', label: t('plugin.cut.timeline.menuCopy'), icon: <CopyIcon size={14} />, shortcut: hintOf(currentKeymap(), 'copy', MAC), onSelect: () => copy(layers) });
  if (clip && clipLoc) {
    const trackLocked = clip.isLocked(clipLoc);
    out.push({
      id: 'paste-layers', label: t('plugin.cut.timeline.menuPaste'), icon: <ClipboardPaste size={14} />, shortcut: hintOf(currentKeymap(), 'paste', MAC),
      disabled: trackLocked || !clip.canPaste(), hint: trackLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuPasteEmpty'),
      onSelect: () => clip.paste(clipLoc),
    });
  }
  return out;
}

export function stageMenu(el: StageElement, ctx: StageMenuContext, actions: StageMenuActions, t: T): readonly ContextMenuEntry[] {
  const m = list();
  const lockKeys = shortcutHint('L', { mod: true, shift: true });
  const hideKeys = shortcutHint('H', { mod: true, shift: true });

  /* several layers together (boxed, Shift-clicked) */
  if (ctx.multi && ctx.multi.length > 1) {
    const many = ctx.multi;
    const allHidden = many.every((x) => x.override?.style?.visibility === 'hidden');
    const allLocked = many.every((x) => x.override?.lock);
    if (ctx.align) {
      const align = ctx.align;
      const distribute = ctx.distribute;
      m.push({
        id: 'align', label: t('plugin.cut.stageMenu.align'), icon: <Layers size={14} />,
        submenu: [
          ...([
            ['left', 'plugin.cut.inspector.alignLeft'], ['hcenter', 'plugin.cut.inspector.alignHCenter'], ['right', 'plugin.cut.inspector.alignRight'],
            ['top', 'plugin.cut.inspector.alignTop'], ['vcenter', 'plugin.cut.inspector.alignVCenter'], ['bottom', 'plugin.cut.inspector.alignBottom'],
          ] as const).map(([edge, key]) => ({ id: `align-${edge}`, label: t(key), onSelect: () => align(edge) })),
          ...(distribute ? [
            { id: 'distribute-sep', separator: true } as const,
            { id: 'distribute-x', label: t('plugin.cut.inspector.distributeH'), onSelect: () => distribute('x') },
            { id: 'distribute-y', label: t('plugin.cut.inspector.distributeV'), onSelect: () => distribute('y') },
          ] : []),
        ],
      });
    }
    m.push({
      id: 'hide', label: allHidden ? t('plugin.cut.stageMenu.showAll') : t('plugin.cut.stageMenu.hideAll'), icon: allHidden ? <Eye size={14} /> : <EyeOff size={14} />, shortcut: hideKeys,
      onSelect: () => actions.editOverrides(many.map((x) => ({ element: x, patch: { style: { visibility: allHidden ? null : 'hidden' } } }))),
    });
    m.push({
      id: 'lock', label: allLocked ? t('plugin.cut.stageMenu.unlock') : t('plugin.cut.stageMenu.lock'), icon: allLocked ? <Unlock size={14} /> : <Lock size={14} />, shortcut: lockKeys,
      onSelect: () => actions.editOverrides(many.map((x) => ({ element: x, patch: { lock: !allLocked } }))),
    });
    m.sep();
    for (const entry of copyPasteEntries(many, actions, t)) m.push(entry);
    const deleteLayers = actions.deleteLayers;
    if (deleteLayers) {
      m.sep();
      const anyLocked = many.some((x) => x.override?.lock);
      m.push({
        id: 'delete', label: t('plugin.cut.timeline.removeBlock'), icon: <Trash2 size={14} />, danger: true, shortcut: hintOf(currentKeymap(), 'remove', MAC),
        disabled: anyLocked, hint: t('plugin.cut.stageMenu.lockedHint'), onSelect: () => deleteLayers(many),
      });
    }
    return m.done();
  }

  /* a whole clip */
  if (el.kind === 'clip' || el.isMgOuter) {
    const clipLoc = el.clipLoc;
    const clip = actions.clip;
    if (!clip || !clipLoc) return [];
    /* a locked track's clips can be copied and exported, nothing else (the timeline's own rule) */
    const trackLocked = clip.isLocked(clipLoc);
    const lockedHint = t('plugin.cut.timeline.trackLocked');
    m.push({
      id: 'split', label: t('plugin.cut.timeline.menuSplitHere'), icon: <Scissors size={14} />, disabled: trackLocked || !clip.canSplit(clipLoc),
      hint: trackLocked ? lockedHint : t('plugin.cut.timeline.menuSplitOutside'),
      onSelect: () => clip.split(clipLoc),
    });
    m.push({ id: 'copy', label: t('plugin.cut.timeline.menuCopy'), icon: <CopyIcon size={14} />, onSelect: () => clip.copy(clipLoc) });
    m.push({
      id: 'paste', label: t('plugin.cut.timeline.menuPaste'), icon: <ClipboardPaste size={14} />, disabled: trackLocked || !clip.canPaste(),
      hint: trackLocked ? lockedHint : t('plugin.cut.timeline.menuPasteEmpty'),
      onSelect: () => clip.paste(clipLoc),
    });
    m.push({ id: 'duplicate', label: t('plugin.cut.stageMenu.duplicate'), icon: <CopyPlus size={14} />, disabled: trackLocked, hint: lockedHint, onSelect: () => clip.duplicate(clipLoc) });
    const source = clip.source?.(clipLoc);
    if (source) {
      m.sep();
      for (const entry of sourceEntries(source, t)) m.push(entry);
    }
    m.sep();
    if (ctx.crop) m.push({ id: 'crop', label: t('plugin.cut.stageMenu.crop'), icon: <CropIcon size={14} />, shortcut: 'C', disabled: trackLocked, hint: lockedHint, onSelect: ctx.crop });
    if (ctx.mask) m.push({ id: 'mask', label: t('plugin.cut.stageMenu.mask'), icon: <SquareDashed size={14} />, disabled: trackLocked, hint: lockedHint, submenu: ctx.mask });
    m.sep();
    m.push({ id: 'front', label: t('plugin.cut.stageMenu.front'), icon: <BringToFront size={14} />, disabled: trackLocked, hint: lockedHint, onSelect: () => clip.bringToFront(clipLoc) });
    m.push({ id: 'back', label: t('plugin.cut.stageMenu.back'), icon: <SendToBack size={14} />, disabled: trackLocked, hint: lockedHint, onSelect: () => clip.sendToBack(clipLoc) });
    m.push({ id: 'reset', label: t('plugin.cut.stageMenu.resetTransform'), icon: <RotateCcw size={14} />, disabled: trackLocked, hint: lockedHint, onSelect: () => clip.resetTransform(clipLoc) });
    const exportClip = clip.exportClip;
    if (exportClip && el.clipId) {
      const id = el.clipId;
      m.push({ id: 'export', label: t('plugin.cut.timeline.menuExportClip'), icon: <Download size={14} />, onSelect: () => exportClip(id) });
    }
    m.sep();
    m.push({ id: 'delete', label: t('plugin.cut.timeline.removeBlock'), icon: <Trash2 size={14} />, danger: true, shortcut: hintOf(currentKeymap(), 'remove', MAC), disabled: trackLocked, hint: lockedHint, onSelect: () => clip.remove(clipLoc) });
    return m.done();
  }

  /* a layer */
  const hidden = el.override?.style?.visibility === 'hidden';
  const locked = Boolean(ctx.locked || el.override?.lock);
  const o = el.override;
  const adjusted = Boolean(o && (o.t || o.s != null || o.r || o.text != null || (o.style && Object.keys(o.style).length)));
  if (ctx.editText) {
    m.push({ id: 'edit-text', label: t('plugin.cut.stageMenu.editText'), icon: <TypeIcon size={14} />, shortcut: '↵', disabled: locked, hint: t('plugin.cut.stageMenu.lockedHint'), onSelect: ctx.editText });
  }
  if (el.picture && actions.picture) {
    m.push({ id: 'replace-picture', label: t('plugin.cut.stageMenu.replacePicture'), icon: <ImageUp size={14} />, disabled: locked, hint: t('plugin.cut.stageMenu.lockedHint'), submenu: replacePictureEntries(el, actions.picture, t) });
    const source = actions.picture.source?.(el.picture.src);
    if (source) for (const entry of sourceEntries(source, t)) m.push(entry);
  }
  m.sep();
  /* restacking writes z-index overrides where the layer meets what it overlaps (stage.js arrange), in one write; the
     page stays as written. When there is nothing to do, it says why instead of doing nothing silently */
  const arrange = ctx.arrange;
  const reorder = (to: 'front' | 'back') => {
    if (!arrange) return;
    void arrange(to).then((r) => {
      if (!r) return;
      if (!r.edits.length) {
        const key = r.reason === 'alone' ? 'plugin.cut.stageMenu.arrangeAlone' : r.reason === 'blocked' ? 'plugin.cut.stageMenu.arrangeBlocked'
          : to === 'front' ? 'plugin.cut.stageMenu.arrangeFrontAlready' : 'plugin.cut.stageMenu.arrangeBackAlready';
        actions.notify?.(t(key));
        return;
      }
      actions.editOverrides(r.edits.map(({ target, style }) => ({
        element: { ...el, loc: target.n ? `${target.at}#${target.n}` : target.at, instance: target.n } as StageElement,
        patch: { style },
      })));
    });
  };
  m.push({ id: 'front', label: t('plugin.cut.stageMenu.front'), icon: <BringToFront size={14} />, shortcut: ']', disabled: !arrange, hint: t('plugin.cut.stageMenu.arrangeHint'), onSelect: () => reorder('front') });
  m.push({ id: 'back', label: t('plugin.cut.stageMenu.back'), icon: <SendToBack size={14} />, shortcut: '[', disabled: !arrange, hint: t('plugin.cut.stageMenu.arrangeHint'), onSelect: () => reorder('back') });
  m.push({
    id: 'hide', label: hidden ? t('plugin.cut.stageMenu.show') : t('plugin.cut.stageMenu.hide'), icon: hidden ? <Eye size={14} /> : <EyeOff size={14} />, shortcut: hideKeys,
    onSelect: () => actions.editOverride(el, { style: { visibility: hidden ? null : 'hidden' } }),
  });
  m.push({
    id: 'lock', label: locked ? t('plugin.cut.stageMenu.unlock') : t('plugin.cut.stageMenu.lock'), icon: locked ? <Unlock size={14} /> : <Lock size={14} />, shortcut: lockKeys,
    onSelect: () => actions.editOverride(el, { lock: !locked }),
  });
  m.push({
    id: 'reset', label: t('plugin.cut.stageMenu.reset'), icon: <RotateCcw size={14} />, disabled: !adjusted || locked, hint: locked ? t('plugin.cut.stageMenu.lockedHint') : t('plugin.cut.stageMenu.resetNone'),
    onSelect: () => actions.editOverride(el, null),
  });
  m.sep();
  /* the nearest layer around it (parents are nearest first) */
  const parentLayer = el.parents?.[0];
  if (parentLayer?.loc) m.push({ id: 'parent', label: t('plugin.cut.stageMenu.selectParent'), icon: <CornerLeftUp size={14} />, onSelect: () => actions.selectParent(parentLayer.loc, el.clipLoc) });
  const clipLoc = el.clipLoc;
  if (clipLoc) m.push({ id: 'clip', label: t('plugin.cut.stageMenu.selectClip'), icon: <Layers size={14} />, onSelect: () => actions.selectClip(clipLoc) });
  const words = el.text?.value;
  m.sep();
  for (const entry of copyPasteEntries([el], actions, t)) m.push(entry);
  if (words) m.push({ id: 'copy-text', label: t('plugin.cut.stageMenu.copyText'), icon: <CopyIcon size={14} />, onSelect: () => { void navigator.clipboard?.writeText(words).catch(() => {}); } });
  const deleteLayers = actions.deleteLayers;
  if (deleteLayers) {
    m.sep();
    m.push({
      id: 'delete', label: t('plugin.cut.timeline.removeBlock'), icon: <Trash2 size={14} />, danger: true, shortcut: hintOf(currentKeymap(), 'remove', MAC),
      disabled: locked, hint: t('plugin.cut.stageMenu.lockedHint'), onSelect: () => deleteLayers([el]),
    });
  }
  return m.done();
}

/**
 * Show… and Unlock…: the hidden and the locked layers of the film, by name, each a click from coming back. Empty when
 * there are none.
 */
export function stageRecoveryMenu(
  doc: FilmDoc | null | undefined,
  recover: (layer: RecoverableLayer, action: 'show' | 'unlock') => void,
  t: T,
): readonly ContextMenuEntry[] {
  const layers = recoverableLayers(doc);
  return (['show', 'unlock'] as const).flatMap((action) => {
    const affected = layers.filter((layer) => (action === 'show' ? layer.hidden : layer.locked));
    return affected.length ? [{
      id: `recover-${action}`,
      label: `${t(`plugin.cut.stageMenu.${action}`)}…`,
      icon: action === 'show' ? <Eye size={14} /> : <Unlock size={14} />,
      submenu: affected.map((layer, i) => ({ id: `${action}-${i}`, label: layer.label, onSelect: () => recover(layer, action) })),
    }] : [];
  });
}
