/**
 * One of them, opened: all there is of it on one sheet, each kind laid out as those who make films lay it out. Someone
 * stands turned round on one floor, with their faces and poses under them; one who speaks has their voice, their manner
 * and how much of them is seen beside their portrait; a place is seen whole, closer and from above, and at each hour of a
 * day; a thing from every side, in a hand and as large as it is; what is sold with its three points; a style is what it
 * takes from its pictures, each told in words. What is missing stands in its own place, faint, and is pressed to be drawn
 * or brought. One that is ready-made is only looked at (ReadySheet).
 */
import * as React from 'react';
import { ArrowUp, Check, Ellipsis, LoaderCircle, Plus, Sparkles, X } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { roleActions, type Role } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryVoices, useServices, voiceAccess } from '@/lib/library-voices';
import { isPrivateVoice, previewPrivateVoice } from '@/lib/private-voices';
import { quoteWords, useMediaQuote } from '@/lib/quote';
import type { MediaSources } from '@/lib/workspace-resources';
import { FACTS, TURN, VIEWS, type Subject } from '../../../../../src/role-parts.mjs';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { AssetViewer, type Viewed } from '../viewer/AssetViewer';
import { hear } from './listen';
import page from './page.module.css';
import { SizeArt, sizeIn, SlotArt } from './SlotArt';
import { changeRole, drawInto, letGoFailed, looksIn, roleTrouble, toldOf, useComing, useSaid, viewsOf, type Coming, type LookOf, type Shown } from './subject-acts';
import { MoreOf, NewLook, useAddMenu, useDrawCost, useLookMenu } from './SubjectAdd';
import { Cell, HearVoice, isAlone, subjectIs, VoiceWave } from './SubjectParts';
import { SubjectVoice } from './SubjectVoice';
import { choiceAt, choices, viewWord, type SubjectWord } from '@/i18n/subject-pages';
import { lookCell } from './subject-list';
import css from './subjects.module.css';
import { copyColour } from './subject-colours';
import { useRoleVoice } from './VoicePick';

interface Sheet { role: Role; subject: Subject; look: LookOf; looks: readonly LookOf[]; pick: (look: string) => void; /** only to be looked at */ ready: boolean; enlarge: (file: string) => void; add: ReturnType<typeof useAddMenu>['open']; menu: (event: React.MouseEvent, picture: Shown) => void; menuOf: string | null; coming: readonly Coming[] }
const SheetContext = React.createContext<Sheet | null>(null);
const useSheet = () => React.useContext(SheetContext)!;

export function SubjectSheet({ role }: { role: Role }) {
  const { t, words } = useSaid();
  const lang = useLanguage();
  const subject = subjectIs(role);
  const looks = looksIn(role);
  const held = lookCell.use();
  const at = held.of === role.id ? held.look : '';
  const setAt = (id: string) => lookCell.set({ of: role.id, look: id });
  const look = looks.find((one) => one.id === at) ?? looks[0]!;
  const add = useAddMenu(role);
  const ready = Boolean(role.ready);
  const coming = useComing(role.id);
  const [menu, setMenu] = React.useState<{ x: number; y: number; picture: Shown } | null>(null);
  const [large, setLarge] = React.useState<number | null>(null);
  const { pictures } = role;
  const viewed = React.useMemo(() => {
    const sources: MediaSources = { file: ({ path }) => path, poster: ({ path }) => path, wave: () => '' };
    return pictures.map((one): Viewed => ({ kind: 'file', file: { path: one.url, name: role.name, dir: '', size: 0, mtimeMs: 0, kind: 'image' }, sources }));
  }, [pictures, role.name]);
  const sheet: Sheet = {
    role, subject, look, looks, coming, ready, pick: setAt, add: add.open, menuOf: menu?.picture.file ?? null,
    enlarge: (file) => setLarge(pictures.findIndex((one) => one.file === file)),
    menu: (event, picture) => { event.preventDefault(); event.stopPropagation(); if (ready) return; const box = event.currentTarget.getBoundingClientRect(); setMenu(event.type === 'contextmenu' ? { x: event.clientX, y: event.clientY, picture } : { x: box.left, y: box.bottom + 6, picture }); },
  };
  return (
    <SheetContext.Provider value={sheet}>
      <div className={css.sheet} data-of={subject} data-library-role={role.id} data-ready={ready || undefined}>
        {ready ? subject === 'avatar' ? <Speaker /> : <ReadySheet />
          : subject === 'person' ? <Person /> : subject === 'avatar' ? <Speaker /> : subject === 'style' ? <Style /> : subject === 'other' ? <Other /> : subject === 'place' ? <Place /> : <Thing />}
      </div>
      {add.node}
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={pictureEntries(role, menu.picture, looks, t, words, () => sheet.enlarge(menu.picture.file))} /> : null}
      {large === null || large < 0 ? null : <AssetViewer list={viewed} at={large} lang={lang} onAt={setLarge} onClose={() => setLarge(null)} />}
    </SheetContext.Provider>
  );
}

/* ── what can be done with a picture ── */

