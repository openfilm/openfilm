/**
 * Another subject, made in one window: its pictures at the left, brought or drawn from a few words; at the right what it
 * is called, the voice it has and what it looks like. Only a picture and a name are asked for. Nothing is lost by closing
 * it: what was written and what is being drawn is there as it is opened again.
 */
import * as React from 'react';
import { Check, ChevronDown, FolderOpen, Images, LoaderCircle, Plus, Search, Sparkles, Upload, X } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { subjectWords, typeLabel } from '@/i18n/subjects';
import { hold, letGo, type HeldFile } from '@/lib/held-files';
import { studioHost } from '@/lib/host';
import { AT_ONCE, PICTURES_MOST, roleActions, RoleError, rolesNow, SUBJECT_TYPES, subjectFields, type Drawn, type PictureSays, type Role, type RoleVoice, type SubjectType } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { realPathOf, useLibraryWall } from '@/lib/library-wall';
import { connectService } from '@/studio';
import { LACKS, VIEWS } from '../../../../../src/role-parts.mjs';
import { drawnBy, useFileDialog } from '../chat-home/HeldFiles';
import { ContextMenu } from '../ContextMenu';
import { useNearViewport } from '../MediaPreview';
import { useDesk } from './desk';
import { Small } from './FileCell';
import { stopHearing } from './listen';
import { canDescribe, newRoleCell } from './new-role';
import page from './page.module.css';
import old from './roles.module.css';
import { drawInto, roleTrouble, useSaid } from './subject-acts';
import { PHOTOS, useDrawCost } from './SubjectAdd';
import css from './subject-new.module.css';
import { HearVoice } from './SubjectParts';
import { SubjectPublish } from './SubjectPublish';
import { kindWord, viewWord, type SubjectWord } from '@/i18n/subject-pages';
import { useAtHand } from './SubjectVoice';
import { VoicePick } from './VoicePick';
import { awaySaid, fillIn } from './words';
import { Window } from './Window';

/** What was begun and not kept yet, by what it is of, for as long as the window is open. */
interface Draft { type: SubjectType; name: string; look: string; voice: RoleVoice | null; drawing: string | null; /** by words, not of pictures one has */ drawn: boolean }
const drafts = new Map<SubjectType, Draft>();

/** The shape its pictures are drawn in, and how many at once. */
const RATIO: Readonly<Record<SubjectType, string>> = { person: '2:3', avatar: '9:16', object: '1:1', product: '1:1', place: '16:9', style: '16:9', other: '1:1' };
const FOUR = 4;
/** Load the gallery in batches while searching all photos in the active space. */
const PHOTO_BATCH = 120;

export function RoleNew() {
  const open = newRoleCell.use();
  return <>{open ? <Opened key={`${open.kind}:${open.to?.id ?? ''}`} {...open} /> : null}<SubjectPublish /></>;
}

