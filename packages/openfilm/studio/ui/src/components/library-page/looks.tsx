/**
 * What goes on a film's picture, each shown as what it does and on the picture one chose to see it on: a filter with the
 * picture beside it as it was, an effect or a transition moving under the pointer, a title in one's own words.
 */
import * as React from 'react';
import { Check } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { libraryUrl, nameOf, posterUrl, previewUrl, templatePreviewUrl, TEXT_COMPONENT, type LibraryItem } from '@/lib/library';
import { useIsPicked } from '@/lib/library-picked';
import { useMediaImage } from '@/lib/media-queue';
import { PLAIN } from '@/lib/plain-picture';
import { usePart } from '@/studio/parts';
import { useNearViewport } from '../MediaPreview';
import { CellActs } from './cell-acts';
import { useDesk } from './desk';
import { useStarred } from './desk';
import { drawnOf, lookAt } from './drawn';
import { LiveTitle } from './live-title';
import { useSeenOn } from './seen-on';
import { ImgOr } from './ImgOr';
import css from './tiles.module.css';
import type { ThingOf } from './things';
import { clock } from './words';
import { useWait } from './wait';

/** A thing under its picture: pressed, dragged and told apart by its key (Frame). */
export const Tile = React.memo(function Tile({ thing, small, words, on }: {
  thing: ThingOf<'item'>; small?: string | undefined;
  /** the person's own words, for a title or a caption */
  words?: string | undefined;
  /** the picture a caption is read on */
  on?: string | undefined;
}) {
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(700);
  const [over, setOver] = React.useState(false);
  /* beside a film the one picked is seen there: its card stands still */
  const { beside } = useDesk();
  const { item } = thing;
  return (
    <div ref={ref} className={css.tile} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={thing.name}
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}
      onPointerMove={item.kind === 'look' ? (event) => { const box = event.currentTarget.getBoundingClientRect(); event.currentTarget.style.setProperty('--x', `${((event.clientX - box.left) / box.width) * 100}%`); } : undefined}>
      <div className={css.picture}>
        {near ? <Drawn item={item} over={over && !(beside && picked)} words={words} on={on} /> : null}
        {item.cat === 'template' && item.durationMs ? <span className={css.length}>{clock(item.durationMs)}</span> : null}
        {starred ? <span className={css.had}><Check size={12} strokeWidth={2.6} /></span> : null}
        <CellActs thing={thing} starred={starred} css={css} />
      </div>
      <p title={thing.name}>{thing.name}</p>
      {small ? <small>{small}</small> : null}
    </div>
  );
});

export function Drawn({ item, over, words, on }: { item: LibraryItem; over: boolean; words?: string | undefined; on?: string | undefined }) {
  const lang = useLanguage();
  const TextSample = usePart('library.textSample');
  if (item.kind === 'look') return <Graded item={item} />;
  if ((item.kind === 'textstyle' || item.kind === 'textmotion' || item.id === TEXT_COMPONENT) && TextSample) return <TextSample lang={lang} {...(item.kind === 'textmotion' ? { moving: item.vars, playing: over } : { vars: item.vars })} {...(words ? { words } : item.id === TEXT_COMPONENT ? { words: nameOf(item.name, lang) } : {})} {...(on ? { on } : {})} />;
  if (item.cat === 'text' && item.kind === 'page') return <LiveTitle item={item} lang={lang} own={words} playing={over} />;
  return <Moving item={item} over={over} />;
}
/** A filter on the picture one chose to see it on, else on its own; under the pointer, the picture as it was at its left. */
function Graded({ item }: { item: LibraryItem }) {
  const on = useSeenOn() ?? (item.sample ? libraryUrl(item.sample) : PLAIN);
  return <>
    <img src={on} alt="" draggable={false} style={{ filter: item.filter }} />
    <img className={css.was} src={on} alt="" draggable={false} />
    <span className={css.divide} />
  </>;
}
/** Its best moment, and under a pointer that rests on it the thing itself, moving. */
function Moving({ item, over }: { item: LibraryItem; over: boolean }) {
  const [failed, setFailed] = React.useState(false);
  const poster = useMediaImage(posterUrl(item), true, 'visible');
  const plays = useWait(over && !failed, 120);
  const [there, setThere] = React.useState(false);
  React.useEffect(() => { if (!plays) setThere(false); }, [plays]);
  return <>
    {poster ? <ImgOr src={poster} /> : null}
    {plays ? <video src={item.kind === 'group' ? templatePreviewUrl(item) : previewUrl(item)} autoPlay muted loop playsInline style={{ opacity: there ? 1 : 0 }} onPlaying={() => setThere(true)} onError={() => setFailed(true)} /> : null}
  </>;
}

/** A sticker as it is, on nothing; one whose picture has a ground stands on that, close up. Under the pointer it moves. */
export const Sticker = React.memo(function Sticker({ thing }: { thing: ThingOf<'item'> }) {
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(700);
  const { item } = thing;
  const poster = useMediaImage(near ? posterUrl(item) : undefined, near, 'visible');
  const [over, setOver] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const { beside } = useDesk();
  const moves = useWait(over && !item.still && !failed && !(beside && picked), 120);
  const grounded = /\.jpe?g$/i.test(item.poster ?? '');
  const [, look] = React.useReducer((n: number) => n + 1, 0);
  const drawn = grounded ? drawnOf(poster) : undefined;
  return (
    <div ref={ref} className={css.sticker} data-grounded={grounded || undefined} style={drawn ? { '--nearer': drawn.near, background: drawn.ground } as React.CSSProperties : undefined} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={thing.name} title={thing.name}>
      {poster ? <ImgOr src={poster} {...(grounded ? { style: drawn ? undefined : { opacity: 0 }, onLoad: (event: React.SyntheticEvent<HTMLImageElement>) => { lookAt(event.currentTarget, poster); look(); } } : {})} /> : null}
      {moves && grounded ? <video src={previewUrl(item)} autoPlay muted loop playsInline onError={() => setFailed(true)} /> : null}
      {starred ? <span className={css.had}><Check size={11} strokeWidth={2.6} /></span> : null}
      <CellActs thing={thing} starred={starred} css={css} large={false} />
    </div>
  );
});
export const Stickers = ({ things }: { things: readonly ThingOf<'item'>[] }) => <div className={css.stickers}>{things.map((thing) => <Sticker key={thing.key} thing={thing} />)}</div>;
export const Tiles = ({ things, small, words, on, wide }: { things: readonly ThingOf<'item'>[]; small?: ((item: LibraryItem) => string | undefined) | undefined; words?: string | undefined; on?: string | undefined; wide?: boolean }) => (
  <div className={`${css.tiles} ${wide ? css.wide : ''}`}>{things.map((thing) => <Tile key={thing.key} thing={thing} small={small?.(thing.item)} words={words} on={on} />)}</div>
);
