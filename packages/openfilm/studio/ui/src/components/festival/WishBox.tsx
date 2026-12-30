import { participationLabels } from './i18n/participation';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Film, Inbox, Mail, MailOpen, PenLine, RefreshCw, Send } from 'lucide-react';
import { openExample } from '@/lib/plugins-window';
import { askEntry } from '@/lib/community-share';
import { demoMode } from './campaign';
import { useRecord, withAccount, type Box, type Work } from './festival-client';
import { beginFilm, Notice, Participation } from './Participation';
import s from './Participation.module.css';
import w from './WishBox.module.css';

function Reply({ en, available, send, busy }: {
  en: boolean; available: Work[]; send: (film: string) => void; busy: boolean;
}) {
  const words = participationLabels(en);
  const [film, choose] = useState('');
  return <div className={s.stack}>
    <label>{words.replyWithFilm}
      <select value={film} onChange={e => choose(e.target.value)} disabled={!available.length || busy}>
        <option value="">{available.length ? words.selectFilm : words.noneAvailable}</option>
        {available.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
    </label>
    <p>{words.originalFilm}</p>
    <div className={s.actions}>
      {!demoMode && <button onClick={() => askEntry('OpenFilm2027')}>{words.publishFilm}<ArrowUpRight size={14}/></button>}
      <button className={s.primary} disabled={busy || !film} onClick={() => send(film)}>{words.sendForReview}<Send size={14}/></button>
    </div>
  </div>;
}

type Tab = 'draw'|'write'|'inbox';
export function WishBox({en, open}: { en:boolean; open:boolean }) {
  const words = participationLabels(en);
  const [tab, switchTab] = useState<Tab | null>(null);
  const [retry, setRetry] = useState('');
  const [draft, write] = useState('');
  const [select, selecting] = useState(false);
  const [empty, setEmpty] = useState(false);
  const {data, error, busy, run, owner} = useRecord<Box>('wishes', en);
  const {mine, replies = [], current, rewards, works = []} = data ?? {};
  const choices: Work[] = demoMode ? works.map(item => ({...item,title:words.sampleTitle})) : works;
  const lastOwner = useRef(owner);
  useEffect(() => {
    if (lastOwner.current && lastOwner.current !== owner) {
      switchTab(null);
      write('');
      setRetry('');
      selecting(false);
    }
    lastOwner.current = owner;
  }, [owner]);
  const labels = {draw:words.draw,write:words.write,inbox:words.mailbox};
  const canWrite = open && (demoMode || data?.open);
  const eligible = !mine || mine.state === 'rejected';
  const text = draft.trim().replace(/\s+/gu, ' ');
  const count = Array.from(text).length;
  const choose = (next: Tab) => {
    selecting(false);
    setEmpty(false);
    setRetry('');
    switchTab(next);
    if (next === 'inbox') void run();
  };
  const draw = async () => {
    const response = await run({action:'draw', locale:en ? 'en' : 'zh-CN'});
    if (response) { selecting(false); setEmpty(!response.current); }
  };
  const show = (next: Tab) => withAccount(() => {
    choose(next);
    if (!owner) return;
    if (next === 'draw' && !current && canWrite) void draw();
  });
  const state = (status:string) => status === 'pending' ? words.inReview
    : status === 'approved' ? words.approved : words.returned;
  const credits = (n:number) => n ? ' · +' + n + words.creditsUnit : '';
  return <>
    <div className={w.invitation}>
      {open && <button disabled={busy} onClick={() => show('draw')}><MailOpen size={16}/>{current ? words.continue : words.drawWish}</button>}
      {open && eligible && <button disabled={busy} onClick={() => show('write')}><PenLine size={15}/>{labels.write}</button>}
      <button onClick={() => show('inbox')}><Inbox size={16}/>{labels.inbox}{!!mine?.films.length && ' · ' + mine.films.length}</button>
    </div>
    {rewards && (rewards.creator > 0 || rewards.recipient > 0) && <div className={w.reward}>
      {rewards.creator > 0 && <span>{words.perReply}<b>+{rewards.creator}</b>{words.replyLimit(rewards.limit)}</span>}
      {rewards.recipient > 0 && <span>{words.firstFilm}<b>+{rewards.recipient}</b></span>}
      <span>{words.noExpiry}</span>
    </div>}
    {owner && tab && <Participation en={en} title={words.wishBox} close={() => switchTab(null)} ink>
      {open && <div className={w.tabs}>{(['draw','write','inbox'] as const).map(k =>
        <button key={k} aria-pressed={tab === k} disabled={busy} onClick={() => choose(k)}>{labels[k]}</button>)}</div>}
      <Notice error={error} busy={busy} en={en} refresh={run}/>
      {data && tab === 'draw' && <>
        {current ? <>
          <article className={w.paper} key={current.id}>
            <header>{current.official ? words.editors : words.filmmaker}<span>2027</span></header>
            <blockquote>{current.text}</blockquote>
            <footer>OpenFilm · {words.cinema}</footer>
          </article>
          {canWrite && (select ? <><Reply busy={busy} en={en} available={choices}
            send={async film => { if (await run({action:'reply', wishId:current.id, film})) choose('inbox'); }}/>
            <button className={w.back} disabled={busy} onClick={() => selecting(false)}>{words.backToLetter}</button></> : <>
            <div className={s.actions}>
              <button disabled={busy} onClick={draw}><RefreshCw size={14}/>{words.drawAgain}</button>
              <button disabled={busy} onClick={() => { selecting(true); void run(); }}><Film size={15}/>{words.sendFilm}</button>
              <button className={s.primary} disabled={busy} onClick={() => beginFilm(current.text)}>{words.startCreating}<ArrowUpRight size={15}/></button>
            </div>
            <div className={w.hint}><small>{words.reserved}</small>
              <button disabled={busy} onClick={() => run({action:'release'})}>{words.putBack}</button></div>
          </>)}
        </> : <div className={w.unopened}>
          <Mail size={44} strokeWidth={1.2}/>
          <h3>{empty ? words.empty : words.invitation}</h3>
          <div className={s.actions}><button className={s.primary} disabled={busy || !canWrite} onClick={draw}>{words.drawWish}</button></div>
        </div>}
      </>}
      {data && tab === 'write' && (eligible ? <>
        {mine?.note && <p>{mine.note}</p>}
        <label className={w.paper}>
          <header>{words.prompt}<span>2027</span></header>
          <textarea value={draft} onChange={e => write(e.target.value)} rows={4} maxLength={300}
            placeholder={words.example}/>
          <footer>{count} / 140</footer>
        </label>
        <p>{words.limit}</p>
        <div className={s.actions}><button className={s.primary} disabled={busy || count < 4 || count > 140 || !canWrite} onClick={async () => {
          if (await run({action:'post',text})) { write(''); choose('inbox'); }
        }}><Send size={15}/>{words.sendWish}</button></div>
      </> : <div className={s.info}><h3>{words.sent}</h3><p>{mine?.text}</p>
        <button onClick={() => choose('inbox')}>{words.seeReplies}</button></div>)}
      {data && tab === 'inbox' && <div className={s.stack}>
        <div className={s.info}>
          <h3>{words.myWish}</h3>
          {mine ? <>
            <div>{mine.text}</div><small>{state(mine.state)}{credits(mine.credits)}</small>
            {mine.note && <p>{mine.note}</p>}
            {mine.state === 'approved' && !mine.films.length && <small>{words.waitingForFilm}</small>}
            {mine.state === 'rejected' && canWrite && <button onClick={() => {write(mine.text); choose('write');}}>{words.editAndResend}</button>}
            {mine.films.map((film,i) => <button className={w.film} key={film} onClick={() => openExample(film.replace(/^example:/,''))}>
              <Film size={16}/>{words.watchReply(i + 1)}<ArrowUpRight size={14}/></button>)}
          </> : <p>{words.noWish}</p>}
        </div>
        <h3>{words.filmsSent}</h3>
        {!replies.length && <p>{words.reviewHistory}</p>}
        {replies.map((item,i) => <div key={item.film + i} className={s.info}>
          <div>{item.text}</div><small>{state(item.state)}{credits(item.credits)}</small>{item.note && <p>{item.note}</p>}
          {canWrite && item.canRetry && (retry === item.wishId
            ? <><Reply key={item.wishId} busy={busy} en={en} available={choices}
                send={async film => { if (await run({action:'reply', wishId:item.wishId, film})) setRetry(''); }}/>
              <button className={w.back} disabled={busy} onClick={() => setRetry('')}>{words.cancel}</button></>
            : <button disabled={busy} onClick={() => { setRetry(item.wishId); void run(); }}>{words.retryFilm}</button>)}
        </div>)}
      </div>}
    </Participation>}
  </>;
}