const cutting = new Set<string>();
async function cutOut(role: Role, file: string, t: (key: string) => string, words: ReturnType<typeof useSaid>['words']): Promise<void> {
  if (cutting.has(file)) return;
  cutting.add(file);
  say(words('cutting'));
  try { await roleActions.cut(role.id, file); } catch (error) {
    const code = (error as { code?: string }).code;
    sayError(code === 'nothing' ? words('cutNone') : code === 'no-service' ? words('cutNoService') : roleTrouble(error, t));
  } finally { cutting.delete(file); }
}
function pictureEntries(role: Role, picture: Shown, looks: readonly LookOf[], t: (key: string) => string, words: ReturnType<typeof useSaid>['words'], onLarge: () => void): ContextMenuEntry[] {
  const subject = subjectIs(role);
  const all = toldOf(role);
  const put = (next: Partial<ReturnType<typeof toldOf>[number]>) => void changeRole(role, { pictures: all.map((one) => (one.file === picture.file ? { ...one, ...next } : one)) }, t);
  const views = viewsOf(role);
  const cover = role.pictures[0]?.file === picture.file;
  const alone = subject !== 'avatar' && subject !== 'style' && subject !== 'place';
  const again = role.drawn || subject !== 'avatar' ? picture.shows && views.includes(picture.shows) && subject !== 'style' && picture.shows !== 'shot' : false;
  return [
    { id: 'large', label: t('libraryPage.enlarge'), onSelect: onLarge },
    ...(views.length > 1 ? [{ id: 'view', label: words('thisIs'), submenu: views.map((view): ContextMenuEntry => ({ id: view, label: words(view as SubjectWord), checked: picture.shows === view, onSelect: () => put({ view }) })) }] : []),
    ...(looks.length > 1 ? [{ id: 'look', label: words('belongs'), submenu: looks.map((look): ContextMenuEntry => ({ id: look.id, label: look.name, checked: look.pictures.some((one) => one.file === picture.file), onSelect: () => put({ look: look.id }) })) }] : []),
    { id: 'line', separator: true },
    ...(cover ? [] : [{ id: 'first', label: words('asCover'), onSelect: () => void changeRole(role, { pictures: [...all.filter((one) => one.file === picture.file).map((one) => ({ ...one, ...(views[0] && subject !== 'style' ? { view: views[0] } : {}) })), ...all.filter((one) => one.file !== picture.file)] }, t) }]),
    ...(!alone ? [] : picture.cut ? [{ id: 'plain', label: words(picture.plain ? 'asCut' : 'asPhoto'), onSelect: () => put({ plain: picture.plain ? undefined : true }) }] : [{ id: 'cut', label: words('cutOut'), onSelect: () => void cutOut(role, picture.file, t, words) }]),
    ...(again ? [{ id: 'again', label: words('drawAgain'), onSelect: () => void drawInto(role, { views: [picture.shows], look: picture.look, name: picture.name }, t) }] : []),
    { id: 'gone', separator: true },
    { id: 'out', label: words('takeOut'), danger: true, disabled: role.pictures.length < 2, onSelect: () => void changeRole(role, { pictures: all.filter((one) => one.file !== picture.file) }, t, words('tookOut')) },
  ];
}

/** One of its pictures: pressed, it is seen large; what else can be done is behind the mark on it, and under the right button. */
function Shot({ picture, says, wide, eager, className = '', style }: { picture: Shown; says?: string | undefined; wide?: number; eager?: boolean; className?: string; style?: React.CSSProperties }) {
  const { t } = useSaid();
  const { role, subject, enlarge, menu, menuOf, ready } = useSheet();
  return (
    <figure className={`${css.shot} ${className}`} style={style} data-library-role-picture={picture.file} data-shows={picture.shows || undefined} onContextMenu={(event) => menu(event, picture)}>
      <button type="button" className={css.see} aria-label={[role.name, says].filter(Boolean).join(' ')} onClick={() => enlarge(picture.file)}><Cell picture={picture} subject={subject} {...(wide ? { wide } : {})} ground={!className.includes(css.standing!)} eager={eager === true} /></button>
      {ready ? null : <button type="button" className={css.dots} aria-label={t('libraryKinds.more')} aria-haspopup="menu" aria-expanded={menuOf === picture.file} onClick={(event) => menu(event, picture)}><Ellipsis size={15} strokeWidth={2} /></button>}
      {says ? <figcaption>{says}</figcaption> : null}
    </figure>
  );
}

