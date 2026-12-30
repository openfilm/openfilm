/**
 * A skill or a connector of one's own given to the Community, in the window of all the tools, as a film is: which one
 * first (one had already, a folder, an address), then what is written of it at the left and how it will be seen at the
 * right, with what is still to do before it goes. What is written is kept on this computer until it is sent.
 */
import * as React from 'react';
import { AlertTriangle, AppWindow, Blocks, Check, ChevronDown, ChevronRight, CircleCheck, Circle, Globe, ImagePlus, Loader2, ShieldCheck, SquareTerminal, Trash2, Upload } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { importWord } from '@/i18n/tool-import';
import { usePublicMaker } from '@/lib/community-profiles';
import { shareApi } from '@/lib/community-share';
import type { ToolKind } from '@/lib/home-tools';
import { makerName } from '@/lib/library';
import { isPlugin, pluginOfSkill } from '@/lib/project-plugins';
import { sourcesApi, type PublishCheck, type SkillEntry } from '@/lib/project-sources';
import { askSignIn } from '@/lib/sign-in-gate';
import { compareVersions } from '@/lib/whats-new';
import { WorkbenchMark } from '../../WorkbenchMark';
import { MakerMark } from '../../library/CommunityHome';
import { useSaid, useSharing, useWho } from '../../library/CommunityShare';
import { PublishSteps, lockedWhile } from '../../library/PublishProgress';
import { MakerPicture } from '../../library/WorkPage';
import { fillIn } from '../../library-page/words';
import { ThingIcon, madeBy, type Thing } from '../things';
import { Bring } from './Bring';
import { dataUrlOf, skillOf } from './do';
import type { Made } from './made';
import type { Tools } from './use-tools';
import bits from './bits.module.css';
import css from './Publish.module.css';

const Text = React.lazy(() => import('../../SkillPage').then(({ InstructionsView }) => ({ default: InstructionsView })));
/** One's own of the kind asked for, that can be given: what came with a file of its own. */
export const ownOf = (tools: Tools, kind: ToolKind | 'any'): readonly Thing[] => [
  ...(kind === 'connectors' ? [] : [...tools.skills, ...tools.off].filter((thing) => thing.kind === 'skill' && madeBy(thing) === 'mine')),
  ...(kind === 'skills' ? [] : tools.connectors.filter((thing) => madeBy(thing) === 'mine' && skillOf(thing))),
];

function PublishIcon({ thing, size }: { thing: Thing; size: number }) {
  if (thing.kind === 'skill' && isPlugin(thing.skill)) return <WorkbenchMark plugin={pluginOfSkill(thing.skill)} size={size} />;
  return <ThingIcon thing={thing} size={size} />;
}

/* ── which one ── */
export function PublishPick({ kind, tools, made, onPick }: { kind: ToolKind; tools: Tools; made: Made; onPick: (thing: Thing) => void }) {
  return (
    <PublishChoices kind={kind} own={ownOf(tools, kind)} made={made} onPick={onPick}>
      <Bring kind={kind === 'connectors' ? kind : 'skills'} tools={tools} given onIn={(thing) => { if (thing && ownOf(tools, 'any').some(({ id }) => id === thing.id)) onPick(thing); }} />
    </PublishChoices>
  );
}

export function PublishChoices({ kind, own, made, onPick, children }: {
  kind: ToolKind | 'plugins'; own: readonly Thing[]; made: Made;
  onPick: (thing: Thing) => void; children: React.ReactNode;
}) {
  const t = useT(), lang = useLanguage();
  return (
    <div className={css.pick} data-publish-pick={kind}>
      <h3>{kind === 'plugins' ? importWord(lang, 'pickPlugin') : t(kind === 'connectors' ? 'homeTools.pick_connectors' : 'homeTools.pick_skills')}</h3>
      <p>{t(kind === 'plugins' ? 'codePublish.pickNote_plugin' : kind === 'connectors' ? 'homeTools.pickNoteConnector' : 'homeTools.pickNote')}</p>
      {own.map((thing) => (
        <button key={thing.id} type="button" className={css.one} data-publish-one={thing.id} disabled={made.waits(thing)} onClick={() => onPick(thing)}>
          <PublishIcon thing={thing} size={40} /><span className={css.oneText}><b>{thing.name}</b><small>{thing.gist}</small></span><em>{made.word(thing)}</em><ChevronRight strokeWidth={1.7} aria-hidden />
        </button>
      ))}
      <h5>{t(own.length ? 'homeTools.notHere' : 'homeTools.addFirst')}</h5>
      {children}
    </div>
  );
}

