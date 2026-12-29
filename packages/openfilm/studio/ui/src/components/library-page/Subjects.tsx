/**
 * 主体: whoever and whatever a film's shots are kept to. All of a kind stand as cards, each a small sheet of its own; a
 * press picks one, and what is known of it is told at the right; a second press, or Enter, opens it (SubjectSheet).
 * A kind has two sides: one's own, and the Community's, the ready-made ones by the sorts they come in, each with a ＋ that
 * puts it among one's own (subject-ready). While one has none, some of those stand under the ways to begin, so no page is
 * ever empty. Beside a film, and while something is looked for, both stand on one page.
 */
import * as React from 'react';
import { ArrowDown, ArrowUp, Check, LayoutGrid } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { subjectWords, typeLabel } from '@/i18n/subjects';
import { useLibraryIndex } from '@/lib/library';
import { useBrands, type Brand } from '@/lib/library-brands';
import { setPicked, useIsPicked } from '@/lib/library-picked';
import { SUBJECT_TYPES, subjectType, useRoles, type Role, type SubjectType } from '@/lib/library-roles';
import { cardOf, looksOf } from '../../../../../src/role-parts.mjs';
import { useFileDialog } from '../chat-home/HeldFiles';
import { Popover } from '../Popover';
import { Zoom } from './Arrange';
import arrange from './arrange.module.css';
import { BrandCard } from './BrandCard';
import { useColumn } from './column-here';
import { queryCell, useDesk } from './desk';
import { Frame, Section } from './Frame';
import { newRole } from './new-role';
import { NameField, useNaming } from './naming';
import page from './page.module.css';
import { PlusAct } from './PlusAct';
import { partCell, showPart } from './parted';
import { roomCell } from './room';
import { SlotArt } from './SlotArt';
import { useSaid, type Words } from './subject-acts';
import { PHOTOS } from './SubjectAdd';
import { SubjectInfo } from './SubjectInfo';
import { useSubjectChips } from './subject-chips';
import { Cell, HearVoice, subjectIs } from './SubjectParts';
import { useNotTwice, useReadyBrands, useReadyRole, useReadyRoles } from './subject-ready';
import { useSubjectSections } from './subject-sections';
import { SubjectSheet } from './SubjectSheet';
import { kindWord, type SubjectWord } from '@/i18n/subject-pages';
import { listed, showSide, useSide, useSides, useSorts } from './subject-list';
import { useColumnText } from '@/i18n/library-columns';
import { CARD, setSubjectView, useSubjectView } from './subject-view';
import { Take } from './Take';
import css from './subjects.module.css';
import { brandThing, roleThing, type Thing, type ThingOf } from './things';

const NONE: readonly Thing[] = [];

/** What is said under its name: only what tells it from another. */
export function smallOf(role: Role, words: Words): string {
  const looks = looksOf(role);
  const phrase = role.about?.split(/[，,。.；;\n]/)[0]?.trim() ?? '';
  const lookNames = looks.length > 1 ? looks.map((one) => one.name).filter(Boolean).join('、') : '';
  switch (subjectIs(role)) {
    case 'person': return looks.length > 1 ? words('nLooks', { n: looks.length }) : role.facts?.temper || role.voice?.name || phrase;
    case 'avatar': return [role.facts?.good, role.facts?.tone].filter(Boolean).join(' · ') || role.voice?.name || '';
    case 'place': return phrase || [role.facts?.where, role.facts?.weather].filter(Boolean).join(' · ') || lookNames;
    case 'product': return role.facts?.point1 || lookNames || role.facts?.size || phrase;
    case 'object': return role.facts?.owner ?? (lookNames || phrase);
    case 'other': return role.pictures.length > 1 ? words('nPictures', { n: role.pictures.length }) : phrase;
    default: return phrase || lookNames;
  }
}

