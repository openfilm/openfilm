/**
 * What goes on a film's picture: captions, titles, stickers, effects, transitions, filters, and whole templates. Each
 * is shown as what it does: a caption read on the film's own picture, a filter on the photo one chose, an effect and a
 * transition moving under the pointer.
 */
import * as React from 'react';
import { Captions, Type, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { looksFitting } from '@/lib/library-fit';
import { CAPTIONS } from '@/lib/library-kinds';
import { shelved, type PartedKind } from '@/lib/library-parts';
import { revealInProject } from '@/lib/library-reveal';
import { openProject } from '@/lib/navigate';
import { openInAssets } from '../library/LibraryKind';
import { useDesk, useTarget } from './desk';
import { Frame, Section } from './Frame';
import { useItems, useListAway } from './items';
import { KeptTiles, useKeptFiles } from './kept';
import { useKeptLooks } from './kept-look';
import { Stickers, Tiles } from './looks';
import { OwnOf, useOwnFiles, useStarredOf } from './Own';
import page from './page.module.css';
import { cellShape, FileCell } from './FileCell';
import { partCell, partChips, showPart, useParted, useWithPack } from './parted';
import { columnsOf, roomCell, rowOf, type Grid } from './room';
import { SeenOnButton } from './SeenOnButton';
import { useFilmPicture } from './seen-on';
import { slotsOf } from './shelves';
import type { ThingOf } from './things';
import { useCaptionGround, wordsCell } from './tried';
import { ListAway, Waiting } from './Waiting';
import { Wall } from './Wall';
import { fillIn } from './words';

type Item = ThingOf<'item'>;
const NONE: readonly Item[] = [];
const idOf = (thing: Item): string => thing.item.id;

function WordsField({ of, placeholder, whole }: { of: 'text' | 'caption'; placeholder: string; /** as wide as the page, and always in sight: it changes all that is under it */ whole?: boolean }) {
  const t = useT();
  const words = wordsCell.use();
  return (
    <label className={whole ? page.wordsWhole : page.words} data-long="">
      {of === 'text' ? <Type size={whole ? 18 : 14} strokeWidth={1.8} aria-hidden /> : <Captions size={14} strokeWidth={1.8} aria-hidden />}
      <input value={words[of]} placeholder={placeholder} aria-label={placeholder} spellCheck={false} data-library-words=""
        onKeyDown={(event) => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); if (words[of]) wordsCell.set({ ...words, [of]: '' }); else event.currentTarget.blur(); } }}
        onChange={(event) => wordsCell.set({ ...words, [of]: event.target.value })} />
      {whole && words[of] ? <button type="button" aria-label={t('communityHome.searchClear')} title={t('communityHome.searchClear')} onClick={(event) => { wordsCell.set({ ...words, [of]: '' }); event.currentTarget.parentElement?.querySelector('input')?.focus(); }}><X size={14} strokeWidth={2} /></button> : null}
    </label>
  );
}

/** A kind of looks: its parts, and what is drawn of them. */
function useLooks(kind: Exclude<PartedKind, 'music' | 'sound'>, grid: Grid, draw: (things: readonly Item[]) => React.ReactNode) {
  const t = useT();
  const lang = useLanguage();
  const all = useItems()?.[kind];
  const part = partCell.use()[kind] ?? '';
  const starred = useStarredOf(all ?? NONE, idOf);
  const shelves = useWithPack(part, all ?? NONE, React.useMemo(() => shelved(kind, all ?? NONE, (thing: Item) => thing.item, lang), [kind, all, lang]));
  const parted = useParted<Item>({ of: kind, all: all ?? NONE, shelves, part: part === 'mine' ? '' : part, grid, draw, onPart: (id) => showPart(kind, id) });
  return {
    all, part, starred, parted,
    frame: { at: `${kind}:${part}`, title: t(`libraryKinds.${kind}`), say: t(`libraryKinds.${kind}Say`), chips: partChips(t('libraryPage.everything'), t('libraryPage.mine'), shelves), chip: part, onChip: (id: string) => showPart(kind, id) },
  };
}

