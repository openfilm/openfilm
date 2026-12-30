/**
 * One mood board: a sheet without edges with pictures on it, which are taken where one wants them by hand. It is looked
 * at as every canvas is (two fingers move it, a pinch or ⌘ with the wheel makes it larger about the pointer, Space held
 * drags it), and what is on it is moved, scaled and cut in place. What can be done stands at three places: what one
 * adds in the bar at its foot, what one does to a thing over that thing, the rest behind a right click.
 *
 * How it is seen (`Sight`) is kept outside React: as it moves, the sheet and the lines over it follow at once, and only
 * once it rests is it worked out which pictures are in sight and how large each has to be.
 *
 * It may have parts, each a quiet ground with a name: what stands in one goes where it goes, and is put in order with
 * it. An arrow holds on to what it joins.
 */
import * as React from 'react';
import {
  AArrowDown, AArrowUp, ArrowDownToLine, ArrowLeftRight, ArrowUpToLine, ChevronLeft, ChevronRight, Contrast, Copy, Crop as CropIcon, Ellipsis, ExternalLink, Eye, FlipHorizontal2,
  FolderOpen, Group, HardDrive, ImageOff, ImagePlus, Images, LayoutGrid, Maximize, MoveUpRight, Palette, Pencil, Pipette, StickyNote, Trash2, Type, X,
} from 'lucide-react';
import { useT } from '@/i18n';
import {
  anchorOf, boundsOf, cropTo, endsOf, fitted, GAP, heldTo, joined, meet, middleOf, onSheet, PAD, pointing, readingOrder, ROW, scaled, scaleTo, tidy, wholeOf, zoomed,
  type Box, type Corner, type Guide, type Point, type View,
} from '@/lib/board-layout';
import { dropped } from '@/lib/held-files';
import { boardActions, settled, thingId, withInside, type Board, type BoardArrow, type BoardColour, type BoardPart, type BoardPicture, type BoardText, type BoardThing } from '@/lib/library-boards';
import { useColours } from '@/lib/library-colours';
import { clearPicked, setPicked, together } from '@/lib/library-picked';
import { placeInFront, useLibraryPlace } from '@/lib/library-place';
import { sayError } from '@/lib/library-undo';
import { useWholeWall, type OwnFile } from '@/lib/library-wall';
import { useMediaImage } from '@/lib/media-queue';
import { savedSources } from '@/lib/saved';
import { shortcutHint } from '@/lib/shortcut-hint';
import { isMediaFileDrop, isWebDrop } from '@/lib/media-drop';
import { ColorPicker } from '../ColorPicker';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Popover } from '../Popover';
import { Tooltip } from '../Tooltip';
import { isTypingTarget } from '../typing-target';
import { useLanding } from './adds';
import { ArrowAt, Empty, nameHigh, PartAt, Zoom } from './board-marks';
import { boardPicture } from './board-picture';
import { cameCell, importedPictures, isPicture, toPlace } from './board-put';
import { useBoardText } from '@/i18n/library-boards';
import css from './board.module.css';
import { largeCell, useDesk } from './desk';
import { heldCell } from './drag';
import { landFiles, named } from './landing';
import { showInFolder } from './reveal';
import { fileThing } from './things';
import { useWait } from './wait';
import { fromBrowser, landWeb } from './web-in';

/* ── how it is seen ── */

interface Sight { get: () => View; set: (next: View) => void; subscribe: (fn: () => void) => () => void }
function sightOf(first: View): Sight {
  let now = first;
  const listeners = new Set<() => void>();
  return { get: () => now, set: (next) => { now = next; for (const fn of listeners) fn(); }, subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; } };
}
/* where each was looked at, for as long as the window is open */
const looked = new Map<string, View>();
/** Room for the bar at the foot, when all of it is looked at. */
const FOOT = 44;
/** It rests: so long after the last move (ms). */
const RESTS = 120;
/** How near something stands to be held to (px on the screen), and how far the pointer goes before it is a drag. */
const REACH = 6, STARTS = 3;
const GLIDE = 240;

/* ── what is being done by hand ── */

type Draft =
  | { do: 'move'; dx: number; dy: number; guides: readonly Guide[] }
  | { do: 'scale'; k: number; anchor: Point; guides: readonly Guide[] }
  | { do: 'widen'; id: string; w: number }
  /** a part made larger or smaller by its corner */
  | { do: 'size'; id: string; box: Box }
  /** an arrow while it is drawn, or one of its ends taken elsewhere; `on`: what it would hold on to */
  | { do: 'point'; arrow: BoardArrow; on?: string }
  /** a part while it is drawn */
  | { do: 'part'; box: Box }
  | { do: 'band'; box: Box };
interface Cropping { id: string; whole: Box; box: Box }

function drafted(thing: BoardThing, draft: Draft | null): BoardThing {
  if (draft?.do === 'move') return { ...thing, x: thing.x + draft.dx, y: thing.y + draft.dy };
  if (draft?.do === 'scale') return { ...thing, ...scaled(thing, draft.anchor, draft.k), ...('size' in thing ? { size: thing.size * draft.k } : {}) } as BoardThing;
  if (draft?.do === 'size' && draft.id === thing.id) return { ...thing, ...draft.box };
  if (draft?.do === 'point' && draft.arrow.id === thing.id) return draft.arrow;
  if (draft?.do === 'widen' && draft.id === thing.id) return { ...thing, w: draft.w };
  return thing;
}

/** An arrow that goes somewhere lets go of what stays behind. */
function letGo(thing: BoardThing, going: ReadonlySet<string>): BoardThing {
  if (thing.kind !== 'arrow' || !going.has(thing.id) || !((thing.tail && !going.has(thing.tail)) || (thing.head && !going.has(thing.head)))) return thing;
  const { tail, head, ...free } = thing;
  return { ...free, ...(tail && going.has(tail) ? { tail } : {}), ...(head && going.has(head) ? { head } : {}) };
}
/** Under everything the parts, the arrows over it. */
const LAYER = { part: 0, picture: 1, text: 1, colour: 1, arrow: 2 } as const;

