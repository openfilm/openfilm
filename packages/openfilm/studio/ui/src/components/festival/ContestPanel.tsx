import { closePlugins } from '@/lib/plugins-window';
import { sideHistory } from '@/lib/side-history';
import { TOOL_PUBLISH, type PublishToolKind } from '@/lib/library-kinds';
import type { Material } from '@/i18n/materials';
import { publishMaterial } from '../library-page/material-cells';
import { publishSubject } from '../library-page/new-role';
import { makerExamples, makerLabel, makerTitle } from './i18n/makers';
import { MediaPicker, useUploads } from './ContestMedia';
import { participationLabels } from './i18n/participation';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Copy, Download, RotateCw } from 'lucide-react';
import { askEntry, askPublishKind } from '@/lib/community-share';
import { MenuSelect } from '../MenuSelect';
import { tierNames } from './i18n/awards';
import { festivalLabels } from './i18n/labels';
import { type Contest, type Entry, type Work, type Payload, type Perks, useRecord } from './festival-client';
import { demoMode, useFestival } from './campaign';
import { watchKeepsakeScope } from '@/lib/keepsakes';
import { clearDrafts, contributionWorks, entryDraft, pickWork } from './contest-entry';
import { Notice, Participation } from './Participation';
import s from './Participation.module.css';

watchKeepsakeScope(clearDrafts);

function Invitation({en, url}: {en:boolean; url:string}) {
  const t = festivalLabels(en);
  const message = useRef<HTMLDivElement>(null);
  const link = useRef<HTMLSpanElement>(null);
  const [status, setStatus] = useState<'ready' | 'message' | 'link' | 'manual'>('ready');
  const copy = async (part: 'message' | 'link') => {
    try {
      await navigator.clipboard.writeText(part === 'message' ? t.inviteDraft + '\n' + url : url);
      setStatus(part);
    } catch {
      const text = part === 'message' ? message.current : link.current;
      if (text) window.getSelection()?.selectAllChildren(text);
      setStatus('manual');
    }
  };
  return <div className={s.info}>
    <h3>{t.invitation}</h3>
    <div className={s.inviteText} ref={message}>{t.inviteDraft + '\n'}<span ref={link}>{url}</span></div>
    <div className={s.actions}>
      <button type="button" className={s.primary} onClick={() => void copy('message')}>
        {status === 'message' ? <Check size={14}/> : <Copy size={14}/>}{t.copyInvite}
      </button>
      <button type="button" onClick={() => void copy('link')}>
        {status === 'link' ? <Check size={14}/> : <Copy size={14}/>}{t.copyLinkOnly}
      </button>
    </div>
    <p role="status">{status === 'manual' ? t.copyManually : status === 'message' ? t.inviteCopied
      : status === 'link' ? t.linkCopied : t.draftHelp}</p>
  </div>;
}

function Referral({en, open, updating, refreshContest}: {
  en:boolean; open:boolean; updating:boolean; refreshContest:()=>void;
}) {
  const words = participationLabels(en);
  const {data, busy, error, run} = useRecord<Perks>('perks', en);
  return <>
    <Notice en={en} error={error} busy={busy} refresh={run}/>
    {data && <>
      {!open ? <p>{words.invitationsClosed}</p> : data.inviteUrl
        ? <Invitation key={data.inviteUrl} en={en} url={data.inviteUrl}/> : <p>{words.signIn}</p>}
      {data.previewRequiresSignIn && <p role="status">{words.refreshSession}</p>}
      <div className={s.publishHead}>
        <h3>{words.referrals}</h3>
        {!error && <button type="button" disabled={busy || updating} onClick={() => {
          void run();
          refreshContest();
        }}><RotateCw size={14}/>{words.refresh}</button>}
      </div>
      <div className={s.stats}>
        <div><b>{data.registrations}</b><small>{words.signups}</small></div>
        <div><b>{data.creations}</b><small>{words.creations}</small></div>
        <div><b>{data.subscriptions}</b><small>{words.subscriptions}</small></div>
        <div><b>{(data.signupCredits + data.subscriptionCredits).toLocaleString()}</b><small>{words.credits}</small></div>
      </div>
      <small>{words.ranking}</small>
    </>}
  </>;
}

