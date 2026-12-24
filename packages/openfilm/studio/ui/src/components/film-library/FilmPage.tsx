/**
 * The film itself as a place of the Library beside it: its shots, and what of the Library is on it, each found, seen
 * where it is and taken off again; and the files of its project, with those of the person's other ones.
 */
import * as React from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useLanguage, useT, type Language } from '@/i18n';
import type { FilmHand, FilmUse } from '@/lib/film-hand';
import type { LibraryKind } from '@/lib/library-kinds';
import { nameOf } from '@/lib/library';
import { sayError } from '@/lib/library-undo';
import { useOtherProjects } from '@/lib/other-projects';
import { ContextMenu } from '../ContextMenu';
import { PoolSearch } from '../MediaPool';
import { cell } from '../library-page/cell';
import { queryCell, useDesk } from '../library-page/desk';
import { Blank, Frame, Section, type Chip } from '../library-page/Frame';
import { ImgOr } from '../library-page/ImgOr';
import { useItems, type Items } from '../library-page/items';
import { KindMark } from '../library-page/kind-mark';
import { Picture } from '../library-page/Picture';
import { SmallHead } from '../library-page/SmallHead';
import { bareName, itemThing, type Thing } from '../library-page/things';
import { clock, fillIn } from '../library-page/words';
import { sayStep } from './film-desk';
import css from './room.module.css';
import { sayWhere, sayWhy } from './say-where';
import { FilesContext, useSide } from './side';

/** What of the film is shown: what it uses, or the project's files. */
export const filmPartCell = cell<'used' | 'all'>('used');
/* none of its own things: what the film has on it is not picked, it is there */
const NONE: readonly Thing[] = [];
/** How many shots are shown before one asks for all of them. */
const SHOTS = 12;

export function FilmPage() {
  const t = useT();
  const { hand } = useSide();
  const part = filmPartCell.use();
  const chips: Chip[] = [{ id: 'used', label: t('filmLibrary.used') }, { id: 'all', label: t('filmLibrary.allFiles') }];
  const onChip = (id: string) => { queryCell.set(''); filmPartCell.set(id as 'used' | 'all'); };
  /* with no film shown (the canvas is) there is only what the project has */
  if (!hand || part === 'all') return <Files chips={hand ? chips : undefined} onChip={onChip} />;
  return (
    <Frame at="film" title={t('filmLibrary.film')} order={NONE} chips={chips} chip="used" onChip={onChip}>
      {hand.shots.length || hand.uses.length ? <Used hand={hand} /> : hand.ready ? <Empty /> : null}
    </Frame>
  );
}

function Empty() {
  const t = useT();
  const desk = useDesk();
  return <Blank title={t('filmLibrary.emptyFilm')} actions={<button type="button" className={css.first} onClick={() => desk.go({ kind: 'files', at: '' })}>{t('filmLibrary.pickFirst')}</button>}>{t('filmLibrary.emptyFilmNote')}</Blank>;
}

function Used({ hand }: { hand: FilmHand }) {
  const t = useT();
  const [all, setAll] = React.useState(false);
  const shots = all ? hand.shots : hand.shots.slice(0, SHOTS);
  const items = useItems();
  return (
    <>
      {hand.shots.length ? <>
        <Section name={t('filmLibrary.shots')} {...(hand.shots.length > SHOTS ? all ? { onLess: () => setAll(false) } : { more: hand.shots.length, onMore: () => setAll(true) } : {})} />
        <div className={css.shots}>{shots.map((shot) => {
          const src = hand.frame((shot.from + shot.to) / 2, 240);
          return (
            <button key={shot.id} type="button" className={css.shot} data-film-shot={shot.n} onClick={() => hand.show((shot.from + shot.to) / 2)}>
              <span>{src ? <ImgOr src={src} loading="lazy" /> : null}<small>{clock(shot.to - shot.from)}</small></span>
              {fillIn(t('filmLibrary.shot'), { n: shot.n })}
            </button>
          );
        })}</div>
      </> : null}
      <Section name={t('filmLibrary.on')} />
      {hand.uses.length ? <div className={css.uses}>{hand.uses.map((use) => <Use key={use.key} use={use} hand={hand} items={items} />)}</div> : null}
      <div className={css.dropin}><b>{t(hand.uses.length ? 'libraryPage.filmNoneNote' : 'filmLibrary.noneOn')}</b>{hand.uses.length ? null : <small>{t('filmLibrary.noneOnNote')}</small>}</div>
    </>
  );
}