function Opened({ kind: initial, files, own, to, says, words: described }: { kind: SubjectType; files?: readonly File[]; own?: readonly string[]; to?: Role; says?: PictureSays; words?: boolean }) {
  const { t, words } = useSaid();
  const desk = useDesk();
  const lang = useLanguage();
  const names = subjectWords(lang);
  const [draft, setDraft] = React.useState<Draft>(() => { const had = (!to && drafts.get(initial)) || { type: initial, name: '', look: '', voice: null, drawing: null, drawn: false }; return described ? { ...had, drawn: true } : had; });
  const { type } = draft;
  const { kind, subtype } = subjectFields(type);
  const [picking, setPicking] = React.useState(Boolean(to));
  const [voicing, setVoicing] = React.useState(false);
  const [real, setReal] = React.useState<boolean | null>(null);
  const [fills, setFills] = React.useState(false);
  const [chosen, setChosen] = React.useState<number | null>(null);
  const [search, setSearch] = React.useState('');
  const [limit, setLimit] = React.useState(PHOTO_BATCH);
  const most = Math.min(AT_ONCE, PICTURES_MOST - (to?.pictures.length ?? 0));
  const wall = useLibraryWall();
  const photos = React.useMemo(() => wall.files.filter((file) => file.kind === 'image' && !file.link?.missing && !/\.(svg|gif)$/i.test(file.name))
    .sort((a, b) => b.takenMs - a.takenMs), [wall.files]);
  const [picked, setPicked] = React.useState<readonly string[]>(() => (own ?? []).slice(0, most).map((path) => `f:${path}`));
  /* what each shows, where one said so */
  const [shows, setShows] = React.useState<Readonly<Record<string, string>>>({});
  const [menu, setMenu] = React.useState<{ x: number; y: number; key: string } | null>(null);
  const [types, setTypes] = React.useState<{ x: number; y: number } | null>(null);
  const [brought, setBrought] = React.useState<readonly HeldFile[]>([]);
  const held = React.useRef<readonly HeldFile[]>([]);
  const write = (change: Partial<Draft>) => { const next = { ...draft, ...change }; if (!to) drafts.set(initial, next); setDraft(next); setHint(null); };
  const bring = (incoming: Iterable<File>) => {
    const next = hold([...incoming].filter((file) => /\.(hei[cf]|jpe?g|png|webp|tiff?|avif)$/i.test(file.name)), (file) => studioHost?.folders?.pathOf(file) ?? '');
    const known = new Set(held.current.map((one) => one.key));
    const keys = new Set<string>();
    const fresh: HeldFile[] = [];
    for (const one of next) {
      if (one.path) keys.add('h:' + one.key);
      if (!one.path || known.has(one.key)) letGo([one]);
      else { known.add(one.key); fresh.push(one); }
    }
    if (!keys.size) { sayError(t('libraryPage.photosUnread')); return; }
    held.current = [...fresh, ...held.current];
    setBrought(held.current);
    setPicked((had) => [...new Set([...had, ...keys])].slice(0, most));
    if (draft.drawn) write({ drawn: false });
  };
  React.useEffect(() => {
    if (files?.length) bring(files);
    return () => { letGo(held.current); held.current = []; stopHearing(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { open, input } = useFileDialog(bring);
  const local = () => open({ accept: PHOTOS, many: true });
  const [hint, setHint] = React.useState<React.ReactNode>(null);
  const [busy, setBusy] = React.useState(false);
  const name = React.useRef<HTMLInputElement>(null);
  const look = React.useRef<HTMLTextAreaElement>(null);
  const near = useAtHand(undefined, 3);
  const cost = useDrawCost(FOUR, RATIO[type], !to && draft.drawn);
  const close = () => newRoleCell.set(null);
  const viewOf = (key: string, at: number): string => shows[key] ?? (type === 'style' || type === 'other' ? '' : at === 0 ? VIEWS[type][0]! : kind === 'person' ? 'shot' : '');
  const lacking = LACKS[type].filter((view) => !(draft.drawn ? [VIEWS[type][0]!] : picked.map(viewOf)).includes(view));
  const fillCost = useDrawCost(lacking.length, RATIO[type], !to && fills);
  const { pictures, left, gone } = useDrawn(draft.drawn ? draft.drawing : null, FOUR);
  React.useEffect(() => { if (gone) write({ drawing: null }); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps

  const draw = async () => {
    if (busy) return;
    if (!draft.look.trim()) { setHint(t('libraryPage.lookFirst')); look.current?.focus(); return; }
    setBusy(true);
    setChosen(null);
    try { write({ drawing: await roleActions.draw(type, draft.look.trim()) }); } catch (error) {
      setHint(error instanceof RoleError && error.code === 'no-service' ? <>{t('libraryPage.noDrawer')} <button type="button" onClick={() => { close(); connectService('openfilm'); }}>{t('libraryPage.connectOne')}</button></> : roleTrouble(error, t));
    } finally { setBusy(false); }
  };
  const pathsOf = () => Promise.all(picked.map((key) => (key.startsWith('h:') ? key.slice(2) : realPathOf(key.slice(2))))).catch(() => null);
  const brings = async () => {
    if (!to || !picked.length || busy) return;
    setBusy(true);
    try {
      const paths = await pathsOf();
      if (!paths?.every(Boolean)) { setHint(t('libraryPage.photosUnread')); return; }
      await roleActions.add(to.id, paths, says);
      close();
    } catch (error) { sayError(roleTrouble(error, t)); } finally { setBusy(false); }
  };
  const asks = !to && kind === 'person' && !draft.drawn && picked.length > 0;
  const has = draft.drawn ? chosen !== null : picked.length > 0;
  const keep = async () => {
    if (busy || !has) return;
    if (!draft.name.trim()) { setHint(words('nameFirst')); name.current?.focus(); return; }
    if (asks && real === null) { setHint(words('isReal')); return; }
    setBusy(true);
    try {
      const paths = draft.drawn ? [] : await pathsOf();
      if (!paths?.every(Boolean)) { setBusy(false); setHint(t('libraryPage.photosUnread')); return; }
      const about = draft.look.trim();
      const role = await roleActions.keep({
        name: draft.name.trim(), kind, subtype, ...(about ? { about } : {}), ...(draft.voice && kind === 'person' ? { voice: draft.voice } : {}),
        ...(draft.drawn ? { drawn: { id: draft.drawing!, at: chosen! } } : { paths, views: picked.map(viewOf), ...(asks && real ? { real } : {}) }),
      });
      drafts.delete(initial);
      close();
      desk.go({ kind: 'role', at: role.id });
      say(fillIn(t('libraryPage.roleKept'), { name: role.name }), { undo: async () => { await roleActions.drop(role.id); desk.go({ kind: 'role', at: '' }); } });
      if (fills && lacking.length) void drawInto(role, { views: lacking.slice(0, 4) }, t);
    } catch (error) {
      /* what was drawn is let go of after a while */
      if (error instanceof RoleError && error.status === 410) { write({ drawing: null }); setChosen(null); }
      setBusy(false);
      sayError(roleTrouble(error, t));
    }
  };

  const toggle = (key: string) => setPicked((now) => now.includes(key) ? now.filter((one) => one !== key) : now.length < most ? [...now, key] : now);
  const photo = (key: string) => {
    const id = key.slice(2);
    if (key.startsWith('h:')) {
      const file = brought.find((one) => one.key === id);
      return file ? <Held file={file} /> : null;
    }
    const file = photos.find((one) => one.path === id);
    return file ? <Small file={file} /> : null;
  };
  const drop = {
    onDragOver: (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation(); },
    onDrop: (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation(); bring(event.dataTransfer.files); },
  };
  const cross = (dismiss: () => void) => <button type="button" className={old.close} onClick={dismiss} aria-label={names.close}><X size={18} strokeWidth={1.8} /></button>;
  if (voicing) return <VoicePick name={draft.name.trim() || typeLabel(type, t, lang)} now={draft.voice ?? undefined} onClose={() => setVoicing(false)} onChoose={(voice) => write({ voice })} />;
  if (picking) {
    const title = to ? t('libraryPage.morePhotos') : words('fromLibrary');
    const back = () => to ? close() : setPicking(false);
    const word = search.trim().toLocaleLowerCase();
    const visible = photos.filter((file) => file.name.toLocaleLowerCase().includes(word));
    const localPhotos = brought.filter((file) => file.name.toLocaleLowerCase().includes(word));
    const mark = (key: string) => picked.includes(key) ? <i>{picked.indexOf(key) + 1}</i> : null;
    return (
      <Window label={title} width={720} onClose={back} data-library-role-pick="">
        <div className={old.heading}><h2>{title}</h2>{cross(back)}</div>
        <label className={css.find}><Search size={15} strokeWidth={1.8} /><input autoFocus value={search} placeholder={names.search} aria-label={names.search} onChange={(e) => { setSearch(e.target.value); setLimit(PHOTO_BATCH); }} /></label>
        <div key={word} className={css.pick} {...drop} onScroll={({ currentTarget: el }) => {
          if (limit < visible.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 256) setLimit(limit + PHOTO_BATCH);
        }}>
          {localPhotos.map((file) => {
            const key = 'h:' + file.key;
            return <button key={key} type="button" aria-label={file.name} aria-pressed={picked.includes(key)} onClick={() => toggle(key)}><Held file={file} />{mark(key)}</button>;
          })}
          {visible.slice(0, limit).map((file) => {
            const key = 'f:' + file.path;
            return <Mine key={key} label={file.name} pressed={picked.includes(key)} onPress={() => toggle(key)} mark={mark(key)}><Small file={file} /></Mine>;
          })}
          {(wall.ready || wall.away || wall.error) && !visible.length && !localPhotos.length ? <p>{wall.away ? awaySaid(t, wall.away) : t(wall.error ? 'libraryPage.readFailed' : 'libraryPage.noPhotos')}</p> : null}
        </div>
        {input}
        {hint ? <p role="status" className={old.hint}>{hint}</p> : null}
        <div className={old.foot}>
          <button type="button" className={`${page.button} ${page.soft}`} onClick={local}><Upload size={14} />{words('fromComputer')}</button>
          <span className={css.count}>{picked.length ? `${picked.length} / ${most}` : ''}</span>
          <button type="button" className={`${page.button} ${page.full}`} data-library-role-use="" disabled={!picked.length || busy} onClick={to ? () => void brings() : back}>
            {picked.length > 1 ? fillIn(t('libraryPage.useThese'), { n: picked.length }) : t('libraryPage.useThis')}
          </button>
        </div>
      </Window>
    );
  }
  const title = kindWord(lang, 'create', type);
  const same = Boolean(draft.name.trim()) && rolesNow().some((role) => role.name.trim().toLocaleLowerCase() === draft.name.trim().toLocaleLowerCase());
  const failed = Boolean(draft.drawing) && !left && pictures.every((one) => one && 'failed' in one);
  const poor = pictures.some((one) => one && 'failed' in one && one.failed === 'balance');
  const views = type === 'avatar' ? [] : VIEWS[type].filter((view) => view !== 'expression' && view !== 'pose');
  const dropSay = words((['avatar', 'style', 'other'].includes(type) ? `dropSay_${type}` : 'dropSay') as SubjectWord);
  return (
    <Window label={title} width={760} onClose={close} data-library-role-new={kind} data-type={type}>
      <div className={old.heading}>
        <h2><button type="button" className={css.type} aria-haspopup="menu" aria-expanded={Boolean(types)} data-library-role-type="" onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setTypes(types ? null : { x: box.left, y: box.bottom + 4 }); }}>{title}<ChevronDown size={15} strokeWidth={1.8} /></button></h2>
        {cross(close)}
        {types ? <ContextMenu className={css.over!} x={types.x} y={types.y} onClose={() => setTypes(null)} items={SUBJECT_TYPES.map((one) => ({ id: one, label: typeLabel(one, t, lang), checked: one === type, onSelect: () => { write({ type: one, drawn: draft.drawn && canDescribe(one), drawing: null }); setShows({}); setChosen(null); } }))} /> : null}
      </div>
      <div className={css.two}>
        <section className={css.pictures} {...drop}>
          {draft.drawn ? (draft.drawing && !failed ? (
            <div className={css.four} data-of={type} data-library-role-four={left ? 'coming' : 'there'} role="radiogroup" aria-label={t('libraryPage.whichOne')}>
              {pictures.map((one, at) => (one && 'url' in one
                ? <button key={at} type="button" role="radio" aria-checked={chosen === at} aria-label={`${at + 1}`} onClick={() => { setChosen(at); setHint(null); }} onDoubleClick={() => void keep()}><img src={one.url} alt="" draggable={false} />{chosen === at ? <i><Check size={13} strokeWidth={2.4} /></i> : null}</button>
                : <span key={at} data-coming={one ? undefined : ''}>{one ? <small title={one.why}>{t(one.failed === 'balance' ? 'libraryPage.drawNoCredits' : 'libraryPage.drawFailed')}</small> : <LoaderCircle size={18} strokeWidth={1.7} />}</span>))}
            </div>
          ) : (
            <div className={css.write}>
              <textarea ref={look} autoFocus value={draft.look} maxLength={2000} placeholder={t(`libraryPage.lookLike_${kind}`)} aria-label={words('looksLike')} data-library-role-words="" onChange={(event) => write({ look: event.target.value })} />
              {failed ? <p role="status">{t(poor ? 'libraryPage.drawNoCredits' : 'libraryPage.drawFailed')}</p> : null}
              <button type="button" className={`${page.button} ${page.full}`} disabled={busy} data-library-role-draw="" onClick={() => void draw()}><Sparkles size={14} />{[words('drawFour'), cost].filter(Boolean).join(' · ')}</button>
            </div>
          )) : picked.length ? (
            <div className={css.got} data-n={Math.min(picked.length, 3)}>
              {picked.map((key, at) => { const view = viewOf(key, at); const word = viewWord(view); return (
                <figure key={key}>{photo(key)}
                  {views.length ? <button type="button" className={css.view} aria-haspopup="menu" data-library-role-view={view} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.left, y: box.bottom + 4, key }); }}>{word ? words(word) : words('more')}<ChevronDown size={11} strokeWidth={2} /></button> : null}
                  <button type="button" className={css.out} aria-label={`${names.remove} ${at + 1}`} aria-pressed="true" onClick={() => toggle(key)}><X size={13} strokeWidth={2} /></button>
                </figure>); })}
            </div>
          ) : (
            <div className={css.drop}>
              <Images size={26} strokeWidth={1.3} />
              <b>{words('dropHere')}</b><p>{dropSay}</p>
              <div><button type="button" onClick={local}><FolderOpen size={14} strokeWidth={1.7} />{words('fromComputer')}</button><button type="button" data-library-role-photos="" onClick={() => setPicking(true)}><Images size={14} strokeWidth={1.7} />{words('fromLibrary')}</button></div>
            </div>
          )}
          <div className={css.under}>
            {draft.drawn ? <>
              <button type="button" onClick={() => { setChosen(null); write({ drawn: false }); }}>{words('haveOnes')}</button>
              {draft.drawing && !failed && !left ? <><button type="button" onClick={() => { setChosen(null); write({ drawing: null }); }}>{t('libraryPage.changeLook')}</button><button type="button" disabled={busy} data-library-role-again="" onClick={() => void draw()}>{[t('libraryPage.drawAgain'), cost].filter(Boolean).join(' · ')}</button></> : null}
            </> : picked.length ? <>
              <button type="button" disabled={picked.length >= most} onClick={local}><Plus size={13} strokeWidth={1.9} />{words('fromComputer')}</button>
              <button type="button" data-library-role-photos="" onClick={() => setPicking(true)}><Plus size={13} strokeWidth={1.9} />{words('fromLibrary')}</button>
            </> : canDescribe(type) ? <><span>{words('noPictures')}</span><button type="button" data-library-role-write="" onClick={() => write({ drawn: true })}><Sparkles size={13} strokeWidth={1.8} />{words('drawFrom')}</button></> : null}
          </div>
          {input}
          {menu ? <ContextMenu className={css.over!} x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={views.map((view) => ({ id: view, label: words(view as SubjectWord), checked: viewOf(menu.key, picked.indexOf(menu.key)) === view, onSelect: () => setShows({ ...shows, [menu.key]: view }) }))} /> : null}
        </section>
        <div className={css.fields}>
          <label><span>{words('name')}</span>
            <input required ref={name} autoFocus={!draft.drawn} value={draft.name} maxLength={60} placeholder={words(kind === 'person' ? 'named_person' : 'named')} aria-label={names.name} spellCheck={false} onChange={(e) => write({ name: e.target.value })}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void keep(); } }} />
            {same ? <small>{words('sameName')}</small> : null}
          </label>
          {kind === 'person' ? <div><span>{words('voice')}</span><div className={css.voices} role="radiogroup" aria-label={words('voice')}>
            <button type="button" role="radio" aria-checked={!draft.voice} onClick={() => { stopHearing(); write({ voice: null }); }}>{words('voiceLater')}</button>
            {[...(draft.voice && !near.some(({ voice }) => voice.key === draft.voice!.key) ? [draft.voice] : []), ...near.map(({ voice }) => voice)].slice(0, 3).map((voice) => <span key={voice.key} data-on={draft.voice?.key === voice.key || undefined}><HearVoice voice={voice} /><button type="button" role="radio" aria-checked={draft.voice?.key === voice.key} onClick={() => write({ voice })}>{voice.name}</button></span>)}
            <button type="button" data-library-role-voices-all="" onClick={() => { stopHearing(); setVoicing(true); }}>{words('voicesAll')}</button>
          </div></div> : null}
          {draft.drawn && !draft.drawing ? null : <label className={css.look}><span>{words(type === 'style' || type === 'other' ? 'looksHow' : 'looksLike')}<em>{words('optional')}</em></span>
            <textarea value={draft.look} maxLength={2000} placeholder={t(`libraryPage.lookLike_${kind}`)} aria-label={names.look} onChange={(event) => write({ look: event.target.value })} />
          </label>}
          {asks ? <div data-asks=""><span>{words('isReal')}</span><div className={css.voices}>
            <button type="button" data-library-role-real="no" aria-pressed={real === false} onClick={() => { setReal(false); setHint(null); }}>{words('realNo')}</button>
            <button type="button" data-library-role-real="yes" aria-pressed={real === true} onClick={() => { setReal(true); setHint(null); }}>{words('realYes')}</button>
          </div></div> : null}
        </div>
      </div>
      <div className={old.foot}>
        {hint ? <p role="status" className={old.hint}>{hint}</p> : has && lacking.length ? <label className={css.fills}><input type="checkbox" checked={fills} onChange={(event) => setFills(event.target.checked)} />{[words('thenFill'), fills ? fillCost : ''].filter(Boolean).join(' · ')}</label> : null}
        <span />
        <button type="button" className={`${page.button} ${page.full}`} disabled={!has || busy} data-library-role-save="" onClick={() => void keep()}>{words('done')}</button>
      </div>
    </Window>
  );
}

