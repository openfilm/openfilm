/**
 * Someone new, a thing or a place: what it is called, how it looks, and its pictures, one's own photos or drawn from
 * the words. Nothing is lost by closing it: what was written and what is being drawn is there as it is opened again.
 */
import * as React from 'react';
import { ArrowLeft, ImagePlus, Images, Sparkles } from 'lucide-react';
import { useT } from '@/i18n';
import { hold, letGo, type HeldFile } from '@/lib/held-files';
import { studioHost } from '@/lib/host';
import { PICTURES_MOST, roleActions, RoleError, type Drawn, type Role, type RoleKind } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { realPathOf, useLibraryWall } from '@/lib/library-wall';
import { quoteWords, useMediaQuote } from '@/lib/quote';
import { connectService } from '@/studio';
import { drawnBy, useFileDialog } from '../chat-home/HeldFiles';
import { useNearViewport } from '../MediaPreview';
import { useDesk } from './desk';
import { Small } from './FileCell';
import { newRoleCell } from './new-role';
import page from './page.module.css';
import css from './roles.module.css';
import { awaySaid, fillIn } from './words';
import { Window } from './Window';

/** What was begun and not kept yet, by what it is of, for as long as the window is open. */
interface Draft { name: string; look: string; drawing: string | null }
const drafts = new Map<RoleKind, Draft>();
const NONE: Draft = { name: '', look: '', drawing: null };
/** The shape its pictures are drawn in, and how many at once. */
export const RATIO: Readonly<Record<RoleKind, string>> = { person: '3:4', object: '4:3', place: '16:9' };
const FOUR = 4;
/** How many of one's newest photos are offered. */
const NEWEST = 240;

export function RoleNew() {
  const open = newRoleCell.use();
  return open ? <Opened key={`${open.kind}:${open.to?.id ?? ''}`} {...open} /> : null;
}

/** What went wrong, in the words of what was being done. */
export function roleTrouble(error: unknown, t: (key: string) => string): string {
  if (error instanceof RoleError) {
    if (error.code === 'no-service') return t('libraryPage.noDrawer');
    if (error.status === 415) return t('libraryPage.photosUnread');
    if (error.status === 409) return t('libraryPage.roleFull');
  }
  return t('libraryPage.failed');
}

