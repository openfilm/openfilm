/**
 * What goes with something in the footage, as the inspector offers it: a mask with what is under it (the Mask page's
 * Tracking). The footage is read on this computer (studio/server/follow.mjs), from the playhead to both ends of the
 * clip, and what comes of it are keyframes like any other (lib/follow-clip), written as one change: one step to undo.
 */
import * as React from 'react';
import { Maximize2, Move } from 'lucide-react';

import { filmApi, formatTimecode, localMsOf, MASK_FIELDS, partEndMs, sourceMsAt, type Mask, type Motion, type TimelineBlock } from '@openfilm/film/page';
import type { FollowEnd, FollowPlace, FollowWhat } from 'openfilm/studio';
import { useT } from 'openfilm/studio/react';
import { areaOf, evened, followPieces, maskFollowed, regionIn, stepsIn, stepsWithin, type FollowParts, type Region, type Shown, type Step } from '../lib/follow-clip';
import type { ClipKeys } from '../lib/clip-keys';
import { positionOf } from '../lib/stage-crop';
import { flipIn } from '../lib/flip-look';
import type { Look } from '../lib/look';
import { MIXED, Note, Progress, RotateGlyph, Section, Switches, fieldStyles } from './inspector-fields';

/** How something is followed through what a clip plays: its pieces (one, or those a transition or a cut made of it), over a part of their file. */
export type FollowReader = (pieces: readonly TimelineBlock[], what: FollowWhat, onFound: (places: FollowPlace[]) => void, signal: AbortSignal) => Promise<FollowEnd>;

/** The footage of the clip in hand: what it plays (`block`, all of it; `pieces`, as it is kept), how it shows it, and how it is read. */
export interface Footage { block: TimelineBlock; pieces: readonly TimelineBlock[]; shown: Shown; read: FollowReader }

/** What the player says of the copy a clip plays (stage.processed): `moved`, its picture is not where its file has it. */
interface CopyState { phase?: string; moved?: boolean; src?: string; from?: number }

/**
 * Reads the clips of a project for what is followed in them. A clip plays its file; one that is steadied shows a copy
 * of its own in which the picture is moved, so that is what it is followed in, once it is made.
 */
export function followReader(projectId: string, copyOf: (clipId: string) => Promise<unknown>): FollowReader {
  const played = async (block: TimelineBlock, signal: AbortSignal) => {
    for (;;) {
      signal.throwIfAborted();
      const said = await copyOf(block.clipId!) as CopyState | null | undefined;
      const key = said?.moved && said.phase === 'ready' ? /[?&]of-grade=([0-9a-f]{12})/.exec(said.src ?? '')?.[1] : null;
      if (!said?.moved || said.phase !== 'making') return key ? { key, from: said!.from ?? 0 } : null;
      await new Promise((done) => setTimeout(done, 400));
    }
  };
  return async (blocks, what, onFound, signal) => {
    const path = blocks[0]!.src!.split('#')[0]!;
    const pieces = await Promise.all(blocks.map(async (b) => ({ from: (b.inMs ?? 0) / 1000, to: partEndMs(b) / 1000, copy: await played(b, signal) })));
    if (pieces.every((p) => !p.copy)) return filmApi.follow(projectId, path, what, onFound, signal);
    return followPieces(pieces, { ...what, region: { turn: 0, round: false, ...what.region } },
      ({ copy }, ask, found) => filmApi.follow(projectId, path, { ...ask, ...(copy ? { copy } : {}) }, found, signal), onFound);
  };
}

type Said = { kind: 'plain' | 'off' | 'failed' } | { kind: 'lost'; at: number };

/**
 * One thing followed at a time, for the clip in hand: how far it is (0 to 1), how the last one ended, and how it is
 * begun and stopped. It stops when another clip is in hand.
 */