/** Where a view of someone goes that is not there: their likeness faint, if there is one, and what it would be. */
function Gap({ view, like }: { view: string; like?: Shown | undefined }) {
  const { words } = useSaid();
  const { role, look, add, coming } = useSheet();
  const now = coming.find((one) => one.view === view && one.look === look.id && !one.name);
  const word = viewWord(view);
  const says = word ? words(word) : words('add');
  if (now) return <Waits one={now} />;
  return (
    <button type="button" className={css.gap} data-library-role-fill={view} onClick={(event) => add(event, { view, look: look.id || undefined })}>
      {like?.cutUrl ? <span className={css.ghost} style={{ maskImage: `url("${like.cutUrl}")`, WebkitMaskImage: `url("${like.cutUrl}")` }} /> : null}
      <b><Plus size={15} strokeWidth={1.7} />{role.pictures.length ? words('fill', { view: says }) : words('add')}</b>
    </button>
  );
}
/** A place with a name of its own that nothing is in yet: what goes there in a few faint lines. Pressed, it is drawn or brought. */
function Slot({ art, says, on, data, className = '' }: { art: string; says: string; on: (event: React.MouseEvent) => void; data: string; className?: string }) {
  return <button type="button" className={`${css.slot} ${className}`} aria-haspopup="menu" data-library-role-fill={data} onClick={on}><SlotArt name={art} /><span>{says}</span><i><Plus size={13} strokeWidth={1.8} /></i></button>;
}
/** One of the views of it: its picture, the one on its way, or the place for it. */
function View({ view, says, art = view, wide }: { view: string; says?: string; art?: string; wide?: number }) {
  const { words } = useSaid();
  const { look, coming, add } = useSheet();
  const word = says ?? words(viewWord(view) ?? 'add');
  const had = look.pictures.find((one) => one.shows === view);
  const now = coming.find((one) => one.view === view && one.look === look.id);
  return had ? <Shot picture={had} says={word} {...(wide ? { wide } : {})} /> : <figure>{now ? <Waits one={now} small /> : <Slot art={art} says={word} data={view} on={(event) => add(event, { view, look: look.id || undefined })} />}</figure>;
}
/** One on its way, or one that did not come: pressed, it is tried again. */
function Waits({ one, small }: { one: Coming; small?: boolean | undefined }) {
  const { t } = useSaid();
  const { role } = useSheet();
  return one.failed
    ? <button type="button" className={css.gap} data-small={small || undefined} data-failed="" title={one.failed} onClick={() => { letGoFailed(role.id, one); void drawInto(role, { views: [one.view], look: one.look, name: one.name }, t); }}><b>{t('libraryPage.drawAgain')}</b><X size={13} role="button" aria-label={t('libraryPage.cancel')} onClick={(event) => { event.stopPropagation(); letGoFailed(role.id, one); }} /></button>
    : <span className={css.gap} data-small={small || undefined} data-coming="" role="status"><LoaderCircle size={18} strokeWidth={1.8} /></span>;
}

/* ── its looks ── */

function useLookActs(onPick: (id: string) => void) {
  const { t, words } = useSaid();
  const { role, looks, subject } = useSheet();
  const [menu, setMenu] = React.useState<{ x: number; y: number; look: LookOf } | null>(null);
  const [naming, setNaming] = React.useState('');
  const word = words(`look_${subject}` as SubjectWord);
  const list = role.looks ?? [];
  const rename = (id: string, name: string) => { setNaming(''); const next = name.trim(); if (next && next !== list.find((one) => one.id === id)?.name) void changeRole(role, { looks: list.map((one) => (one.id === id ? { ...one, name: next } : one)) }, t); };
  const drop = ({ id, name }: LookOf) => {
    const gone = new Set(looks.find((one) => one.id === id)!.pictures.map((one) => one.file));
    onPick('');
    void changeRole(role, { looks: list.filter((one) => one.id !== id), pictures: toldOf(role).filter((one) => !gone.has(one.file)) }, t, words('lookGone', { name }));
  };
  const open = (event: React.MouseEvent, look: LookOf) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, look }); };
  const node = menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
    { id: 'name', label: t('libraryPage.rename'), onSelect: () => setNaming(menu.look.id) },
    { id: 'first', label: words('asCover'), disabled: list[0]?.id === menu.look.id, onSelect: () => {
      const first = menu.look.pictures.map((one) => one.file);
      const all = toldOf(role);
      void changeRole(role, { looks: [...list.filter((one) => one.id === menu.look.id), ...list.filter((one) => one.id !== menu.look.id)], pictures: [...all.filter((one) => first.includes(one.file)), ...all.filter((one) => !first.includes(one.file)).map((one) => ({ ...one, look: one.look ?? list[0]!.id }))] }, t);
    } },
    { id: 'line', separator: true },
    { id: 'out', label: words('lookOut', { name: menu.look.name }), danger: true, disabled: looks.length < 2 || looks.every((one) => one.id === menu.look.id || !one.pictures.length), onSelect: () => drop(menu.look) },
  ]} /> : null;
  const field = (look: LookOf) => <input key={look.id} className="of-rename" autoFocus defaultValue={look.name} maxLength={40} aria-label={word} onFocus={(event) => event.target.select()} onBlur={(event) => rename(look.id, event.target.value)}
    onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); if (event.key === 'Escape') setNaming(''); }} />;
  return { word, naming, setNaming, open, node, field };
}

/** Someone's looks, as tabs over them. */
function Looks() {
  const { role, subject, looks, look: now, pick } = useSheet();
  const { word, naming, setNaming, open, node, field } = useLookActs(pick);
  return (
    <div className={css.looks} role="tablist" aria-label={word}>
      {looks.length > 1 ? looks.map((look) => (naming && naming === look.id ? field(look)
        : <button key={look.id} type="button" role="tab" aria-selected={look.id === now.id} data-library-role-look-tab={look.id} onClick={() => pick(look.id)} onDoubleClick={() => setNaming(look.id)} onContextMenu={(event) => open(event, look)}>
          <i>{look.pictures[0] ? <Cell picture={look.pictures[0]} subject={subject} wide={320} /> : null}</i>{look.name}
        </button>)) : null}
      <NewLook role={role} onMade={pick}>{(turned, turn) => <button type="button" className={css.plus} aria-haspopup="dialog" aria-expanded={turned} data-library-role-look-add="" onClick={turn}><Plus size={14} strokeWidth={1.8} />{word}</button>}</NewLook>
      {node}
    </div>
  );
}