/** The pointer from here on until it is let go of, a frame at a time. */
function follow(start: { pointerId: number }, move: (event: PointerEvent) => void, end: (off: boolean) => void): () => void {
  let last: PointerEvent | null = null;
  let frame = 0;
  const run = () => { frame = 0; if (last) move(last); };
  const on = (event: PointerEvent) => { if (event.pointerId !== start.pointerId) return; last = event; frame ||= requestAnimationFrame(run); };
  const stop = () => { cancelAnimationFrame(frame); window.removeEventListener('pointermove', on); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  const up = (event: PointerEvent) => { if (event.pointerId !== start.pointerId) return; stop(); if (event.type === 'pointerup') move(event); end(event.type !== 'pointerup'); };
  window.addEventListener('pointermove', on);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  return stop;
}

/** A thing's own type, so that what was copied on one board can be put on another. */
const COPIED = 'application/x-openfilm-board';
const isIn = (thing: BoardThing): thing is BoardPicture => thing.kind === 'picture';
/** What anything new is measured by: how high the pictures on it are. */
const unitOf = (things: readonly BoardThing[]): number => middleOf(things.filter(isIn).map((one) => one.h)) || ROW;
/** On or off for all of them. */
const turned = (one: BoardThing, what: 'flip' | 'grey', on: boolean): BoardThing => { if (one.kind !== 'picture') return one; const { [what]: _, ...rest } = one; return on ? { ...rest, [what]: true } : rest; };

export function Sheet({ board, onPick, onImport }: { board: Board; onPick: () => void; onImport: () => void }) {
  const t = useT();
  const words = useBoardText();
  const desk = useDesk();
  const place = useLibraryPlace();
  const landing = useLanding();
  const wall = useWholeWall();
  const colours = useColours(true);
  const { id, things } = board;
  const root = React.useRef<HTMLDivElement>(null);
  const world = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  const begun = React.useRef(looked.has(id));
  const sight = React.useMemo(() => sightOf(looked.get(id) ?? { x: 0, y: 0, k: 1 }), [id]);
  const [seen, setSeen] = React.useState<View>(sight.get);
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [editing, setEditing] = React.useState<string | null>(null);
  /* words being written that are not on the board yet */
  const [fresh, setFresh] = React.useState<BoardText | null>(null);
  const [cropping, setCropping] = React.useState<Cropping | null>(null);
  const [looking, setLooking] = React.useState<{ id: string; before: View } | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; ids: readonly string[]; at: Point } | null>(null);
  const [hand, setHand] = React.useState<'' | 'open' | 'held'>('');
  /* what is drawn with the next press */
  const [tool, setTool] = React.useState<'' | 'arrow' | 'part'>('');
  const [over, setOver] = React.useState(false);
  const picked = React.useMemo(() => things.filter((one) => chosen.has(one.id)), [things, chosen]);
  const alone = picked.length === 1 ? picked[0] : undefined;

  /* ── the sheet moved under the eye ── */
  const gliding = React.useRef(0);
  React.useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const put = () => {
      const { x, y, k } = sight.get();
      const el = world.current!;
      el.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
      if (begun.current) looked.set(id, sight.get());
      el.dataset.moves = '';
      clearTimeout(timer);
      timer = setTimeout(() => { delete el.dataset.moves; setSeen(sight.get()); }, RESTS);
    };
    put();
    const off = sight.subscribe(put);
    return () => { off(); clearTimeout(timer); cancelAnimationFrame(gliding.current); };
  }, [sight, id]);
  const look = React.useCallback((next: View) => { cancelAnimationFrame(gliding.current); sight.set(next); }, [sight]);
  const glide = React.useCallback((to: View) => {
    cancelAnimationFrame(gliding.current);
    const from = sight.get();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { sight.set(to); return; }
    const began = performance.now();
    const { width, height } = root.current!.getBoundingClientRect();
    const middle = { x: width / 2, y: height / 2 };
    const a = onSheet(from, middle), b = onSheet(to, middle);
    const step = () => {
      const part = Math.min(1, (performance.now() - began) / GLIDE);
      const eased = 1 - (1 - part) ** 3;
      const k = from.k * (to.k / from.k) ** eased;
      /* what is in the middle goes straight from the one to the other */
      sight.set(part === 1 ? to : { k, x: middle.x - (a.x + (b.x - a.x) * eased) * k, y: middle.y - (a.y + (b.y - a.y) * eased) * k });
      if (part < 1) gliding.current = requestAnimationFrame(step);
    };
    gliding.current = requestAnimationFrame(step);
  }, [sight]);

  React.useLayoutEffect(() => {
    const el = root.current!;
    const tell = () => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  /* Toggling details resizes the canvas. Keep an auto-fitted selection in view,
     or keep the point the person panned to at the same zoom. */
  const previousSize = React.useRef(size);
  React.useLayoutEffect(() => {
    if (!size.w || !size.h || previousSize.current === size) return;
    const before = previousSize.current;
    previousSize.current = size;
    if (!before.w || !before.h) return;
    const view = sight.get();
    for (const group of [picked, things]) {
      const bounds = boundsOf(group);
      if (!bounds) continue;
      const fit = fitted(bounds, before, { foot: FOOT });
      if (Math.abs(fit.k - view.k) < .001 && Math.abs(fit.x - view.x) < 1 && Math.abs(fit.y - view.y) < 1) {
        look(fitted(bounds, size, { foot: FOOT }));
        return;
      }
    }
    look({ ...view, x: view.x + (size.w - before.w) / 2, y: view.y + (size.h - before.h) / 2 });
  }, [size, sight, look, picked, things]);
  /* the first time all of it is seen; later where one left it */
  React.useLayoutEffect(() => {
    if (begun.current || !size.w) return;
    begun.current = true;
    const all = boundsOf(things);
    sight.set(all ? fitted(all, size, { foot: FOOT }) : { x: size.w / 2, y: (size.h - FOOT) / 2, k: 1 });
    setSeen(sight.get());
  }, [size, things, sight]);

  const at = (event: { clientX: number; clientY: number }): Point => { const box = root.current!.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
  const middle = (): Point => onSheet(sight.get(), { x: size.w / 2, y: (size.h - FOOT) / 2 });
  /** Where words or a colour go that were asked for in the bar: the middle of what is seen, or, with a picture there, under all of them. */
  const free = (wide: number, high: number): Point => {
    const to = middle(), all = boundsOf(things);
    if (!all || !things.some((one) => meet(one, { x: to.x - wide / 2, y: to.y - high / 2, w: wide, h: high }))) return { x: to.x - wide / 2, y: to.y - high / 2 };
    const under = { x: all.x, y: all.y + all.h + 2 * GAP };
    seeThese([all, { ...under, w: wide, h: high }]);
    return under;
  };
  const seeThese = (these: readonly Box[], most?: number) => { const all = boundsOf(these); if (all) glide(fitted(all, size, { foot: FOOT, ...(most ? { most } : {}) })); };
  const seeAll = () => { setLooking(null); seeThese(things); };

  React.useEffect(() => {
    const el = root.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const view = sight.get();
      if (event.ctrlKey || event.metaKey) { look(zoomed(view, view.k * Math.exp(-Math.max(-40, Math.min(40, event.deltaY)) * 0.01), at(event))); return; }
      const by = event.deltaMode === 1 ? 20 : 1;
      const [dx, dy] = event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
      look({ ...view, x: view.x - dx * by, y: view.y - dy * by });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [sight, look]);

  /* ── what is on it changed ── */
  const edit = (change: (all: readonly BoardThing[]) => readonly BoardThing[], step = true) => boardActions.edit(id, change, step);
  const change = (ids: ReadonlySet<string>, to: (one: BoardThing) => BoardThing) => edit((all) => all.map((one) => (ids.has(one.id) ? to(one) : one)));
  const pick = (ids: Iterable<string>) => setChosen(new Set(ids));
  /** Those picked, with what stands in the parts among them: what goes where they go. */
  const going = (ids: ReadonlySet<string> = chosen): ReadonlySet<string> => withInside(ids, things);
  /* what stood in a part stays; an arrow to nothing does not */
  const takeOff = () => { if (!chosen.size) return; edit((all) => all.filter((one) => !chosen.has(one.id) && !(one.kind === 'arrow' && [one.tail, one.head].some((held) => held && chosen.has(held))))); pick([]); };
  const twice = (these: readonly BoardThing[], dx: number, dy: number, chosenToo?: ReadonlySet<string>): BoardThing[] => {
    const names = new Map(these.map((one) => [one.id, thingId()]));
    const all_ = new Set(names.keys());
    const made = these.map((each): BoardThing => {
      const one = letGo(each, all_), at = { id: names.get(one.id)!, x: one.x + dx, y: one.y + dy };
      return one.kind === 'arrow' ? { ...one, ...at, ...(one.tail ? { tail: names.get(one.tail)! } : {}), ...(one.head ? { head: names.get(one.head)! } : {}) } : { ...one, ...at };
    });
    edit((all) => [...all, ...made]);
    pick(chosenToo ? [...chosenToo].flatMap((each) => names.get(each) ?? []) : made.map((one) => one.id));
    return made;
  };
  const twiceThem = () => { const ids = going(); twice(things.filter((one) => ids.has(one.id)), 24, 24, chosen); };
  const inOrder = () => {
    const ids = going();
    const some = picked.length > 1 || alone?.kind === 'part';
    const these = (some ? things.filter((one) => ids.has(one.id)) : things).filter((one) => one.kind !== 'arrow');
    if (!these.length) return;
    const now = tidy(these.map((one) => ({ id: one.id, x: one.x, y: one.y, w: one.w, h: one.h, ...(one.kind === 'text' ? { words: true } : one.kind === 'colour' ? { colour: true } : one.kind === 'part' ? { part: nameHigh(one.size) } : {}) })));
    edit((all) => all.map((one) => { const box = now.get(one.id); return box ? { ...one, ...box } : one; }));
    if (!some) seeThese([...now.values()]);
  };
  const turn = (what: 'flip' | 'grey') => { const pics = picked.filter(isIn); if (!pics.length) return; const on = pics.some((one) => !one[what]); change(chosen, (one) => turned(one, what, on)); };
  const layer = (up: boolean) => edit((all) => { const its = all.filter((one) => chosen.has(one.id)), rest = all.filter((one) => !chosen.has(one.id)); return up ? [...rest, ...its] : [...its, ...rest]; });
  const note = () => { const on = picked.some((one) => one.kind === 'text' && !one.note); change(chosen, (one) => { if (one.kind !== 'text' || Boolean(one.note) === on) return one; const { note: _, ...rest } = one; const more = NOTE * one.size * (on ? 1 : -1); return { ...rest, w: Math.max(one.size, one.w + more), ...(on ? { note: true as const } : {}) }; }); };
  const letters = (by: number) => change(chosen, (one) => (one.kind === 'text' ? { ...one, size: one.size * by, w: one.w * by, h: one.h * by } : one));
  const write = (where?: Point) => {
    const size_ = Math.max(unitOf(things) / 15, 15 / sight.get().k);
    const { x, y } = where ? { x: where.x, y: where.y - size_ * 0.7 } : free(size_ * 6, size_ * 1.4);
    const made: BoardText = { id: thingId(), kind: 'text', x, y, w: size_ * 20, h: size_ * 1.4, size: size_, text: '' };
    setFresh(made);
    setEditing(made.id);
    pick([made.id]);
  };
  const paint = (where?: Point) => {
    const [w, h] = [unitOf(things) * 0.5, unitOf(things) * 0.6];
    const { x, y } = where ? { x: where.x - w / 2, y: where.y - h / 2 } : free(w, h);
    const made: BoardColour = { id: thingId(), kind: 'colour', x, y, w, h, colour: '#8c8c88' };
    edit((all) => [...all, made]);
    pick([made.id]);
  };
  const newArrow = (ends: ReturnType<typeof endsOf>, tail?: string, head?: string): BoardArrow => ({ id: thingId(), kind: 'arrow', ...pointing(ends), size: unitOf(things) / 110, ...(tail ? { tail } : {}), ...(head ? { head } : {}) });
  /** From the one to the other of two that are picked; else drawn with the next press. */
  const point = () => {
    const [a, b] = readingOrder(picked).map((i) => picked[i]!);
    if (!a || !b || picked.length > 2 || a.kind === 'arrow' || b.kind === 'arrow') { setTool((was) => (was === 'arrow' ? '' : 'arrow')); pick([]); return; }
    const made = newArrow(joined(a, b), a.id, b.id);
    edit((all) => [...all, made]);
    pick([made.id]);
  };
  const newPart = (box: Box) => {
    const made: BoardPart = { id: thingId(), kind: 'part', ...box, name: words('part'), size: Math.max(unitOf(things) / 15, 13 / sight.get().k) };
    edit((all) => [made, ...all]);
    pick([made.id]);
    setEditing(made.id);
  };
  /** Round what is picked; else drawn with the next press. */
  const part = () => {
    const its = boundsOf(picked.filter((one) => one.kind !== 'arrow'));
    const round = (pad: number): Box => ({ x: its!.x - pad, y: its!.y - pad, w: its!.w + 2 * pad, h: its!.h + 2 * pad });
    /* what stands close beside them is not half in it */
    const others = things.filter((one) => one.kind !== 'arrow' && !chosen.has(one.id));
    if (its) newPart(round([PAD, PAD * 0.7, GAP * 0.7].find((pad) => !others.some((one) => meet(one, round(pad)))) ?? GAP * 0.7)); else setTool((was) => (was === 'part' ? '' : 'part'));
  };
  const tonesOf = (one: BoardThing | undefined): readonly string[] => (one?.kind === 'picture' ? (colours?.made(one.path) ?? []).slice(0, 5).map(([hex]) => String(hex).toLowerCase()).filter((hex) => /^#[0-9a-f]{6}$/.test(hex)) : []);
  const takeTones = (one: BoardThing) => {
    const hexes = tonesOf(one);
    const w = (one.w - GAP * (hexes.length - 1)) / hexes.length;
    /* under it, or, with others there, under all of them */
    const own = { x: one.x, y: one.y + one.h + GAP, w: one.w, h: w * 1.2 }, all = boundsOf(things)!;
    const to = things.some((each) => meet(each, own)) ? { x: all.x, y: all.y + all.h + 2 * GAP } : own;
    const made = hexes.map((colour, i): BoardColour => ({ id: thingId(), kind: 'colour', x: to.x + i * (w + GAP), y: to.y, w, h: w * 1.2, colour }));
    if (to !== own) seeThese([all, { ...own, ...to }]);
    edit((all) => [...all, ...made]);
    pick(made.map((each) => each.id));
  };

  /* ── one looked at by itself, and the next one ── */
  const pictures = React.useMemo(() => { const its = things.filter(isIn); return readingOrder(its).map((i) => its[i]!); }, [things]);
  const lookAt = (one: BoardPicture | undefined) => { if (!one) return; setLooking((was) => ({ id: one.id, before: was?.before ?? sight.get() })); pick([one.id]); glide(fitted(one, size, { room: 28, foot: FOOT, most: Infinity })); };
  const lookOn = (by: number) => { const now = pictures.findIndex((one) => one.id === looking?.id); lookAt(pictures[(now + by + pictures.length) % pictures.length]); };
  const lookBack = () => { if (!looking) return; const { before } = looking; setLooking(null); glide(before); };
  /* taken away meanwhile (undone, or in another window): there is nothing to look at */
  React.useEffect(() => { if (looking && !things.some((one) => one.id === looking.id)) setLooking(null); if (cropping && !things.some((one) => one.id === cropping.id)) setCropping(null); }, [things, looking, cropping]);

  /* ── a part of one ── */
  const cutOut = (one: BoardPicture) => { const box = { x: one.x, y: one.y, w: one.w, h: one.h }; pick([one.id]); setCropping({ id: one.id, whole: wholeOf(box, one.crop, one.flip), box }); };
  const cutDone = (keep = true) => {
    if (cropping && keep) change(new Set([cropping.id]), (one) => {
      if (one.kind !== 'picture') return one;
      const { crop: _, ...rest } = one;
      const crop = cropTo(cropping.whole, cropping.box, one.flip);
      return { ...rest, ...cropping.box, ...(crop ? { crop } : {}) };
    });
    setCropping(null);
  };

  /* ── what comes in ── */
  const bring = async (paths: Promise<readonly string[]>, where?: Point) => {
    const files = await importedPictures(paths);
    if (files.length) showNew(await boardActions.add(id, files.map(toPlace), where));
  };
  const comesIn = (data: DataTransfer): boolean => Boolean(heldCell.get()?.things.some((thing) => thing.kind === 'file')) || isMediaFileDrop(data) || isWebDrop(data);
  const takeIn = (data: DataTransfer, where?: Point): boolean => {
    const held = heldCell.get()?.things.flatMap((thing) => (thing.kind === 'file' ? [thing.file] : []));
    if (held?.length) {
      const files = held.filter(isPicture);
      if (files.length) void boardActions.add(id, files.map(toPlace), where).then(showNew, () => sayError(t('libraryPage.failed'))); else sayError(words('onlySeen'));
      return true;
    }
    const web = fromBrowser(data);
    const { files, folders } = dropped(data);
    if (!web && !files.length && !folders.length) return false;
    void bring(web ? landWeb('files', web, { landing }) : landFiles('files', files.map(named), folders.map((one) => one.file), landing), where).catch(() => sayError(t('libraryPage.failed')));
    return true;
  };

  /* what was put on it from elsewhere a moment ago is picked, and in sight */
  const came = cameCell.use();
  React.useEffect(() => {
    if (came?.board !== id || !size.w) return;
    const its = things.filter((one) => came.ids.includes(one.id));
    if (!its.length) return;
    cameCell.set(null);
    pick(came.ids);
    seeThese(its, 1);
  }, [came, id, things, size]); // eslint-disable-line react-hooks/exhaustive-deps
  /* those let go of here are picked; where they reach out of the window, one steps back as far as is needed */
  const [laid, setLaid] = React.useState<readonly string[] | null>(null);
  const showNew = (ids: readonly string[]) => { pick(ids); setLaid(ids); };
  React.useEffect(() => {
    const all = laid && boundsOf(things.filter((one) => laid.includes(one.id)));
    if (!all) return;
    setLaid(null);
    const now = sight.get(), window_ = { ...onSheet(now, { x: 0, y: 0 }), w: size.w / now.k, h: (size.h - FOOT) / now.k };
    if (had.current && (all.x < window_.x || all.y < window_.y || all.x + all.w > window_.x + window_.w || all.y + all.h > window_.y + window_.h)) seeThese([all, ...things.filter((one) => meet(one, window_))], now.k);
  }, [laid, things]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the first ones on an empty board are seen whole */
  const had = React.useRef(things.length);
  React.useEffect(() => { const before = had.current; had.current = things.length; if (!before && things.some(isIn) && size.w) seeThese(things, 1); }, [things]); // eslint-disable-line react-hooks/exhaustive-deps

  /* what is known of the pictures picked stands at the right, as it does of any file */
  const told = picked.filter(isIn).map((one) => one.path).join('\n');
  React.useEffect(() => {
    const its = [...new Set(told ? told.split('\n') : [])].flatMap((path) => { const file = wall.byPath.get(path); return file ? [fileThing(file)] : []; });
    if (its.length) setPicked({ list: together(its), anchor: its[0]!.key }); else clearPicked();
  }, [told, wall.byPath]);
  React.useEffect(() => () => clearPicked(), []);
  React.useLayoutEffect(() => { desk.order.current = []; }, [desk]);

  /* ── by hand ── */
  const stopNow = React.useRef<(() => void) | null>(null);
  const pan = (event: React.PointerEvent) => {
    const from = { x: event.clientX, y: event.clientY }, view = sight.get();
    const was = hand;
    setHand('held');
    follow(event, (to) => look({ ...view, x: view.x + to.clientX - from.x, y: view.y + to.clientY - from.y }), () => setHand((now) => (now === 'held' ? was : now)));
  };
  const near = (without: ReadonlySet<string>): Box[] => {
    const view = sight.get(), window = { ...onSheet(view, { x: 0, y: 0 }), w: size.w / view.k, h: size.h / view.k };
    /* a part stands in line with parts, what is in it with what is beside it */
    const parts = things.some((one) => one.kind === 'part' && without.has(one.id));
    return things.filter((one) => !without.has(one.id) && one.kind !== 'arrow' && (parts || one.kind !== 'part') && meet(one, window));
  };
  const doing = (stop: () => void, back?: () => void) => { stopNow.current = () => { stopNow.current = null; stop(); setDraft(null); back?.(); }; };

  const moveThem = (event: React.PointerEvent, pressed: BoardThing) => {
    const from = { x: event.clientX, y: event.clientY };
    const more = event.shiftKey || event.metaKey || event.ctrlKey;
    let ids: ReadonlySet<string> = chosen;
    if (more) { const next = new Set(chosen); if (!next.delete(pressed.id)) next.add(pressed.id); ids = next; setChosen(ids); } else if (!chosen.has(pressed.id)) { ids = new Set([pressed.id]); setChosen(ids); }
    if (!ids.has(pressed.id)) return;
    const only = ids;
    ids = going(ids);
    let its: BoardThing[] = things.filter((one) => ids.has(one.id));
    let others: Box[] = [];
    let last: (Draft & { do: 'move' }) | null = null;
    const stop = follow(event, (to) => {
      const { k } = sight.get();
      let [dx, dy] = [to.clientX - from.x, to.clientY - from.y];
      if (!last) {
        if (Math.hypot(dx, dy) < STARTS) return;
        /* with ⌥ it is another one that goes */
        if (to.altKey) { its = twice(its, 0, 0, only); ids = new Set(its.map((one) => one.id)); }
        others = near(ids);
      }
      if (to.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const all = boundsOf(its.some((one) => one.kind !== 'arrow') ? its.filter((one) => one.kind !== 'arrow') : its)!;
      const held = to.metaKey ? { dx: 0, dy: 0, guides: [] } : heldTo({ ...all, x: all.x + dx / k, y: all.y + dy / k }, others, REACH / k);
      last = {
        do: 'move', dx: dx / k + (to.shiftKey && !dx ? 0 : held.dx), dy: dy / k + (to.shiftKey && !dy ? 0 : held.dy),
        guides: held.guides.filter(({ axis }) => !to.shiftKey || (axis === 'x' ? dx : dy)),
      };
      setDraft(last);
    }, (off) => {
      stopNow.current = null;
      setDraft(null);
      /* one of several pressed and let go of: that one alone */
      if (!last) { if (!off && !more && chosen.has(pressed.id) && chosen.size > 1) pick([pressed.id]); return; }
      const done = last;
      if (!off) change(ids, (one) => letGo(drafted(one, done), ids));
    });
    doing(stop);
  };
  /** A part's corner: as large as one likes, and what is in it stays where it is. */
  const sizePart = (event: React.PointerEvent, corner: Corner, one: BoardPart) => {
    const from = { x: event.clientX, y: event.clientY };
    let box: Box = { x: one.x, y: one.y, w: one.w, h: one.h };
    const stop = follow(event, (to) => {
      const { k } = sight.get();
      const [dx, dy] = [(to.clientX - from.x) / k, (to.clientY - from.y) / k], least = 2 * PAD;
      const w = Math.max(least, one.w + (corner.endsWith('w') ? -dx : dx)), h = Math.max(least, one.h + (corner.startsWith('n') ? -dy : dy));
      box = { x: corner.endsWith('w') ? one.x + one.w - w : one.x, y: corner.startsWith('n') ? one.y + one.h - h : one.y, w, h };
      setDraft({ do: 'size', id: one.id, box });
    }, (off) => { stopNow.current = null; setDraft(null); if (!off && (box.w !== one.w || box.h !== one.h)) change(new Set([one.id]), (now) => ({ ...now, ...box })); });
    doing(stop);
  };
  const scaleThem = (event: React.PointerEvent, corner: Corner) => {
    event.preventDefault();
    event.stopPropagation();
    if (alone?.kind === 'part') { sizePart(event, corner, alone); return; }
    const chosen = going(), picked = things.filter((one) => chosen.has(one.id));
    const all = boundsOf(picked)!;
    const others = near(chosen);
    const from = { x: event.clientX, y: event.clientY };
    /* the corner itself, wherever beside it one took hold */
    const hold = { x: corner.endsWith('w') ? all.x : all.x + all.w, y: corner.startsWith('n') ? all.y : all.y + all.h };
    const least = Math.min(1, 12 / Math.min(...picked.flatMap((one) => (one.kind === 'arrow' ? [] : [one.w, one.h]))));
    let last: Draft | null = null;
    const stop = follow(event, (to) => {
      const { k } = sight.get();
      if (!last && Math.hypot(to.clientX - from.x, to.clientY - from.y) < 1) return;
      const to_ = { x: hold.x + (to.clientX - from.x) / k, y: hold.y + (to.clientY - from.y) / k };
      const { k: times, guides } = scaleTo(all, corner, to_, to.metaKey ? [] : others, REACH / k, { middle: to.altKey, least });
      last = { do: 'scale', k: times, anchor: anchorOf(all, corner, to.altKey), guides };
      setDraft(last);
    }, (off) => { stopNow.current = null; setDraft(null); const done = last; if (done && !off) change(chosen, (one) => drafted(one, done)); });
    doing(stop);
  };
  const widen = (event: React.PointerEvent, one: BoardText) => {
    event.preventDefault();
    event.stopPropagation();
    const from = event.clientX;
    let { w } = one;
    const stop = follow(event, (to) => { w = Math.max(one.size * 2, one.w + (to.clientX - from) / sight.get().k); setDraft({ do: 'widen', id: one.id, w }); },
      (off) => { stopNow.current = null; setDraft(null); if (!off && w !== one.w) change(new Set([one.id]), (now) => ({ ...now, w })); });
    doing(stop);
  };
  /** What an arrow holds on to there: the thing under the pointer, over the part it is in. */
  const holdAt = (to: { clientX: number; clientY: number }, but?: string): BoardThing | undefined => {
    const under = document.elementsFromPoint(to.clientX, to.clientY).flatMap((el) => idAt(el) ?? []);
    return under.flatMap((own) => things.find((one) => one.id === own && one.kind !== 'arrow' && own !== but) ?? [])[0];
  };
  const placeOf = (to: { clientX: number; clientY: number }): Box => ({ ...onSheet(sight.get(), at(to)), w: 0, h: 0 });
  const drawArrow = (event: React.PointerEvent) => {
    const tail = holdAt(event), from = placeOf(event);
    const id_ = thingId();
    let arrow: BoardArrow | null = null;
    const stop = follow(event, (to) => {
      if (!arrow && Math.hypot(to.clientX - event.clientX, to.clientY - event.clientY) < STARTS) return;
      const head = holdAt(to, tail?.id);
      arrow = { ...newArrow(joined(tail ?? from, head ?? placeOf(to)), tail?.id, head?.id), id: id_ };
      setDraft({ do: 'point', arrow, ...(head ? { on: head.id } : {}) });
    }, (off) => {
      stopNow.current = null;
      setDraft(null);
      setTool('');
      if (off) return;
      /* pressed without going anywhere: a short one, whose ends one takes where one wants them */
      const made = arrow ?? { ...newArrow({ from, to: { x: from.x + unitOf(things) * 0.6, y: from.y } }), id: id_ };
      edit((all) => [...all, made]);
      pick([made.id]);
    });
    doing(stop, () => setTool(''));
  };
  const takeEnd = (event: React.PointerEvent, one: BoardArrow, end: 'tail' | 'head') => {
    event.preventDefault();
    event.stopPropagation();
    const other = things.find((each) => each.id === one[end === 'head' ? 'tail' : 'head']);
    const ends = endsOf(one), rest = { ...(end === 'head' ? ends.from : ends.to), w: 0, h: 0 };
    let arrow = one;
    const stop = follow(event, (to) => {
      const held = holdAt(to, other?.id), here = held ?? placeOf(to), there = other ?? rest;
      const { tail: _, head: __, ...free } = one;
      const [a, b] = end === 'head' ? [other, held] : [held, other];
      arrow = { ...free, ...pointing(end === 'head' ? joined(there, here) : joined(here, there)), ...(a ? { tail: a.id } : {}), ...(b ? { head: b.id } : {}) };
      setDraft({ do: 'point', arrow, ...(held ? { on: held.id } : {}) });
    }, (off) => { stopNow.current = null; setDraft(null); if (!off && arrow !== one) change(new Set([one.id]), () => arrow); });
    doing(stop);
  };
  const drawPart = (event: React.PointerEvent) => {
    const from = onSheet(sight.get(), at(event));
    let box: Box | null = null;
    const stop = follow(event, (to) => {
      const now = onSheet(sight.get(), at(to));
      if (!box && Math.hypot(to.clientX - event.clientX, to.clientY - event.clientY) < STARTS) return;
      box = { x: Math.min(from.x, now.x), y: Math.min(from.y, now.y), w: Math.abs(now.x - from.x), h: Math.abs(now.y - from.y) };
      setDraft({ do: 'part', box });
    }, (off) => {
      stopNow.current = null;
      setDraft(null);
      setTool('');
      const [w, h] = [unitOf(things) * 2, unitOf(things) * 1.25];
      if (!off) newPart(box && box.w > PAD && box.h > PAD ? box : { ...from, w, h });
    });
    doing(stop, () => setTool(''));
  };
  const boxThem = (event: React.PointerEvent) => {
    const from = onSheet(sight.get(), at(event));
    const kept = event.shiftKey ? chosen : new Set<string>();
    let drawn = false;
    if (!event.shiftKey) pick([]);
    const stop = follow(event, (to) => {
      const now = onSheet(sight.get(), at(to));
      const box = { x: Math.min(from.x, now.x), y: Math.min(from.y, now.y), w: Math.abs(now.x - from.x), h: Math.abs(now.y - from.y) };
      if (!drawn && Math.hypot(box.w, box.h) * sight.get().k < STARTS) return;
      drawn = true;
      setDraft({ do: 'band', box });
      /* a part, once all of it is in there */
      pick([...kept, ...things.filter((one) => (one.kind === 'part' ? one.x > box.x && one.y > box.y && one.x + one.w < box.x + box.w && one.y + one.h < box.y + box.h : meet(one, box))).map((one) => one.id)]);
    }, () => { stopNow.current = null; setDraft(null); });
    doing(stop, () => pick(kept));
  };
  const idAt = (target: EventTarget | null): string | undefined => (target as Element | null)?.closest?.<HTMLElement>('[data-board-thing]')?.dataset.boardThing;
  const thingAt = (target: EventTarget | null): BoardThing | undefined => { const own = idAt(target); return own ? things.find((one) => one.id === own) : undefined; };
  /* what stands over the sheet, and what is drawn elsewhere on the page and only told to it (its menu) */
  const isOver = (target: EventTarget | null): boolean => !root.current?.contains(target as Node | null) || Boolean((target as Element | null)?.closest?.('[data-board-over]'));

  const press = (event: React.PointerEvent) => {
    if (isOver(event.target)) return;
    if (editing && idAt(event.target) === editing) return;
    root.current!.focus({ preventScroll: true });
    if (event.button === 1 || (event.button === 0 && hand)) { event.preventDefault(); pan(event); return; }
    if (event.button !== 0) return;
    if (cropping) { cutDone(); return; }
    /* words being written are done with as one presses beside them */
    if (editing) return;
    const thing = thingAt(event.target);
    if (looking) { pan(event); return; }
    if (tool === 'arrow') { drawArrow(event); return; }
    if (tool === 'part') { drawPart(event); return; }
    if (thing) moveThem(event, thing); else boxThem(event);
  };
  const pressTwice = (event: React.MouseEvent) => {
    if (isOver(event.target) || cropping || editing || tool) return;
    if (looking) { lookBack(); return; }
    const thing = thingAt(event.target);
    if (thing?.kind === 'part' && (event.target as Element).closest('[data-board-name]')) { pick([thing.id]); setEditing(thing.id); } else if (!thing || thing.kind === 'part') write(onSheet(sight.get(), at(event)));
    else if (thing.kind === 'picture') lookAt(thing);
    else if (thing.kind === 'text') { pick([thing.id]); setEditing(thing.id); }
  };

  /* ── by the keys ── */
  const nudge = (dx: number, dy: number) => { const ids = going(); change(ids, (one) => letGo({ ...one, x: one.x + dx, y: one.y + dy }, ids)); };
  const zoomBy = (to: (k: number) => number) => { const view = sight.get(); glide(zoomed(view, to(view.k), { x: size.w / 2, y: size.h / 2 })); };
  /* one letter for each thing that is put on it, as in the bar */
  const LETTERS = { t: () => write(), l: point, s: part };
  const key = (event: KeyboardEvent): boolean => {
    const mod = event.metaKey || event.ctrlKey;
    const letter = event.key.toLowerCase();
    if (event.key === 'Escape' && stopNow.current) { stopNow.current(); return true; }
    if (event.key === 'Escape' && tool) { setTool(''); return true; }
    if (cropping) {
      if (event.key === 'Escape') { cutDone(false); return true; }
      if (event.key === 'Enter') { cutDone(); return true; }
      return !mod;
    }
    if (looking) {
      if (event.key === 'Escape' || event.key === 'Enter') { lookBack(); return true; }
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { lookOn(1); return true; }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { lookOn(-1); return true; }
    }
    if (event.key === ' ') { if (!event.repeat) setHand((was) => was || 'open'); return true; }
    if (mod && !event.altKey) {
      if (letter === 'z') { if (event.shiftKey) boardActions.redo(id); else boardActions.undo(id); return true; }
      if (letter === 'a') { pick(things.map((one) => one.id)); return true; }
      if (letter === 'd') { if (picked.length) twiceThem(); return true; }
      if (letter === 'p') { inOrder(); return true; }
      if (letter === '0') { zoomBy(() => 1); return true; }
      if (letter === '=' || letter === '+') { zoomBy((k) => k * 1.4); return true; }
      if (letter === '-' || letter === '_') { zoomBy((k) => k / 1.4); return true; }
      return false;
    }
    if (event.altKey && event.shiftKey && event.code === 'KeyH') { turn('flip'); return true; }
    if (event.altKey && !event.shiftKey && event.code === 'KeyG') { turn('grey'); return true; }
    if (event.shiftKey && event.code === 'Digit1') { seeAll(); return true; }
    if (event.shiftKey && event.code === 'Digit2') { seeThese(picked.length ? picked : things); return true; }
    if (!event.altKey && !event.shiftKey && letter in LETTERS) { LETTERS[letter as keyof typeof LETTERS](); return true; }
    if (event.key === 'Backspace' || event.key === 'Delete') { takeOff(); return true; }
    if (event.key.startsWith('Arrow') && !event.altKey) {
      const by = (event.shiftKey ? 10 : 1) * Math.max(1, 1 / sight.get().k);
      if (picked.length) nudge(event.key === 'ArrowLeft' ? -by : event.key === 'ArrowRight' ? by : 0, event.key === 'ArrowUp' ? -by : event.key === 'ArrowDown' ? by : 0);
      return true;
    }
    const [first] = picked;
    if (event.key === 'Enter' && picked.length === 1 && first) { if (first.kind === 'text' || first.kind === 'part') setEditing(first.id); else if (first.kind === 'picture') lookAt(first); return true; }
    /* with nothing picked it is the page's own: a step back */
    if (event.key === 'Escape' && chosen.size) { pick([]); return true; }
    return false;
  };
  const pasteWords = (text: string) => {
    const to = middle();
    const size_ = unitOf(things) / 15;
    const made: BoardText = { id: thingId(), kind: 'text', x: to.x - size_ * 10, y: to.y, w: size_ * 20, h: size_ * 1.4, size: size_, text: text.slice(0, 5000) };
    edit((all) => [...all, made]);
    pick([made.id]);
  };
  const copied = (): readonly BoardThing[] => { const ids = going(); return things.filter((one) => ids.has(one.id)); };
  const keys = React.useRef({ key, takeIn, copied, takeOff, twice, pasteWords, middle });
  keys.current = { key, takeIn, copied, takeOff, twice, pasteWords, middle };
  React.useEffect(() => {
    /* the keyboard is this board's: in it, or nowhere, with nothing open over the page */
    const mine = (event: Event) => {
      const from = event.target as Element | null;
      if (event.defaultPrevented || placeInFront() !== place || isTypingTarget(from) || largeCell.get() || document.querySelector('[role="dialog"][aria-modal="true"], .of-menu, [data-popover-panel]')) return false;
      if (root.current?.contains(from)) return true;
      return place === 'page' && (from === document.body || Boolean(from?.closest?.('[data-library-page]') && !from.closest('[data-library-column]')));
    };
    const down = (event: KeyboardEvent) => { if (event.isComposing || !mine(event) || !keys.current.key(event)) return; event.preventDefault(); event.stopPropagation(); };
    const up = (event: KeyboardEvent) => { if (event.key === ' ') setHand((was) => (was === 'open' ? '' : was)); };
    const away = () => setHand('');
    const copy = (event: ClipboardEvent) => {
      const { copied: all, takeOff: cut } = keys.current, its = all();
      if (!its.length || !event.clipboardData || !mine(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.clipboardData.setData(COPIED, JSON.stringify(its));
      event.clipboardData.setData('text/plain', its.flatMap((one) => (one.kind === 'text' ? [one.text] : one.kind === 'colour' ? [one.colour] : one.kind === 'part' ? [one.name] : [])).join('\n'));
      if (event.type === 'cut') cut();
    };
    const paste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || !mine(event)) return;
      const own = data.getData(COPIED);
      const said = data.getData('text/plain').trim();
      if (own) {
        try { const its = JSON.parse(own) as BoardThing[]; const all = boundsOf(its); const to = keys.current.middle(); if (all) keys.current.twice(its, to.x - all.x - all.w / 2, to.y - all.y - all.h / 2); } catch { /* not ours after all */ }
      } else if (!keys.current.takeIn(data)) { if (!said) return; keys.current.pasteWords(said); }
      event.preventDefault();
      event.stopPropagation();
    };
    const on = [['keydown', down], ['keyup', up], ['copy', copy], ['cut', copy], ['paste', paste]] as const;
    /* on the window: before the page's own keys (Keys), which are on the document */
    for (const [name, hear] of on) window.addEventListener(name, hear as (event: Event) => void, true);
    window.addEventListener('blur', away);
    return () => { for (const [name, hear] of on) window.removeEventListener(name, hear as (event: Event) => void, true); window.removeEventListener('blur', away); };
  }, [id, place]);

  /* ── what can be done, over a thing and with a right click ── */
  const fileOf = (one: BoardThing | undefined): OwnFile | undefined => (one?.kind === 'picture' ? wall.byPath.get(one.path) : undefined);
  const swap = (one: BoardArrow) => change(new Set([one.id]), () => { const { tail, head, ...free } = one, { from, to } = endsOf(one); return { ...free, ...pointing({ from: to, to: from }), ...(head ? { tail: head } : {}), ...(tail ? { head: tail } : {}) }; });
  const actions = (): ContextMenuEntry[] => {
    const file = fileOf(alone);
    const from = file?.from?.page ?? file?.from?.file;
    return [
      ...(alone?.kind === 'picture' ? [
        { id: 'look', icon: <Eye size={14} />, label: words('look'), onSelect: () => lookAt(alone) },
        { id: 'crop', icon: <CropIcon size={14} />, label: words('crop'), disabled: !file, onSelect: () => cutOut(alone) },
      ] : []),
      ...(alone?.kind === 'text' ? [
        { id: 'bigger', icon: <AArrowUp size={14} />, label: words('bigger'), onSelect: () => letters(1.5) },
        { id: 'smaller', icon: <AArrowDown size={14} />, label: words('smaller'), onSelect: () => letters(1 / 1.5) },
        { id: 'note', icon: <StickyNote size={14} />, label: words('note'), ...(alone.note ? { checked: true } : {}), onSelect: note },
      ] : []),
      ...(alone?.kind === 'part' ? [
        { id: 'name', icon: <Pencil size={14} />, label: words('rename'), onSelect: () => setEditing(alone.id) },
        { id: 'tidy', icon: <LayoutGrid size={14} />, label: words('tidy'), shortcut: shortcutHint('P', { mod: true }), onSelect: inOrder },
      ] : []),
      ...(alone?.kind === 'arrow' ? [{ id: 'swap', icon: <ArrowLeftRight size={14} />, label: words('swap'), onSelect: () => swap(alone) }] : []),
      ...(picked.some(isIn) ? [
        { id: 'flip', icon: <FlipHorizontal2 size={14} />, label: words('flip'), shortcut: '⌥⇧H', onSelect: () => turn('flip') },
        { id: 'grey', icon: <Contrast size={14} />, label: words('grey'), shortcut: '⌥G', onSelect: () => turn('grey') },
      ] : []),
      ...(picked.length > 1 ? [{ id: 'tidy', icon: <LayoutGrid size={14} />, label: words('tidy'), shortcut: shortcutHint('P', { mod: true }), onSelect: inOrder }, { id: 'part', icon: <Group size={14} />, label: words('part'), shortcut: 'S', onSelect: part }] : []),
      ...(picked.some((one) => LAYER[one.kind] === 1) ? [
        ...(alone?.kind === 'colour' ? [] : [{ id: 'line-layer', separator: true as const }]),
        { id: 'front', icon: <ArrowUpToLine size={14} />, label: words('front'), onSelect: () => layer(true) },
        { id: 'behind', icon: <ArrowDownToLine size={14} />, label: words('behind'), onSelect: () => layer(false) },
      ] : []),
      ...(alone?.kind === 'picture' ? [
        { id: 'line-file', separator: true as const },
        { id: 'cover', icon: <Images size={14} />, label: words('cover'), ...(board.cover === alone.id ? { checked: true } : {}), onSelect: () => void boardActions.about(id, { cover: board.cover === alone.id ? null : alone.id }) },
        ...(tonesOf(alone).length ? [{ id: 'tones', icon: <Palette size={14} />, label: words('tones'), onSelect: () => takeTones(alone) }] : []),
        ...(file ? [{ id: 'files', icon: <FolderOpen size={14} />, label: words('inFiles'), onSelect: () => showInFolder(file.path) }] : []),
        ...(from ? [{ id: 'source', icon: <ExternalLink size={14} />, label: words('source'), onSelect: () => { window.open(from, '_blank', 'noopener'); } }] : []),
      ] : []),
      { id: 'line-off', separator: true },
      { id: 'twice', icon: <Copy size={14} />, label: words('twice'), shortcut: shortcutHint('D', { mod: true }), onSelect: twiceThem },
      { id: 'off', icon: <Trash2 size={14} />, label: words('off'), shortcut: '⌫', onSelect: takeOff },
    ];
  };
  const roomFor = (where: Point): ContextMenuEntry[] => [
    { id: 'pick', icon: <ImagePlus size={14} />, label: words('pick'), onSelect: onPick },
    { id: 'text', icon: <Type size={14} />, label: words('text'), onSelect: () => write(where) },
    { id: 'part', icon: <Group size={14} />, label: words('part'), onSelect: () => newPart({ ...where, w: unitOf(things) * 2, h: unitOf(things) * 1.25 }) },
    { id: 'colour', icon: <Palette size={14} />, label: words('colour'), onSelect: () => paint(where) },
    ...(things.length ? [
      { id: 'line', separator: true as const },
      { id: 'tidy', icon: <LayoutGrid size={14} />, label: words('tidy'), shortcut: shortcutHint('P', { mod: true }), onSelect: inOrder },
      { id: 'all', icon: <Maximize size={14} />, label: words('all'), shortcut: '⇧1', onSelect: seeAll },
    ] : []),
  ];

  const ratio = window.devicePixelRatio || 1;
  const view = { ...onSheet(seen, { x: 0, y: 0 }), w: size.w / seen.k, h: size.h / seen.k };
  /* what is just out of sight is there already as one gets to it */
  const wide = { x: view.x - view.w * 0.6, y: view.y - view.h * 0.6, w: view.w * 2.2, h: view.h * 2.2 };
  /* as it is drawn: what is being done by hand is done, and the arrows follow */
  const drawn = React.useMemo(() => {
    const ids = withInside(chosen, things);
    const now = draft?.do === 'move' || draft?.do === 'scale' ? things.map((one) => (ids.has(one.id) ? letGo(drafted(one, draft), draft.do === 'move' ? ids : new Set(things.map((each) => each.id))) : one)) : draft ? things.map((one) => drafted(one, draft)) : things;
    const more: BoardThing[] = [...(fresh ? [fresh] : []), ...(draft?.do === 'point' && !things.some((one) => one.id === draft.arrow.id) ? [draft.arrow] : [])];
    return [...settled([...now, ...more])].sort((a, b) => LAYER[a.kind] - LAYER[b.kind]);
  }, [things, draft, fresh, chosen]);
  const nowOf = new Map(drawn.map((one) => [one.id, one])), keptAs = new Map(things.map((one) => [one.id, one]));
  const cropped = cropping && things.find((one): one is BoardPicture => one.id === cropping.id && one.kind === 'picture');
  const calm = !draft && !looking && !cropping && !editing && picked.length > 0;
  /* a picture whose shape was not known as it was put on takes its own */
  const shaped = React.useCallback((own: string, shape: number) => boardActions.edit(id, (all) => {
    const one = all.find((each) => each.id === own);
    if (one?.kind !== 'picture' || one.crop || Math.abs(one.w / one.h / shape - 1) < 0.03) return all;
    return all.map((each) => (each === one ? { ...each, w: each.h * shape } : each));
  }, false), [id]);
  const measured = React.useCallback((own: string, h: number) => boardActions.edit(id, (all) => (all.some((each) => each.id === own && Math.abs(each.h - h) > 0.5) ? all.map((each) => (each.id === own ? { ...each, h } : each)) : all), false), [id]);
  const named_ = (one: BoardPart, name: string) => { setEditing(null); if (name !== one.name) change(new Set([one.id]), (each) => ({ ...each, name } as BoardThing)); };
  const written = (one: BoardText, text: string, w: number, h: number) => {
    setEditing(null);
    setFresh(null);
    const said = text.replace(/\s+$/, '');
    if (one === fresh) { if (said) edit((all) => [...all, { ...one, text: said, w, h }]); else pick([]); return; }
    if (!said) { edit((all) => all.filter((each) => each.id !== one.id)); pick([]); } else if (said !== one.text) change(new Set([one.id]), (each) => ({ ...each, text: said, w, h } as BoardThing));
  };

  return (
    <div ref={root} className={css.sheet} tabIndex={-1} data-board={id} data-hand={hand || undefined} data-tool={tool || undefined} data-over={over || undefined} data-looking={looking ? '' : undefined}
      onPointerDown={press} onDoubleClick={pressTwice}
      onContextMenu={(event) => {
        if (isOver(event.target) || editing || cropping) return;
        event.preventDefault();
        event.stopPropagation();
        const thing = thingAt(event.target);
        const ids = !thing ? [] : chosen.has(thing.id) ? [...chosen] : [thing.id];
        if (!looking) pick(ids);
        setMenu({ x: event.clientX, y: event.clientY, ids: looking ? [looking.id] : ids, at: onSheet(sight.get(), at(event)) });
      }}
      onDragOver={(event) => { if (!comesIn(event.dataTransfer)) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => { setOver(false); if (!comesIn(event.dataTransfer)) return; event.preventDefault(); event.stopPropagation(); takeIn(event.dataTransfer, onSheet(sight.get(), at(event))); }}>
      <div ref={world} className={css.world} data-board-world="">
        {drawn.map((now) => {
          const thing = keptAs.get(now.id) ?? now;
          const quiet = Boolean(looking && looking.id !== thing.id);
          if (now.kind === 'part') return <PartAt key={now.id} part={now} x={now.x} y={now.y} w={now.w} h={now.h} k={seen.k} quiet={quiet} editing={editing === now.id} onDone={(name) => named_(now, name)} />;
          if (now.kind === 'arrow') return <ArrowAt key={now.id} arrow={now} k={seen.k} quiet={quiet} />;
          if (thing.kind === 'text') return <TextAt key={thing.id} thing={thing} x={now.x} y={now.y} w={now.w} size={now.kind === 'text' ? now.size : thing.size} held={Boolean(draft)} quiet={quiet} editing={editing === thing.id} onDone={(text, w, h) => written(thing, text, w, h)} onMeasured={measured} />;
          if (thing.kind === 'colour') return <ColourAt key={thing.id} id={thing.id} colour={thing.colour} x={now.x} y={now.y} w={now.w} h={now.h} quiet={quiet} />;
          if (thing.kind !== 'picture') return null;
          const file = wall.byPath.get(thing.path);
          return (
            <PictureAt key={thing.id} thing={thing} x={now.x} y={now.y} w={now.w} h={now.h} quiet={quiet} hidden={cropping?.id === thing.id} file={file} gone={!file && wall.ready} says={words('gone')} onShape={shaped}
              src={file && !file.link?.missing && meet(thing, wide) ? boardPicture(file, (thing.w / (thing.crop?.w ?? 1)) * seen.k * ratio) : undefined} />
          );
        })}
      </div>
      <Over sight={sight} size={size} boxes={looking || cropping ? [] : picked.flatMap((one) => nowOf.get(one.id) ?? [])} guides={draft && 'guides' in draft ? draft.guides : []} band={draft?.do === 'band' || draft?.do === 'part' ? draft.box : null}
        {...(alone?.kind === 'part' ? { lift: Math.max(alone.size * seen.k, 11) * 1.75 } : {})} {...(draft?.do === 'point' && draft.on && nowOf.has(draft.on) ? { on: nowOf.get(draft.on)! } : {})} {...(alone?.kind === 'arrow' && !draft ? { arrow: alone, onEnd: (event: React.PointerEvent, end: 'tail' | 'head') => takeEnd(event, alone, end) } : {})}
        {...(calm && picked.some((one) => one.kind !== 'arrow') ? { onCorner: scaleThem, ...(alone?.kind === 'text' ? { onSide: (event: React.PointerEvent) => widen(event, alone) } : {}) } : {})}
        bar={calm && !menu ? <>
          {alone?.kind === 'picture' ? <>
            <Act label={words('crop')} id="crop" off={!fileOf(alone)} onPress={() => cutOut(alone)}><CropIcon size={15} strokeWidth={1.7} /></Act>
            <Act label={words('look')} id="look" onPress={() => lookAt(alone)}><Eye size={15} strokeWidth={1.7} /></Act>
          </> : null}
          {alone?.kind === 'text' ? <>
            <Act label={words('smaller')} id="smaller" onPress={() => letters(1 / 1.5)}><AArrowDown size={16} strokeWidth={1.7} /></Act>
            <Act label={words('bigger')} id="bigger" onPress={() => letters(1.5)}><AArrowUp size={16} strokeWidth={1.7} /></Act>
            <Act label={words('note')} id="note" on={Boolean(alone.note)} onPress={note}><StickyNote size={15} strokeWidth={1.7} /></Act>
          </> : null}
          {alone?.kind === 'part' ? <Act label={words('rename')} id="name" onPress={() => setEditing(alone.id)}><Pencil size={15} strokeWidth={1.7} /></Act> : null}
          {alone?.kind === 'arrow' ? <Act label={words('swap')} id="swap" onPress={() => swap(alone)}><ArrowLeftRight size={15} strokeWidth={1.7} /></Act> : null}
          {alone?.kind === 'colour' ? <Tint colour={alone.colour} says={words('colour')} dropper={words('dropper')} onColour={(colour, first) => edit((all) => all.map((each) => (each.id === alone.id && each.kind === 'colour' ? { ...each, colour } : each)), first)} /> : null}
          {picked.length > 1 || alone?.kind === 'part' ? <Act label={words('tidy')} id="tidy" onPress={inOrder}><LayoutGrid size={15} strokeWidth={1.7} /></Act> : null}
          {picked.length > 1 ? <Act label={words('part')} id="part" onPress={part}><Group size={15} strokeWidth={1.7} /></Act> : null}
          {picked.length === 2 && picked.every((one) => one.kind !== 'arrow') ? <Act label={words('arrow')} id="arrow" onPress={point}><MoveUpRight size={15} strokeWidth={1.7} /></Act> : null}
          <Act label={words('more')} id="more" onPress={(from) => { const box = from.getBoundingClientRect(); setMenu({ x: box.left, y: box.bottom + 6, ids: [...chosen], at: { x: 0, y: 0 } }); }}><Ellipsis size={15} strokeWidth={1.8} /></Act>
        </> : null}>
        {cropping && cropped ? <Cut sight={sight} cropping={cropping} thing={cropped} src={((file) => (file ? boardPicture(file, cropping.whole.w * seen.k * ratio) : undefined))(fileOf(cropped))}
          onBox={(box) => setCropping({ ...cropping, box })} onDone={() => cutDone()} onWhole={() => setCropping({ ...cropping, box: cropping.whole })} says={{ done: words('done'), whole: words('uncropped') }} /> : null}
      </Over>
      {drawn.length || draft ? null : <Empty onPick={onPick} onImport={onImport} />}
      {looking ? (
        <div className={css.bar} role="toolbar" data-board-over="" data-board-looking="" onMouseDown={(event) => event.preventDefault()}>
          <button type="button" aria-label={words('before')} data-board-act="before" onClick={() => lookOn(-1)}><ChevronLeft size={16} strokeWidth={1.7} aria-hidden /></button>
          <small>{pictures.findIndex((each) => each.id === looking.id) + 1} / {pictures.length}</small>
          <button type="button" aria-label={words('after')} data-board-act="after" onClick={() => lookOn(1)}><ChevronRight size={16} strokeWidth={1.7} aria-hidden /></button>
          <i aria-hidden />
          <button type="button" data-board-act="back" onClick={lookBack}><X size={15} strokeWidth={1.7} aria-hidden /><span>{words('done')}</span></button>
        </div>
      ) : <>
        <div className={css.bar} role="toolbar" aria-label={words('boards')} data-board-over="" data-board-bar="" onMouseDown={(event) => event.preventDefault()}>
          <Tool id="picture" says={words('picture')} onPress={onPick}><ImagePlus size={15} strokeWidth={1.7} aria-hidden /></Tool>
          <Tool id="text" says={words('text')} hint="T" onPress={() => write()}><Type size={15} strokeWidth={1.7} aria-hidden /></Tool>
          <Tool id="arrow" says={words('arrow')} hint="L" on={tool === 'arrow'} onPress={point}><MoveUpRight size={15} strokeWidth={1.7} aria-hidden /></Tool>
          <Tool id="part" says={words('part')} hint="S" on={tool === 'part'} onPress={part}><Group size={15} strokeWidth={1.7} aria-hidden /></Tool>
          <Tool id="colour" says={words('colour')} onPress={() => paint()}><Palette size={15} strokeWidth={1.7} aria-hidden /></Tool>
          <i aria-hidden />
          <Tool id="tidy" says={words('tidy')} hint={shortcutHint('P', { mod: true })} off={!things.length} onPress={inOrder}><LayoutGrid size={15} strokeWidth={1.7} aria-hidden /></Tool>
        </div>
        {things.length ? <Zoom sight={sight} onZoom={(times) => zoomBy((k) => k * times)} onWhole={() => zoomBy(() => 1)} onAll={seeAll} /> : null}
      </>}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.ids.length ? actions() : roomFor(menu.at)} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/* ── each thing ── */

const placed = (x: number, y: number, w: number, h: number): React.CSSProperties => ({ transform: `translate(${x}px, ${y}px)`, width: w, height: h });
const lookOf = ({ flip, grey }: BoardPicture): React.CSSProperties => ({ ...(flip ? { transform: 'scaleX(-1)' } : {}), ...(grey ? { filter: 'grayscale(1)' } : {}) });

const PictureAt = React.memo(function PictureAt({ thing, x, y, w, h, quiet, hidden, file, src, gone, says, onShape }: Box & {
  thing: BoardPicture; quiet: boolean; hidden: boolean; file: OwnFile | undefined; src: string | undefined; gone: boolean; says: string; onShape: (id: string, shape: number) => void;
}) {
  const shown = useMediaImage(src, true, 'visible');
  const [over, setOver] = React.useState(false);
  const plays = useWait(over && file?.kind === 'video' && !file.link?.missing && Boolean(src), 180);
  const { crop } = thing;
  const part: React.CSSProperties = crop ? { left: `${(-crop.x / crop.w) * 100}%`, top: `${(-crop.y / crop.h) * 100}%`, width: `${100 / crop.w}%`, height: `${100 / crop.h}%` } : {};
  const away = gone || Boolean(file?.link?.missing);
  return (
    <div className={css.picture} style={placed(x, y, w, h)} data-board-thing={thing.id} data-kind="picture" data-path={thing.path} data-quiet={quiet || undefined} data-gone={away || undefined} hidden={hidden}
      title={away ? `${thing.path.split('/').at(-1)}\n${says}` : undefined} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      {away ? (gone ? <ImageOff size={24} strokeWidth={1.4} aria-hidden /> : <HardDrive size={24} strokeWidth={1.4} aria-hidden />) : (
        <span style={lookOf(thing)}>
          {shown && src ? <img src={shown} alt={file?.name ?? ''} style={part} draggable={false} decoding="async" onLoad={(event) => { const { naturalWidth, naturalHeight } = event.currentTarget; if (naturalWidth && naturalHeight) onShape(thing.id, naturalWidth / naturalHeight); }} /> : null}
          {plays && file ? <video src={savedSources.file(file)} style={part} autoPlay muted loop playsInline /> : null}
        </span>
      )}
    </div>
  );
});

const ColourAt = React.memo(function ColourAt({ id, colour, x, y, w, h, quiet }: Box & { id: string; colour: string; quiet: boolean }) {
  return <div className={css.colour} style={{ ...placed(x, y, w, h), fontSize: Math.min(h * 0.1, w * 0.15) }} data-board-thing={id} data-kind="colour" data-quiet={quiet || undefined}><i style={{ background: colour }} /><span>{colour.slice(1).toUpperCase()}</span></div>;
});

/** A card's edges to both sides of the words on it, in letters. */
const NOTE = 1.6;

function TextAt({ thing, x, y, w, size, held, quiet, editing, onDone, onMeasured }: {
  thing: BoardText; x: number; y: number; w: number; size: number; held: boolean; quiet: boolean; editing: boolean; onDone: (text: string, w: number, h: number) => void; onMeasured: (id: string, h: number) => void;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const done = React.useRef(onDone);
  done.current = onDone;
  React.useLayoutEffect(() => { if (!held && !editing && thing.text) onMeasured(thing.id, box.current!.offsetHeight); }, [thing, w, size, held, editing, onMeasured]);
  /* one broken to a width keeps to it; else it is as wide as its lines are */
  const breaks = Boolean(thing.text) && thing.h - (thing.note ? NOTE * thing.size : 0) > thing.text.split('\n').length * thing.size * 1.4 * 1.2;
  React.useLayoutEffect(() => {
    const el = box.current!;
    if (!editing) return undefined;
    el.textContent = thing.text;
    el.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    const end = () => { const text = el.innerText.replace(/\u00a0/g, ' '); done.current(text, Math.ceil(Number.parseFloat(getComputedStyle(el).width)) + 1, el.offsetHeight); };
    el.addEventListener('blur', end, { once: true });
    return () => el.removeEventListener('blur', end);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const wide: React.CSSProperties = !editing ? { width: w } : breaks ? { width: w } : { width: 'max-content', maxWidth: Math.max(w, size * 20), minWidth: size * 0.6 };
  return (
    <div key={editing ? 'written' : 'read'} ref={box} className={css.text} data-board-thing={thing.id} data-kind="text" data-note={thing.note || undefined} data-quiet={quiet || undefined} data-editing={editing || undefined} style={{ transform: `translate(${x}px, ${y}px)`, fontSize: size, ...wide }}
      {...(editing ? {
        contentEditable: 'plaintext-only' as const, suppressContentEditableWarning: true, role: 'textbox', 'aria-multiline': true, spellCheck: false,
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
          event.stopPropagation();
          if (!event.nativeEvent.isComposing && (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey)))) { event.preventDefault(); event.currentTarget.blur(); }
        },
      } : {})}>
      {editing ? null : thing.text}
    </div>
  );
}

/* ── the lines over them, as thin however large the sheet is ── */

const CORNERS: readonly Corner[] = ['nw', 'ne', 'sw', 'se'];
interface Spot { left: number; top: number; width: number; height: number }
const inWindow = (box: Box, { x, y, k }: View): Spot => ({ left: box.x * k + x, top: box.y * k + y, width: box.w * k, height: box.h * k });

function Over({ sight, size, boxes, guides, band, lift = 0, on, arrow, onEnd, onCorner, onSide, bar, children }: {
  sight: Sight; size: { w: number; h: number }; boxes: readonly Box[]; guides: readonly Guide[]; band: Box | null;
  /** what stands over what is picked (px): its bar is over that too */
  lift?: number;
  /** what an arrow would hold on to; the arrow that is picked, with its ends to take hold of */
  on?: Box; arrow?: BoardArrow; onEnd?: (event: React.PointerEvent, end: 'tail' | 'head') => void;
  onCorner?: (event: React.PointerEvent, corner: Corner) => void; onSide?: (event: React.PointerEvent) => void; bar: React.ReactNode; children?: React.ReactNode;
}) {
  const view = React.useSyncExternalStore(sight.subscribe, sight.get);
  const all = boundsOf(boxes);
  const around = all && inWindow(all, view);
  const spot = around && {
    left: Math.min(Math.max(around.left + around.width / 2, 84), Math.max(84, size.w - 84)),
    top: around.top - lift > 56 ? around.top - lift - 46 : Math.min(around.top + around.height + 10, size.h - 100),
  };
  /* scrolled away from what is picked, its bar is not in the way of what is there */
  const inSight = around && around.left < size.w && around.top < size.h && around.left + around.width > 0 && around.top + around.height > 0;
  return (
    <div className={css.lines}>
      {boxes.length > 1 ? boxes.map((box, i) => <span key={i} className={css.each} style={inWindow(box, view)} />) : null}
      {on ? <span className={css.on} style={inWindow(on, view)} /> : null}
      {arrow ? (['tail', 'head'] as const).map((end) => { const { from, to } = endsOf(arrow), spot_ = inWindow({ ...(end === 'tail' ? from : to), w: 0, h: 0 }, view), way = Math.atan2(to.y - from.y, to.x - from.x), past = end === 'head' ? 10 : 0; /* past its head, which stays to be seen */ return <i key={end} className={css.end} data-board-over="" data-end={end} style={{ left: spot_.left + Math.cos(way) * past, top: spot_.top + Math.sin(way) * past }} onPointerDown={(event) => { if (event.button === 0) onEnd?.(event, end); }} />; }) : around ? (
        <div className={css.around} style={around} data-board-picked={boxes.length}>
          {onCorner ? CORNERS.map((corner) => <i key={corner} data-board-over="" data-corner={corner} onPointerDown={(event) => { if (event.button === 0) onCorner(event, corner); }} />) : null}
          {onSide ? <i data-board-over="" data-side="" onPointerDown={(event) => { if (event.button === 0) onSide(event); }} /> : null}
        </div>
      ) : null}
      {guides.map(({ axis, at, from, to, gap }, i) => {
        const x = axis === 'x';
        const zero = x ? view.x : view.y, side = x ? view.y : view.x;
        const [start, end] = [from * view.k + side, to * view.k + side];
        if (gap) { const [a, b] = [gap.from * view.k + zero, gap.to * view.k + zero]; return <span key={i} className={css.gap} data-axis={axis} style={x ? { left: a, width: b - a, top: start, height: end - start } : { top: a, height: b - a, left: start, width: end - start }} />; }
        const on = at * view.k + zero;
        return <span key={i} className={css.guide} data-axis={axis} style={x ? { left: on, top: start, height: end - start } : { top: on, left: start, width: end - start }} />;
      })}
      {band ? <span className={css.band} style={inWindow(band, view)} /> : null}
      {bar && spot && inSight ? <div className={css.acts} role="toolbar" style={spot} data-board-over="" data-board-acts="" onMouseDown={(event) => event.preventDefault()}>{bar}</div> : null}
      {children}
    </div>
  );
}

/** In the bar at the foot: its mark and, where there is room, its word. */
function Tool({ id, says, hint, on, off = false, onPress, children }: { id: string; says: string; hint?: string; on?: boolean; off?: boolean; onPress: () => void; children: React.ReactNode }) {
  return <Tooltip label={hint ? `${says}  ${hint}` : says} side="top"><button type="button" aria-label={says} {...(on === undefined ? {} : { 'aria-pressed': on })} disabled={off} data-board-act={id} onClick={onPress}>{children}<span>{says}</span></button></Tooltip>;
}
function Act({ label, id, on, off = false, onPress, children }: { label: string; id: string; on?: boolean; off?: boolean; onPress: (from: HTMLElement) => void; children: React.ReactNode }) {
  return <Tooltip label={label} side="top"><button type="button" aria-label={label} {...(on === undefined ? {} : { 'aria-pressed': on })} disabled={off} data-board-act={id} onClick={(event) => onPress(event.currentTarget)}>{children}</button></Tooltip>;
}

/** The colour of a swatch: chosen in Studio's picker, or taken from a picture. `first`: a step to go back from; what follows while it is being chosen is the same step. */
function Tint({ colour, says, dropper, onColour }: { colour: string; says: string; dropper: string; onColour: (colour: string, first: boolean) => void }) {
  const [open, setOpen] = React.useState(false);
  const going = React.useRef(false);
  const put = (next: string, more: boolean) => { onColour(next, !going.current); going.current = more; };
  const Dropper = (window as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
  /* what is pressed in the picker is the picker's: the board under it neither picks nor moves anything, and its field can be typed in */
  const keep = (event: React.SyntheticEvent) => event.stopPropagation();
  return <>
    <span className={css.tint} onMouseDown={keep} onPointerDown={keep} onDoubleClick={keep}>
      <Popover open={open} onOpenChange={setOpen} placement="auto" clampToViewport trigger={(
        <Tooltip label={says} side="top"><button type="button" data-board-act="tint" aria-label={says} aria-haspopup="dialog" aria-expanded={open}><i style={{ background: colour }} /></button></Tooltip>
      )}>
        <ColorPicker label={says} value={colour} opaque onPreview={(next) => put(next, true)} onCommit={(next) => put(next, false)} onClose={() => setOpen(false)} />
      </Popover>
    </span>
    {Dropper ? <Act label={dropper} id="dropper" onPress={() => void new Dropper().open().then(({ sRGBHex }) => { if (/^#[0-9a-f]{6}$/i.test(sRGBHex)) onColour(sRGBHex.toLowerCase(), true); }, () => {})}><Pipette size={15} strokeWidth={1.7} /></Act> : null}
  </>;
}

/* ── cutting one ── */

const EDGES = ['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se'] as const;
function Cut({ sight, cropping: { whole, box }, thing, src, onBox, onDone, onWhole, says }: {
  sight: Sight; cropping: Cropping; thing: BoardPicture; src: string | undefined; onBox: (box: Box) => void; onDone: () => void; onWhole: () => void; says: { done: string; whole: string };
}) {
  const view = React.useSyncExternalStore(sight.subscribe, sight.get);
  const shown = useMediaImage(src, true, 'visible');
  const on = inWindow(whole, view), cut = inWindow(box, view);
  const hold = (event: React.PointerEvent, edge: (typeof EDGES)[number] | '') => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const from = { x: event.clientX, y: event.clientY }, was = box;
    const least = 24 / sight.get().k;
    follow(event, (to) => {
      const { k } = sight.get();
      const dx = (to.clientX - from.x) / k, dy = (to.clientY - from.y) / k;
      if (!edge) { onBox({ ...was, x: Math.min(Math.max(was.x + dx, whole.x), whole.x + whole.w - was.w), y: Math.min(Math.max(was.y + dy, whole.y), whole.y + whole.h - was.h) }); return; }
      let [left, top, right, bottom] = [was.x, was.y, was.x + was.w, was.y + was.h];
      if (edge.includes('w')) left = Math.max(whole.x, Math.min(left + dx, right - least));
      if (edge.includes('e')) right = Math.min(whole.x + whole.w, Math.max(right + dx, left + least));
      if (edge.includes('n')) top = Math.max(whole.y, Math.min(top + dy, bottom - least));
      if (edge.includes('s')) bottom = Math.min(whole.y + whole.h, Math.max(bottom + dy, top + least));
      onBox({ x: left, y: top, w: right - left, h: bottom - top });
    }, () => {});
  };
  return (
    <div data-board-over="" data-board-cut="">
      <div className={css.whole} style={on}>
        {shown ? <img src={shown} alt="" draggable={false} style={lookOf(thing)} /> : null}
        <span style={{ left: cut.left - on.left, top: cut.top - on.top, width: cut.width, height: cut.height }} />
      </div>
      <div className={css.cut} style={cut} onPointerDown={(event) => hold(event, '')} onDoubleClick={onDone}>{EDGES.map((edge) => <i key={edge} data-edge={edge} onPointerDown={(event) => hold(event, edge)} />)}</div>
      <div className={css.acts} role="toolbar" data-words="" style={{ left: cut.left + cut.width / 2, top: cut.top + cut.height + 12 }} onMouseDown={(event) => event.preventDefault()}>
        <button type="button" data-board-act="whole" onClick={onWhole}>{says.whole}</button>
        <button type="button" data-board-act="cut" data-main="" onClick={onDone}>{says.done}</button>
      </div>
    </div>
  );
}
