import { participationLabels } from './i18n/participation';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Copy, Download, RotateCw } from 'lucide-react';
import { askEntry, askPublishKind } from '@/lib/community-share';
import { tierNames } from './i18n/awards';
import { festivalLabels } from './i18n/labels';
import { type Contest, type Entry, type Work, type Payload, type Perks, useRecord } from './festival-client';
import { demoMode, useFestival } from './campaign';
import { onAccountChange } from '@/lib/community-profiles';
import { clearDrafts, contributionWorks, entryDraft, pickWork } from './contest-entry';
import { Notice, Participation } from './Participation';
import s from './Participation.module.css';

onAccountChange(clearDrafts);

function Referral({en, open}: {en:boolean; open:boolean}) {
  const words = participationLabels(en);
  const {data, busy, error, run} = useRecord<Perks>('perks', en);
  const [copied, set] = useState('');
  const t = festivalLabels(en);
  return <>
    <Notice en={en} error={error} busy={busy} refresh={run}/>
    {data && <>
      {data.previewRequiresSignIn && <p role="status">{words.refreshSession}</p>}
      <div className={s.stats}>
        <div><b>{data.registrations}</b><small>{words.signups}</small></div>
        <div><b>{data.creations}</b><small>{words.creations}</small></div>
        <div><b>{data.subscriptions}</b><small>{words.subscriptions}</small></div>
        <div><b>{(data.signupCredits + data.subscriptionCredits).toLocaleString()}</b><small>{words.credits}</small></div>
      </div>
      {!open ? <p>{words.invitationsClosed}</p> : data.inviteUrl ? <div className={s.info}>
        <p>{t.inviteDraft}</p><div>{data.inviteUrl}</div>
        <div className={s.actions}><button className={s.primary} onClick={async () => {
          try { await navigator.clipboard.writeText(t.inviteDraft + '\n' + data.inviteUrl); set('ok'); } catch { set('manual'); }
        }}>{copied === 'ok' ? <Check size={14}/> : <Copy size={14}/>}{copied === 'ok' ? t.copied : copied ? t.copyManually : t.copyInvite}</button></div>
      </div> : <p>{words.signIn}</p>}
      <small>{words.ranking}</small>
    </>}
  </>;
}

