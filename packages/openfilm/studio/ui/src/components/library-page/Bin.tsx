/**
 * 回收站: what was thrown away, for as long as it is kept, by the day it was. Each is put back where it was with one
 * press, or dragged into another folder; what goes within a week says so. Nothing is deleted before one was asked.
 */
import * as React from 'react';
import { Check, Maximize2, Undo2 } from 'lucide-react';
import { useT } from '@/i18n';
import { useBinned } from '@/lib/library-binned';
import { BIN } from '@/lib/library-kinds';
import { isPicked, renewPicked, useIsPicked, usePicked } from '@/lib/library-picked';
import { answers, narrowed, type Asked } from '@/lib/library-search';
import { useLibraryWall } from '@/lib/library-wall';
import { ConfirmDialog } from '../ConfirmDialog';
import { Away } from './Away';
import css from './bin.module.css';
import { useDesk } from './desk';
import { Along, goneShape, Sheet, Small, WaveOf } from './FileCell';
import { Blank, Frame } from './Frame';
import { leftWords, SOON, useWas } from './gone';
import { InfoButton } from './Info';
import { askToDelete, deleteForGood, deletingCell } from './own-files';
import page from './page.module.css';
import { goneThing, isCountedName, type Thing, type ThingOf } from './things';
import { useView } from './view';
import { useWait } from './wait';
import { Waiting } from './Waiting';
import { Wall } from './Wall';
import tile from './wall.module.css';
import { clock, fillIn, nameOfThing } from './words';

type Gone = ThingOf<'gone'>;
const NONE: readonly Thing[] = [];
const NO_NAMES: ReadonlySet<string> = new Set();
const DAY = 86_400_000;
/** The days they stand by, each from so many days ago on. */
const DAYS = [['today', 0], ['yesterday', 1], ['week', 6], ['earlier', Infinity]] as const;
/** The room its name has under each. */
const NAMED = 26;
/** From this width on there is room on it to say what its first button does. */
const WIDE = 132;

export function BinPage({ asked }: { asked: Asked }) {
  const t = useT();
  const desk = useDesk();
  const { away } = useLibraryWall();
  const { items, days, ready } = useBinned();
  const { size } = useView(desk.chat);
  const was = useWas();
  const all = React.useMemo(() => items.map(goneThing), [items]);
  /* what is picked is told anew as the bin is read again; what has left it is let go of */
  React.useEffect(() => {
    const now = new Map(all.map((thing) => [thing.key, thing]));
    renewPicked<Thing>((thing) => (thing.kind === 'gone' ? now.get(thing.key) ?? null : thing));
  }, [all]);
  /* looked for by its name and by where it was; what a file has to be, a folder is not */
  const { words, conditions } = asked;
  const things = React.useMemo(() => all.filter(({ gone }) => (!words.length || answers(words, `${gone.name} ${was(gone)}`)) && (!conditions.length || Boolean(!gone.folder && gone.file && narrowed([gone.file], conditions, { starred: NO_NAMES }).length))), [all, words, conditions, was]);
  const shown = ready && !away;
  return (
    <Frame at={`files:${BIN}`} title={t('recycleBin.title')} say={fillIn(t('libraryPage.binSay'), { n: days })} order={shown ? things : NONE}
      back={{ label: t('libraryKinds.files'), onBack: () => desk.go({ kind: 'files', at: '' }) }}
      tools={shown && all.length ? <>
        {/* while something is looked for, what else is there is not in sight */}
        {things.length === all.length ? <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} data-library-empty-bin="" onClick={() => askToDelete(items, true)}>{t('libraryPage.emptyBin')}</button> : null}
        {desk.chat ? null : <InfoButton />}
      </> : undefined}>
      {away ? <Away at={away} />
        : !ready ? <Waiting />
        : !all.length ? <Blank title={t('recycleBin.emptyTitle')}>{fillIn(t('libraryPage.binEmptyNote'), { n: days })}</Blank>
        : !things.length ? <Blank title={words.length ? fillIn(t('libraryPage.notFound'), { words: words.join(' ') }) : t('libraryPage.noneMeet')} />
        : <Days things={things} size={size} />}
    </Frame>
  );
}