// Only publishing opens another page. The selected entry still comes from the server's
// listed resources, and its kind is assigned by the catalog.
function PublishResource({ en, empty, leave, refresh }: {
  en: boolean; empty: boolean; leave: () => void; refresh: () => void;
}) {
  const words = participationLabels(en);
  const [expanded, expand] = useState(empty);
  const panel = useId();
  const materials: Record<Material, string> = words.materials;
  const openLibrary = (place: Material | PublishToolKind | 'role', at = '') => {
    leave();
    closePlugins();
    sideHistory.open({page:'library', place, at});
  };
  const openMaterial = (value: string) => {
    // The media publisher creates an individual item for one file, a pack for several.
    if (value === 'media') {
      leave();
      askPublishKind('pack','media');
    } else if (Object.hasOwn(materials, value)) {
      const kind = value as Material;
      openLibrary(kind);
      publishMaterial(kind);
    }
  };
  return <div className={s.publish}>
    <div className={s.publishHead}>
      <button type="button" aria-controls={panel} aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {words.publishResource}<ChevronDown size={14} aria-hidden />
      </button>
      <button type="button" onClick={refresh}><RotateCw size={13} aria-hidden />{words.refreshResources}</button>
    </div>
    <div id={panel} className={s.destinations} hidden={!expanded}>
      <MenuSelect label={words.publishAsset} size="md" value={words.singleAsset} menuWidth="content"
        groups={[{ choices: [{ value:'media', label:words.mediaFiles, sub:words.oneFile }] },
          { choices:Object.entries(materials).map(([value,label]) => ({value,label})) }]} onPick={openMaterial}/>
      <button type="button" aria-label={words.publishPack} onClick={() => { leave(); askPublishKind('pack'); }}>
        {makerLabel('pack', en)}<ArrowUpRight size={14} aria-hidden />
      </button>
      <button type="button" aria-label={words.publishSubject} onClick={() => { openLibrary('role'); publishSubject(''); }}>
        {makerLabel('subject', en)}<ArrowUpRight size={14} aria-hidden />
      </button>
      {(['skill','plugin','connector'] as const).map(place =>
        <button type="button" key={place}
          aria-label={place === 'skill' ? words.publishSkill : place === 'plugin' ? words.publishPlugin : words.publishConnector}
          onClick={() => openLibrary(place, TOOL_PUBLISH)}>
          {makerLabel(place === 'plugin' ? 'workbench' : place, en)}<ArrowUpRight size={14} aria-hidden />
        </button>)}
    </div>
  </div>;
}

