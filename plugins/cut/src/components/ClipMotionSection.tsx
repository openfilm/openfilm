/**
 * A clip's animation (lib/clip-presets): how it comes in, goes out and moves while it shows, one of the library's
 * motions in each (MotionSwitch). How long the one on takes (In and Out together fit in the clip), then a card for every
 * motion of the one shown, drawn on the clip's own picture in the middle of its move and playing it under the pointer,
 * None first and the one on lit.
 */
import * as React from 'react';
import { Ban, Plus } from 'lucide-react';
import { useLanguage, useLibraryAdded, useLibraryIndex, useT } from 'openfilm/studio/react';
import { inLibrary, nameOf, setAdded, type LibraryItem } from 'openfilm/studio';
import { cardBody, clipMotions, packToAdd, type Preset, type PresetSlot } from '@openfilm/film/page';
import { Section, SliderField, Tile, Tiles, fieldStyles } from './inspector-fields';
import { MotionSwitch, useMotionPart } from './MotionSwitch';
import { MIXED, type Mixed } from '../lib/mixed';

export interface ClipMotionHost {
  /** the clip's picture for the cards (null: none to show) */
  picture: string | null;
  /** it fills its card (a video's, a picture's), else it sits in it (a page's, a sticker's) */
  cover: boolean;
  /** what it has on in each slot */
  on: Partial<Record<PresetSlot, { name: string; secs: number | Mixed }>>;
  /** several clips in hand: the slots where they have different ones */
  mixed?: Partial<Record<PresetSlot, boolean>>;
  /** the clip's length, in seconds */
  lengthSecs: number;
  /** a shot in pieces: how long it has to come in and to go out, each on a piece of its own; several clips: the longest of them has */
  apart?: { in: number; out: number };
  /** a motion put in a slot, at its time (null: the slot's taken off) */
  put: (slot: PresetSlot, preset: Preset | null) => void;
}