/** The hours of a place, the states of a thing, the variants of what is sold: a row of them, those usual ones that are not there yet faint among them. */
function LookRow({ usual, art }: { usual: readonly string[]; art: (i: number) => string }) {
  const { words } = useSaid();
  const { role, subject, looks, look: now, pick, coming } = useSheet();
  const { word, naming, setNaming, open, node, field } = useLookActs(pick);
  const brings = useLookMenu(role, pick);
  /* one of the usual ones is known in whichever language it was named */
  const key: SubjectWord = subject === 'place' ? 'times' : `looks_${subject}` as SubjectWord;
  const had = new Set(looks.map((look) => choiceAt(key, look.name)));
  const title = words(subject === 'place' ? 'look_place' : `look_${subject}` as SubjectWord);
  return (
    <section><h5>{title}</h5><div className={css.hours} data-of={subject} role="tablist" aria-label={word}>
      {looks.map((look) => {
        const at = choiceAt(key, look.name);
        const waits = coming.find((one) => one.look === look.id && one.view === VIEWS[subject][0]);
        return <figure key={look.id}>
          <button type="button" role="tab" aria-selected={look.id === now.id} className={css.hour} data-library-role-look-tab={look.id} onClick={() => pick(look.id)} onDoubleClick={() => look.id && setNaming(look.id)} onContextMenu={(event) => (looks.length > 1 ? open(event, look) : undefined)}>
            {look.pictures[0] ? <Cell picture={look.pictures[0]} subject={subject} wide={480} ground /> : <span className={css.slot} data-coming={waits && !waits.failed ? '' : undefined}>{waits && !waits.failed ? <LoaderCircle size={18} strokeWidth={1.8} /> : <SlotArt name={at >= 0 ? art(at) : 'look'} />}</span>}
          </button>
          {naming && naming === look.id ? field(look) : <figcaption>{(at >= 0 ? choices(words(key))[at] : look.name) || words(`first_${subject}` as SubjectWord)}</figcaption>}
        </figure>;
      })}
      {usual.map((name, i) => (had.has(i) ? null : <figure key={name}><Slot art={art(i)} says={name} data={`look:${i}`} on={(event) => brings.open(event, name)} /></figure>))}
      <figure><NewLook role={role} onMade={pick}>{(turned, turn) => <button type="button" className={css.slot} data-more="" aria-haspopup="dialog" aria-expanded={turned} aria-label={words('otherOne')} data-library-role-look-add="" onClick={turn}><Plus size={17} strokeWidth={1.6} /></button>}</NewLook></figure>
      {node}{brings.node}
    </div></section>
  );
}

/* ── someone ── */

function Person() {
  const { words } = useSaid();
  const { subject, look, coming, add } = useSheet();
  const of = (view: string) => look.pictures.find((one) => one.shows === view);
  const turned = TURN.map((view) => ({ view, picture: of(view) }));
  const standing = turned.flatMap(({ picture }) => picture ?? []);
  const alone = standing.length > 0 && standing.every((one) => isAlone(one, subject));
  /* only seen from the chest up: what is behind them says nothing */
  const half = alone && standing.every((one) => one.half) && !of('back');
  const like = standing.find((one) => isAlone(one, subject));
  const shown = new Set(standing.map((one) => one.file));
  const rest = look.pictures.filter((one) => !shown.has(one.file) && one.shows !== 'expression' && one.shows !== 'pose');
  const waits = coming.filter((one) => one.view === 'shot' && one.look === look.id);
  return <>
    <Looks />
    <div className={css.stage} data-floor={alone || undefined} style={{ '--n': half ? 3 : 4 } as React.CSSProperties}>
      {turned.filter(({ view }) => !(half && view === 'back')).map(({ view, picture }) => (picture
        ? <Shot key={view} picture={picture} says={words(view as SubjectWord)} eager className={alone ? css.standing! : ''} />
        : <figure key={view} data-half={half || undefined}><Gap view={view} like={like} /></figure>))}
    </div>
    <div className={css.folk}>
      <Named view="expression" names={choices(words('faceNames'))} title={words('faces')} />
      <Named view="pose" names={choices(words('poseNames'))} title={words('poses')} />
    </div>
    <Try />
    <section><h5>{words('shots')}</h5><div className={css.just} data-low="">
      {rest.map((one) => <Shot key={one.file} picture={one} wide={640} style={{ '--r': shapeOf(one) } as React.CSSProperties} />)}
      {waits.map((one) => <figure key={one.job} style={{ '--r': 1 } as React.CSSProperties}><Waits one={one} small /></figure>)}
      <figure style={{ '--r': 1 } as React.CSSProperties} data-last=""><button type="button" className={css.slot} data-more="" aria-haspopup="menu" aria-label={words('morePhotos')} data-library-role-more-photos="" onClick={(event) => add(event, { view: 'shot', look: look.id || undefined })}><Plus size={17} strokeWidth={1.6} /></button></figure>
      <i />
    </div></section>
  </>;
}
/** Their faces, or how they stand: the usual ones each in a place of its own, then those of one's own. */
function Named({ view, names, title }: { view: 'expression' | 'pose'; names: readonly string[]; title: string }) {
  const { words } = useSaid();
  const { role, look, coming, add } = useSheet();
  const key: SubjectWord = view === 'pose' ? 'poseNames' : 'faceNames';
  const all = look.pictures.filter((one) => one.shows === view);
  const waits = coming.filter((one) => one.view === view && one.look === look.id);
  const usual = names.map((name, i) => ({ name, picture: all.find((one) => choiceAt(key, one.name) === i), waits: waits.find((one) => choiceAt(key, one.name) === i) }));
  const missing = usual.filter((one) => !one.picture && !one.waits).map((one) => one.name);
  const placed = new Set(usual.map((one) => one.picture?.file));
  return (
    <section><h5 className={css.tooled}>{title}
      <MoreOf role={role} look={look.id} view={view}>{(open, turn) => <button type="button" aria-haspopup="dialog" aria-expanded={open} data-library-role-fill={view} onClick={turn}>{words('ownOne')}</button>}</MoreOf>
    </h5><div className={css.named} data-of={view}>
      {usual.map(({ name, picture, waits: now }, i) => (picture ? <Shot key={name} picture={picture} says={name} wide={480} />
        : now ? <figure key={name}><Waits one={now} small /><figcaption>{name}</figcaption></figure>
          : <figure key={name}><Slot art={`${view === 'pose' ? 'pose' : 'face'}:${i}`} says={name} data={`${view}:${i}`} on={(event) => add(event, { view, look: look.id || undefined, name }, missing)} /></figure>))}
      {all.filter((one) => !placed.has(one.file)).map((one) => <Shot key={one.file} picture={one} says={one.name || words(view)} wide={480} />)}
      {waits.filter((one) => choiceAt(key, one.name) < 0).map((one) => <figure key={one.job}><Waits one={one} small /><figcaption>{one.name}</figcaption></figure>)}
    </div></section>
  );
}
/** How wide a picture is by its height, no stranger than a row of them can take. */
const shapeOf = ({ ratio }: Shown): number => Math.min(2, Math.max(0.6, ratio || 1));