/* ── what is said of it ── */
interface Draft { title: string; about: string; notes: string }
const draftAt = (uid: string) => `openfilm.code-draft:${uid}`;
function readDraft(uid: string): Partial<Draft> {
  try { const raw = JSON.parse(localStorage.getItem(draftAt(uid)) ?? 'null') as unknown; return raw && typeof raw === 'object' ? raw as Partial<Draft> : {}; } catch { return {}; }
}

export function PublishForm({ thing, skill, catalog, made, onSaved, onSent }: { thing: Thing; skill: SkillEntry; catalog: readonly (SkillEntry | undefined)[]; made: Made; onSaved: (saved: boolean) => void; onSent: (name: string, again: boolean) => void }) {
  const t = useT(), language = useLanguage(), { uid } = skill;
  const you = useWho(), said = useSaid(), sharing = useSharing(said, { line: `code-publish:${uid}` });
  const me = you.who?.profile?.name ?? null, maker = usePublicMaker(me ?? ''), signedIn = Boolean(you.who?.signedIn);
  const [draft, setDraft] = React.useState<Draft>(() => ({ title: thing.name.slice(0, 80), about: (thing.said ?? thing.gist).slice(0, 300), notes: '', ...readDraft(uid) }));
  const [agreed, setAgreed] = React.useState(false), [more, setMore] = React.useState(false);
  const change = (next: Partial<Draft>) => setDraft((now) => ({ ...now, ...next }));
  const touched = React.useRef(false), latest = React.useRef({ onSaved, onSent });
  latest.current = { onSaved, onSent };
  React.useEffect(() => {
    if (!touched.current) { touched.current = true; return undefined; }
    const later = window.setTimeout(() => { try { localStorage.setItem(draftAt(uid), JSON.stringify(draft)); latest.current.onSaved(true); } catch { /* no room: not kept */ } }, 400);
    return () => window.clearTimeout(later);
  }, [draft, uid]);
  /* what the Community's own check says of its folder; made again once it was mended */
  const [check, setCheck] = React.useState<PublishCheck | 'failed' | null>(null), [round, setRound] = React.useState(0);
  React.useEffect(() => { let live = true; setCheck(null); void sourcesApi.publishCheck(uid).then((read) => { if (live) setCheck(read); }, () => { if (live) setCheck('failed'); }); return () => { live = false; }; }, [uid, round]);
  const [text, setText] = React.useState<Awaited<ReturnType<typeof sourcesApi.skillText>> | null>(null);
  React.useEffect(() => { if (!more || text) return undefined; let live = true; void sourcesApi.skillText(uid, null).then((read) => { if (live) setText(read); }, () => {}); return () => { live = false; }; }, [more, text, uid]);
  const [cover, setCover] = React.useState<string | null>(skill.cover ?? null), [covering, setCovering] = React.useState(false), [wrong, setWrong] = React.useState('');
  const input = React.useRef<HTMLInputElement>(null);
  const changeCover = async (file: File | null) => {
    if (file && (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) { setWrong(t('gallery.coverInvalid')); return; }
    setCovering(true); setWrong('');
    try { setCover(await sourcesApi.setSkillCover(uid, file && await dataUrlOf(file), null)); } catch (error) { setWrong(error instanceof Error ? error.message : String(error)); } finally { setCovering(false); }
  };

  const found = check && check !== 'failed' ? check : null, high = found?.findings.filter(({ severity }) => severity === 'high') ?? [];
  const work = made.of(thing), again = work?.state === 'listed', version = found?.version ?? skill.version ?? null;
  const listed = again && me ? catalog.find((one) => one?.uid.toLowerCase() === `${me}/${skill.name}`.toLowerCase() && one.source === 'official') : undefined;
  const about = draft.about.trim(), connector = thing.kind === 'connector';
  const checks: { ok: boolean; words: string; act?: () => void }[] = [
    { ok: Boolean(signedIn && me), words: t(signedIn && !me ? 'articleEditor.checkName' : 'homeTools.check_you'), ...(you.who && !signedIn ? { act: () => askSignIn('publish', { then: you.read }) } : {}) },
    { ok: Boolean(draft.title.trim()), words: t('homeTools.check_name') },
    { ok: about.length >= 10 && about.length <= 300, words: t('homeTools.check_about') },
    { ok: Boolean(found && !found.missing.length), words: t(isPlugin(skill) ? 'homeTools.check_filesConnector' : 'homeTools.check_files') },
    { ok: Boolean(found && !high.length), words: t('homeTools.check_safe') },
    ...(again ? [{ ok: Boolean(draft.notes.trim()), words: t('homeTools.check_notes') }] : []),
    ...(listed?.version ? [{ ok: Boolean(version && compareVersions(version, listed.version) > 0), words: fillIn(t('codePublish.checkNewer'), { version: listed.version }) }] : []),
  ];
  const left = checks.filter(({ ok }) => !ok).length, sending = sharing.busy;
  const send = () => {
    if (left || !agreed || !found || sending) return;
    sharing.start(shareApi.shareSkill(uid, { language, agreed: true, kind: found.kind, title: draft.title.trim(), about, from: { kind: 'upload' }, ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}) }), () => { try { localStorage.removeItem(draftAt(uid)); } catch { /* none kept */ } });
  };
  const { done } = sharing, { reload } = made;
  React.useEffect(() => { if (done) { reload(); latest.current.onSent(draft.title.trim(), again); } }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  const hosts = found?.network ?? [];
  const does: { key: string; icon: React.ReactNode; words: string; more?: string }[] = found ? [
    ...(found.kind === 'workbench' && !connector ? [{ key: 'workbench', icon: <Blocks aria-hidden />, words: fillIn(t('codePublish.addsWorkbench'), { name: draft.title.trim() }) }] : []),
    ...(found.scripts ? [{ key: 'scripts', icon: <SquareTerminal aria-hidden />, words: fillIn(t(found.scripts === 1 ? 'gallery.scriptsOne' : 'gallery.scriptsMany'), { n: String(found.scripts) }), more: t('codePublish.scriptsNote') }] : []),
    ...(found.program ? [{ key: 'program', icon: <SquareTerminal aria-hidden />, words: t('gallery.addsProgram') }] : []),
    ...(found.element ? [{ key: 'element', icon: <AppWindow aria-hidden />, words: t('gallery.addsElement') }] : []),
    ...(hosts.length ? [{ key: 'network', icon: <Globe aria-hidden />, words: fillIn(t('work.networkSome'), { n: String(hosts.length) }), more: hosts.join(', ') }] : []),
    ...(!found.scripts && !found.program && !found.element && !hosts.length ? [{ key: 'plain', icon: <ShieldCheck aria-hidden />, words: t('assetDrawer.factScriptsNone') }] : []),
  ] : [];
  const recheck = <button type="button" className={bits.words} onClick={() => setRound((now) => now + 1)}>{t('codePublish.checkAgain')}</button>;
  const name = maker?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  return (
    <div className={css.form} data-publish-form={thing.id}>
      <div {...lockedWhile(sending)}>
        {check === 'failed' ? <div role="alert" className={css.problem}><AlertTriangle aria-hidden /><div><p>{t('codePublish.checkFailed')}</p>{recheck}</div></div> : null}
        {found?.missing.length ? <div className={css.problem} data-code-missing={found.missing.join(' ')}><AlertTriangle aria-hidden /><div><p>{t('assetDrawer.codeShareMissing')}</p><ul>{found.missing.map((one) => <li key={one}>{t(`assetDrawer.codeShareMissing_${one}`)}</li>)}</ul>{recheck}</div></div> : null}
        {high.length ? <div className={css.problem} data-code-high={high.length}><AlertTriangle aria-hidden /><div><p>{fillIn(t('assetDrawer.codeShareHigh'), { n: String(high.length) })}</p><ul>{high.slice(0, 6).map((one, at) => <li key={at} title={one.quote}>{one.file}{one.line ? `:${one.line}` : ''}  {one.rule}</li>)}</ul>{recheck}</div></div> : null}
        <section className={css.block}>
          <h4>{t('homeTools.basics')}</h4>
          <label className={css.field}><span>{t('homeTools.itsName')}<em>{t('homeTools.required')}</em></span><input data-large="" value={draft.title} maxLength={80} onChange={({ target }) => change({ title: target.value })} data-publish-title="" /><small>{draft.title.trim().length} / 80</small></label>
          <label className={css.field}><span>{t('homeTools.itsAbout')}<em>{t('homeTools.required')}</em></span><textarea rows={3} value={draft.about} maxLength={300} placeholder={t('homeTools.aboutPlaceholder')} onChange={({ target }) => change({ about: target.value })} data-publish-about="" /><small data-short={about.length < 10 || undefined}>{about.length} / 300</small></label>
          {again ? <label className={css.field}><span>{t('homeTools.whatIsNew')}<em>{t('homeTools.required')}</em></span><textarea rows={2} value={draft.notes} maxLength={500} placeholder={t('homeTools.whatIsNewNote')} onChange={({ target }) => change({ notes: target.value })} data-publish-notes="" /></label> : null}
        </section>
        <section className={css.block}>
          <h4>{t('codePublish.cover')}<small>{t('homeTools.coverNote')}</small></h4>
          <div className={css.covers}>
            {cover ? <span><img src={cover} alt="" draggable={false} /><button type="button" className={bits.icon} aria-label={t('gallery.removeCover')} title={t('gallery.removeCover')} disabled={covering} onClick={() => void changeCover(null)}><Trash2 strokeWidth={1.7} aria-hidden /></button></span> : null}
            <button type="button" disabled={covering} aria-label={t(cover ? 'gallery.changeCover' : 'gallery.chooseCover')} onClick={() => input.current?.click()}>{covering ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus strokeWidth={1.7} aria-hidden />}<span>{t(cover ? 'gallery.changeCover' : 'gallery.chooseCover')}</span></button>
          </div>
          {wrong ? <p role="alert" className={bits.wrong}>{wrong}</p> : null}
          <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label={t('gallery.chooseCover')} onChange={({ target }) => { const file = target.files?.[0]; target.value = ''; if (file) void changeCover(file); }} />
        </section>
        <section className={css.block}>
          <button type="button" className={css.more} aria-expanded={more} onClick={() => setMore(!more)}><b>{t('homeTools.more')}</b><small>{t('homeTools.moreOfIt')}</small><ChevronDown strokeWidth={1.7} aria-hidden /></button>
          {more ? <div className={css.rest}>
            <dl><dt>{t('homeTools.fact_version')}</dt><dd>{version ?? '…'}</dd></dl>
            {does.length ? <ul>{does.map((one) => <li key={one.key}>{one.icon}<span>{one.words}{one.more ? <small>{one.more}</small> : null}</span></li>)}</ul> : null}
            <React.Suspense fallback={null}><Text read={text} /></React.Suspense>
          </div> : null}
        </section>
      </div>
      <aside>
        <div className={css.shown}>
          <span>{cover ? <img src={cover} alt="" draggable={false} /> : <PublishIcon thing={thing} size={64} />}</span>
          <div><b>{draft.title.trim() || t('homeTools.noName')}</b><p>{draft.about}</p>
            <small>{me ? <MakerPicture name={me} size={20} avatar={maker?.avatar ?? null} fallback={<MakerMark name={me} size={20} />} /> : null}{name}{version ? <em>v{version}</em> : null}</small></div>
        </div>
        <PublishSteps sharing={sharing} onAgain={send} />
        {sending ? null : <div className={css.ready}>
          <h4>{t('homeTools.before')}<small data-ok={!left || undefined}>{left ? fillIn(t('homeTools.stillLeft'), { n: String(left) }) : t('homeTools.canGo')}</small></h4>
          <ul>{checks.map(({ ok, words, act }) => <li key={words} data-ok={ok || undefined}>{ok ? <CircleCheck strokeWidth={1.7} aria-hidden /> : check === null && !act ? <Loader2 className="animate-spin" aria-hidden /> : <Circle strokeWidth={1.7} aria-hidden />}{act ? <button type="button" onClick={act}>{t('articleEditor.checkSignIn')}</button> : words}</li>)}</ul>
          <label><input type="checkbox" checked={agreed} onChange={({ target }) => setAgreed(target.checked)} data-publish-agree="" /><i aria-hidden><Check strokeWidth={3} /></i><span>{t('homeTools.agree')}</span></label>
          {sharing.error && !sharing.failed ? <p role="alert" className={bits.wrong}>{sharing.error}</p> : null}
          <button type="button" className={bits.main} data-round="" data-publish-go="" disabled={Boolean(left) || !agreed} onClick={send}><Upload aria-hidden />{again && version ? fillIn(t('homeTools.publishVersion'), { version }) : t('homeTools.publish')}</button>
          <p>{t(again ? 'homeTools.reviewAgain' : 'homeTools.reviewFirst')}</p>
        </div>}
      </aside>
    </div>
  );
}

export function PublishDone({ thing, name, again, onMore, onMine }: { thing: Thing; name: string; again: boolean; onMore: () => void; onMine: () => void }) {
  const t = useT(), cover = skillOf(thing)?.cover;
  return (
    <div className={css.done} data-publish-done="">
      {cover ? <img src={cover} alt="" draggable={false} /> : <PublishIcon thing={thing} size={84} />}
      <h3>{fillIn(t('homeTools.sent'), { name })}</h3><p>{t(again ? 'homeTools.sentAgain' : 'homeTools.sentFirst')}</p>
      <div><button type="button" className={bits.second} data-round="" onClick={onMore}>{t('homeTools.lookOn')}</button><button type="button" className={bits.main} data-round="" onClick={onMine}>{t('homeTools.toMine')}</button></div>
    </div>
  );
}