function Days({ things, size }: { things: readonly Gone[]; size: number }) {
  const t = useT();
  const desk = useDesk();
  const { list: picked } = usePicked();
  const was = useWas();
  const parts = React.useMemo(() => {
    const today = new Date().setHours(0, 0, 0, 0);
    const by = DAYS.map(([id, ago]) => ({ id, from: today - ago * DAY, things: [] as Gone[] }));
    for (const thing of things) by.find(({ from }) => thing.gone.at >= from)!.things.push(thing);
    return by.filter((part) => part.things.length);
  }, [things]);
  const drawn = React.useMemo(() => parts.map(({ id, things: its }) => ({
    id, name: t(`recycleBin.${id}`), things: its,
    all: t(picked.length && its.every((thing) => isPicked(thing.key)) ? 'libraryPage.letAll' : 'libraryPage.pickAll'), onAll: () => desk.pressAll(its),
  })), [parts, picked, desk, t]);
  return <Wall parts={drawn} shape={goneShape} size={size} under={NAMED} draw={(thing, width) => <GoneCell thing={thing} width={width} place={was(thing.gone)} />} />;
}

/** One thrown away: as it stood on the wall, a folder by the last picture in it, with its name under it. `place`: where it was. */
const GoneCell = React.memo(function GoneCell({ thing, width, place }: { thing: Gone; width: number; place: string }) {
  const t = useT();
  const { chat } = useDesk();
  const { gone } = thing;
  const { folder, left } = gone;
  const file = folder ? undefined : gone.file;
  const picked = useIsPicked(thing.key);
  const box = React.useRef<HTMLDivElement>(null);
  const [over, setOver] = React.useState(false);
  const rests = useWait(over && file?.kind === 'video' && !file.bundle && !file.link?.missing, 90);
  const name = nameOfThing(thing, chat, t);
  const heard = file?.kind === 'audio';
  const reads = !folder && (!file || file.kind === 'other');
  const soon = left <= SOON ? leftWords(left, t) : '';
  return (
    <div ref={box} className={`${tile.cell} ${chat ? tile.chat : tile.studio}`} data-plain={folder || reads || heard || undefined} style={{ width }} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={[name, soon].filter(Boolean).join(', ')}
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <div className={tile.in}>
        {folder ? <span className={css.folder}>{gone.file ? <Small file={gone.file} /> : null}</span>
          : heard ? <span className={tile.sound}><WaveOf file={file!} /></span> : reads ? <Sheet name={gone.name} /> : <Small file={file!} />}
        {rests ? <Along file={file!} box={box} /> : null}
        {folder || reads || heard ? null : <span className={tile.shade} />}
        {file?.durationMs && (file.kind === 'video' || heard) ? <span className={tile.length} style={heard ? { color: 'inherit', textShadow: 'none' } : undefined}>{clock(file.durationMs)}</span> : null}
      </div>
      <span className={`${tile.under} ${css.under}`} title={`${name}\n${fillIn(t('libraryPage.wasIn'), { place })}`}><span>{chat && isCountedName(gone.name) ? place : name}</span>{soon ? <small data-library-left={left}>{soon}</small> : folder ? <small>{gone.files}</small> : null}</span>
      {chat ? <span className={tile.tick}><Check size={14} strokeWidth={2.6} /></span> : null}
      <span className={tile.acts}>
        <button type="button" className={`${tile.act} ${width < WIDE ? '' : css.back}`} data-act="back" aria-label={t('libraryPage.putBack')} title={t('libraryPage.putBack')} tabIndex={-1}><Undo2 size={14} strokeWidth={1.9} aria-hidden />{width < WIDE ? null : t('libraryPage.putBack')}</button>
        {folder ? null : <button type="button" className={tile.act} data-act="enlarge" aria-label={t('libraryPage.enlarge')} title={t('libraryPage.enlarge')} tabIndex={-1}><Maximize2 size={13} strokeWidth={1.9} /></button>}
      </span>
    </div>
  );
});

/** Before anything is deleted for good. */
export function BinAsk() {
  const t = useT();
  const { chat } = useDesk();
  const asked = deletingCell.use();
  React.useEffect(() => () => deletingCell.set(null), []);
  const { gone, all } = asked ?? { gone: [], all: false };
  const [first] = gone;
  const n = gone.length.toLocaleString();
  const close = () => deletingCell.set(null);
  return (
    <ConfirmDialog open={Boolean(asked)} danger initialFocus="cancel"
      title={all ? t('recycleBin.emptyConfirmTitle') : gone.length === 1 && first ? fillIn(t('libraryPage.deleteOneAsk'), { name: nameOfThing(goneThing(first), chat, t) }) : fillIn(t('libraryPage.deleteManyAsk'), { n })}
      description={all && gone.length > 1 ? fillIn(t('libraryPage.emptyBinNote'), { n }) : t('libraryPage.deleteNote')}
      confirmLabel={t(all ? 'libraryPage.emptyBin' : 'libraryPage.deleteForGood')} cancelLabel={t('libraryPage.cancel')}
      onCancel={close} onConfirm={() => { close(); if (asked) void deleteForGood(asked); }} />
  );
}