/* ── one who speaks ── */

function Speaker() {
  const { t, words } = useSaid();
  const { role, look, ready } = useSheet();
  const first = look.pictures.find((one) => one.shows === 'shot') ?? look.pictures[0];
  const [half, full, backdrop] = ['half', 'full', 'backdrop'].map((view) => look.pictures.find((one) => one.shows === view && one !== first));
  const shown = new Set([first, half, full, backdrop].map((one) => one?.file));
  const tones = choices(words('tones'));
  const tone = role.facts?.tone ?? '';
  const at = choiceAt('tones', tone);
  if (!first) return null;
  return <>
    <div className={css.host} style={{ '--r': Math.min(1, first.ratio || 0.75) } as React.CSSProperties}>
      <Shot picture={first} wide={1280} eager className={css.portrait!} />
      <div>
        {ready ? <header><h2>{role.name}</h2>{role.facts?.good ? <p>{role.facts.good}</p> : null}</header> : null}
        {role.voice || !ready ? <section><h5>{words('voice')}</h5><div className={css.panel}>{ready ? <div className={css.voice}><HearVoice voice={role.voice} /><VoiceWave voice={role.voice} /><span>{role.voice?.name}</span></div>
          : <SubjectVoice name={role.name} voice={role.voice} onChoose={(voice) => void changeRole(role, { voice }, t)} />}</div></section> : null}
        {ready && !tone ? null : <section><h5>{words('tone')}</h5><div className={css.tones} role="group" aria-label={words('tone')}>
          {tones.map((one, i) => (ready && i !== at ? null : <button key={one} type="button" disabled={ready} aria-pressed={i === at} data-library-role-tone={i} onClick={() => void changeRole(role, { facts: { tone: i === at ? '' : one } }, t, undefined, { facts: { tone } })}>{one}</button>))}
          {tone && at < 0 ? <button type="button" aria-pressed="true" disabled>{tone}</button> : null}
        </div></section>}
        {ready ? null : <>
          <section><h5>{words('hearIt')}</h5>{role.voice ? <Line role={role} /> : <p className={css.quiet}>{words('sayNeeds')}</p>}</section>
          <section><h5>{words('framing')}</h5><div className={css.framed}>
            <Shot picture={{ ...first, shows: 'shot' }} says={words('close')} wide={480} />
            <View view="half" /><View view="full" />
          </div></section>
          <section className={css.grows}><h5>{words('backdrop')}</h5><div className={css.behind}><View view="backdrop" wide={1280} /></div></section>
        </>}
      </div>
    </div>
    {ready ? null : <><Try /><Pictures of={look.pictures.filter((one) => !shown.has(one.file))} name={words('shots')} last view="shot" /></>}
  </>;
}
/** A line of one's own, said by the voice it has. */
function Line({ role }: { role: Role }) {
  const { t, words } = useSaid();
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [had, setHad] = React.useState<{ words: string; url: string } | null>(null);
  const thing = useRoleVoice(role.voice);
  const voices = useLibraryVoices();
  const services = useServices();
  const own = thing && isPrivateVoice(thing.voice) ? thing.voice : null;
  const access = React.useMemo(() => (thing && voices ? voiceAccess(voices.providers, services)[thing.voice.provider] : undefined), [thing, voices, services]);
  const line = typed.trim();
  const quote = useMediaQuote(thing && !own && access ? 'tts' : null, { text: line || 'x', voice: thing?.voice.id ?? '' }, access ? { via: access.via, ...(access.models[0] ? { model: access.models[0] } : {}) } : {}, Boolean(line));
  const go = async () => {
    if (!thing || !line || busy) return;
    if (had?.words === line) { hear(thing, had.url); return; }
    setBusy(true);
    try {
      const url = own ? (await previewPrivateVoice(own.uid, line)).voice.previewUrl ?? '' : access ? await roleActions.say(role.id, line, { via: access.via, model: access.models[0] }) : '';
      if (!url) { sayError(t('libraryPage.failed')); return; }
      setHad({ words: line, url });
      hear(thing, url);
    } catch (error) { sayError(roleTrouble(error, t)); } finally { setBusy(false); }
  };
  if (!thing) return null;
  return (
    <form className={css.line} onSubmit={(event) => { event.preventDefault(); void go(); }}>
      <input value={typed} maxLength={200} placeholder={words('sayIt', { name: role.name })} aria-label={words('sayIt', { name: role.name })} data-library-role-say="" onChange={(event) => setTyped(event.target.value)} />
      {line && had?.words !== line ? <small>{quoteWords(t, quote)}</small> : null}
      <button type="submit" disabled={!line || busy} aria-label={t('assetDrawer.play')}>{busy ? <LoaderCircle size={15} strokeWidth={1.9} /> : <ArrowUp size={15} strokeWidth={2} />}</button>
    </form>
  );
}