/** Its card: what it is known by, two more beside it, and its voice under the pointer; of a style, the colors it is made of. */
export function SubjectCard({ role, eager, plus, ...data }: { role: Role; eager?: boolean; /** beside a film: with its ＋ */ plus?: boolean } & Omit<React.HTMLAttributes<HTMLDivElement>, 'role'> & { [data: `data-${string}`]: string | undefined }) {
  const { words } = useSaid();
  const type = subjectIs(role);
  const { main, beside } = cardOf(role);
  const small = smallOf(role, words);
  const box = React.useRef<HTMLDivElement>(null);
  const { naming, name } = useNaming(box, role.name);
  return (
    <div ref={box} className={css.card} data-of={type} data-library-subject={type} aria-label={role.name} {...data} {...(naming ? { draggable: false } : {})}>
      <span className={css.pic} data-beside={beside.length || undefined}>
        {main ? <Cell picture={main} subject={type} {...(eager ? { eager } : {})} /> : <span className={css.cell} />}
        {beside.length ? <span className={css.side}>{beside.map((one) => <Cell key={one.file} picture={one} subject={type} wide={480} {...(eager ? { eager } : {})} />)}</span> : null}
        {type === 'style' && role.inks?.length ? <span className={css.band}>{role.inks.map((hex) => <i key={hex} style={{ background: hex }} />)}</span> : null}
        {type === 'avatar' || type === 'person' ? <HearVoice voice={role.voice} over /> : null}
        {plus ? <PlusAct thing={roleThing(role)} /> : null}
      </span>
      <span className={css.label} data-take={role.ready ? '' : undefined}>{naming ? <NameField naming={naming} className={css.naming} /> : <span className={css.nm}>{name}</span>}{small ? <small>{small}</small> : null}{role.ready ? <Take thing={roleThing(role)} /> : null}</span>
    </div>
  );
}
export const RoleTile = React.memo(function RoleTile({ thing }: { thing: ThingOf<'role'> }) {
  const picked = useIsPicked(thing.key);
  return <SubjectCard role={thing.role} plus data-thing={thing.key} data-picked={picked ? '' : undefined} data-library-ready={thing.role.ready ? thing.role.ready.by : undefined} tabIndex={0} draggable={!thing.role.ready} />;
});
/** Two beside each other in the narrow column beside a film. */
const NARROW = 0.4;
const gridSize = (size: number) => ({ '--size': size }) as React.CSSProperties;
/** How many cards would stand side by side at a size: they fill the page, so only that makes them larger. */
const sideBySide = (size: number): string => {
  const grids = [...document.querySelectorAll<HTMLElement>(`[data-library-body] .${css.grid}`)];
  return grids.map((el) => { const was = el.style.getPropertyValue('--size'); el.style.setProperty('--size', String(size)); const n = getComputedStyle(el).gridTemplateColumns.split(' ').length; el.style.setProperty('--size', was); return n; }).join() || String(size);
};
/** Several of them, those of a kind together. */
export function RoleTiles({ things }: { things: readonly ThingOf<'role'>[] }) {
  const { size } = useSubjectView();
  return <>{SUBJECT_TYPES.map((type) => { const of = things.filter((thing) => subjectType(thing.role) === type); return of.length ? <div key={type} className={css.grid} data-of={type} style={gridSize(size)}>{of.map((thing) => <RoleTile key={thing.key} thing={thing} />)}</div> : null; })}</>;
}

/* ── what is over the list ── */

function CardSize() {
  const { size } = useSubjectView();
  /* where no fewer can stand side by side, none is larger: read again as the page is another, or has another room */
  roomCell.use();
  const [ends, setEnds] = React.useState('');
  React.useLayoutEffect(() => { const now = sideBySide(size); setEnds(`${sideBySide(CARD.min) === now ? 'least' : ''} ${sideBySide(CARD.max) === now ? 'most' : ''}`); });
  return <Zoom size={size} of={CARD} onSize={(next) => setSubjectView({ size: next })} looks={sideBySide} least={ends.includes('least')} most={ends.includes('most')} />;
}
/** How the cards are shown, behind the button the files have for it too: how large, and in what order. */
export function CardView() {
  const t = useT();
  const { words } = useSaid();
  const { order } = useSubjectView();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" clampToViewport trigger={
      <button type="button" className={page.icon} aria-expanded={open} aria-haspopup="dialog" data-library-arrange="" title={t('libraryPage.arrange')} aria-label={t('libraryPage.arrange')}><LayoutGrid size={16} strokeWidth={1.8} aria-hidden /></button>
    }>
      <div className={arrange.panel} role="dialog" aria-label={t('libraryPage.arrange')} data-library-arrange-panel="">
        <CardSize />
        <hr />
        <div role="radiogroup" aria-label={words('sort')}>
          {(['new', 'name'] as const).map((one) => <button key={one} type="button" className={arrange.order} role="radio" aria-checked={order === one} data-sort={one} onClick={() => setSubjectView({ order: one })}><span>{words(one === 'new' ? 'byNew' : 'byName')}</span>{order === one ? <Check size={14} strokeWidth={2} aria-hidden /> : null}</button>)}
        </div>
      </div>
    </Popover>
  );
}