export function useFollowing(footage: Footage | null) {
  const [going, setGoing] = React.useState<number | null>(null);
  const [said, setSaid] = React.useState<Said | null>(null);
  const stopRef = React.useRef<AbortController | null>(null);
  const id = footage?.block.clipId ?? null;
  React.useEffect(() => { setSaid(null); setGoing(null); return () => { stopRef.current?.abort(); stopRef.current = null; }; }, [id]);

  const stop = () => { stopRef.current?.abort(); stopRef.current = null; setGoing(null); };
  /** `region`, of the file's picture, followed from `at` (the clip's second); `done` is given where it went. */
  const begin = async (at: number, region: Region | null, done: (places: FollowPlace[]) => void) => {
    if (!footage) return;
    stop();
    if (!region) { setSaid({ kind: 'off' }); return; }
    const { block, pieces, read } = footage, from = Math.max(0, (block.inMs ?? 0) / 1000);
    const to = Math.min(partEndMs(block) / 1000, block.sourceDurMs ? block.sourceDurMs / 1000 : Infinity);
    const since = Math.min(to, Math.max(from, sourceMsAt(block, at * 1000) / 1000));
    const mine = new AbortController();
    stopRef.current = mine;
    setSaid(null); setGoing(0);
    const places: FollowPlace[] = [];
    let last = since, first = since;
    try {
      const end = await read(pieces, { at: since, from, to, region }, (some) => {
        places.push(...some);
        for (const p of some) { last = Math.max(last, p.t); first = Math.min(first, p.t); }
        if (stopRef.current === mine) setGoing(Math.min(1, (last - first) / Math.max(0.001, to - from)));
      }, mine.signal);
      if (stopRef.current !== mine) return;
      if (end.end === 'plain' || places.length < 2) { setSaid({ kind: end.end === 'plain' ? 'plain' : 'failed' }); return; }
      done(places);
      /* where it was lost, on the clip's own time: that is where to help it on from */
      const lost = [...(end.end === 'lost' ? [last] : []), ...(end.back === 'lost' ? [first] : [])].map((s) => localMsOf(block, s * 1000) / 1000).sort((a, b) => a - b);
      if (lost.length) setSaid({ kind: 'lost', at: lost[lost.length - 1]! });
    } catch (e) {
      if (stopRef.current === mine && !mine.signal.aborted) { console.warn('following stopped', e); setSaid({ kind: 'failed' }); }
    } finally { if (stopRef.current === mine) { stopRef.current = null; setGoing(null); } }
  };
  return { going, said, begin, stop };
}

/** The button that begins it, and while it goes, how far it is and the way to stop it; then how it ended, if not at the end. */
export function FollowRun({ label, run, disabled, onBegin, onSeek, atMs }: {
  label: string;
  run: ReturnType<typeof useFollowing>;
  disabled?: boolean;
  onBegin: () => void;
  /** Goes to a second of the clip. */
  onSeek: (s: number) => void;
  /** Where the clip starts on the film, ms: moments are said on the film's clock. */
  atMs: number;
}) {
  const t = useT();
  const { going, said } = run;
  return (
    <>
      {going == null ? (
        <button type="button" data-follow-start="" disabled={disabled} onClick={onBegin} className={fieldStyles.button}><span>{label}</span></button>
      ) : (
        <div data-following="" className="flex items-center gap-2.5">
          <Progress label={t('plugin.cut.follow.going')} value={going} />
          <span className="w-9 shrink-0 text-right text-[12px] tabular-nums text-[var(--muted)]">{Math.round(going * 100)}%</span>
          <button type="button" data-follow-stop="" onClick={run.stop} className={fieldStyles.link}>{t('plugin.cut.follow.stop')}</button>
        </div>
      )}
      {said?.kind === 'lost' ? (
        <Note role="status" data-follow-said="lost">
          {t('plugin.cut.follow.lost').replace('{at}', formatTimecode(atMs + said.at * 1000))}
          <button type="button" className="ml-1.5 font-medium text-[var(--accent)]" onClick={() => onSeek(said.at)}>{t('plugin.cut.follow.goThere')}</button>
        </Note>
      ) : said ? <Note role="status" bad={said.kind === 'failed'} data-follow-said={said.kind}>{t(`plugin.cut.follow.${said.kind}`)}</Note> : null}
    </>
  );
}