/* ── a place ── */

/** Those views it is not known by, and what else there is of it. */
function restOf(look: LookOf, views: readonly string[]): Shown[] {
  const placed = new Set(views.map((view) => look.pictures.find((one) => one.shows === view)?.file));
  return look.pictures.filter((one) => !placed.has(one.file));
}
function Place() {
  const { words } = useSaid();
  return <>
    <div className={css.wide} data-of="place">
      <View view="wide" wide={1600} />
      <div><View view="mid" /><View view="detail" /><View view="above" /></div>
    </div>
    <LookRow usual={choices(words('times'))} art={(i) => `time${i}`} />
    <Try />
    <More views={['wide', 'mid', 'detail', 'above']} />
  </>;
}
/** What has no place of its own on the sheet; with it, the place for one more. */
function More({ views }: { views: readonly string[] }) {
  const { look } = useSheet();
  return <Pictures of={restOf(look, views)} last />;
}

/* ── a thing, what is sold ── */

function Thing() {
  const { t, words } = useSaid();
  const { role, subject } = useSheet();
  const sold = subject === 'product';
  const views = sold ? ['used', 'model', 'pack', 'detail'] : ['side', 'back', 'top', 'detail', 'held'];
  const size = sizeIn(role.facts?.size);
  const usual = choices(words(`looks_${subject}` as SubjectWord)).slice(0, 4);
  return <>
    <div className={css.round} data-of={subject}>
      <View view="front" says={words(sold ? 'white' : 'front')} wide={1280} />
      <div>
        {views.map((view) => <View key={view} view={view} />)}
        {sold ? null : <figure className={css.sizes}>{size ? <SizeArt size={size} /> : <SlotArt name="held" />}<FactField name="size" says={words('sizeOf')} asks={words('sizeAsk')} onKeep={(next) => void changeRole(role, { facts: { size: next } }, t, undefined, { facts: { size: role.facts?.size ?? '' } })} value={role.facts?.size ?? ''} /></figure>}
      </div>
    </div>
    {sold ? <section><h5>{words('points')}</h5><div className={css.cards} data-n="3">{(['point1', 'point2', 'point3'] as const).map((key, i) => <FactCard key={key} fact={key} asks={choices(words('pointAsk'))[i]!} mark={String(i + 1)} />)}</div></section> : null}
    <LookRow usual={usual} art={(i) => `${sold ? 'kind' : 'state'}${i}`} />
    <Try />
    <More views={['front', ...views]} />
  </>;
}

/* ── written where it stands ── */