/* ── the pages ── */

export function RolesPage({ at }: { at: string }) {
  const t = useT();
  const roles = useRoles();
  const desk = useDesk();
  const query = queryCell.use().trim();
  const ready = useReadyRole(at);
  const read = useLibraryIndex() !== null;
  const role = at ? ready ?? roles?.find((one) => one.id === at) : undefined;
  /* one that is no more (deleted, here or in another window): all of them */
  const gone = Boolean(at && roles && !role && (read || !at.startsWith('ready:')));
  React.useEffect(() => { if (gone) desk.go({ kind: 'role', at: '' }); }, [gone, desk]);
  if (at && !gone && !query) return role ? <One key={role.id} role={role} /> : <Frame at="role:" title={t('libraryKinds.role')} order={NONE}>{null}</Frame>;
  return <All roles={roles} query={query} />;
}

/** The least width of each kind's card, as subjects.module.css has it, and the space between two. */
const LEAST: Readonly<Record<string, number>> = { avatar: 212, place: 340, style: 320, other: 320 };
const across = (type: string, room: number, size: number) => Math.max(2, Math.floor((room + 12) / ((LEAST[type] ?? 300) * size + 12)));

function All({ roles, query }: { roles: readonly Role[] | null; query: string }) {
  const t = useT();
  const lang = useLanguage();
  const { words } = useSaid();
  const desk = useDesk();
  const desktop = desk.place === 'page';
  const sections = useSubjectSections();
  const compact = partCell.use().role ?? '';
  const part = desktop ? sections.current : compact;
  const type = SUBJECT_TYPES.find((one) => one === part);
  const { size, order } = useSubjectView();
  const room = roomCell.use();
  const given = useReadyRoles(type);
  const madeUp = useReadyBrands();
  const sorts = useSorts(type, given);
  const column = useColumnText();
  const sides = useSides(part);
  const count = React.useMemo(() => roles && listed(roles, type, 'new', '', lang).length, [roles, type, lang]);
  const side = useSide(sections.current, count);
  /* what is looked for is looked for in all of them, and beside a film they are never told apart */
  const whole = Boolean(query) || !desktop;
  const own = whole || side === 'mine', ready = whole || side === '';
  /* all kinds together: one's brands are among them */
  const brands = useBrands()?.list;
  const kinds = React.useMemo(() => (type ? [type] : SUBJECT_TYPES), [type]);
  const mine = React.useMemo(() => { const all = own ? listed(roles ?? [], type, order, query, lang) : []; return kinds.map((one) => ({ type: one, of: all.filter((role) => subjectType(role) === one) })).filter(({ of }) => of.length); }, [own, roles, type, kinds, order, query, lang]);
  const once = useNotTwice(roles, `${part}:${side}`), onceBrand = useNotTwice(brands, part);
  const others = React.useMemo(() => {
    /* of one's own there are none yet: a row of them under the ways to begin */
    const some = !whole && own && !count;
    const all = ready || some ? listed(given, type, order === 'name' ? 'name' : 'new', query, lang).filter((role) => !whole || once(role)) : [];
    /* of every kind a row, and the rest behind its name */
    return kinds.map((one) => { const of = all.filter((role) => subjectType(role) === one); return { type: one, more: of.length, of: (type && !some) || query ? of : of.slice(0, across(one, room, desktop ? size : NARROW)) }; }).filter(({ of }) => of.length);
  }, [whole, own, ready, count, given, type, kinds, order, query, lang, room, size, desktop, once]);
  /* on their own side by the sorts they come in, and after those what others shared */
  const bySort = React.useMemo(() => {
    const [only] = others;
    if (whole || own || !type || !only || !sorts.length) return null;
    const rest = only.of.filter((role) => !role.ready?.sort);
    return [...sorts.map(({ id, label }) => ({ id, label, of: only.of.filter((role) => role.ready?.sort === id) })), ...(rest.length ? [{ id: 'shared', label: column('shared'), of: rest }] : [])];
  }, [whole, own, type, others, sorts, column]);
  const named = React.useCallback((brand: Brand) => `${brand.name} ${brand.line ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()), [query]);
  const marks = React.useMemo(() => (type || !desktop || !own ? [] : (brands ?? []).filter(named)), [type, desktop, own, brands, named]);
  const freeMarks = React.useMemo(() => (type || !desktop || !ready ? [] : madeUp.filter((brand) => named(brand) && (!whole || onceBrand(brand))).slice(0, query ? undefined : across('brand', room, size))), [type, desktop, whole, ready, madeUp, named, query, room, size, onceBrand]);
  const things = React.useMemo(() => [...mine.flatMap(({ of }) => of.map(roleThing)), ...marks.map(brandThing), ...(bySort ?? others).flatMap(({ of }) => of.map(roleThing)), ...freeMarks.map(brandThing)], [mine, marks, bySort, others, freeMarks]);
  const kind = type ? typeLabel(type, t, lang) : subjectWords(lang).all;
  const kindsOf = useSubjectChips();
  const chips = query && desktop ? undefined : desktop ? sides : kindsOf.chips;
  const has = mine.length || marks.length;
  /* under each other they need a name each; a side is named by the page */
  const both = whole && has && others.length;
  const grid = (of: SubjectType | 'brand', children: React.ReactNode) => <div className={css.grid} data-of={of} style={gridSize(desktop ? size : NARROW)}>{children}</div>;
  const goTo = (id: SubjectType) => { if (!desktop) showPart('role', id); else if (id === type) showSide(id, ''); else { showSide(id, ''); sections.select(id); } };
  return (
    <Frame at={`role:${part}:${desktop ? side : ''}`} title={kind} order={things} listed={desktop} chips={chips} chip={desktop ? side : part} onChip={(id) => { if (desktop) showSide(sections.current, id === 'mine' ? 'mine' : ''); else kindsOf.onChip(id); }} tools={desktop ? <CardView /> : undefined}>
      {!roles ? null : query && !things.length ? <p className={css.none}>{words('none', { q: query })}</p> : (
        <div data-role-kind={type ?? 'person'}>
          {!count && !query && (type || !marks.length) ? <Begin type={type} /> : null}
          {both ? <Section name={t('homeTools.mine')} /> : null}
          {mine.map((group) => <React.Fragment key={group.type}>
            {type ? null : <h3 className={css.kind}>{typeLabel(group.type, t, lang)}</h3>}
            {grid(group.type, group.of.map((role) => <RoleTile key={role.id} thing={roleThing(role)} />))}
          </React.Fragment>)}
          {marks.length ? <><h3 className={css.kind}>{t('libraryKinds.brand')}</h3>{grid('brand', marks.map((brand) => <BrandCard key={brand.id} thing={brandThing(brand)} />))}</> : null}
          {others.length && (whole ? has || type : own) ? <div data-library-community=""><Section name={column('community')} {...(whole ? {} : { more: others.reduce((n, one) => n + one.more, 0), onMore: () => showSide(sections.current, '') })} /></div> : null}
          {bySort ? bySort.map(({ id, label, of }) => <React.Fragment key={id}>{bySort.length > 1 ? <div data-library-sort={id}><Section name={label} /></div> : null}{grid(type!, of.map((role) => <RoleTile key={role.id} thing={roleThing(role)} />))}</React.Fragment>) : others.map((group) => <React.Fragment key={group.type}>
            {type ? null : <h3 className={css.kind}>{typeLabel(group.type, t, lang)}{group.more > group.of.length ? <button type="button" data-library-all={group.type} onClick={() => goTo(group.type)}>{t('libraryPage.all')}</button> : null}</h3>}
            {grid(group.type, group.of.map((role) => <RoleTile key={role.id} thing={roleThing(role)} />))}
          </React.Fragment>)}
          {freeMarks.length ? <><h3 className={css.kind}>{t('libraryKinds.brand')}{madeUp.length > freeMarks.length ? <button type="button" data-library-all="brand" onClick={() => desk.go({ kind: 'brand', at: '' })}>{t('libraryPage.all')}</button> : null}</h3>{grid('brand', freeMarks.map((brand) => <BrandCard key={brand.id} thing={brandThing(brand)} />))}</> : null}
        </div>
      )}
    </Frame>
  );
}

/** None of one's own yet: what one is for, in a line, and the ways to begin. The ready-made ones are right under it. */
export function Beginning({ art, title, says, children, ...data }: { art: string; title: string; says: string; children: React.ReactNode } & { [data: `data-${string}`]: string }) {
  return <div className={css.begin} data-library-blank="" {...data}><i><SlotArt name={art} /></i><div><b>{title}</b><p>{says}</p></div><span>{children}</span></div>;
}
function Begin({ type }: { type: SubjectType | undefined }) {
  const lang = useLanguage();
  const { words } = useSaid();
  const { open, input } = useFileDialog((files) => { if (files.length) newRole(type ?? 'person', { files }); });
  return (
    <Beginning art={type ?? 'other'} title={type ? kindWord(lang, 'empty', type) : words('empty_all')} says={words(`say_${type ?? 'all'}` as SubjectWord)}>
      <button type="button" className={`${page.button} ${page.full}`} data-library-role-add="" onClick={() => newRole(type ?? 'person')}>{type ? kindWord(lang, 'create', type) : words('create_all')}</button>
      <button type="button" className={`${page.button} ${page.soft}`} data-library-role-begin-photos="" onClick={() => open({ accept: PHOTOS, many: true })}>{words('usePhotos')}</button>
      {input}
    </Beginning>
  );
}

function One({ role }: { role: Role }) {
  const t = useT();
  const lang = useLanguage();
  const { words } = useSaid();
  const desk = useDesk();
  const roles = useRoles();
  const { order } = useSubjectView();
  const type = subjectType(role);
  const current = useSubjectSections().current;
  /* back from it one is on the side it is of */
  const shared = Boolean(role.ready);
  React.useEffect(() => showSide(current, shared ? '' : 'mine'), [current, shared]);
  const given = useReadyRoles(type);
  const all = React.useMemo(() => (role.ready ? given : listed(roles ?? [], current || undefined, order, '', lang)), [role.ready, given, roles, current, order, lang]);
  const at = all.findIndex((one) => one.id === role.id);
  const step = (by: number, label: string, icon: React.ReactNode) => { const next = all[at + by]; return <button type="button" className={page.icon} aria-label={label} title={label} disabled={at < 0 || !next} data-library-subject-step={by} onClick={() => next && desk.go({ kind: 'role', at: next.id })}>{icon}</button>; };
  /* its name stands in the column beside it, which is the way to the others and back */
  const named = useColumn().open && !role.ready;
  /* back among the others it is the one picked, as it was */
  const back = () => { desk.back(); const thing = roleThing(role); setPicked({ anchor: thing.key, list: [thing] }); };
  return (
    <Frame at={`role:${role.id}`} title={role.name} back={{ label: t('libraryPage.back'), ...(named ? { listed: true } : { words: typeLabel(type, t, lang) }), onBack: back }} order={NONE}
      tools={named ? undefined : desk.tools ? <><span style={{ flex: 1 }} />{step(-1, words('before'), <ArrowUp size={16} strokeWidth={1.7} />)}{step(1, words('after'), <ArrowDown size={16} strokeWidth={1.7} />)}</> : undefined}>
      <SubjectSheet role={role} />
      {/* beside a film there is no column of its own for what is known of it */}
      {desk.tools ? null : <div className={css.under}><SubjectInfo role={role} opened /></div>}
    </Frame>
  );
}