type FormProps = {
  owner:string; id:string; en:boolean; entry:Entry | null; works:Work[]; busy:boolean;
  send:(fields:Payload)=>Promise<boolean>; cancel:()=>void; refresh:()=>void;
};
function EntryForm({owner,id,en,entry,works,busy,send,cancel,refresh}:FormProps) {
  const words = participationLabels(en);
  const resource = id === 'contribute', social = id === 'promo', joint = id === 'joint';
  const locked = resource && entry !== null;
  const allowLink = !resource && !social;
  const memory = entryDraft(owner, id, entry);
  const [draft, setDraft] = useState(memory.read);
  function update(fields: Partial<typeof draft>) {
    const next = {...draft, ...fields};
    memory.save(next);
    setDraft(next);
  }
  const choice = works.some(item => item.id === draft.choice) ? draft.choice : '';
  const instructions = resource ? words.instructions
    : joint ? words.shotDescription : words.aboutWork;
  return <form className={s.stack} onSubmit={async e => {
    e.preventDefault();
    if (busy || (locked && !choice)) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    if (await send({...fields, rights: fields.rights === 'on', showcase: fields.showcase === 'on'})) memory.discard();
  }}>
    {allowLink && <div className={s.tabs}>
      <button type="button" aria-pressed={draft.private} onClick={() => update({private:true})}>{words.privateLink}</button>
      <button type="button" aria-pressed={!draft.private} onClick={() => update({private:false})}>{words.communityFilm}</button>
    </div>}
    {draft.private ? <>
      <label>{words.filmLink}<input type="url" pattern="https://.+" placeholder="https://" name="work" value={draft.url}
        onChange={e => update({url:e.target.value})} maxLength={500} required/></label>
      <small>{words.reviewerNotice}</small>
    </> : <>
      <label>{resource ? words.assetOrTool : words.publicProject}
        <select name="work" disabled={locked} value={choice}
          onChange={e => update(pickWork(draft, e.target.value, works))} required>
          <option value="">{works.length ? words.chooseWork : words.noWorks}</option>
          {works.map(work => <option key={work.id} value={work.id}>{work.title}</option>)}
        </select>
      </label>
      {locked ? <>
        <input type="hidden" name="work" value={entry.work}/>
        <small>{choice ? words.sameWork : words.missingWork}</small>
      </> : !demoMode && <small>{words.newSubmission}</small>}
      <div className={s.actions}>
        {!demoMode && !locked && (resource ? <>
          <button type="button" onClick={() => askPublishKind('pack')}>{words.publishAsset}<ArrowUpRight size={13}/></button>
          <button type="button" onClick={() => askPublishKind('code','skill')}>{words.publishSkill}<ArrowUpRight size={13}/></button>
          <button type="button" onClick={() => askPublishKind('code','plugin')}>{words.publishPlugin}<ArrowUpRight size={13}/></button>
        </> : <button type="button" onClick={() => askEntry(social ? 'OpenFilm宣传官2' : 'OpenFilm2027')}>{words.publishForEntry}<ArrowUpRight size={13}/></button>)}
        <button type="button" disabled={busy} onClick={refresh}><RotateCw size={13}/>{words.freshWork}</button>
      </div>
    </>}
    {id === 'whale' && <>
      <small>{words.format}</small>
      <label>{words.processUrl}<input type="url" pattern="https://.+" placeholder="https://" required name="proof" maxLength={500}
        value={draft.proof} onChange={e => update({proof:e.target.value})}/></label>
    </>}
    {social && <label>{words.postUrl}<input type="url" pattern="https://.+" required placeholder="https://" name="link" maxLength={500}
      value={draft.link} onChange={e => update({link:e.target.value})}/></label>}
    <label>{words.title}<input type="text" name="title" value={draft.title} onChange={e => update({title:e.target.value})} required maxLength={160}/></label>
    <label>{words.publicCredit}<input name="author" required maxLength={80} value={draft.author} onChange={e => update({author:e.target.value})}/></label>
    <label>{instructions}<textarea rows={3} required maxLength={2000} name="description" value={draft.description}
      onChange={e => update({description:e.target.value})}/></label>
    <label><input type="checkbox" name="rights" required/>{words.rights}</label>
    {allowLink && <label><input type="checkbox" name="showcase" required={joint} defaultChecked={entry?.showcase ?? false}/>
      {joint ? words.editingConsent : words.screeningConsent}</label>}
    <div className={s.actions}>
      <button type="button" disabled={busy} onClick={() => { memory.discard(); cancel(); }}>{words.cancel}</button>
      <button type="submit" className={s.primary} disabled={busy || (locked && !choice)}>{entry ? words.replaceAndSubmit : words.submit}</button>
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
  const allowed = open && data?.open;
  const editable = allowed && !share && !invite;
  const state = { pending:words.inReview, returned:words.changesRequested, approved:words.entryApproved, awarded:words.awarded };
  const autoForm = editable && !data?.entries.length && !sent;
  const form = editable && (editing || autoForm);
  const current = editing && editing !== 'new' ? editing : null;
  const sample:Work = {id:id === 'contribute'?'pack:preview/night':'example:preview/night',kind:'example',state:'listed',title:words.sampleEntry};
  const works = demoMode ? [sample] : data?.works ?? [];
  const choices = id === 'contribute' ? contributionWorks(works, data?.entries ?? [], current) : works;
  return <Participation en={en} title={title} close={close}>
    {invite && <Referral key={phase} en={en} open={open && data?.open !== false}/>}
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
      {sent && allowed && <p role="status">{words.received}</p>}
      {!data.entries.length && !invite && <p>{words.noEntries}</p>}
      {data.entries.map(entry => <article key={entry.id} className={s.info}>
        <h3>{entry.title}</h3>
        <p>{state[entry.state]}{entry.credits > 0 && ' · +' + entry.credits.toLocaleString() + words.creditsUnit}</p>
        {entry.tier !== null && entry.state === 'awarded' && !share && id !== 'joint' && <strong>{tierNames[en?'en':'zh'][entry.tier + (id === 'promo' ? 1 : 0)]}</strong>}
        {entry.note && <p>{entry.note}</p>}
        {entry.timecode && <p>{words.screenTime} · {entry.timecode}</p>}
        {id === 'joint' && entry.state === 'awarded' && entry.timecode && <Poster entry={entry} en={en}/>}
        <Prize entry={entry} en={en} disabled={busy} select={card => run({card}, '/' + entry.id + '/claim')}/>
        {editable && entry.state !== 'awarded' && <div className={s.actions}>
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
      <div className={s.actions}>
        <button disabled={busy} onClick={() => run()}><RotateCw size={14}/>{words.refresh}</button>
        {editable && id === 'contribute' && <button onClick={() => set('new')}>{words.addAnother}</button>}
      </div>
    </>}
    {data && form && owner && <EntryForm key={current?.id ?? 'new'} owner={owner} id={id} en={en} entry={current}
      works={choices} busy={busy} refresh={() => run()} cancel={autoForm ? close : () => set(null)}
      send={async fields => {
        if (!await run(fields)) return false;
        set(null);
        receipt(true);
        return true;
      }}/>}
    <Notice en={en} error={error} busy={busy} refresh={run}/>
  </Participation>;
}
