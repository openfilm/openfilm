/**
 * Beside the subjects of a kind: one's own by name, each with its face, for one who looks for somebody goes by who it is;
 * one with several looks unfolds to them. A press opens it beside. What the Community has is at the foot, as beside every
 * kind (ColumnFoot). Where all kinds are shown together their names stand here.
 */
import * as React from 'react';
import { brandInks } from '../../../../../src/brand-pages.mjs';
import { cardOf, looksOf, type Subject } from '../../../../../src/role-parts.mjs';
import { useLanguage, useT } from '@/i18n';
import { useColumnText, type ColumnWord } from '@/i18n/library-columns';
import { subjectWord, type SubjectWord } from '@/i18n/subject-pages';
import { typeLabel } from '@/i18n/subjects';
import { unfoldFolder, useFolderColumn } from '@/lib/library-column';
import { useBrands, type Brand } from '@/lib/library-brands';
import { showLibrarySpot, useLibrarySpot } from '@/lib/library-kinds';
import { SUBJECT_TYPES, useRoles, type Role, type RolePicture } from '@/lib/library-roles';
import { Unfold } from '../Unfold';
import { AssetMark, isAssetMark } from './asset-marks';
import { Mark } from './BrandEdit';
import { Column, Row } from './Column';
import { ColumnFoot, COMMUNITY, MINE } from './ColumnFoot';
import css from './column.module.css';
import { queryCell } from './desk';
import { ImgOr } from './ImgOr';
import { menuCell } from './menu';
import { listed, lookCell, showSide, useSide } from './subject-list';
import { isAlone, subjectIs } from './SubjectParts';
import { useReadyBrand, useReadyRole } from './subject-ready';
import { useSubjectSections } from './subject-sections';
import { useSubjectView } from './subject-view';
import { brandThing, roleThing, type Thing } from './things';

/** One's face, or the thing itself, as small as a mark. */
function Face({ picture, subject, round }: { picture: (RolePicture & { empty?: string | undefined }) | undefined; subject: Subject; round?: boolean }) {
  if (!picture) return <span className={css.face} data-round={round || undefined} />;
  const alone = isAlone(picture, subject);
  const src = alone ? picture.cutUrl! : picture.url.startsWith('/api/library/roles/') ? `${picture.url}?w=160` : picture.url;
  const someone = subject === 'person' || subject === 'avatar';
  return <span className={css.face} data-round={round || undefined} data-head={someone && picture.view !== 'expression' ? '' : undefined} data-whole={alone && !someone ? '' : undefined}><ImgOr src={src} loading="lazy" decoding="async" {...(picture.empty ? { style: { objectViewBox: `inset(${picture.empty})` } as React.CSSProperties } : {})} /></span>;
}
/** The picture one is told by: a face seen near, where there is one. */
const faceOf = (role: Role) => role.pictures.find((one) => one.view === 'expression') ?? cardOf(role).main ?? role.pictures[0];

/** What every one of these columns is told by its rows. */
function useRows(label: string, lit: string | null) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [lit]);
  const menu = menuCell.use();
  const asked = menu?.things.length === 1 ? menu.things[0]!.key : '';
  const ask = (thing: Thing) => (event: { clientX: number; clientY: number }, of: Element) => menuCell.set({ x: event.clientX, y: event.clientY, things: [thing], of });
  const row = (at: string, rest: Omit<React.ComponentProps<typeof Row>, 'at' | 'lit' | 'stop' | 'asked'>, key = '') => <Row key={at} at={at} lit={at === lit} stop={at === (lit ?? MINE)} asked={Boolean(key) && key === asked} {...rest} />;
  return { box, row, ask, label };
}
const leave = () => queryCell.set('');
/** One's own by name, under the row of all of them; `none`: what is said while there are none. */
const Named = ({ none, children }: { none?: string | undefined; children: React.ReactNode }) => (
  <div role="group" className={css.named} data-library-part="subjects:mine" data-none={none ? '' : undefined}>{none ? <p className={css.none} data-library-none="">{none}</p> : children}</div>
);

