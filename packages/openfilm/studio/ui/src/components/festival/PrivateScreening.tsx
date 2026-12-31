import { participationLabels } from './i18n/participation';
import { useState } from 'react';
import { ArrowUpRight, Check, ChevronRight, Copy, Mail, Plus } from 'lucide-react';
import { festivalDraft, useRecord, withAccount, useOwner } from './festival-client';
import { Participation, Notice } from './Participation';
import styles from './Participation.module.css';
import art from './PrivateScreening.module.css';

type Ticket = { id: string; to: string; note: string; url: string; createdAt: string };
type Tickets = { items: Ticket[] };
const useScreeningDraft = festivalDraft({ to: '', note: '', video: '' });

function ScreeningRoom({ en, close }: { en: boolean; close: () => void }) {
  const words = participationLabels(en);
  const { data, busy, error, run, owner } = useRecord<Tickets>('screenings', en);
  const [compose, edit] = useState(true);
  const [draft, update, discard] = useScreeningDraft(owner);
  const { to, note, video } = draft;
  const [confirm, remove] = useState('');
  const [chosen, select] = useState('');
  const [copied, copiedId] = useState('');
  const [manual, showLink] = useState('');
  const items = data?.items ?? [];
  const create = async () => {
    const result = await run({ action: 'create', to: to.trim(), note: note.trim(), video: video.trim(), locale: en ? 'en' : 'zh-CN' });
    if (!result?.items.length) return;
    discard(); select(result.items[0].id); copiedId(''); showLink(''); edit(false);
  };
  const copy = async (item: Ticket) => {
    try { await navigator.clipboard.writeText(item.url); copiedId(item.id); showLink(''); }
    catch { showLink(item.id); }
  };
  const linkOk = /^https:\/\/[^\s/?#]+\/[^\s?#]*\.(mp4|webm)([?#]\S*)?$/i.test(video.trim());
  return <Participation en={en} title={words.screening} close={() => { discard(); close(); }}>
    <div className={styles.tabs}>
      <button type="button" aria-pressed={compose} onClick={() => { edit(true); remove(''); }}>{words.newScreening}</button>
      <button type="button" aria-pressed={!compose} onClick={() => edit(false)}>{words.links} · {items.length}</button>
    </div>
    {compose ? <form className={styles.stack} onSubmit={e => { e.preventDefault(); if (!busy && linkOk) void create(); }}>
      <label>{words.recipient}<input value={to} onChange={e => update({ ...draft, to: e.currentTarget.value })} required maxLength={36}
        placeholder={words.recipientPlaceholder} /></label>
      <label>{words.dedication}<textarea value={note} onChange={e => update({ ...draft, note: e.currentTarget.value })} required maxLength={200}
        rows={3} placeholder={words.dedicationPlaceholder} /></label>
      <label>{words.videoUrl}<input value={video} onChange={e => update({ ...draft, video: e.currentTarget.value })} type="url" maxLength={2048}
        autoComplete="off" spellCheck={false} required placeholder="https://…/film.mp4" />
        <small role={video && !linkOk ? 'alert' : undefined}>{words.videoHelp}</small></label>
      <p>{words.linkPrivacy}</p>
      <div className={styles.actions}><button className={styles.primary} disabled={busy || !to.trim() || !note.trim() || !linkOk || items.length >= 30}>
        {words.createLink}<ArrowUpRight size={15}/></button></div>
      {items.length >= 30 && <small>{words.linkLimit}</small>}
    </form> : <>
      {!items.length && !busy && !error && <div className={styles.info}><p>{words.noScreenings}</p>
        <div className={styles.actions}><button type="button" onClick={() => edit(true)}><Plus size={15}/>{words.createScreening}</button></div></div>}
      {items.map(item => <div key={item.id} className={styles.info}>
        <small>{item.id === chosen ? words.readyToShare : new Date(item.createdAt).toLocaleDateString(en ? 'en-US' : 'zh-CN')}</small>
        <h3>{words.forRecipient}{item.to}</h3><p>{item.note}</p>
        {confirm === item.id ? <>
          <p>{words.revokeQuestion}</p>
          <div className={styles.actions}>
            <button type="button" onClick={() => remove('')}>{words.cancel}</button>
            <button type="button" className={styles.primary} disabled={busy} onClick={async () => {
              if (await run({ action: 'revoke', id: item.id })) remove('');
            }}>{words.revokeLink}</button>
          </div></> : <>
          {manual === item.id && <input className={art.manual} readOnly value={item.url} onFocus={e => e.currentTarget.select()}
            aria-label={words.manualCopy} />}
          <div className={styles.actions}>
            <button type="button" disabled={busy} onClick={() => remove(item.id)}>{words.revoke}</button>
            {item.url && <button type="button" className={styles.primary} onClick={() => void copy(item)}>
              {copied === item.id ? <><Check size={15}/>{words.copied}</> : <><Copy size={15}/>{words.copyLink}</>}
            </button>}
          </div>
        </>}
      </div>)}
    </>}
    <Notice en={en} error={error} busy={busy} refresh={() => { void run(); }} />
  </Participation>;
}

export function PrivateScreening({ en }: { en: boolean }) {
  const words = participationLabels(en);
  const [visible, show] = useState(false);
  const owner = useOwner();
  return <>
    <button type="button" className={art.ticket} onClick={() => withAccount(() => show(true))}>
      <Mail size={23} strokeWidth={1.45}/>
      <span><b>{words.sendScreening}</b>
        <small>{words.guestAccess}</small></span>
      <ChevronRight size={17}/>
    </button>
    {visible && owner && <ScreeningRoom key={owner} en={en} close={() => show(false)}/>}
  </>;
}