function Opened({ kind, files, own, to }: { kind: RoleKind; files?: readonly File[]; own?: readonly string[]; to?: Role }) {
  const t = useT();
  const desk = useDesk();
  const [draft, setDraft] = React.useState<Draft>(() => drafts.get(kind) ?? NONE);
  const [step, setStep] = React.useState<'words' | 'photos' | 'drawn'>(to || files || own ? 'photos' : draft.drawing ? 'drawn' : 'words');
  const [hint, setHint] = React.useState<React.ReactNode>(null);
  const [busy, setBusy] = React.useState(false);
  const name = React.useRef<HTMLInputElement>(null);
  const look = React.useRef<HTMLTextAreaElement>(null);
  const quote = useMediaQuote('image', { prompt: 'x', ratio: RATIO[kind], quality: 'medium' }, {}, !to);
  const cost = quoteWords(t, quote?.pays === 'credits' && typeof quote.credits === 'number' ? { ...quote, credits: quote.credits * FOUR } : quote);
  const write = (change: Partial<Draft>) => { const next = { ...draft, ...change }; drafts.set(kind, next); setDraft(next); setHint(null); };
  const close = () => newRoleCell.set(null);

  /* called something, and for a picture drawn from words, some words */
  const said = (drawn: boolean): boolean => {
    if (!draft.name.trim()) { setHint(t('libraryPage.nameFirst')); name.current?.focus(); return false; }
    if (drawn && !draft.look.trim()) { setHint(t('libraryPage.lookFirst')); look.current?.focus(); return false; }
    return true;
  };
  const draw = async () => {
    if (!said(true) || busy) return;
    if (quote?.pays === null) { setHint(<>{t('libraryPage.noDrawer')} <button type="button" onClick={() => { close(); connectService('openfilm'); }}>{t('libraryPage.connectOne')}</button></>); return; }
    setBusy(true);
    try { write({ drawing: await roleActions.draw(kind, draft.look.trim()) }); setStep('drawn'); } catch (error) { setStep('words'); setHint(roleTrouble(error, t)); } finally { setBusy(false); }
  };
  const keep = async (pictures: { paths: string[]; real?: boolean } | { drawn: { id: string; at: number } }) => {
    if (busy) return;
    setBusy(true);
    try {
      if (to) {
        await roleActions.add(to.id, 'paths' in pictures ? pictures.paths : []);
        close();
        return;
      }
      const about = draft.look.trim();
      const role = await roleActions.keep({ name: draft.name.trim(), kind, ...(about ? { about } : {}), ...pictures });
      drafts.delete(kind);
      close();
      desk.go({ kind: 'role', at: role.id });
      say(fillIn(t('libraryPage.roleKept'), { name: role.name }), { undo: async () => { await roleActions.drop(role.id); desk.go({ kind: 'role', at: '' }); } });
    } catch (error) {
      /* what was drawn is let go of after a while */
      if (error instanceof RoleError && error.status === 410) { write({ drawing: null }); setStep('words'); }
      setBusy(false);
      sayError(roleTrouble(error, t));
    }
  };

  if (step === 'photos') return <Photos kind={kind} name={draft.name} first={files} own={own} {...(to ? { to } : {})} busy={busy} onClose={close} onBack={to ? undefined : () => setStep('words')} onName={(value) => write({ name: value })} onKeep={(paths, real) => void keep({ paths, ...(real ? { real } : {}) })} />;
  if (step === 'drawn' && draft.drawing) return <Four key={draft.drawing} kind={kind} id={draft.drawing} cost={cost} busy={busy} onClose={close}
    onBack={() => { write({ drawing: null }); setStep('words'); }} onAgain={() => void draw()} onChoose={(at) => void keep({ drawn: { id: draft.drawing!, at } })} />;
  return (
    <Window label={t(`libraryPage.newRole_${kind}`)} width={400} onClose={close} data-library-role-new={kind}>
      <h2>{t(`libraryPage.newRole_${kind}`)}</h2>
      <input ref={name} autoFocus value={draft.name} maxLength={60} placeholder={t(`libraryPage.whatName_${kind}`)} aria-label={t(`libraryPage.whatName_${kind}`)} onChange={(event) => write({ name: event.target.value })}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); look.current?.focus(); } }} />
      <textarea ref={look} value={draft.look} maxLength={2000} placeholder={t(`libraryPage.lookLike_${kind}`)} aria-label={t('libraryPage.looksLike')} onChange={(event) => write({ look: event.target.value })} />
      {hint ? <p role="status" className={css.hint}>{hint}</p> : null}
      <div className={css.ways}>
        <button type="button" data-library-role-photos="" onClick={() => { if (said(false)) setStep('photos'); }}><span><Images size={15} strokeWidth={1.8} />{t('libraryPage.usePhotos')}</span><small>{t('libraryPage.usePhotosNote')}</small></button>
        <button type="button" disabled={busy} data-library-role-draw="" onClick={() => void draw()}><span><Sparkles size={15} strokeWidth={1.8} />{t('libraryPage.letDraw')}</span><small>{[t('libraryPage.letDrawNote'), cost].filter(Boolean).join(' · ')}</small></button>
      </div>
    </Window>
  );
}

/* ── drawn from the words ── */