export function RoleColumn({ sought }: { sought: boolean }) {
  const t = useT();
  const lang = useLanguage();
  const words = useColumnText();
  const said = (key: SubjectWord) => subjectWord(lang, key);
  const { at } = useLibrarySpot();
  const sections = useSubjectSections();
  const type = SUBJECT_TYPES.find((one) => one === sections.current);
  const { order } = useSubjectView();
  const roles = useRoles();
  const mine = React.useMemo(() => listed(roles ?? [], type, order, '', lang), [roles, type, order, lang]);
  const side = useSide(sections.current, roles && mine.length);
  const ready = useReadyRole(at);
  const look = lookCell.use();
  const { opened } = useFolderColumn();
  const label = type ? typeLabel(type, t, lang) : t('libraryKinds.role');
  const one = at && !ready ? mine.find(({ id }) => id === at) : undefined;
  const looks = one ? looksOf(one) : [];
  const shownLook = look.of === at && looks.length > 1 && looks[0]!.id !== look.look && looks.some(({ id }) => id === look.look) ? look.look : '';
  const folded = (id: string) => !opened.includes(`subject:${id}`);
  const lit = sought ? null : ready ? COMMUNITY : at ? (shownLook && !folded(at) ? `look:${at}/${shownLook}` : `one:${at}`) : side || COMMUNITY;
  const { box, row, ask } = useRows(label, lit);
  const open = (id: string, of = '') => { leave(); lookCell.set({ of: id, look: of }); showLibrarySpot({ kind: 'role', at: id }); };
  const all = (to: 'mine' | '') => { leave(); showSide(sections.current, to); showLibrarySpot({ kind: 'role', at: '' }); };
  const go = (to: string) => {
    if (to.startsWith('kind:')) { leave(); sections.select(to.slice(5)); return; }
    if (to.startsWith('look:')) { const [id, ...rest] = to.slice(5).split('/'); open(id!, rest.join('/')); return; }
    if (to.startsWith('one:')) open(to.slice(4)); else all(to === MINE ? 'mine' : '');
  };
  const turn = (id: string) => unfoldFolder(`subject:${id}`, folded(id));
  const branch = (role: Role) => {
    const thing = roleThing(role);
    const its = looksOf(role);
    const several = its.length > 1;
    const subject = subjectIs(role);
    const someone = subject === 'person' || subject === 'avatar';
    const here = `one:${role.id}`;
    const wide = several && !folded(role.id);
    return (
      <div key={role.id} className={css.node}>
        {row(here, {
          name: role.name, mark: <Face picture={faceOf(role)} subject={subject} round={someone} />, onAsk: ask(thing), ...(several ? { open: wide, onTurn: () => turn(role.id) } : {}),
          onGo: () => { if (here === lit && several) turn(role.id); else { open(role.id); if (several && folded(role.id)) turn(role.id); } },
        }, thing.key)}
        {several ? <Unfold open={wide} role="group" className={css.kids}>{its.map((of) => (
          <div key={of.id} className={css.node}>{row(`look:${role.id}/${of.id}`, { name: of.name || said(`first_${subject}` as SubjectWord), deep: 1, mark: <Face picture={of.pictures[0]} subject={subject} />, onGo: () => open(role.id, of.id) })}</div>
        ))}</Unfold> : null}
      </div>
    );
  };
  const kind = sections.current;
  return (
    <Column of="role" box={box} label={label} go={go} foot={<ColumnFoot lit={lit} onGo={() => all('')} />}>
      <div role="group">
        {row(MINE, { name: words(`mine_${type ?? 'all'}` as ColumnWord), mark: <AssetMark name={isAssetMark(kind) ? kind : 'subjects'} />, count: mine.length, onGo: () => all('mine') })}
        {type ? null : [...SUBJECT_TYPES, 'brand' as const].map((id) => row(`kind:${id}`, { name: id === 'brand' ? t('libraryKinds.brand') : typeLabel(id, t, lang), mark: <AssetMark name={id} />, onGo: () => { if (id === 'brand') { leave(); showLibrarySpot({ kind: 'brand', at: '' }); } else go(`kind:${id}`); } }))}
      </div>
      <Named none={!roles || mine.length ? undefined : words('noneSubject')}>{mine.map(branch)}</Named>
    </Column>
  );
}

/** Its logo on its own ground, as small as a mark; without one, its first letter. */
function Badge({ brand }: { brand: Brand }) {
  const { seat, onSeat } = brandInks(brand);
  return <span className={css.face} data-badge="" style={{ background: seat, color: onSeat }}>{brand.mark ? <Mark brand={brand} high={72} /> : [...brand.name.trim()][0]}</span>;
}
export function BrandColumn({ sought }: { sought: boolean }) {
  const t = useT();
  const lang = useLanguage();
  const words = useColumnText();
  const { at } = useLibrarySpot();
  const { order } = useSubjectView();
  const brands = useBrands()?.list;
  const ready = useReadyBrand(at);
  const mine = React.useMemo(() => (order === 'name' ? [...brands ?? []].sort((a, b) => a.name.localeCompare(b.name, lang, { numeric: true })) : brands ?? []), [brands, order, lang]);
  const label = t('libraryKinds.brand');
  const side = useSide('brand', brands ? brands.length : null);
  const lit = sought ? null : ready ? COMMUNITY : at ? `one:${at}` : side || COMMUNITY;
  const { box, row, ask } = useRows(label, lit);
  const go = (to: string) => { leave(); if (!to.startsWith('one:')) showSide('brand', to === MINE ? 'mine' : ''); showLibrarySpot({ kind: 'brand', at: to.startsWith('one:') ? to.slice(4) : '' }); };
  const branch = (brand: Brand) => { const thing = brandThing(brand); return row(`one:${brand.id}`, { name: brand.name, mark: <Badge brand={brand} />, onAsk: ask(thing), onGo: () => go(`one:${brand.id}`) }, thing.key); };
  return (
    <Column of="brand" box={box} label={label} go={go} foot={<ColumnFoot lit={lit} onGo={() => go(COMMUNITY)} />}>
      <div role="group">{row(MINE, { name: words('mine_brand'), mark: <AssetMark name="brand" />, count: mine.length, onGo: () => go(MINE) })}</div>
      <Named none={!brands || mine.length ? undefined : words('noneBrand')}>{mine.map(branch)}</Named>
    </Column>
  );
}