type FormProps = {
  owner:string; id:string; en:boolean; entry:Entry | null; works:Work[]; late:boolean; busy:boolean;
  send:(fields:Payload)=>Promise<boolean>; cancel:()=>void; refresh:()=>void; leave:()=>void;
};
function EntryForm({owner,id,en,entry,works,late,busy,send,cancel,refresh,leave}:FormProps) {
  const words = participationLabels(en);
  const resource = id === 'contribute', social = id === 'promo', joint = id === 'joint';
  const locked = resource && entry !== null;
  const allowFile = !resource && !social;
  const memory = entryDraft(owner, id, entry);
  const [draft, setDraft] = useState(memory.read);
  function update(fields: Partial<typeof draft>) {
    const next = {...draft, ...fields};
    memory.save(next);
    setDraft(next);
  }
  const choice = works.some(item => item.id === draft.choice) ? draft.choice : '';
  const workLabel = resource ? words.assetOrTool : words.publicProject;
  const media = useUploads(owner,id,en);
  const missingWork = (draft.private ? !media.files.work && !entry?.work.startsWith('private:') : !choice) ||
    (id === 'whale' && !media.files.proof && !entry?.proof?.startsWith('private:'));
  const uploading = media.progress !== null;
  const instructions = resource ? words.instructions
    : joint ? words.shotDescription : words.aboutWork;
  return <form className={s.stack} onSubmit={async e => {
    e.preventDefault();
    if (busy || uploading || missingWork) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    if (draft.private) fields.work = entry?.work ?? '';
    if (id === 'whale') fields.proof = entry?.proof ?? '';
    if (await media.submit({...fields, rights: fields.rights === 'on', showcase: fields.showcase === 'on'},draft.private,send)) memory.discard();
  }}>
    <fieldset className={s.stack} disabled={uploading || busy} style={{border:0,margin:0,padding:0}}>
    {allowFile && <div className={s.tabs}>
      <button type="button" aria-pressed={draft.private} onClick={() => update({private:true})}>{words.privateLink}</button>
      <button type="button" aria-pressed={!draft.private} onClick={() => update({private:false})}>{words.communityFilm}</button>
    </div>}
    {draft.private ? <>
      <MediaPicker label={words.filmLink} {...media.picker('work',entry?.work)}/>
      <small>{words.reviewerNotice}</small>
    </> : <>
      <label>{workLabel}
        <MenuSelect label={workLabel} size="md" className={s.picker} disabled={locked} value={choice}
          onPick={value => update(pickWork(draft, value, works))} groups={[{ choices: [
            {value:'', label:resource ? (works.length ? words.chooseResource : words.noResources) : (works.length ? words.chooseWork : words.noWorks)},
            ...works.map(work => ({value:work.id, label:resource ? makerTitle(work,en) : work.title})),
          ] }]}/>
      </label>
      <input type="hidden" name="work" value={locked ? entry.work : choice}/>
      {locked ? <small>{choice ? words.sameWork : words.missingWork}</small> : !demoMode && <small>{late ? words.lateEntry : resource ? words.listResources : words.newSubmission}</small>}
      {resource && !locked && !demoMode && !late
        ? <PublishResource en={en} empty={!works.length} leave={leave} refresh={refresh}/>
        : <div className={s.actions}>
            {!demoMode && !resource && !late && <button type="button" onClick={() => askEntry(social ? 'OpenFilm宣传官2' : 'OpenFilm2027')}>{words.publishForEntry}<ArrowUpRight size={13}/></button>}
            <button type="button" disabled={busy} onClick={refresh}><RotateCw size={13}/>{resource ? words.refreshResources : words.freshWork}</button>
          </div>}
    </>}
    {joint && <small>{words.jointFormat}</small>}
    {id === 'whale' && <>
      <small>{words.format}</small>
      <MediaPicker label={words.processUrl} {...media.picker('proof',entry?.proof)}/>
    </>}
    {social && <label>{words.postUrl}<input type="url" pattern="https://.+" required placeholder="https://" name="link" maxLength={500}
      value={draft.link} onChange={e => update({link:e.target.value})}/></label>}
    <label>{resource ? words.makerName : words.title}<input type="text" name="title" value={draft.title} onChange={e => update({title:e.target.value})} required maxLength={160}/></label>
    <label>{words.publicCredit}<input name="author" required maxLength={80} value={draft.author} onChange={e => update({author:e.target.value})}/></label>
    <label>{instructions}<textarea rows={3} required maxLength={2000} name="description" value={draft.description}
      onChange={e => update({description:e.target.value})}/></label>
    <label><input type="checkbox" name="rights" required/>{resource ? words.makerRights : words.rights}</label>
    {allowFile && <label><input type="checkbox" name="showcase" required={joint} defaultChecked={entry?.showcase ?? false}/>
      {joint ? words.editingConsent : words.screeningConsent}</label>}
    </fieldset>
    {media.error && <small role="alert" className={s.error}>{media.error}</small>}
    {media.again && !uploading && <div className={s.actions}>
      <button type="submit" disabled={busy}><RotateCw size={13} aria-hidden/>{en ? 'Continue upload' : '继续上传'}</button>
    </div>}
    {uploading && <small role="status">{media.retrying ? (en ? 'Unstable connection, retrying' : '网络不稳定，正在重试')
      : (en ? 'Uploading privately' : '私密上传中')} · {media.progress}%</small>}
    <div className={s.actions}>
      <button type="button" disabled={busy} onClick={() => { memory.discard(); media.discard(); cancel(); }}>{words.cancel}</button>
      <button type="submit" className={s.primary} disabled={busy || uploading || missingWork}>{entry ? words.replaceAndSubmit : words.submit}</button>
    </div>
  </form>;
}

