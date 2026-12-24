/**
 * 角色: the people, things and places that come back in one's films. The page is their pictures, large, by what they
 * are, and after each kind's last the place for the next. One pressed is its own page: its pictures, how it looks, the
 * voice it speaks with, the films it is in, and a film to make with it. What is written there is kept as it is written.
 */
import * as React from 'react';
import { AtSign, Check, ChevronDown, ImagePlus, Mic, MoreHorizontal, Pause, Play, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { PICTURES_MOST, readRoles, ROLE_KINDS, roleActions, useRoleFilms, useRoles, type Role, type RoleKind } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { voiceLook } from '@/lib/library-voices';
import { openProject } from '@/lib/navigate';
import { posterUrl as projectPoster } from '@/lib/projects-page';
import { quoteWords, useMediaQuote } from '@/lib/quote';
import type { MediaSources } from '@/lib/workspace-resources';
import { ContextMenu } from '../ContextMenu';
import { AssetViewer, type Viewed } from '../viewer/AssetViewer';
import { cell } from './cell';
import { useDesk, useTarget } from './desk';
import { IntoFilm, Make, Put } from './Dock';
import { Frame, Section, type Chip } from './Frame';
import { KeptText } from './KeptText';
import { hear, stopHearing, usePlaying } from './listen';
import { morePhotosOf, newRole } from './new-role';
import { dropRole, kindEntry } from './role-acts';
import page from './page.module.css';
import { partCell, showPart } from './parted';
import { RATIO, roleTrouble } from './RoleNew';
import css from './roles.module.css';
import { roleThing, type Thing, type ThingOf } from './things';
import { useRoleVoice, VoicePick } from './VoicePick';
import { fillIn } from './words';

type RoleOne = ThingOf<'role'>;
const NONE: readonly Thing[] = [];
/** A picture of a role at the width it is seen at, sharp on a screen of two dots a point. */
const small = (url: string, w = 960) => `${url}?w=${w}`;

export function RolesPage({ at }: { at: string }) {
  const t = useT();
  const roles = useRoles();
  const desk = useDesk();
  const role = at ? roles?.find((one) => one.id === at) : undefined;
  /* one that is no more (deleted, here or in another window): all of them */
  const gone = Boolean(at && roles && !role);
  React.useEffect(() => { if (gone) desk.go({ kind: 'role', at: '' }); }, [gone, desk]);
  if (at && !gone) return role ? <One key={role.id} role={role} /> : <Frame at="role:" title={t('libraryKinds.role')} say={t('libraryPage.roleSay')} order={NONE}>{null}</Frame>;
  return <All roles={roles} />;
}

function All({ roles }: { roles: readonly Role[] | null }) {
  const t = useT();
  const part = partCell.use().role ?? '';
  const kinds = part ? ROLE_KINDS.filter((kind) => kind === part) : ROLE_KINDS;
  const of = React.useMemo(() => new Map(ROLE_KINDS.map((kind) => [kind, (roles ?? []).filter((role) => role.kind === kind).map(roleThing)])), [roles]);
  const order = React.useMemo(() => kinds.flatMap((kind) => of.get(kind)!), [of, part]); // eslint-disable-line react-hooks/exhaustive-deps
  const chips: Chip[] = roles?.length ? [{ id: '', label: t('libraryPage.everything') }, ...ROLE_KINDS.map((kind) => ({ id: kind, label: t(`libraryPage.role_${kind}`) }))] : [];
  return (
    <Frame at={`role:${part}`} title={t('libraryKinds.role')} say={t('libraryPage.roleSay')} order={order} chips={chips} chip={part} onChip={(id) => showPart('role', id)}>
      {!roles ? null : !roles.length ? (
        <div className={css.first}>{ROLE_KINDS.map((kind) => <Add key={kind} kind={kind} such />)}</div>
      ) : kinds.map((kind) => (
        <React.Fragment key={kind}>
          {part ? null : <Section name={t(`libraryPage.role_${kind}`)} />}
          <div className={css.roles} data-kind={kind} data-role-kind={kind} style={part ? { marginTop: 8 } : undefined}>{of.get(kind)!.map((thing) => <RoleTile key={thing.key} thing={thing} />)}<Add kind={kind} /></div>
        </React.Fragment>
      ))}
    </Frame>
  );
}
/** Where the next one goes. `such`: with what kind of thing is meant, while there is none to see it by. */
function Add({ kind, such }: { kind: RoleKind; such?: boolean }) {
  const t = useT();
  return <button type="button" className={`${css.role} ${css.add}`} data-kind={kind} data-library-role-add={kind} onClick={() => newRole(kind)}><Plus size={20} strokeWidth={1.6} />{such ? <><b>{t(`libraryPage.add_${kind}`)}</b><small>{t(`libraryPage.such_${kind}`)}</small></> : t(`libraryPage.add_${kind}`)}</button>;
}

/** Someone, a thing or a place, by its first picture and its name. */
export const RoleTile = React.memo(function RoleTile({ thing }: { thing: RoleOne }) {
  const t = useT();
  const { chat } = useDesk();
  const picked = useIsPicked(thing.key);
  const { role } = thing;
  const [cover] = role.pictures;
  return (
    <div className={css.role} data-kind={role.kind} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-label={role.name}>
      {cover ? <img src={small(cover.url)} alt="" loading="lazy" decoding="async" draggable={false} /> : null}
      <b>{role.name}</b>
      {chat ? <button type="button" className={css.tick} data-act="tick" aria-pressed={picked} aria-label={fillIn(t('libraryPage.pickOne'), { name: role.name })}><Check size={14} strokeWidth={2.6} /></button> : null}
    </div>
  );
});
export const RoleTiles = ({ things }: { things: readonly RoleOne[] }) => <>{ROLE_KINDS.map((kind) => { const of = things.filter((thing) => thing.role.kind === kind); return of.length ? <div key={kind} className={css.roles} data-kind={kind} style={{ marginBottom: 16 }}>{of.map((thing) => <RoleTile key={thing.key} thing={thing} />)}</div> : null; })}</>;

/* ── one on its own ── */

/** How many more views of each are being drawn, whichever page one is on meanwhile. */
const drawingCell = cell<Readonly<Record<string, number>>>({});
const MORE = 3;
async function drawViews(role: Role, t: (key: string) => string): Promise<void> {
  if (drawingCell.get()[role.id] !== undefined) return;
  const left = (n: number | null) => { const { [role.id]: _, ...rest } = drawingCell.get(); drawingCell.set(n === null ? rest : { ...rest, [role.id]: n }); };
  left(Math.min(MORE, PICTURES_MOST - role.pictures.length));
  try {
    const id = await roleActions.more(role.id);
    for (;;) {
      await new Promise((done) => setTimeout(done, 1200));
      const now = await roleActions.drawn(id);
      await readRoles();
      left(now.left);
      if (now.left) continue;
      const failed = now.pictures.flatMap((one) => (one && 'failed' in one ? one : []));
      if (failed.length) sayError(t(failed.some((one) => one.failed === 'balance') ? 'libraryPage.drawNoCredits' : 'libraryPage.drawFailed'));
      break;
    }
  } catch (error) { sayError(roleTrouble(error, t)); } finally { left(null); }
}

function One({ role }: { role: Role }) {
  const t = useT();
  const desk = useDesk();
  const change = (next: Parameters<typeof roleActions.change>[1]) => roleActions.change(role.id, next).catch(() => sayError(t('libraryPage.failed')));
  return (
    <Frame at={`role:${role.id}`} title={role.name} onTitle={(name) => void change({ name })} back={{ label: t('libraryPage.back'), onBack: desk.back }} more={<More role={role} />} order={NONE}>
      <div className={css.one} data-library-role={role.id}>
        <Pictures role={role} />
        <Card role={role} change={change} />
      </div>
    </Frame>
  );
}

function More({ role }: { role: Role }) {
  const t = useT();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={trigger} type="button" className={page.icon} aria-label={t('libraryKinds.more')} title={t('libraryKinds.more')} aria-haspopup="menu" aria-expanded={Boolean(at)} data-library-role-more=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 6 }); }}><MoreHorizontal size={16} strokeWidth={1.8} /></button>
    {at ? <ContextMenu x={at.x} y={at.y} trigger={trigger} onClose={() => setAt(null)} items={[
      { id: 'photos', icon: <ImagePlus size={14} />, label: t('libraryPage.morePhotos'), disabled: role.pictures.length >= PICTURES_MOST, onSelect: () => morePhotosOf(role) },
      { id: 'views', icon: <Sparkles size={14} />, label: t('libraryPage.moreViews'), disabled: role.pictures.length >= PICTURES_MOST, onSelect: () => void drawViews(role, t) },
      kindEntry(role, t),
      { id: 'line', separator: true },
      { id: 'drop', icon: <Trash2 size={14} />, danger: true, label: fillIn(t('libraryPage.dropRole'), { name: role.name }), onSelect: () => void dropRole(role, t) },
    ]} /> : null}
  </>;
}

