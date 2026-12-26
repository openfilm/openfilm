/**
 * One of one's own materials given to the Community: which one first, then what is written of it at the left and how it
 * will be seen at the right, with what is still to do before it goes, as a skill is given (chat-home/tools/Publish).
 * What is written is kept on this computer until it is sent.
 */
import * as React from 'react';
import { AlertTriangle, Check, CircleCheck, Circle, Loader2, Plus, Upload } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { materialWords, type Material } from '@/i18n/materials';
import { usePublicMaker } from '@/lib/community-profiles';
import { shareApi, type ShareSource, type Shareable } from '@/lib/community-share';
import { namesFor } from '@/lib/community-share-names';
import { makerName } from '@/lib/library';
import { ownLookKind, useOwnLook } from '@/lib/own-look';
import { isOwnPage } from '@/lib/own-page';
import { askSignIn } from '@/lib/sign-in-gate';
import { MakerMark } from '../library/CommunityHome';
import { useSaid, useSharing, useWho } from '../library/CommunityShare';
import { PublishSteps, lockedWhile } from '../library/PublishProgress';
import { MakerPicture } from '../library/WorkPage';
import bits from '../chat-home/tools/bits.module.css';
import css from '../chat-home/tools/Publish.module.css';
import { Small, WaveOf } from './FileCell';
import { isKeptLook, useKeptLooks } from './kept-look';
import { Drawn } from './looks';
import own from './material.module.css';
import { makeMaterial } from './material-cells';
import { bringMaterial, BRINGS } from './material-in';
import { OwnPage } from './OwnPage';
import { useOwnFiles } from './Own';
import { givenAs, givenNames, keptLookName, useStanding, worksAgain } from './standing';
import { subjectWord } from '@/i18n/subject-pages';
import { bareName, type Thing, type ThingOf } from './things';
import { fillIn } from './words';

/** Whether it can be given at all: a clip kept from a film with all it is made of (its bundle) is no single thing of a kind. */
export const canGive = (thing: Thing): boolean => (thing.kind === 'file' ? !thing.file.bundle : isKeptLook(thing));

/** It as it is seen: its picture, its page, its look, or its sound. */
export function Still({ thing, playing = false }: { thing: Thing; playing?: boolean }) {
  if (thing.kind === 'item') return <span data-still="text"><Drawn item={thing.item} over={playing} /></span>;
  if (thing.kind !== 'file') return null;
  const { file } = thing;
  if (file.kind === 'audio') return <span className={own.wave}><WaveOf file={file} bars={60} /></span>;
  if (ownLookKind(file)) return <LookStill thing={thing} playing={playing} />;
  return <span data-still={file.kind === 'image' ? 'sticker' : 'page'}>{isOwnPage(file) ? <OwnPage file={file} playing={playing} /> : <Small file={file} />}</span>;
}
function LookStill({ thing, playing }: { thing: ThingOf<'file'>; playing: boolean }) {
  const item = useOwnLook(thing.file)?.item;
  return item ? <span data-still="look"><Drawn item={item} over={playing} /></span> : null;
}

/** All of one's own of a kind that can be given. */
function useGivable(kind: Material): readonly Thing[] {
  const files = useOwnFiles(kind), looks = useKeptLooks();
  return React.useMemo(() => [...(kind === 'text' ? looks : []), ...files].filter(canGive), [kind, files, looks]);
}

/** What the Community takes, as its service says; undefined: not asked yet, null: it was not reached. */
export function useTakes(): readonly string[] | null | undefined {
  const [takes, setTakes] = React.useState<readonly string[] | null | undefined>(undefined);
  React.useEffect(() => { let live = true; void shareApi.takes().then((all) => { if (live) setTakes(all); }, () => { if (live) setTakes(null); }); return () => { live = false; }; }, []);
  return takes;
}
/** The Community does not take the kind yet: said in a sentence, before anything is written. */
export function NotYet({ kind }: { kind: Material }) {
  const words = materialWords(useLanguage());
  return <p className={own.later} data-material-later={kind}>{words.later[kind]}</p>;
}