/** What is being drawn, asked after until all of it is there. `gone`: Studio knows nothing of it any more. */
function useDrawn(id: string | null, count: number): { pictures: readonly Drawn[]; left: number; gone: boolean } {
  const none = React.useMemo(() => ({ pictures: Array.from({ length: count }, () => null) as readonly Drawn[], left: count, gone: false }), [count]);
  const [now, setNow] = React.useState<{ pictures: readonly Drawn[]; left: number; gone: boolean }>(none);
  React.useEffect(() => {
    setNow(none);
    if (!id) return undefined;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const next = await roleActions.drawn(id).catch((error) => (error instanceof RoleError && error.status === 404 ? 'gone' as const : null));
      if (!live) return;
      if (next === 'gone') { setNow((had) => ({ ...had, gone: true })); return; }
      if (next) setNow({ ...next, gone: false });
      if (!next || next.left) timer = setTimeout(() => void ask(), 1200);
    };
    void ask();
    return () => { live = false; clearTimeout(timer); };
  }, [id, none]);
  return now;
}

/** One of the library's, its small picture asked for as it comes into sight. */
function Mine({ label, pressed, onPress, mark, children }: { label: string; pressed: boolean; onPress: () => void; mark: React.ReactNode; children: React.ReactNode }) {
  const [ref, near] = useNearViewport<HTMLButtonElement>(300);
  return <button ref={ref} type="button" aria-pressed={pressed} aria-label={label} onClick={onPress}>{near ? children : null}{mark}</button>;
}
/** One of the computer: drawn by the page, or a phone's photo it cannot draw by the picture Studio makes of it. */
function Held({ file }: { file: HeldFile }) {
  const [src, setSrc] = React.useState(file.url);
  return src ? <img src={src} alt="" draggable={false} onError={() => { if (src === file.url) void drawnBy(file).then(setSrc); }} /> : null;
}