/** Four places, each its picture as soon as it is there: a press on one keeps it. */
function Four({ kind, id, cost, busy, onClose, onBack, onAgain, onChoose }: { kind: RoleKind; id: string; cost: string; busy: boolean; onClose: () => void; onBack: () => void; onAgain: () => void; onChoose: (at: number) => void }) {
  const t = useT();
  const { pictures, left, gone } = useDrawn(id, FOUR);
  React.useEffect(() => { if (gone) onBack(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  const failed = !left && pictures.every((one) => one && 'failed' in one);
  const poor = pictures.some((one) => one && 'failed' in one && one.failed === 'balance');
  return (
    <Window label={t('libraryPage.whichOne')} width={kind === 'person' ? 440 : 560} onClose={onClose} data-library-role-four={left ? 'coming' : 'there'}>
      <h2>{failed ? t(poor ? 'libraryPage.drawNoCredits' : 'libraryPage.drawFailed') : t('libraryPage.whichOne')}</h2>
      {failed ? null : <p>{t('libraryPage.whichOneNote')}</p>}
      <div className={css.four}>
        {pictures.map((one, at) => (one && 'url' in one
          ? <button key={at} type="button" className={css.shot} data-kind={kind} disabled={busy} aria-label={`${at + 1}`} onClick={() => onChoose(at)}><img src={one.url} alt="" draggable={false} /></button>
          : <span key={at} className={css.shot} data-kind={kind} data-coming={one ? undefined : ''}>{one ? <small title={one.why}>{t(one.failed === 'balance' ? 'libraryPage.drawNoCredits' : 'libraryPage.drawFailed')}</small> : null}</span>))}
      </div>
      <div className={css.foot}>
        <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} onClick={onBack}><ArrowLeft size={14} strokeWidth={1.8} />{t('libraryPage.changeLook')}</button>
        <span />
        {left ? null : <button type="button" className={`${page.button} ${page.soft} ${page.small}`} disabled={busy} onClick={onAgain}>{[t('libraryPage.drawAgain'), cost].filter(Boolean).join(' · ')}</button>}
      </div>
    </Window>
  );
}
/** What is being drawn, asked after until all of it is there. `gone`: Studio knows nothing of it any more. */
function useDrawn(id: string, count: number): { pictures: readonly Drawn[]; left: number; gone: boolean } {
  const [now, setNow] = React.useState<{ pictures: readonly Drawn[]; left: number; gone: boolean }>({ pictures: Array.from({ length: count }, () => null), left: count, gone: false });
  React.useEffect(() => {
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
  }, [id]);
  return now;
}

/* ── one's own photos ── */

/** Photos of the library, the newest first, and any of the computer: picked in the order they are to be seen, the first one its face. */
function Photos({ kind, name, first, own, to, busy, onClose, onBack, onName, onKeep }: {
  kind: RoleKind; name: string; first?: readonly File[] | undefined; own?: readonly string[] | undefined; to?: Role; busy: boolean; onClose: () => void; onBack?: (() => void) | undefined; onName: (name: string) => void; onKeep: (paths: string[], real: boolean) => void;
}) {
  const t = useT();
  const wall = useLibraryWall();
  const most = PICTURES_MOST - (to?.pictures.length ?? 0);
  const [brought, setBrought] = React.useState<readonly HeldFile[]>([]);
  /* their places: `h:` one of the computer, `f:` one of the library */
  const [picked, setPicked] = React.useState<readonly string[]>(() => (own ?? []).slice(0, most).map((path) => `f:${path}`));
  const bring = (files: Iterable<File>) => {
    const held = hold([...files].filter((file) => /^image\//.test(file.type) || /\.(hei[cf]|jpe?g|png|webp|tiff?|avif)$/i.test(file.name)), (file) => studioHost?.folders?.pathOf(file) ?? '').filter((one) => one.path);
    if (!held.length) { sayError(t('libraryPage.photosUnread')); return; }
    setBrought((had) => [...held.filter((one) => !had.some((was) => was.key === one.key)), ...had]);
    setPicked((had) => [...had, ...held.map((one) => `h:${one.key}`).filter((key) => !had.includes(key))].slice(0, most));
  };
  const all = React.useRef(brought);
  all.current = brought;
  React.useEffect(() => { if (first?.length) bring(first); return () => letGo(all.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { open, input } = useFileDialog(bring);
  /* those it was opened with come first, however old they are */
  const mine = React.useMemo(() => wall.files.filter((file) => file.kind === 'image' && !file.link?.missing && !/\.(svg|gif)$/i.test(file.name)).slice().sort((a, b) => Number(own?.includes(b.path) ?? false) - Number(own?.includes(a.path) ?? false) || b.takenMs - a.takenMs).slice(0, NEWEST), [wall.files, own]);
  const toggle = (key: string) => setPicked((had) => (had.includes(key) ? had.filter((one) => one !== key) : had.length < most ? [...had, key] : had));
  const asks = kind === 'person' && !to;
  const go = async (real: boolean) => {
    if (!name.trim() && !to) { setMissing(true); field.current?.focus(); return; }
    const paths = await Promise.all(picked.map((key) => (key.startsWith('h:') ? key.slice(2) : realPathOf(key.slice(2)))));
    onKeep(paths.filter(Boolean), real);
  };
  const [missing, setMissing] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);
  const n = picked.length;
  const mark = (key: string) => (picked.includes(key) ? <i>{picked.indexOf(key) + 1}</i> : null);
  return (
    <Window label={t(to ? 'libraryPage.morePhotos' : `libraryPage.pickPhotos_${kind}`)} width={600} onClose={onClose} data-library-role-pick="">
      <h2>{t(to ? 'libraryPage.morePhotos' : `libraryPage.pickPhotos_${kind}`)}</h2>
      <p>{t(kind === 'person' ? 'libraryPage.pickPhotosNote_person' : 'libraryPage.pickPhotosNote')}</p>
      {/* dropped on the page: it has no name yet */}
      {(first || own) && !to ? <input ref={field} autoFocus value={name} maxLength={60} placeholder={t(`libraryPage.whatName_${kind}`)} aria-label={t(`libraryPage.whatName_${kind}`)} aria-invalid={missing || undefined} onChange={(event) => { onName(event.target.value); setMissing(false); }} /> : null}
      <div className={css.pick} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); bring(event.dataTransfer.files); }}>
        <button type="button" className={css.from} onClick={() => open({ accept: 'image/*,.heic,.heif', many: true })}><ImagePlus size={20} strokeWidth={1.6} />{t('libraryPage.fromComputer')}</button>
        {brought.map((one) => { const key = `h:${one.key}`; return <button key={key} type="button" aria-pressed={picked.includes(key)} aria-label={one.name} onClick={() => toggle(key)}><Held file={one} />{mark(key)}</button>; })}
        {mine.map((file) => { const key = `f:${file.path}`; return <Mine key={key} label={file.name} pressed={picked.includes(key)} onPress={() => toggle(key)} mark={mark(key)}><Small file={file} /></Mine>; })}
        {(wall.ready || wall.away) && !mine.length && !brought.length ? <p>{wall.away ? awaySaid(t, wall.away) : t('libraryPage.noPhotos')}</p> : null}
      </div>
      {input}
      <div className={css.foot}>
        {onBack ? <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} onClick={onBack}><ArrowLeft size={14} strokeWidth={1.8} />{t('libraryPage.back')}</button> : null}
        <span style={{ textAlign: 'end', color: n && asks ? 'var(--text)' : undefined }}>{asks ? t('libraryPage.isReal') : ''}</span>
        {asks ? <>
          <button type="button" className={`${page.button} ${page.soft}`} disabled={!n || busy} data-library-role-real="no" onClick={() => void go(false)}>{t('libraryPage.realNo')}</button>
          <button type="button" className={`${page.button} ${page.soft}`} disabled={!n || busy} data-library-role-real="yes" onClick={() => void go(true)}>{t('libraryPage.realYes')}</button>
        </> : <button type="button" className={`${page.button} ${page.full}`} disabled={!n || busy} data-library-role-use="" onClick={() => void go(false)}>{n > 1 ? fillIn(t('libraryPage.useThese'), { n }) : t('libraryPage.useThis')}</button>}
      </div>
    </Window>
  );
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