function Poster({entry, en}: {entry: Entry; en: boolean}) {
  const words = participationLabels(en);
  const [job, set] = useState<'ready'|'saving'|'error'>('ready');
  async function save() {
    set('saving');
    try {
      const {jointPoster} = await import('./joint-poster');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await jointPoster(entry, en));
      a.download = 'OpenFilm-2027-' + entry.timecode?.replaceAll(':', '') + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
      set('ready');
    } catch { set('error'); }
  }
  return <div className={s.actions}>
    {job === 'error' && <small role="alert">{words.posterFailed}</small>}
    <button disabled={job === 'saving'} onClick={save}><Download size={14}/>{words.savePoster}</button>
  </div>;
}

function Prize({entry,en,select,disabled}: {entry:Entry;en:boolean;select:(card:string)=>void;disabled:boolean}) {
  const words = participationLabels(en);
  const [card, choose] = useState('');
  const {gift} = entry;
  if (!gift) return null;
  if (entry.card) return <p>{entry.delivered ? words.cardDelivered : words.cardPending}</p>;
  return <>
    <div className={s.actions}>
      <button onClick={() => choose('apple')} aria-pressed={card === 'apple'}>{card === 'apple' && <Check size={14}/>}Apple {words.giftCard} ${gift.apple}</button>
      {!en && <button onClick={() => choose('jd')} aria-pressed={card === 'jd'}>{card === 'jd' && <Check size={14}/>}{words.jdCard} ¥{gift.jd}</button>}
    </div>
    {card && <div className={s.actions}>
      <small>{words.selectionFinal}</small>
      <button className={s.primary} disabled={disabled} onClick={() => select(card)}>{words.confirmSelection}</button>
    </div>}
  </>;
}