/** Its pictures, the first one large; after the last, more of them: drawn when they were drawn, else photos. */
function Pictures({ role }: { role: Role }) {
  const t = useT();
  const lang = useLanguage();
  const [large, setLarge] = React.useState<number | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; file: string } | null>(null);
  const { pictures } = role;
  const drawing = drawingCell.use()[role.id];
  const quote = useMediaQuote('image', { prompt: 'x', ratio: RATIO[role.kind], quality: 'medium' }, {}, Boolean(role.drawn));
  const most = Math.min(MORE, PICTURES_MOST - pictures.length);
  const cost = quoteWords(t, quote?.pays === 'credits' && typeof quote.credits === 'number' ? { ...quote, credits: quote.credits * most } : quote);
  const files = pictures.map((one) => one.file);
  const put = (next: readonly string[], back: readonly string[], words?: string) => roleActions.change(role.id, { files: next })
    .then(() => { if (words) say(words, { undo: () => roleActions.change(role.id, { files: back }) }); }, () => sayError(t('libraryPage.failed')));
  const viewed = React.useMemo(() => {
    const sources: MediaSources = { file: ({ path }) => path, poster: ({ path }) => path, wave: () => '' };
    return pictures.map((one): Viewed => ({ kind: 'file', file: { path: one.url, name: role.name, dir: '', size: 0, mtimeMs: 0, kind: 'image' }, sources }));
  }, [pictures, role.name]);
  /* the next goes where the last row leaves room (two fit beside the first, three in every row after), else in a line under them */
  const there = pictures.length + (drawing ?? 0);
  const room = there < 3 ? 3 - there : (6 - there % 3) % 3;
  const beside = there === 1 ? 'tall' : room === 2 ? 'wide' : room === 1 ? 'one' : undefined;
  return (
    <div className={css.shots}>
      {pictures.map((one, i) => (
        <div key={one.file} className={css.shot} data-kind={role.kind} data-library-role-picture={one.file} role="button" tabIndex={0} aria-label={`${role.name} ${i + 1}`}
          onClick={(event) => { if (!(event.target as Element).closest('button')) setLarge(i); }} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); event.stopPropagation(); setLarge(i); } }}
          onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, file: one.file }); }}>
          <img src={small(one.url, i ? 960 : 1280)} alt="" decoding="async" draggable={false} />
          {pictures.length > 1 ? <button type="button" className={css.more} aria-label={t('libraryKinds.more')} aria-haspopup="menu" aria-expanded={menu?.file === one.file} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.left, y: box.bottom + 6, file: one.file }); }}><MoreHorizontal size={15} strokeWidth={2} /></button> : null}
        </div>
      ))}
      {Array.from({ length: drawing ?? 0 }, (_, i) => <span key={`coming-${i}`} className={css.shot} data-kind={role.kind} data-coming="" />)}
      {drawing !== undefined || most < 1 ? null
        : role.drawn ? <button type="button" className={css.next} data-kind={role.kind} data-beside={beside} data-library-role-views="" onClick={() => void drawViews(role, t)}><Sparkles size={beside ? 20 : 15} strokeWidth={1.7} />{t('libraryPage.moreViews')}{cost ? <small>{cost}</small> : null}</button>
        : <button type="button" className={css.next} data-kind={role.kind} data-beside={beside} data-library-role-more-photos="" onClick={() => morePhotosOf(role)}><ImagePlus size={beside ? 20 : 15} strokeWidth={1.7} />{t('libraryPage.morePhotos')}</button>}
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { id: 'first', label: t('libraryPage.asCover'), disabled: files[0] === menu.file, onSelect: () => void put([menu.file, ...files.filter((file) => file !== menu.file)], files) },
        { id: 'out', label: t('libraryPage.takeOutPicture'), danger: true, disabled: files.length < 2, onSelect: () => void put(files.filter((file) => file !== menu.file), files, t('libraryPage.pictureOut')) },
      ]} /> : null}
      {large === null ? null : <AssetViewer list={viewed} at={large} lang={lang} onAt={setLarge} onClose={() => setLarge(null)} />}
    </div>
  );
}