function One({ thing, onPick }: { thing: Thing; onPick: (thing: Thing) => void }) {
  const t = useT(), standing = useStanding(thing), waits = standing?.work.state === 'reviewing' || standing?.work.pending === 'reviewing';
  return (
    <button type="button" className={css.one} data-material-one={thing.key} disabled={waits} onClick={() => onPick(thing)}>
      <span className={own.small}><Still thing={thing} /></span><span><b>{thing.kind === 'file' ? bareName(thing.name) : thing.name}</b></span><em>{standing?.word ?? t('homeTools.made_none')}</em>
    </button>
  );
}
export function MaterialPick({ kind, onPick }: { kind: Material; onPick: (thing: Thing) => void }) {
  const t = useT(), words = materialWords(useLanguage());
  const all = useGivable(kind), takes = useTakes();
  const closed = Boolean(takes && !takes.includes(kind));
  if (!all.length) return (
    <div className={own.none} data-material-pick={kind}>
      <h3>{words.none[kind]}</h3><p>{words.noneNote[kind]}</p>
      <div>{BRINGS[kind] ? <button type="button" className={bits.second} data-round="" onClick={() => void bringMaterial(kind)}>{words.bring[kind]}</button> : null}
        <button type="button" className={bits.main} data-round="" onClick={() => makeMaterial(kind)}>{t('homeTools.createWith')}</button></div>
    </div>
  );
  return (
    <div className={css.pick} data-material-pick={kind}>
      <h3>{words.pick[kind]}</h3><p>{words.pickNote}</p>
      {closed ? <NotYet kind={kind} /> : null}
      {all.map((thing) => <One key={thing.key} thing={thing} onPick={onPick} />)}
      {BRINGS[kind] ? <button type="button" className={own.add} onClick={() => void bringMaterial(kind)}><Plus strokeWidth={1.8} aria-hidden />{words.bring[kind]}</button> : null}
    </div>
  );
}

/* ── what is said of it ── */
interface Draft { title: string; about: string; notes: string; source: ShareSource['kind']; from: string; license: 'CC0-1.0' | 'CC-BY-4.0' }
const draftAt = (key: string) => `openfilm.material-draft:${key}`;
function readDraft(key: string): Partial<Draft> {
  try { const raw = JSON.parse(localStorage.getItem(draftAt(key)) ?? 'null') as unknown; return raw && typeof raw === 'object' ? raw as Partial<Draft> : {}; } catch { return {}; }
}
/** Read by a person before they are listed: what is a page can do more than be looked at. */
const READ_FIRST: ReadonlySet<Material> = new Set(['template', 'effect', 'transition']);