function FactField({ name, says, asks, value, onKeep, tall = false }: { name: string; says: string; asks: string; value: string; onKeep: (next: string) => void; tall?: boolean }) {
  const [text, setText] = React.useState(value);
  const leave = React.useRef(false);
  React.useEffect(() => setText(value), [value]);
  const done = () => { const next = text.replace(/\s+/g, ' ').trim(); if (leave.current) setText(value); else if (next !== value) onKeep(next); leave.current = false; };
  const how = { value: text, maxLength: 120, placeholder: asks, 'aria-label': says, spellCheck: false, 'data-library-role-card': name, onBlur: done } as const;
  const key = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => { if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return; event.preventDefault(); event.stopPropagation(); leave.current = event.key === 'Escape'; event.currentTarget.blur(); };
  return tall ? <textarea rows={2} {...how} onChange={(event) => setText(event.target.value)} onKeyDown={key} /> : <input {...how} onChange={(event) => setText(event.target.value)} onKeyDown={key} />;
}
/** What a fact is called on the sheet. */
const FACT_WORD: Readonly<Record<string, SubjectWord>> = { light: 'aLight', texture: 'aTexture', line: 'aLine', comp: 'aComp', size: 'sizeOf' };
/** One thing known of it, as a card one writes on; `of`: the picture that shows it. */
function FactCard({ fact, asks, mark, art, of }: { fact: string; asks: string; mark?: string; art?: string; of?: Shown | undefined }) {
  const { t, words } = useSaid();
  const { role, subject, enlarge, ready } = useSheet();
  const value = role.facts?.[fact] ?? '';
  const says = words(FACT_WORD[fact] ?? fact as SubjectWord);
  return (
    <label className={css.said} data-fact={fact}>
      {of ? <button type="button" className={css.see} aria-label={says} onClick={() => enlarge(of.file)}><Cell picture={of} subject={subject} wide={320} /></button> : art ? <i><SlotArt name={art} /></i> : null}
      <span>{mark ? <b>{mark}</b> : <small>{says}</small>}{ready ? <p>{value}</p> : <FactField name={fact} says={says} asks={asks} value={value} tall onKeep={(next) => void changeRole(role, { facts: { [fact]: next } }, t, undefined, { facts: { [fact]: value } })} />}</span>
    </label>
  );
}
/** What is known of one that is only looked at. */
function Facts({ keys, voice }: { keys: readonly string[]; voice?: Role['voice'] | undefined }) {
  const { words } = useSaid();
  const { role } = useSheet();
  const known = keys.filter((key) => role.facts?.[key]);
  if (!known.length && !voice) return null;
  const points = known.filter((key) => key.startsWith('point'));
  return <>
    {points.length ? <section><h5>{words('points')}</h5><div className={css.cards} data-n={points.length}>{points.map((key, i) => <FactCard key={key} fact={key} asks="" mark={String(i + 1)} />)}</div></section> : null}
    {voice || known.length > points.length ? <div className={css.cards} data-n={known.length - points.length + (voice ? 1 : 0)}>{voice ? <div className={css.said}><span><small>{words('voice')}</small><div className={css.voice}><HearVoice voice={voice} /><VoiceWave voice={voice} /><span>{voice.name}</span></div></span></div> : null}{known.filter((key) => !points.includes(key)).map((key) => <FactCard key={key} fact={key} asks="" />)}</div> : null}
  </>;
}

/** The rest of them in rows of one height, each as wide as it is; after the last, another. */
function Pictures({ of, name, last, view }: { of: readonly Shown[]; name?: string | undefined; last?: boolean; view?: string }) {
  const { words } = useSaid();
  const { look, subject, coming, add } = useSheet();
  const waits = coming.filter((one) => one.look === look.id && !VIEWS[subject].includes(one.view));
  return (
    <section><h5>{name ?? words('more')}</h5><div className={css.just} data-low="">
      {of.map((one) => { const word = viewWord(one.shows); return <Shot key={one.file} picture={one} says={one.name || (word && one.shows !== 'shot' ? words(word) : undefined)} style={{ '--r': shapeOf(one) } as React.CSSProperties} />; })}
      {waits.map((one) => <figure key={`${one.job}${one.view}`} style={{ '--r': 1 } as React.CSSProperties}><Waits one={one} small /></figure>)}
      {last ? <figure style={{ '--r': 1 } as React.CSSProperties} data-last=""><button type="button" className={css.slot} data-more="" aria-haspopup="menu" aria-label={words('add')} data-library-role-more-photos="" onClick={(event) => add(event, { ...(view ? { view } : {}), look: look.id || undefined })}><Plus size={17} strokeWidth={1.6} /></button></figure> : null}
      <i />
    </div></section>
  );
}

/* ── a style, and whatever has no place elsewhere ── */

const WALL = 5;
/** The pictures it is made of, the first the largest; after the last, a place for another. */
function Wall({ of }: { of: readonly Shown[] }) {
  const { words } = useSaid();
  const { look, add, ready } = useSheet();
  const wall = of.slice(0, WALL);
  return (
    <div className={css.moods} data-n={wall.length} data-whole={ready || undefined}>
      {wall.map((one) => { const word = viewWord(one.shows); return <Shot key={one.file} picture={one} says={ready ? one.name : one.name || (word && one.shows ? words(word) : undefined)} wide={1280} eager />; })}
      {!ready && of.length < WALL ? <figure data-add=""><button type="button" className={css.slot} data-more="" aria-haspopup="menu" aria-label={words('add')} data-library-role-more-photos="" onClick={(event) => add(event, look.id ? { look: look.id } : {})}><Plus size={18} strokeWidth={1.6} /></button></figure> : null}
    </div>
  );
}
function Inks() {
  const { words } = useSaid();
  const { role } = useSheet();
  return role.inks?.length ? <div className={css.inks}>{role.inks.map((hex) => <button key={hex} type="button" style={{ background: hex }} data-dark={isDark(hex) || undefined} title={words('copyIt', { hex: hex.toUpperCase() })} onClick={() => void copyColour(hex)}><span>{hex.toUpperCase()}</span></button>)}</div> : null;
}
function Style() {
  const { words } = useSaid();
  const { look } = useSheet();
  const asks = choices(words('aAsk'));
  return <>
    <Wall of={look.pictures} />
    <Inks />
    <div className={css.cards} data-n="5">{FACTS.style.map((key, i) => <FactCard key={key} fact={key} asks={asks[i] ?? ''} art={key} of={look.pictures.find((one) => one.shows === key)} />)}</div>
    <Try />
    {look.pictures.length >= WALL ? <Pictures of={look.pictures.slice(WALL)} last /> : null}
  </>;
}
function Other() {
  const { words } = useSaid();
  const { look } = useSheet();
  return <>
    <Wall of={look.pictures} />
    <div className={css.cards} data-n="1"><FactCard fact="use" asks={words('say_other')} art="use" /></div>
    <Try />
    {look.pictures.length >= WALL ? <Pictures of={look.pictures.slice(WALL)} last /> : null}
  </>;
}
export const isDark = (hex: string): boolean => { const n = Number.parseInt(hex.slice(1), 16); return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) < 140; };