/** The filters that go with the film in hand (its name says what it is about), before all the others. */
function useSuiting(kind: PartedKind, part: string, all: readonly Item[]): { film: string; things: readonly Item[] } {
  const { tools, place } = useDesk();
  const { target } = useTarget();
  const room = roomCell.use();
  const film = kind === 'filter' && !part && (tools || place === 'film') ? target?.name ?? '' : '';
  const most = rowOf(columnsOf('tiles', room, place), place);
  return React.useMemo(() => ({ film, things: film ? looksFitting(all, (thing) => thing.item.tags, film, most) : NONE }), [film, all, most]);
}

function TilesPage({ kind, wide, tools, small, top, also }: { /** over all of it */ top?: React.ReactNode; /** one more part, a page of its own */ also?: { id: string; label: string; onGo: () => void }; kind: 'text' | 'effect' | 'transition' | 'filter' | 'template'; wide?: boolean; tools?: ((part: string) => React.ReactNode) | undefined; small?: ((item: LibraryItem) => string | undefined) | undefined }) {
  const t = useT();
  const { tools: roomy } = useDesk();
  const words = wordsCell.use().text.trim();
  const draw = (things: readonly Item[]) => <Tiles things={things} {...(wide ? { wide } : {})} small={small} {...(kind === 'text' && words ? { words } : {})} />;
  const { all, part, starred, parted, frame } = useLooks(kind, wide ? 'wide' : 'tiles', draw);
  const suiting = useSuiting(kind, part, all ?? NONE);
  const looks = useKeptLooks();
  const files = useKeptFiles(kind);
  const mine = React.useMemo(() => [...(kind === 'text' ? looks : NONE), ...files, ...starred], [kind, looks, files, starred]);
  const kept = mine.length > starred.length;
  return (
    <Frame {...frame} {...(also ? { chips: [...frame.chips, also], onChip: (id: string) => (id === also.id ? also.onGo() : frame.onChip(id)) } : {})} order={part === 'mine' ? mine : suiting.things.length ? [...suiting.things, ...parted.order] : parted.order} tools={!roomy || part === 'mine' ? undefined : tools?.(part)}>
      {top}
      {!all ? <Waiting /> : part === 'mine' ? <OwnOf starred={starred} starredDrawn={draw(starred)}
        {...(kept ? { kept: <>{kind === 'text' && looks.length ? draw(looks) : null}{files.length ? <KeptTiles things={files} wide={Boolean(wide)} /> : null}</> } : {})}
        how={kind === 'text' || kind === 'template' ? t('libraryPage.keptHow') : undefined} /> : <>
        {suiting.things.length ? <><Section name={fillIn(t('libraryPage.suits'), { film: suiting.film })} />{draw(suiting.things)}</> : null}
        {parted.body}
      </>}
    </Frame>
  );
}

export const EffectPage = () => <TilesPage kind="effect" />;
export const TransitionPage = () => <TilesPage kind="transition" />;
export const FilterPage = () => <TilesPage kind="filter" tools={() => <SeenOnButton />} />;
/** 文字: titles, names, words with a look; and 字幕样式, how a film's captions stand under its picture, as the last of its parts. */
export function TextPage({ at }: { at: string }) {
  return at === CAPTIONS ? <CaptionPage /> : <Titles />;
}
function Titles() {
  const t = useT();
  const { go } = useDesk();
  /* the first thing one does here, and the only one there is to learn: every title and every look says it as it is typed */
  return <TilesPage kind="text" wide top={<WordsField of="text" whole placeholder={t('libraryPage.tryAll')} />} also={{ id: CAPTIONS, label: t('libraryKinds.caption'), onGo: () => go({ kind: 'text', at: CAPTIONS }) }} />;
}
export function TemplatePage() {
  const t = useT();
  return <TilesPage kind="template" wide small={(item) => slotsOf(item, t)} />;
}