const KIND: Readonly<Partial<Record<FilmUse['kind'], LibraryKind>>> = { music: 'music', recording: 'voice' };
/** The thing of the Library a use is of: the film's own word for it, or the transition two shots make themselves. */
const itemOf = (use: FilmUse, items: Items | null) => use.item ?? (use.crossing ? items?.transition.find(({ item }) => item.fade === use.crossing || item.motion?.in?.name === use.crossing || item.motion?.out?.name === use.crossing)?.item : undefined);

function Use({ use, hand, items }: { use: FilmUse; hand: FilmHand; items: Items | null }) {
  const t = useT();
  const lang: Language = useLanguage();
  const item = itemOf(use, items);
  const kind = KIND[use.kind] ?? (use.kind as LibraryKind);
  const name = use.words?.replace(/\s+/g, ' ').trim() || (item ? nameOf(item.name, lang) : use.src ? bareName(use.src.split('/').at(-1)!) : t(`libraryKinds.${kind}`));
  const where = sayWhere(use.whole ? { on: 'film', from: use.from, to: use.to } : use.kind === 'transition' && use.n ? { on: 'joint', n: use.n, from: use.from, to: use.to, before: 0, after: 0 }
    : use.n && use.kind !== 'music' && use.kind !== 'sound' && use.kind !== 'text' ? { on: 'shot', n: use.n, from: use.from, to: use.to } : { on: 'time', from: use.from, to: use.to }, t);
  const now = React.useRef(hand);
  now.current = hand;
  const takeOut = async () => {
    const why = await hand.takeOut(use);
    if (why) { sayError(sayWhy(why, t)); return; }
    sayStep(fillIn(t('filmLibrary.tookOut'), { name }), () => now.current);
  };
  return (
    <div className={css.use} data-film-use={use.kind}>
      {/* where it is seen well: a little into it, once it has come in */}
      <button type="button" onClick={() => { if (!use.whole) hand.show(use.from + Math.min((use.to - use.from) / 2, 1200)); }}>
        {item ? <Picture thing={itemThing(item, lang)} /> : <span className={css.kind}><KindMark kind={kind} /></span>}
        <span className={css.words}><b>{name}</b><small>{where}</small></span>
      </button>
      <button type="button" className={css.out} aria-label={`${t('filmLibrary.takeOut')} ${name}`} title={t('filmLibrary.takeOut')} data-film-take-out="" onClick={() => void takeOut()}><X size={14} strokeWidth={1.9} /></button>
    </div>
  );
}

/** The project's files, and those of another of the person's projects. */
function Files({ chips, onChip }: { chips: Chip[] | undefined; onChip: (id: string) => void }) {
  const t = useT();
  const { projectId, files } = useSide();
  const pane = React.useContext(FilesContext);
  const others = useOtherProjects(projectId) ?? [];
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const other = others.find(({ id }) => files.of === `other:${id}`);
  /* none of what was on the page before is there for the keys */
  const desk = useDesk();
  React.useLayoutEffect(() => { desk.order.current = NONE; }, [desk]);
  const query = queryCell.use();
  const search = React.useMemo(() => ({ query, onClear: () => queryCell.set('', 'film') }), [query]);
  return (
    <>
      <SmallHead title="" chips={chips} chip="all" onChip={onChip} back={undefined} more={undefined} conditions={undefined} tools={others.length ? (
        <button ref={trigger} type="button" className={css.of} title={t('filmLibrary.otherFilms')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-film-files-of=""
          onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 4 }); }}>
          <span>{other?.name ?? t('filmLibrary.thisProject')}</span><ChevronDown size={13} strokeWidth={1.8} aria-hidden />
        </button>
      ) : undefined} />
      <div className={css.media} data-library-body="" data-own-keys="" tabIndex={-1}><PoolSearch.Provider value={search}>{pane}</PoolSearch.Provider></div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" trigger={trigger} onClose={() => setMenu(null)} items={[
        { id: 'project', label: t('filmLibrary.thisProject'), checked: !other, onSelect: () => files.choose('project') },
        { id: 'line', separator: true },
        ...others.map(({ id, name }) => ({ id, label: name, checked: other?.id === id, onSelect: () => files.choose(`other:${id}`) })),
      ]} /> : null}
    </>
  );
}