/** One that is ready-made: what there is of it, whole, and what is known of it; nothing stands empty. */
function ReadySheet() {
  const { role, subject, looks, look } = useSheet();
  return <>
    {looks.length > 1 ? <ReadyLooks /> : null}
    <Wall of={look.pictures} />
    {look.pictures.length > WALL ? <div className={css.just}>{look.pictures.slice(WALL).map((one) => <Shot key={one.file} picture={one} says={one.name} style={{ '--r': shapeOf(one) } as React.CSSProperties} />)}<i /></div> : null}
    {subject === 'style' ? <Inks /> : null}
    <Facts keys={FACTS[subject]} voice={role.voice} />
  </>;
}
function ReadyLooks() {
  const { looks, look: now, pick, subject } = useSheet();
  return <div className={css.looks} role="tablist">{looks.map((look) => <button key={look.id} type="button" role="tab" aria-selected={look.id === now.id} onClick={() => pick(look.id)}><i>{look.pictures[0] ? <Cell picture={look.pictures[0]} subject={subject} wide={320} /> : null}</i>{look.name}</button>)}</div>;
}

/* ── one picture with it ── */

const TRIES: Readonly<Record<Subject, SubjectWord>> = { person: 'with_person', avatar: 'with_avatar', place: 'with_place', object: 'with_object', product: 'with_product', style: 'trySay', other: 'with_other' };
/** One picture of what the words say, with it: the last tried stand side by side, to compare. */
function Try() {
  const { t, words } = useSaid();
  const { role, subject, look } = useSheet();
  const [typed, setTyped] = React.useState('');
  const [tried, setTried] = React.useState<readonly { id: string; words: string; url: string | null; kept?: true }[]>([]);
  const live = React.useRef(true);
  React.useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const line = typed.trim();
  const cost = useDrawCost(1, '16:9', Boolean(line));
  const busy = tried.some((one) => !one.url);
  const drop = (id: string) => setTried((had) => had.filter((one) => one.id !== id));
  const go = async () => {
    if (!line || busy) return;
    let id = '';
    try {
      id = await roleActions.tryIt(role.id, line, look.id);
      setTried((had) => [{ id, words: line, url: null }, ...had].slice(0, 4));
      for (;;) {
        await new Promise((done) => setTimeout(done, 1200));
        if (!live.current) return;
        const { pictures: [one] } = await roleActions.drawn(id);
        if (!one) continue;
        if ('url' in one) setTried((had) => had.map((each) => (each.id === id ? { ...each, url: one.url } : each)));
        else { drop(id); sayError(t(one.failed === 'balance' ? 'libraryPage.drawNoCredits' : 'libraryPage.drawFailed')); }
        return;
      }
    } catch (error) { if (id) drop(id); sayError(roleTrouble(error, t)); }
  };
  const keep = (id: string) => void roleActions.addDrawn(role.id, { id, at: 0 }).then(() => setTried((had) => had.map((one) => (one.id === id ? { ...one, kept: true } : one))), (error) => sayError(roleTrouble(error, t)));
  const says = words(TRIES[subject], { name: role.name });
  return <section>
    <form className={css.line} data-library-role-tries="" onSubmit={(event) => { event.preventDefault(); void go(); }}>
      <Sparkles size={15} strokeWidth={1.7} />
      <input value={typed} maxLength={300} placeholder={says} aria-label={says} data-library-role-try="" onChange={(event) => setTyped(event.target.value)} />
      <button type="submit" className={page.button} data-words="" disabled={!line || busy}>{[words('tryOne'), line ? cost : ''].filter(Boolean).join(' · ')}</button>
    </form>
    {tried.length ? <div className={css.tries} data-n={tried.length}>{tried.map((one) => <figure key={one.id} className={css.shot}>
      {one.url ? <img src={one.url} alt={one.words} draggable={false} /> : <span className={css.gap} data-small="" data-coming="" role="status"><LoaderCircle size={18} strokeWidth={1.8} /></span>}
      <figcaption>{one.words}</figcaption>
      {one.url ? <span className={css.keep}>{one.kept ? <button type="button" disabled aria-label={words('done')}><Check size={13} strokeWidth={2} /></button> : <button type="button" title={words('tryKeepIt')} onClick={() => keep(one.id)}>{words(subject === 'style' ? 'tryKeep' : 'tryKeepIt')}</button>}<button type="button" aria-label={words('tryAway')} title={words('tryAway')} onClick={() => drop(one.id)}><X size={13} strokeWidth={2} /></button></span> : null}
    </figure>)}</div> : null}
  </section>;
}