type Change = (next: Parameters<typeof roleActions.change>[1]) => Promise<unknown>;
function Card({ role, change }: { role: Role; change: Change }) {
  const t = useT();
  const { chat } = useDesk();
  const things = React.useMemo(() => [roleThing(role)], [role]);
  const person = role.kind === 'person';
  return (
    <div className={css.card}>
      <Look role={role} change={change} />
      {person ? <Voice role={role} change={change} /> : null}
      <Films role={role} />
      <p className={css.care}><AtSign size={14} strokeWidth={1.8} />{fillIn(t(person ? 'libraryPage.roleAt_person' : 'libraryPage.roleAt'), { name: role.name })}</p>
      {role.real ? <p className={css.care}><ShieldCheck size={14} strokeWidth={1.8} />{t('libraryPage.roleReal')}</p> : null}
      <div className={css.doit}>
        {chat ? <><Make things={things} /><IntoFilm things={things} /></> : <><Put things={things} /><Make things={things} quiet /></>}
      </div>
    </div>
  );
}

/** How it looks, in one's own words. */
function Look({ role, change }: { role: Role; change: Change }) {
  const t = useT();
  const keep = React.useCallback((about: string) => change({ about }), [change]);
  return <KeptText label={t('libraryPage.looksLike')} value={role.about ?? ''} placeholder={t(`libraryPage.lookLike_${role.kind}`)} onKeep={keep} data={{ 'data-library-role-look': '' }} />;
}

