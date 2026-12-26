/**
 * One of one's own subjects or brands given to the Community, with all there is of it: which one first, then what is
 * written of it at the left and how it will be seen at the right, with what is still to do before it goes, as a skill is
 * given (chat-home/tools/Publish). A real person, and a voice one recorded oneself, are never given. What is written is
 * kept on this computer until it is sent, and nothing goes before the person presses the button.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, ChevronLeft, Circle, CircleCheck, Loader2, Upload, X } from 'lucide-react';
import { brandInks, familyOf } from '../../../../../src/brand-pages.mjs';
import { useLanguage, useT } from '@/i18n';
import { materialWords } from '@/i18n/materials';
import { typeLabel } from '@/i18n/subjects';
import { usePublicMaker } from '@/lib/community-profiles';
import { shareApi } from '@/lib/community-share';
import { brandActions, brandFile, useBrands, type Brand } from '@/lib/library-brands';
import { makerName } from '@/lib/library';
import { roleActions, subjectType, useRoles } from '@/lib/library-roles';
import { askSignIn } from '@/lib/sign-in-gate';
import { packOfBrand, packOfRole } from '@/lib/subject-share';
import { cardOf } from '../../../../../src/role-parts.mjs';
import panel from '../chat-home/ToolsPanel.module.css';
import bits from '../chat-home/tools/bits.module.css';
import css from '../chat-home/tools/Publish.module.css';
import { MakerMark } from '../library/CommunityHome';
import { useSaid as useCommunitySaid, useSharing, useWho } from '../library/CommunityShare';
import { lockedWhile, PublishSteps } from '../library/PublishProgress';
import { MakerPicture } from '../library/WorkPage';
import { Seat } from './BrandCard';
import own from './material.module.css';
import { canGiveSubject, newRole, subjectPublishCell, type Given } from './new-role';
import { newBrand } from './new-brand';
import { useStanding, worksAgain } from './standing';
import { useSaid } from './subject-acts';
import { kindWord, viewWord } from '@/i18n/subject-pages';
import { Cell, subjectIs } from './SubjectParts';
import look from './subjects.module.css';
import { brandThing, roleThing } from './things';
import { fillIn } from './words';

export function SubjectPublish() {
  const open = subjectPublishCell.use();
  return open ? <Opened key={open.thing?.key ?? open.type} {...open} /> : null;
}
type Open = NonNullable<ReturnType<typeof subjectPublishCell.get>>;

function Opened({ type, thing }: Open) {
  const t = useT();
  const close = () => subjectPublishCell.set(null);
  const [picked, setPicked] = React.useState<Given | undefined>(thing);
  const [sent, setSent] = React.useState<{ name: string; listed: boolean } | null>(null);
  /* picked here, and not what it was opened for: a step back */
  const back = !thing && picked && !sent ? () => setPicked(undefined) : null;
  const holder = React.useRef<HTMLDivElement>(null);
  const latest = React.useRef({ close, back });
  latest.current = { close, back };
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!holder.current?.contains(document.activeElement)) holder.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => { if (event.key !== 'Escape' || event.isComposing) return; event.preventDefault(); event.stopImmediatePropagation(); (latest.current.back ?? latest.current.close)(); };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.({ preventScroll: true }); };
  }, []);
  const title = t('homeTools.toCommunity');
  return createPortal(
    <div className={panel.shade} onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }} onDragOver={(event) => event.stopPropagation()} onDrop={(event) => event.stopPropagation()}>
      <div ref={holder} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`${panel.panel} ${own.panel}`} data-library-subject-publish="" style={{ outline: 0 }}>
        <main>
          <header>
            {back ? <button type="button" className={panel.back} onClick={back}><ChevronLeft strokeWidth={1.8} aria-hidden />{title}</button> : <h2 style={{ fontSize: 17, lineHeight: '26px' }}>{title}</h2>}
            <button type="button" className={bits.icon} data-library-subject-publish-close="" aria-label={t('chatHome.close')} onClick={close}><X strokeWidth={1.8} aria-hidden /></button>
          </header>
          <div className={own.in}>{sent && picked ? <Done thing={picked} {...sent} onMore={close} /> : picked ? <Form key={picked.key} thing={picked} onSent={(name, listed) => setSent({ name, listed })} /> : <Pick type={type} onPick={setPicked} />}</div>
        </main>
      </div>
    </div>,
    document.body,
  );
}

/** It as it is seen: what it is known by. */
function Still({ thing }: { thing: Given }) {
  if (thing.kind === 'brand') return <span className={look.still}><Seat brand={thing.brand} name={18} /></span>;
  const { main } = cardOf(thing.role);
  return <span className={look.still}>{main ? <Cell picture={main} subject={subjectIs(thing.role)} eager /> : null}</span>;
}