export function ContestPanel({id, en, title, open, close}: {id:string; en:boolean; title:string; open:boolean; close:()=>void}) {
  const words = participationLabels(en);
  const {data,busy,error,run,owner} = useRecord<Contest>('contests/' + id, en);
  const {phase} = useFestival();
  const previousPhase = useRef(phase);
  // If midnight passes while a form is open, wait for outstanding writes before re-reading.
  useEffect(() => {
    if (busy || previousPhase.current === phase) return;
    previousPhase.current = phase;
    void run();
  }, [phase, busy, run]);
  const [editing, set] = useState<Entry | 'new' | null>(null);
  const [remove, confirm] = useState('');
  const [sent, receipt] = useState(false);
  const share = id === 'share', invite = id === 'invite';
  // Closed, unless a work of mine sent in on time was listed since. Only those can be entered or changed then.
  const late = !!data?.late;
  const allowed = (open || late) && data?.open;
  const editable = allowed && !share && !invite;
  const state = { pending:words.inReview, returned:words.changesRequested, approved:words.entryApproved, awarded:words.awarded };
  const autoForm = editable && !data?.entries.length && !sent;
  const form = editable && (editing || autoForm);
  const current = editing && editing !== 'new' ? editing : null;
  const works: Work[] = !demoMode ? data?.works ?? [] : id === 'contribute'
    ? makerExamples.map(item => ({
        id: (item.kind === 'asset' ? 'asset:media/' : item.kind === 'subject' ? 'pack:preview/' : 'skill:preview/') + item.kind,
        kind: item.kind, state: 'listed', title: item[en ? 'en' : 'zh'],
      }))
    : [{id:'example:preview/night', kind:'example', state:'listed', title:words.sampleEntry}];
  const choices = id === 'contribute' ? contributionWorks(works, data?.entries ?? [], current) : works;
  return <Participation en={en} title={title} close={close}>
    {invite && <Referral key={phase} en={en} open={open && data?.open !== false} updating={busy} refreshContest={run}/>}
    {share && <>
      <div className={s.info}>
        <h3>{words.rewardedFilms} {Math.min(3, data?.entries.length ?? 0)} / 3</h3>
        <p>{words.rewardRules}</p>
      </div>
      <div className={s.actions}>
        {allowed && !demoMode && <button className={s.primary} onClick={() => askEntry('OpenFilm2027')}>{words.chooseProject}<ArrowUpRight size={14}/></button>}
      </div>
    </>}
    {data && !form && <>
      {sent && allowed && <p role="status">{late ? words.lateReceived : words.received}</p>}
      {!data.entries.length && !invite && <p>{words.noEntries}</p>}
      {data.entries.map(entry => <article key={entry.id} className={s.info}>
        <h3>{id === 'contribute' ? makerTitle(entry,en) : entry.title}</h3>
        <p>{state[entry.state]}{entry.credits > 0 && ' · +' + entry.credits.toLocaleString() + words.creditsUnit}</p>
        {entry.tier !== null && entry.state === 'awarded' && !share && id !== 'joint' && <strong>{tierNames[en?'en':'zh'][entry.tier + (id === 'promo' ? 1 : 0)]}</strong>}
        {id === 'contribute' && entry.state === 'awarded' && entry.serial != null &&
          <p>{festivalLabels(en).makerBadge} · Nº {String(entry.serial).padStart(2, '0')}</p>}
        {entry.note && <p>{entry.note}</p>}
        {entry.timecode && <p>{words.screenTime} · {entry.timecode}</p>}
        {id === 'joint' && entry.state === 'awarded' && entry.timecode && <Poster entry={entry} en={en}/>}
        <Prize entry={entry} en={en} disabled={busy} select={card => run({card}, '/' + entry.id + '/claim')}/>
        {editable && entry.state !== 'awarded' && (!late || works.some(work => work.id === entry.work)) && <div className={s.actions}>
          {remove === entry.id ? <>
            <button onClick={() => confirm('')}>{words.cancel}</button>
            <button disabled={busy} onClick={async () => {
              if (await run(undefined, '/' + entry.id, 'DELETE')) {
                if (owner) entryDraft(owner, id, entry).discard();
                confirm(''); receipt(false);
              }
            }}>{words.confirmWithdrawal}</button>
          </> : <>
            <button onClick={() => confirm(entry.id)}>{words.withdraw}</button>
            <button onClick={() => set(entry)}>{words.editEntry}</button>
          </>}
        </div>}
      </article>)}
      {!invite && <div className={s.actions}>
        <button disabled={busy} onClick={() => run()}><RotateCw size={14}/>{words.refresh}</button>
        {editable && id === 'contribute' && <button onClick={() => set('new')}>{words.addAnother}</button>}
      </div>}
    </>}
    {data && form && owner && <EntryForm key={owner + ':' + id + ':' + (current?.id ?? 'new')} owner={owner} id={id} en={en} entry={current}
      works={choices} late={late} busy={busy} leave={close} refresh={() => run()} cancel={autoForm ? close : () => set(null)}
      send={async fields => {
        if (!await run(fields)) return false;
        set(null);
        receipt(true);
        return true;
      }}/>}
    <Notice en={en} error={error} busy={busy} refresh={run}/>
  </Participation>;
}