function Voice({ role, change }: { role: Role; change: Change }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const voice = useRoleVoice(role.voice);
  const playing = usePlaying(voice?.key ?? '');
  const plays = playing === 'playing' || playing === 'loading';
  React.useEffect(() => () => stopHearing(), []);
  return (
    <div>
      <span className={css.label}>{t('libraryPage.roleVoice')}</span>
      <div className={css.voice}>
        <button type="button" title={role.voice ? t('libraryPage.changeVoice') : undefined} data-library-role-choose-voice="" onClick={() => { stopHearing(); setOpen(true); }}>
          {role.voice ? <><span className={css.orb} data-plays={plays || undefined} style={voice ? voiceLook(voice.voice) : { background: 'var(--bg-pressed)' }} /><b>{role.voice.name}</b><ChevronDown size={14} strokeWidth={1.8} style={{ flex: 'none', marginInlineStart: -6, color: 'var(--text-faint)' }} /></>
            : <><Mic size={16} strokeWidth={1.7} style={{ color: 'var(--text-muted)' }} /><span>{t('libraryPage.chooseVoice')}</span></>}
        </button>
        {voice ? <button type="button" aria-label={t(plays ? 'assetDrawer.pause' : 'assetDrawer.play')} onClick={() => hear(voice)}>{plays ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}</button> : null}
      </div>
      {open ? <VoicePick name={role.name} now={role.voice} onClose={() => setOpen(false)} onChoose={(next) => void change({ voice: next })} /> : null}
    </div>
  );
}

/** The films it is in: each opens. */
function Films({ role }: { role: Role }) {
  const t = useT();
  const { list } = useTarget();
  const films = useRoleFilms(role);
  if (!films) return null;
  return (
    <div>
      <span className={css.label}>{t('libraryPage.films')}</span>
      <div className={css.films}>
        {films.length ? films.slice(0, 8).map((film) => <button key={film.id} type="button" onClick={() => openProject(film.id)}><Cover film={list?.find((one) => one.id === film.id) ?? film} /><span>{film.name}</span></button>) : <p>{t('libraryPage.neverUsed')}</p>}
      </div>
    </div>
  );
}
function Cover({ film }: { film: { id: string; coverVersion?: string; openedAt?: number } }) {
  const [gone, setGone] = React.useState(false);
  const src = projectPoster(film);
  return <span className={css.film}>{src && !gone ? <img src={src} alt="" onError={() => setGone(true)} /> : null}</span>;
}