export function StickerPage() {
  const own = useOwnFiles('sticker');
  const draw = (things: readonly Item[]) => <Stickers things={things} />;
  const { all, part, starred, parted, frame } = useLooks('sticker', 'stickers', draw);
  const parts = React.useMemo(() => [{ id: 'own', things: own }], [own]);
  return (
    <Frame {...frame} order={part === 'mine' ? [...own, ...starred] : parted.order}>
      {!all ? <Waiting /> : part === 'mine' ? <OwnOf kind="sticker" own={own} ownDrawn={<Wall parts={parts} shape={cellShape} size={0.7} draw={(thing, width) => <FileCell thing={thing} width={width} />} />} starred={starred} starredDrawn={draw(starred)} /> : parted.body}
    </Frame>
  );
}

/** 字幕样式: the film's words under its picture. The film in hand gets them with one press; the looks are read on its picture. */
function CaptionPage() {
  const t = useT();
  const lang = useLanguage();
  const { projectId, go, beside, place } = useDesk();
  const items = useItems();
  const all = items?.caption ?? NONE;
  const titles = React.useMemo(() => shelved('text', items?.text ?? NONE, (thing: Item) => thing.item, lang), [items, lang]);
  const away = useListAway();
  const { target } = useTarget();
  const film = useFilmPicture();
  const words = wordsCell.use().caption.trim() || t('libraryPage.captionSample');
  const ground = useCaptionGround(film?.url);
  const starred = useStarredOf(all, idOf);
  const kept = useKeptLooks(true);
  const things = React.useMemo(() => [...kept, ...starred, ...all.filter((thing) => !starred.includes(thing))], [all, kept, starred]);
  /* its captions are made in its editor, where they can be put right as they are read */
  const begin = (from: 'speech' | 'file') => {
    if (!target) return;
    if (beside) { beside.caption?.(from); return; }
    if (target.id === projectId) { openInAssets('captions', from); return; }
    revealInProject(target.id, { category: 'captions', group: from });
    openProject(target.id);
  };
  return (
    <Frame at="caption" title={t('libraryKinds.text')} order={things} chips={[...partChips(t('libraryPage.everything'), t('libraryPage.mine'), titles), { id: CAPTIONS, label: t('libraryKinds.caption') }]} chip={CAPTIONS}
      onChip={(id) => { if (id !== CAPTIONS) { showPart('text', id); go({ kind: 'text', at: '' }); } }}
      say={film ? fillIn(t('libraryPage.captionSay'), { film: film.name }) : t('libraryKinds.textSay')}>
      {/* beside the film: whoever can make them there */}
      {target && (!beside || beside.caption) ? (
        <section className={page.offer} data-library-captions="">
          <span><b>{fillIn(t('libraryPage.captionOffer'), { film: target.name })}</b><small>{t('libraryPage.captionOfferNote')}</small></span>
          <button type="button" className={`${page.button} ${page.quietButton}`} onClick={() => begin('file')}>{t('libraryPage.captionFile')}</button>
          <button type="button" className={`${page.button} ${page.full}`} onClick={() => begin('speech')}>{t('libraryPage.captionBegin')}</button>
        </section>
      ) : null}
      {/* beside the film the looks are read on it with its own words */}
      {place === 'film' ? <Section name={t('libraryPage.captionLooks')} /> : <Section name={t('libraryPage.captionLooks')} tools={<WordsField of="caption" placeholder={t('libraryPage.tryCaption')} />} />}
      {away && !things.length ? <ListAway /> : <Tiles things={things} wide words={words} on={ground} />}
    </Frame>
  );
}
/** The kinds drawn by this file (LibraryPage). */
export const LOOK_PAGES: Partial<Record<PartedKind, React.ComponentType<{ at: string }>>> = { text: TextPage, sticker: StickerPage, effect: EffectPage, transition: TransitionPage, filter: FilterPage, template: TemplatePage };
