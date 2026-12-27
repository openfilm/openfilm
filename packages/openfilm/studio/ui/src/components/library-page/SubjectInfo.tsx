/**
 * What is known of one of them, at the right, in the order one asks: what it is called and what to mind of it, how it
 * sounds, what it looks like, the colors it is made of, the few facts that matter of its kind, the films it is in. All of
 * it is written where it stands. At the foot the one thing one keeps it for: a film with it.
 */
import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { openProject } from '@/lib/navigate';
import { typeLabel } from '@/i18n/subjects';
import { SUBJECT_TYPES, roleActions, subjectFields, subjectType, useRoleFilms, useRoles, type Role, type RoleFilm } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { useBrands } from '@/lib/library-brands';
import { posterUrl as projectPoster } from '@/lib/projects-page';
import { cardOf, FACTS } from '../../../../../src/role-parts.mjs';
import { ContextMenu } from '../ContextMenu';
import { beginWith } from './begin';
import { useDesk, useTarget } from './desk';
import info from './info.module.css';
import { Part } from './InfoFile';
import { Written } from './InfoHere';
import { changeRole, roleTrouble, useSaid } from './subject-acts';
import { copyColour } from './subject-colours';
import { Cell, HearVoice, subjectIs, VoiceWave } from './SubjectParts';
import { FootOf, ReadyFoot, Whence } from './SubjectFoot';
import type { SubjectWord } from '@/i18n/subject-pages';
import { useSubjectSections } from './subject-sections';
import { SubjectVoice } from './SubjectVoice';
import css from './subjects.module.css';
import { roleThing } from './things';

/** The word a fact is asked with; its size has another name than the size of the cards, and what a style is another than what is taken of one picture. */
const STYLED: Readonly<Record<string, SubjectWord>> = { light: 'aLight', texture: 'aTexture', line: 'aLine', comp: 'aComp' };
const factWord = (subject: string, key: string): SubjectWord => (key === 'size' ? 'sized' : (subject === 'style' && STYLED[key]) || key as SubjectWord);

/** `opened`: it is on the page already, and is not shown again here. */
export function SubjectInfo({ role, opened = false }: { role: Role; opened?: boolean }) {
  const { t, words } = useSaid();
  const subject = subjectIs(role);
  const { main } = cardOf(role);
  const speaks = role.kind === 'person';
  if (role.ready) return <ReadyInfo role={role} opened={opened} />;
  return <>
    {opened || !main ? null : <div className={css.face} data-library-info-view=""><Cell picture={main} subject={subject} eager /></div>}
    <Written key={`name:${role.id}`} text={role.name} says={t('libraryPage.rename')} most={60} data={{ 'data-library-role-name': '' }} onKeep={(name) => void changeRole(role, { name }, t)} />
    <Written key={`note:${role.id}`} note text={role.note ?? ''} says={words('note')} most={2000} data={{ 'data-library-role-note': '' }} onKeep={(note) => void changeRole(role, { note }, t)} />
    {speaks ? <Part name={words('voice')}><SubjectVoice name={role.name} voice={role.voice} onChoose={(voice) => void changeRole(role, { voice }, t)} /></Part> : null}
    <Part name={words(subject === 'style' || subject === 'other' ? 'looksHow' : 'looksLike')}>
      <Written key={`about:${role.id}`} note text={role.about ?? ''} says={t(`libraryPage.lookLike_${role.kind}`)} most={2000} data={{ 'data-library-role-look': '' }} onKeep={(about) => void changeRole(role, { about }, t)} />
    </Part>
    {role.inks?.length ? <Part name={words('colours')}><Colours role={role} /></Part> : null}
    <Part name={words('facts')}>
      <Kind role={role} />
      {FACTS[subject].map((key) => <Fact key={key} name={words(factWord(subject, key))} value={role.facts?.[key] ?? ''} empty={words('empty_fact')} data={key} onKeep={(next) => void changeRole(role, { facts: { [key]: next } }, t, undefined, { facts: { [key]: role.facts?.[key] ?? '' } })} />)}
      <Whence thing={roleThing(role)} drawn={role.drawn} created={role.created} />
    </Part>
    {role.real ? <Part name={words('real')}><p className={css.ok}><ShieldCheck size={15} strokeWidth={1.7} />{words('realSay')}</p></Part> : null}
    <Films role={role} />
  </>;
}

/** What sort it is: it can be another. */
function Kind({ role }: { role: Role }) {
  const { t } = useSaid();
  const lang = useLanguage();
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  const now = subjectType(role);
  return <div className={css.fact}><span>{t('libraryPage.sortOf')}</span><button type="button" className={css.pickable} aria-haspopup="menu" aria-expanded={Boolean(at)} data-library-role-kind="" onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setAt({ x: box.left, y: box.bottom + 4 }); }}>{typeLabel(now, t, lang)}</button>
    {at ? <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={SUBJECT_TYPES.map((type) => ({ id: type, label: typeLabel(type, t, lang), checked: type === now, onSelect: () => { if (type !== now) void changeRole(role, subjectFields(type), t); } }))} /> : null}
  </div>;
}

function Fact({ name, value, empty, data, onKeep }: { name: string; value: string; empty: string; data: string; onKeep: (next: string) => void }) {
  const [text, setText] = React.useState(value);
  const leave = React.useRef(false);
  React.useEffect(() => setText(value), [value]);
  return <label className={css.fact}><span>{name}</span><input value={text} maxLength={120} placeholder={empty} spellCheck={false} data-library-role-fact={data} onChange={(event) => setText(event.target.value)}
    onBlur={() => { const next = text.trim(); if (leave.current) setText(value); else if (next !== value) onKeep(next); leave.current = false; }}
    onKeyDown={(event) => { if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return; event.preventDefault(); event.stopPropagation(); leave.current = event.key === 'Escape'; event.currentTarget.blur(); }} /></label>;
}