function Pick({ type, onPick }: { type: Open['type']; onPick: (thing: Given) => void }) {
  const language = useLanguage();
  const { words } = useSaid();
  const roles = useRoles(), brands = useBrands()?.list;
  const all = React.useMemo((): Given[] => [
    ...(type === 'brand' ? [] : (roles ?? []).filter((role) => !type || subjectType(role) === type).map(roleThing)), ...(type && type !== 'brand' ? [] : (brands ?? []).map(brandThing)),
  ].filter(canGiveSubject), [type, roles, brands]);
  if (!all.length) return (
    <div className={own.none} data-library-subject-pick="none">
      <h3>{words('pubPick')}</h3><p>{words('pubNone')}</p>
      <div><button type="button" className={bits.main} data-round="" onClick={() => { subjectPublishCell.set(null); if (type === 'brand') newBrand(); else newRole(type || 'person'); }}>{type ? kindWord(language, 'create', type) : words('create_all')}</button></div>
    </div>
  );
  return <div className={css.pick} data-library-subject-pick=""><h3>{words('pubPick')}</h3><p>{words('pubPickNote')}</p>{all.map((thing) => <One key={thing.key} thing={thing} onPick={onPick} />)}</div>;
}
/** Why it cannot be given at all; '': it can. */
const refused = (thing: Given): 'noReal' | 'noOwnVoice' | '' => (thing.kind === 'role' && thing.role.real ? 'noReal' : thing.kind === 'role' && thing.role.voice?.key.startsWith('my:') ? 'noOwnVoice' : '');
function One({ thing, onPick }: { thing: Given; onPick: (thing: Given) => void }) {
  const t = useT();
  const lang = useLanguage();
  const standing = useStanding(thing);
  const waits = standing?.work.state === 'reviewing' || standing?.work.pending === 'reviewing';
  return (
    <button type="button" className={css.one} disabled={waits} onClick={() => onPick(thing)}>
      <span className={own.small}><Still thing={thing} /></span><span><b>{thing.name}</b><small>{thing.kind === 'brand' ? t('libraryKinds.brand') : typeLabel(subjectType(thing.role), t, lang)}</small></span><em>{standing?.word ?? t('homeTools.made_none')}</em>
    </button>
  );
}

/* ── what is said of it ── */

interface Draft { title: string; about: string; notes: string; ai: boolean; tool: string; license: 'CC0-1.0' | 'CC-BY-4.0' }
const draftAt = (key: string) => `openfilm.subject-draft:${key}`;
function readDraft(key: string): Partial<Draft> {
  try { const raw = JSON.parse(localStorage.getItem(draftAt(key)) ?? 'null') as unknown; return raw && typeof raw === 'object' ? raw as Partial<Draft> : {}; } catch { return {}; }
}

/** The card a brand is known by where it has no logo that can go: its name in its letters, its colors beside it. */
async function cardOfBrand(brand: Brand): Promise<string> {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: 1600, height: 1000 });
  const to = canvas.getContext('2d')!;
  const { seat, onSeat } = brandInks(brand);
  const inks = brand.inks.filter(({ hex }) => hex !== seat).slice(0, 5);
  const wide = inks.length ? 1440 : 1600;
  to.fillStyle = seat; to.fillRect(0, 0, 1600, 1000);
  inks.forEach(({ hex }, i) => { to.fillStyle = hex; to.fillRect(wide, Math.floor((i * 1000) / inks.length), 1600 - wide, Math.ceil(1000 / inks.length)); });
  const mark = brand.mark ? await new Promise<HTMLImageElement | null>((done) => { const image = new Image(); image.onload = () => done(image); image.onerror = () => done(null); image.src = brandFile(brand, brand.mark!.file); }) : null;
  if (mark) {
    const ratio = brand.mark?.ratio || mark.naturalWidth / mark.naturalHeight || 1;
    const high = Math.min(520, 960 / ratio);
    to.drawImage(mark, (wide - high * ratio) / 2, (1000 - high) / 2, high * ratio, high);
  } else {
    const font = (size: number) => `${brand.title?.weight ?? 600} ${size}px ${familyOf(brand.title)}`;
    to.font = font(170);
    to.font = font(Math.min(170, (170 * (wide - 240)) / Math.max(1, to.measureText(brand.name).width)));
    to.fillStyle = onSeat; to.textAlign = 'center'; to.textBaseline = 'middle';
    to.fillText(brand.name, wide / 2, 500);
  }
  return canvas.toDataURL('image/png');
}