export function MaterialForm({ kind, thing, onSent }: { kind: Material; thing: Thing; onSent: (name: string, listed: boolean) => void }) {
  const t = useT(), language = useLanguage(), words = materialWords(language);
  const you = useWho(), said = useSaid(), sharing = useSharing(said, { line: `material:${thing.key}` });
  const me = you.who?.profile?.name ?? null, maker = usePublicMaker(me ?? ''), signedIn = Boolean(you.who?.signedIn);
  const takes = useTakes(), standing = useStanding(thing);
  const [draft, setDraft] = React.useState<Draft>(() => ({ title: (thing.kind === 'file' ? bareName(thing.name) : thing.name).slice(0, 60), about: '', notes: '', source: 'own', from: '', license: 'CC0-1.0', ...readDraft(thing.key) }));
  const [agreed, setAgreed] = React.useState(false);
  const change = (next: Partial<Draft>) => { setDraft((now) => { const all = { ...now, ...next }; if (all.source === 'cc0') all.license = 'CC0-1.0'; try { localStorage.setItem(draftAt(thing.key), JSON.stringify(all)); } catch { /* no room: not kept */ } return all; }); };
  /* what the Community would say of its file */
  const path = thing.kind === 'file' ? thing.file.path : null;
  const [file, setFile] = React.useState<Shareable | 'failed' | null>(null);
  React.useEffect(() => {
    if (!path) return undefined;
    let live = true;
    setFile(null);
    void shareApi.check([path], kind).then(({ items }) => { if (live) setFile(items[0] ?? 'failed'); }, () => { if (live) setFile('failed'); });
    return () => { live = false; };
  }, [path, kind]);
  const problem = !path ? null : file === 'failed' ? words.wrongLook : !file?.problem ? null
    : file.problem === 'no-film' ? words.wrongFilm : file.problem === 'outside' ? words.wrongOutside : file.problem === 'no-look' ? words.wrongLook : said(file.problem, words.notThis);
  const closed = Boolean(takes && !takes.includes(kind));
  const again = standing?.work.state === 'listed';
  const title = draft.title.trim(), about = draft.about.trim(), from = draft.from.trim();
  const sourced = draft.source === 'own' || (draft.source === 'ai' ? from.length >= 2 && from.length <= 80 : /^https:\/\/\S+$/.test(from));
  const checks: { ok: boolean; words: string; waits?: boolean; act?: () => void }[] = [
    { ok: Boolean(signedIn && me), words: t(signedIn && !me ? 'articleEditor.checkName' : 'homeTools.check_you'), ...(you.who && !signedIn ? { act: () => askSignIn('publish', { then: you.read }) } : { waits: !you.who }) },
    { ok: Boolean(title), words: t('homeTools.check_name') },
    { ok: about.length >= 10 && about.length <= 300, words: t('homeTools.check_about') },
    { ok: !problem && (!path || file !== null), words: words.checkFile, waits: Boolean(path) && file === null },
    ...(draft.source === 'own' ? [] : [{ ok: sourced, words: words.checkSource }]),
    ...(again ? [{ ok: Boolean(draft.notes.trim()), words: t('homeTools.check_notes') }] : []),
  ];
  const left = checks.filter(({ ok }) => !ok).length, sending = sharing.busy;
  const send = () => {
    if (left || !agreed || sending || closed) return;
    /* what it went out as before stays its name: given again, it is the next version of the same work */
    const fresh = namesFor([{ title, media: kind }])[0] ?? '';
    const name = givenAs(thing) ?? (path && file && file !== 'failed' ? file.shared : undefined) ?? (givenNames().has(fresh) ? `${fresh.slice(0, 28)}-${Date.now().toString(36)}` : fresh);
    const source: ShareSource = draft.source === 'own' ? { kind: 'own' } : draft.source === 'ai' ? { kind: 'ai', tool: from } : { kind: 'cc0', url: from };
    sharing.start(shareApi.share({
      language, agreed: true, category: kind, ...(draft.license === 'CC-BY-4.0' ? { license: draft.license } : {}),
      items: [{ path: path ?? '', name: path ? name : keptLookName(thing.kind === 'item' ? thing.item.id : ''), title, about, tags: [], source, ...(!path && thing.kind === 'item' && thing.item.vars ? { vars: thing.item.vars } : {}) }],
      ...(again && draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
    }), () => { try { localStorage.removeItem(draftAt(thing.key)); } catch { /* none kept */ } });
  };
  const { done, job } = sharing;
  const latest = React.useRef(onSent);
  latest.current = onSent;
  React.useEffect(() => { if (done) { void worksAgain(); latest.current(title, job?.submission?.state === 'approved'); } }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = maker?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  const [over, setOver] = React.useState(false);
  return (
    <div className={css.form} data-material-form={thing.key}>
      <div {...lockedWhile(sending)}>
        {closed ? <NotYet kind={kind} /> : null}
        {problem ? <div role="alert" className={css.problem} data-material-wrong=""><AlertTriangle aria-hidden /><div><p>{problem}</p></div></div> : null}
        <section className={css.block}>
          <h4>{t('homeTools.basics')}</h4>
          <label className={css.field}><span>{t('homeTools.itsName')}<em>{t('homeTools.required')}</em></span><input data-large="" value={draft.title} maxLength={60} onChange={({ target }) => change({ title: target.value })} data-publish-title="" /><small>{title.length} / 60</small></label>
          <label className={css.field}><span>{t('homeTools.itsAbout')}<em>{t('homeTools.required')}</em></span><textarea rows={3} autoFocus value={draft.about} maxLength={300} placeholder={words.aboutHint} onChange={({ target }) => change({ about: target.value })} data-publish-about="" /><small data-short={(about.length > 0 && about.length < 10) || undefined}>{about.length} / 300</small></label>
          {again ? <label className={css.field}><span>{t('homeTools.whatIsNew')}<em>{t('homeTools.required')}</em></span><textarea rows={2} value={draft.notes} maxLength={500} placeholder={t('homeTools.whatIsNewNote')} onChange={({ target }) => change({ notes: target.value })} data-publish-notes="" /></label> : null}
        </section>
        <section className={css.block}>
          <h4>{t('articleEditor.license')}</h4>
          <div className={own.line}><span>{subjectWord(language, 'from')}</span><div className={own.seg}>{(['own', 'ai', 'cc0'] as const).map((one) => <button key={one} type="button" aria-pressed={draft.source === one} data-material-source={one} onClick={() => change({ source: one, from: '' })}>{one === 'cc0' ? words.fromFree : t(`publish.source_${one}`)}</button>)}</div></div>
          {draft.source === 'own' ? null : <label className={`${css.field} ${own.from}`}><input value={draft.from} maxLength={draft.source === 'ai' ? 80 : 500} placeholder={t(draft.source === 'ai' ? 'assetDrawer.shareSourceTool' : 'assetDrawer.shareSourceUrl')} onChange={({ target }) => change({ from: target.value })} data-material-from="" /></label>}
          <div className={own.line}><span>{subjectWord(language, 'license')}</span><div className={own.seg}>{(['CC0-1.0', 'CC-BY-4.0'] as const).map((one) => <button key={one} type="button" aria-pressed={draft.license === one} disabled={one === 'CC-BY-4.0' && draft.source === 'cc0'} data-material-license={one} onClick={() => change({ license: one })}>{subjectWord(language, one === 'CC0-1.0' ? 'pubFree' : 'pubBy')}</button>)}</div></div>
          <p className={own.note}>{t(draft.license === 'CC0-1.0' ? 'packPublish.license' : 'packPublish.license_ccby')}</p>
        </section>
      </div>
      <aside>
        <div className={css.shown} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
          <span className={own.seen}><Still thing={thing} playing={over} /></span>
          <div><b>{title || t('homeTools.noName')}</b><p>{draft.about}</p>
            <small>{me ? <MakerPicture name={me} size={20} avatar={maker?.avatar ?? null} fallback={<MakerMark name={me} size={20} />} /> : null}{name}</small></div>
        </div>
        <PublishSteps sharing={sharing} onAgain={send} />
        {sending ? null : <div className={css.ready}>
          <h4>{t('homeTools.before')}<small data-ok={!left || undefined}>{left ? fillIn(t('homeTools.stillLeft'), { n: String(left) }) : t('homeTools.canGo')}</small></h4>
          <ul>{checks.map(({ ok, words: line, waits, act }) => <li key={line} data-ok={ok || undefined}>{ok ? <CircleCheck strokeWidth={1.7} aria-hidden /> : waits ? <Loader2 className="animate-spin" aria-hidden /> : <Circle strokeWidth={1.7} aria-hidden />}{act ? <button type="button" onClick={act}>{line}</button> : <span>{line}</span>}</li>)}</ul>
          <label><input type="checkbox" checked={agreed} onChange={({ target }) => setAgreed(target.checked)} data-publish-agree="" /><i aria-hidden><Check strokeWidth={3} /></i><span>{draft.license === 'CC0-1.0' ? `${t('publish.rightsPack')} CC0 1.0` : `${t('packPublish.rightsCcby')} CC BY 4.0`}</span></label>
          {sharing.error && !sharing.failed ? <p role="alert" className={bits.wrong}>{sharing.error}</p> : null}
          <button type="button" className={bits.main} data-round="" data-publish-go="" disabled={Boolean(left) || !agreed || closed} onClick={send}><Upload aria-hidden />{t(again ? 'homeTools.publishNext' : 'homeTools.publish')}</button>
          {closed ? null : <p>{READ_FIRST.has(kind) ? words.readFirst : words.goesUp}</p>}
        </div>}
      </aside>
    </div>
  );
}

export function MaterialDone({ thing, name, listed, onMore }: { thing: Thing; name: string; listed: boolean; onMore: () => void }) {
  const t = useT(), words = materialWords(useLanguage());
  return (
    <div className={own.none} data-material-done="">
      <span className={own.small} style={{ width: 240, height: 150, borderRadius: 14, marginBottom: 14 }}><Still thing={thing} /></span>
      <h3>{fillIn(t('homeTools.sent'), { name })}</h3><p>{listed ? words.sentNote : words.sentRead}</p>
      <div><button type="button" className={bits.main} data-round="" onClick={onMore}>{words.openMine}</button></div>
    </div>
  );
}