function Colours({ role }: { role: Role }) {
  const { t, words } = useSaid();
  const [menu, setMenu] = React.useState<{ x: number; y: number; hex: string } | null>(null);
  const inks = role.inks ?? [];
  return <>
    <div className={css.sw} data-library-role-inks="">{inks.map((hex) => <button key={hex} type="button" style={{ background: hex }} aria-label={words('copyIt', { hex: hex.toUpperCase() })} title={hex.toUpperCase()} onClick={() => void copyColour(hex)}
      onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, hex }); }} />)}</div>
    {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
      { id: 'copy', label: words('copyIt', { hex: menu.hex.toUpperCase() }), onSelect: () => void copyColour(menu.hex) },
      ...(role.ready ? [] : [{ id: 'line', separator: true as const },
      { id: 'out', label: words('colourOut'), danger: true, onSelect: () => void changeRole(role, { inks: inks.filter((hex) => hex !== menu.hex) }, t, words('colourGone', { hex: menu.hex.toUpperCase() })) }]),
    ]} /> : null}
  </>;
}

const SOME = 6;
function Films({ role }: { role: Role }) {
  const { t, words } = useSaid();
  const { list } = useTarget();
  const films = useRoleFilms(role);
  const [busy, setBusy] = React.useState('');
  const renew = async (film: RoleFilm) => {
    setBusy(film.id);
    try {
      const fresh = await roleActions.into(role.id, film.id);
      say(words('renewed', { film: film.name }), { undo: () => roleActions.outOf(film.id, fresh) });
    } catch (error) { sayError(roleTrouble(error, t)); } finally { setBusy(''); }
  };
  if (!films) return null;
  return <Part name={words('usedIn')}>
    {films.length ? films.slice(0, SOME).map((film) => <div key={film.id} className={css.use}>
      <button type="button" onClick={() => openProject(film.id)}><Cover film={list?.find((one) => one.id === film.id) ?? film} /><span><b>{film.name}</b>{film.old ? <small>{words('old')}</small> : null}</span></button>
      {film.old ? <button type="button" disabled={Boolean(busy)} data-library-role-renew="" onClick={() => void renew(film)}>{words('renew')}</button> : null}
    </div>) : <p className={info.none}>{words('neverUsed')}</p>}
  </Part>;
}
function Cover({ film }: { film: { id: string; coverVersion?: string; openedAt?: number } }) {
  const [gone, setGone] = React.useState(false);
  const src = projectPoster(film);
  return <i>{src && !gone ? <img src={src} alt="" onError={() => setGone(true)} /> : null}</i>;
}

/** A film with it; and all the rest behind one mark. */
export function SubjectFoot({ role }: { role: Role }) {
  const { words } = useSaid();
  const desk = useDesk();
  const thing = roleThing(role);
  if (role.ready) return <ReadyFoot thing={thing} />;
  return <FootOf thing={thing} data="role"><button type="button" className={info.main} data-library-role-begin="" onClick={() => void beginWith(desk, [thing])}>{words('makeFilm')}</button></FootOf>;
}

/** One that is ready-made: the same in the same order, to read. `opened`: its facts are on its sheet already. */
function ReadyInfo({ role, opened }: { role: Role; opened: boolean }) {
  const { words } = useSaid();
  const { main } = cardOf(role);
  const subject = subjectIs(role);
  const facts = opened ? [] : FACTS[subject].filter((key) => role.facts?.[key]);
  return <>
    {opened || !main ? null : <div className={css.face} data-library-info-view=""><Cell picture={main} subject={subject} eager /></div>}
    <h3 className={info.title}>{role.name}</h3>
    {role.about ? <p className={`${css.wordy} ${css.gist}`}>{role.about}</p> : null}
    {role.voice && !opened ? <Part name={words('voice')}><div className={css.voice}><HearVoice voice={role.voice} /><VoiceWave voice={role.voice} /><span>{role.voice.name}</span></div></Part> : null}
    {role.inks?.length ? <Part name={words('colours')}><Colours role={role} /></Part> : null}
    <Part name={words('facts')}>
      {facts.map((key) => <p key={key} className={css.fact} data-long=""><span>{words(factWord(subject, key))}</span><em>{role.facts![key]}</em></p>)}
      <Whence thing={roleThing(role)} license={role.ready?.license} />
    </Part>
  </>;
}

/** Nothing picked: what the kind in front of one is for. */
export function SubjectsHere({ brands = false }: { brands?: boolean }) {
  const t = useT();
  const { words } = useSaid();
  const lang = useLanguage();
  const { current } = useSubjectSections();
  const roles = useRoles();
  const marks = useBrands()?.list;
  const type = brands ? 'brand' : current || 'all';
  const n = brands ? marks?.length ?? 0 : roles?.filter((role) => !current || subjectType(role) === current).length ?? 0;
  return <>
    <h3 className={info.title}>{brands ? t('libraryKinds.brand') : current ? typeLabel(current, t, lang) : t('libraryKinds.role')}</h3>
    {/* while there are none the page says what one is for */}
    {n ? <p className={`${css.wordy} ${info.apart}`}>{words(`say_${type}` as SubjectWord)}</p> : null}
    <p className={`${info.none} ${info.apart}`}>{words('pickOne')}</p>
  </>;
}