function Form({ thing, onSent }: { thing: Given; onSent: (name: string, listed: boolean) => void }) {
  const t = useT(), language = useLanguage(), { words } = useSaid();
  const you = useWho(), said = useCommunitySaid(), sharing = useSharing(said, { line: `subject:${thing.key}` });
  const me = you.who?.profile?.name ?? null, maker = usePublicMaker(me ?? ''), signedIn = Boolean(you.who?.signedIn);
  const standing = useStanding(thing);
  const role = thing.kind === 'role' ? thing.role : null, brand = thing.kind === 'brand' ? thing.brand : null;
  const [draft, setDraft] = React.useState<Draft>(() => ({ title: thing.name.slice(0, 60), about: (role?.about ?? brand?.line ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), notes: '', ai: Boolean(role?.drawn), tool: '', license: 'CC0-1.0', ...readDraft(thing.key) }));
  const [agreed, setAgreed] = React.useState(false);
  const change = (next: Partial<Draft>) => setDraft((now) => { const all = { ...now, ...next }; try { localStorage.setItem(draftAt(thing.key), JSON.stringify(all)); } catch { /* no room: not kept */ } return all; });
  const no = refused(thing);
  const again = standing?.work.state === 'listed';
  const title = draft.title.trim(), about = draft.about.trim(), tool = draft.tool.trim(), notes = draft.notes.trim();
  const checks: { ok: boolean; words: string; waits?: boolean; act?: () => void }[] = [
    { ok: signedIn && Boolean(me), words: t(signedIn && !me ? 'articleEditor.checkName' : 'homeTools.check_you'), ...(you.who && !signedIn ? { act: () => askSignIn('publish', { then: you.read }) } : { waits: !you.who }) },
    { ok: Boolean(title), words: t('homeTools.check_name') },
    { ok: about.length >= 10 && about.length <= 300, words: t('homeTools.check_about') },
    ...(role ? [{ ok: !no && role.pictures.length > 0, words: words('pubCheckPictures') }] : []),
    ...(draft.ai ? [{ ok: tool.length >= 2, words: words('pubCheckTool') }] : []),
    ...(again ? [{ ok: Boolean(notes), words: t('homeTools.check_notes') }] : []),
  ];
  const left = checks.filter(({ ok }) => !ok).length, sending = sharing.busy;
  const send = () => {
    if (left || no || !agreed || sending) return;
    const source = draft.ai ? { kind: 'ai' as const, tool } : { kind: 'own' as const };
    const packed = async () => {
      if (role) return packOfRole(role, await roleActions.toShare(role.id), { title, about, source }, (view) => { const word = viewWord(view); return word ? words(word) : ''; });
      /* its logo goes as it is; one that is drawn in lines, or none, goes as a card of it */
      const raster = /\.(png|jpe?g|webp)$/i.test(brand!.mark?.file ?? '');
      return packOfBrand(brand!, await brandActions.toShare(brand!.id, raster ? undefined : await cardOfBrand(brand!)), !raster, { title, about, source });
    };
    sharing.start(packed().then(({ pack, items }) => shareApi.share({ language, agreed: true, category: 'media', ...(draft.license === 'CC-BY-4.0' ? { license: draft.license } : {}), items, pack, ...(again && notes ? { notes } : {}) })),
      () => { try { localStorage.removeItem(draftAt(thing.key)); } catch { /* none kept */ } });
  };
  const latest = React.useRef(onSent);
  latest.current = onSent;
  React.useEffect(() => { if (sharing.done) { void worksAgain(); latest.current(title, sharing.job?.submission?.state === 'approved'); } }, [sharing.done]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = maker?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  const either = (label: string, now: boolean, on: string, off: string, data: string, choose: (first: boolean) => void) => <div className={own.line}><span>{label}</span><div className={own.seg}>{[true, false].map((one) => <button key={String(one)} type="button" aria-pressed={now === one} data-library-subject-choice={`${data}:${one ? 1 : 2}`} onClick={() => choose(one)}>{one ? on : off}</button>)}</div></div>;
  return (
    <div className={css.form} data-library-subject-form={thing.key}>
      <div {...lockedWhile(sending)}>
        {no ? <div role="alert" className={css.problem} data-library-subject-refused={no}><AlertTriangle aria-hidden /><div><p>{words(no)}</p></div></div> : null}
        <section className={css.block}>
          <h4>{t('homeTools.basics')}</h4>
          <label className={css.field}><span>{t('homeTools.itsName')}<em>{t('homeTools.required')}</em></span><input data-large="" value={draft.title} maxLength={60} onChange={({ target }) => change({ title: target.value })} data-publish-title="" /><small>{title.length} / 60</small></label>
          <label className={css.field}><span>{t('homeTools.itsAbout')}<em>{t('homeTools.required')}</em></span><textarea rows={3} autoFocus value={draft.about} maxLength={300} placeholder={words('pubAbout')} onChange={({ target }) => change({ about: target.value })} data-publish-about="" /><small data-short={(about.length > 0 && about.length < 10) || undefined}>{about.length} / 300</small></label>
          {again ? <label className={css.field}><span>{t('homeTools.whatIsNew')}<em>{t('homeTools.required')}</em></span><textarea rows={2} value={draft.notes} maxLength={500} placeholder={t('homeTools.whatIsNewNote')} onChange={({ target }) => change({ notes: target.value })} data-publish-notes="" /></label> : null}
        </section>
        {role?.pictures.length ? <section className={css.block}>
          <h4>{words('pubPictures')}</h4>
          <div className={look.goes}>{role.pictures.map((one) => <span key={one.file}><Cell picture={one} subject={subjectIs(role)} wide={320} /></span>)}</div>
        </section> : null}
        <section className={css.block}>
          <h4>{t('articleEditor.license')}</h4>
          {either(words('from'), !draft.ai, words('pubOwn'), words('pubAi'), 'from', (mine) => change({ ai: !mine }))}
          {draft.ai ? <label className={`${css.field} ${own.from}`}><input value={draft.tool} maxLength={80} placeholder={words('pubTool')} aria-label={words('pubTool')} onChange={({ target }) => change({ tool: target.value })} data-library-subject-tool="" /></label> : null}
          {either(words('license'), draft.license === 'CC0-1.0', words('pubFree'), words('pubBy'), 'use', (free) => change({ license: free ? 'CC0-1.0' : 'CC-BY-4.0' }))}
          <p className={own.note}>{t(draft.license === 'CC0-1.0' ? 'packPublish.license' : 'packPublish.license_ccby')}</p>
        </section>
      </div>
      <aside>
        <div className={css.shown}>
          <span className={own.seen}><Still thing={thing} /></span>
          <div><b>{title || t('homeTools.noName')}</b><p>{draft.about}</p>
            <small>{me ? <MakerPicture name={me} size={20} avatar={maker?.avatar ?? null} fallback={<MakerMark name={me} size={20} />} /> : null}{name}</small></div>
        </div>
        <PublishSteps sharing={sharing} onAgain={send} />
        {sending ? null : <div className={css.ready}>
          <h4>{t('homeTools.before')}<small data-ok={!left || undefined}>{left ? fillIn(t('homeTools.stillLeft'), { n: String(left) }) : t('homeTools.canGo')}</small></h4>
          <ul>{checks.map(({ ok, words: line, waits, act }) => <li key={line} data-ok={ok || undefined}>{ok ? <CircleCheck strokeWidth={1.7} aria-hidden /> : waits ? <Loader2 className="animate-spin" aria-hidden /> : <Circle strokeWidth={1.7} aria-hidden />}{act ? <button type="button" onClick={act}>{line}</button> : <span>{line}</span>}</li>)}</ul>
          <label><input type="checkbox" checked={agreed} onChange={({ target }) => setAgreed(target.checked)} data-publish-agree="" /><i aria-hidden><Check strokeWidth={3} /></i><span>{words('pubAgree')}</span></label>
          {sharing.error && !sharing.failed ? <p role="alert" className={bits.wrong}>{sharing.error}</p> : null}
          <button type="button" className={bits.main} data-round="" data-publish-go="" disabled={Boolean(left || no) || !agreed} onClick={send}><Upload aria-hidden />{t(again ? 'homeTools.publishNext' : 'homeTools.publish')}</button>
          <p>{materialWords(language).goesUp}</p>
        </div>}
      </aside>
    </div>
  );
}

function Done({ thing, name, listed, onMore }: { thing: Given; name: string; listed: boolean; onMore: () => void }) {
  const { words } = useSaid(), material = materialWords(useLanguage());
  return (
    <div className={own.none} data-library-subject-sent="">
      <span className={own.small} style={{ width: 240, height: 150, borderRadius: 14, marginBottom: 14 }}><Still thing={thing} /></span>
      <h3>{words('pubSent', { name })}</h3><p>{listed ? material.sentNote : material.sentRead}</p>
      <div><button type="button" className={bits.main} data-round="" onClick={onMore}>{words('done')}</button></div>
    </div>
  );
}