/* how far into its move a card stands still: an in mostly in, an out starting to go */
const POSE: Record<PresetSlot, number> = { in: 0.45, out: 0.55, loop: 0.25 };
/* a card is a small part of the stage: its blurs a little more than in proportion, to be seen */
const CARD_BLUR = 0.15;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function ClipMotionSection({ host }: { host: ClipMotionHost }) {
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex();
  const [part, setPart] = useMotionPart();
  const slot = part as PresetSlot;
  /* the clip animations of the packs in the library (片段动画 and any other's); OpenFilm's own of before always */
  const added = useLibraryAdded();
  const every = (index?.items ?? []).filter((i) => i.kind === 'motion' && i.place !== 'cut');
  const items = clipMotions(every, slot).filter((i) => inLibrary(i, added));
  /* none in the library (its pack taken out): the way to put one back */
  const morePack = every.some((i) => inLibrary(i, added)) ? null : packToAdd(every, (i) => inLibrary(i, added));
  const now = host.on[slot], mixed = Boolean(host.mixed?.[slot]);
  const nowItem = now ? items.find((i) => i.motion?.[slot]?.name === now.name) ?? null : null;
  /* In and Out share the clip: each may take what the other leaves; a loop is one round */
  const beside = slot === 'in' ? host.on.out?.secs : slot === 'out' ? host.on.in?.secs : 0;
  const other = typeof beside === 'number' ? beside : 0;
  const room = slot === 'loop' ? 10 : Math.max(0.1, round1(host.apart ? host.apart[slot] : host.lengthSecs - other));
  const pick = (item: LibraryItem | null) => {
    const preset = item?.motion?.[slot];
    if (!preset) { if (now || mixed) host.put(slot, null); return; }
    host.put(slot, { ...preset, secs: slot === 'loop' ? preset.secs : Math.min(preset.secs, room) });
  };
  const keyframes = items.map((i) => {
    const p = i.motion![slot]!;
    return `@keyframes card-${p.name} { ${cardBody(p.body, CARD_BLUR)} }`;
  }).join('\n');
  return (
    <Section id="motion" title={t('plugin.cut.clipMotion.title')} bare>
      <MotionSwitch part={part} has={(one) => Boolean(host.on[one as PresetSlot] || host.mixed?.[one as PresetSlot])} onChange={setPart} />
      <SliderField
        label={t('plugin.cut.clipMotion.time')}
        value={now && nowItem ? (now.secs === MIXED ? MIXED : round1(now.secs)) : undefined}
        min={0.1}
        max={Math.max(room, now && now.secs !== MIXED ? round1(now.secs) : 0)}
        step={0.1}
        reset={nowItem ? Math.min(nowItem.motion![slot]!.secs, room) : 0.1}
        unit="s"
        disabled={!now || !nowItem}
        onCommit={(n) => { if (now && nowItem && (now.secs === MIXED || n !== round1(now.secs))) host.put(slot, { ...nowItem.motion![slot]!, secs: Math.max(0.1, n) }); }}
      />
      <style>{keyframes}</style>
      <div className={fieldStyles.gallery}>
        <Tiles label={t('plugin.cut.clipMotion.title')} cols={3} ratio={1.5}>
          <Tile label={t('plugin.cut.clipMotion.none')} on={!now && !mixed} onPick={() => pick(null)} data-motion-card=""><Ban size={18} strokeWidth={1.4} /></Tile>
          {items.map((item) => (
            <Card key={item.id} item={item} preset={item.motion![slot]!} slot={slot} host={host} lit={nowItem?.id === item.id}
              name={nameOf(item.name, lang)} onPick={() => pick(item)} />
          ))}
        </Tiles>
      </div>
      {morePack ? (
        <button type="button" data-add-motions="clip" onClick={() => setAdded(morePack, true)}
          className={fieldStyles.button}>
          <Plus size={14} aria-hidden />{t('plugin.cut.clipMotion.addMotions')}
        </button>
      ) : null}
    </Section>
  );
}

/** One motion's card: the clip's picture standing in the middle of the move, playing it from the start under the pointer. */
function Card({ item, preset, slot, host, lit, name, onPick }: {
  item: LibraryItem; preset: Preset; slot: PresetSlot; host: ClipMotionHost; lit: boolean; name: string; onPick: () => void;
}) {
  const [hover, setHover] = React.useState(false);
  /* an in or an out played again and again, a moment between */
  const [round, setRound] = React.useState(0);
  React.useEffect(() => {
    if (!hover || slot === 'loop') return undefined;
    const id = window.setInterval(() => setRound((r) => r + 1), preset.secs * 1000 + 700);
    return () => window.clearInterval(id);
  }, [hover, slot, preset.secs]);
  const name_ = `card-${preset.name}`;
  const moving = hover
    ? { style: { animation: `${name_} ${preset.secs}s ${preset.ease} 0s ${slot === 'loop' ? 'infinite' : '1'} normal both running` } }
    : { 'data-posed': '', style: { '--posed': `${preset.secs}s`, animation: `${name_} ${preset.secs}s ${preset.ease} ${-POSE[slot] * preset.secs}s 1 normal both paused` } as React.CSSProperties };
  return (
    <Tile label={name} on={lit} onPick={onPick} onHover={(over) => { setHover(over); if (!over) setRound(0); }} data-motion-card={item.id}>
      {host.picture ? (
        <span key={round} className="absolute inset-0 bg-center bg-no-repeat" {...moving}
          style={{ backgroundImage: `url(${JSON.stringify(host.picture)})`, backgroundSize: host.cover ? 'cover' : 'contain', ...moving.style }} />
      ) : (
        /* nothing to show: a plain card moves */
        <span key={round} className="absolute inset-[22%] rounded-[4px] bg-[var(--text-faint)]" {...moving} />
      )}
    </Tile>
  );
}