/** What of it is followed: where it is, how large, how it is turned. */
export function FollowWhich({ parts, has = { size: true, turn: true }, onChange }: { parts: FollowParts; has?: { size: boolean; turn: boolean }; onChange: (next: FollowParts) => void }) {
  const t = useT();
  const items = ([['place', <Move key="p" size={16} />], ['size', <Maximize2 key="s" size={16} />], ['turn', <RotateGlyph key="t" />]] as const)
    .filter(([id]) => id === 'place' || has[id]);
  return (
    <Switches label={t('plugin.cut.follow.which')} items={items.map(([id, icon]) => ({
      id: `follow-${id}`, label: t(`plugin.cut.follow.${id}`), icon, on: parts[id],
      /* something of it is followed, or there is nothing to do */
      onChange: (on) => { const next = { ...parts, [id]: on }; if (next.place || (has.size && next.size) || (has.turn && next.turn)) onChange(next); },
    }))} />
  );
}

/* what was last asked to be followed, for the next one too */
let maskParts: FollowParts = { place: true, size: true, turn: true };

/** The Mask page's Tracking: the mask of the clip in hand goes with what is under it now. */
export function MaskFollowSection({ footage, mask, box, keys, onCommit }: {
  footage: Footage;
  /** As it is seen where the playhead is, and its clip's box (px). */
  mask: Mask;
  box: { w: number; h: number };
  keys: ClipKeys;
  /** The mask's keyframes as they are seen, over what was followed. */
  onCommit: (change: (motion: Motion) => Motion) => void;
}) {
  const t = useT();
  const run = useFollowing(footage);
  const [parts, setParts] = React.useState(maskParts);
  const fields = MASK_FIELDS[mask.shape];
  const { block, shown } = footage;
  const begin = () => {
    if (keys.at == null) return;
    const from = mask, now = { place: parts.place, size: parts.size, turn: parts.turn };
    void run.begin(keys.at, regionIn(shown, areaOf(from, box)), (places) => {
      const long = (block.endMs - block.startMs) / 1000;
      const steps: Step[] = evened(stepsWithin(stepsIn(shown, places, (s) => localMsOf(block, s * 1000) / 1000), long, keys.frame), keys.frame * 1.2);
      if (steps.length) onCommit((motion) => maskFollowed(from, motion, steps, box, now, keys.frame));
    });
  };
  return (
    <Section id="mask-follow" title={t('plugin.cut.follow.title')}>
      <FollowWhich parts={parts} has={{ size: Boolean(fields.size), turn: fields.rotate }} onChange={(next) => { maskParts = next; setParts(next); }} />
      <FollowRun label={t('plugin.cut.follow.maskStart')} run={run} disabled={keys.at == null} onBegin={begin} onSeek={keys.onSeek} atMs={block.startMs} />
    </Section>
  );
}

/** The footage of a clip (its `pieces`, as it is kept) that shows a video as `look` says, in a box of `box`; null without one to read. */
export function footageOf(block: TimelineBlock, pieces: readonly TimelineBlock[], look: Look | null, own: { w: number; h: number } | null, box: { w: number; h: number } | null, read: FollowReader | undefined): Footage | null {
  if (!read || !look || !own || !box || !block.src || !(box.w > 0) || !(box.h > 0)) return null;
  const said = look.common((get) => ({ fit: get('object-fit')?.trim() ?? 'contain', position: positionOf(get('object-position')) ?? [50, 50] as const, flip: flipIn(get) }));
  return said === MIXED ? null : { block, pieces, shown: { own, box: { w: box.w, h: box.h }, ...said }, read };
}
