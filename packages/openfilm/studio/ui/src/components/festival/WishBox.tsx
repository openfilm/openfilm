import { WishParcel } from './WishParcel';
import { participationLabels } from './i18n/participation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Film, Inbox, PenLine, RefreshCw, Send } from 'lucide-react';
import { openExample } from '@/lib/plugins-window';
import { askEntry } from '@/lib/community-share';
import { MenuSelect } from '../MenuSelect';
import { boundaries } from './schedule';
import { demoMode } from './campaign';
import { festivalDraft, useRecord, withAccount, type Box, type Wish, type Work } from './festival-client';
import { beginFilm, Notice, Participation } from './Participation';
import s from './Participation.module.css';
import w from './WishBox.module.css';

const closes = Date.parse(boundaries[2][1]);

function Reply({ en, available, send, busy, late = false }: {
  late?: boolean; en: boolean; available: Work[]; send: (film: string) => void; busy: boolean;
}) {
  const words = participationLabels(en);
  const [film, choose] = useState('');
  return <div className={s.stack}>
    <label>{words.replyWithFilm}
      <MenuSelect label={words.replyWithFilm} size="md" className={s.picker}
        value={film} onPick={choose} disabled={!available.length || busy} groups={[{ choices: [
          {value:'', label:available.length ? words.selectFilm : words.noneAvailable},
          ...available.map(item => ({value:item.id, label:item.title})),
        ] }]}/>
    </label>
    <p>{late ? words.lateReply : words.originalFilm}</p>
    <div className={s.actions}>
      {!demoMode && !late && <button onClick={() => askEntry('OpenFilm2027')}>{words.publishFilm}<ArrowUpRight size={14}/></button>}
      <button className={s.primary} disabled={busy || !film} onClick={() => send(film)}>{words.sendForReview}<Send size={14}/></button>
    </div>
  </div>;
}

function Letter({ en, wish }: { en: boolean; wish: Wish }) {
  const words = participationLabels(en);
  return <article className={w.paper} aria-live="polite">
    <header><span>{wish.official ? words.editors : words.filmmaker}</span><span className={w.stamp} aria-hidden="true"/></header>
    <blockquote>{wish.text}</blockquote>
    <footer><span>OpenFilm</span><i/>{words.cinema} · 2027</footer>
  </article>;
}

const FEW = 5;
type Tab = 'draw'|'write'|'inbox';
const useWishDraft = festivalDraft('');
type Shortcut = { first: boolean; details: () => void; close: () => void; insert: (text: string) => void };
export function WishBox({en, open, shortcut}: { en:boolean; open:boolean; shortcut?: Shortcut }) {
  const words = participationLabels(en);
  const [tab, switchTab] = useState<Tab | null>(shortcut ? 'draw' : null);
  const [retry, setRetry] = useState('');
  const [select, selecting] = useState(false);
  const [empty, setEmpty] = useState(false);
  const {data, error, errorCode, busy, run, owner} = useRecord<Box>('wishes', en);
  const [draft, write] = useWishDraft(owner);
  const {mine, replies = [], letters = [], current, rewards, works = []} = data ?? {};
  // A letter drawn before, opened from the mailbox.
  const [reading, read] = useState('');
  const past = letters.find(letter => letter.id === reading);
  const [all, showAll] = useState(false);
  const choices: Work[] = demoMode ? works.map(item => ({...item,title:words.sampleTitle})) : works;
  const initialDraw = useRef(!!shortcut?.first);
  const labels = {draw:words.draw,write:words.write,inbox:words.mailbox};
  const canWrite = !!(open && data?.open);
  // Closed, but a film of mine sent in on time was listed since: it can still answer the wish I hold.
  const late = !canWrite && !!data?.late;
  const quota = data?.drawQuota;
  const canDraw = !!(canWrite && quota && quota.remaining > 0);
  const exhausted = quota?.remaining === 0;
  const lastDraws = !!quota && quota.resetsAt >= closes;
  const [reveal, revealWish] = useState('');
  const [returning, confirmReturn] = useState(false);
  const [conflict, inform] = useState('');
  const drawing = useRef(false);
  const [pending, setPending] = useState(false);
  const handledReset = useRef(0);
  const resetAt = quota?.resetsAt;
  // Only refresh the balance. A timer, focus change or failed request must never initiate a draw.
  useEffect(() => {
    if (!canWrite || busy || !resetAt || handledReset.current === resetAt) return;
    const delay = Math.max(0, resetAt - Date.now());
    // The server clock wins even if the system time is outside the festival window.
    if (delay > 86_400_000) return;
    const refresh = () => {
      if (handledReset.current === resetAt || Date.now() < resetAt) return;
      handledReset.current = resetAt;
      void run();
    };
    const timer = window.setTimeout(refresh, delay + 100);
    window.addEventListener('focus', refresh);
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, [busy, canWrite, resetAt, run]);
  useEffect(() => {
    if (!busy && (errorCode === 'draw_limit' || errorCode === 'wish_changed')) {
      confirmReturn(false);
      selecting(false);
      inform(error);
      void run();
    }
  }, [busy, errorCode, error, run]);
  useEffect(() => {
    if (!reveal) return;
    const timer = window.setTimeout(() => revealWish(''), 770);
    return () => clearTimeout(timer);
  }, [reveal]);
  const eligible = !mine || mine.state === 'rejected';
  const text = draft.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const count = Array.from(text).length;
  const choose = (next: Tab) => {
    selecting(false);
    setEmpty(false);
    setRetry('');
    read('');
    revealWish('');
    confirmReturn(false);
    inform('');
    switchTab(next);
    if (next === 'inbox') void run();
  };
  const draw = useCallback(async () => {
    if (drawing.current || !canDraw || busy || reveal) return;
    const expectedWishId = current?.id ?? null;
    drawing.current = true;
    setPending(true);
    setEmpty(false);
    inform('');
    confirmReturn(false);
    try {
      const response = await run({action:'draw', locale:en ? 'en' : 'zh-CN', expectedWishId});
      if (!response) return;
      selecting(false);
      if (response.current && response.current.id !== expectedWishId) {
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) revealWish(response.current.id);
      } else setEmpty(true);
    } finally {
      drawing.current = false;
      setPending(false);
    }
  }, [busy, canDraw, current?.id, en, reveal, run]);
  useEffect(() => {
    if (!initialDraw.current || busy) return;
    initialDraw.current = false;
    if (tab === 'draw' && data && !error && !current) void draw();
  }, [busy, current, data, draw, error, tab]);
  const show = (next: Tab) => withAccount(() => {
    choose(next);
    if (owner && next === 'draw' && !current && canDraw) void draw();
  });
  const close = () => {
    initialDraw.current = false;
    revealWish('');
    switchTab(null);
    shortcut?.close();
  };
  const state = (status:string) => status === 'pending' ? words.inReview
    : status === 'approved' ? words.approved : words.returned;
  const credits = (n:number) => n ? ' · +' + n + words.creditsUnit : '';
  const clock = quota && new Date(quota.resetsAt).toLocaleTimeString(en ? 'en-US' : 'zh-CN', {hour:en ? 'numeric' : '2-digit', minute:'2-digit'});
  const resetText = lastDraws ? (en ? 'No more draws this festival' : '本期抽取次数已用完')
    : (en ? quota?.limit + ' more draws at ' + clock : clock + ' 后可再抽 ' + quota?.limit + ' 封');
  const balance = quota && <span className={w.balance} data-draws-left={quota.remaining} role="status">
    <span className={w.dots} aria-hidden>{Array.from({length:quota.limit}, (_,i) =>
      <i key={i} data-full={i < quota.remaining || undefined}/>)}</span>
    {exhausted ? resetText : words.drawsLeft(quota.remaining)}
  </span>;
  const busyOpening = !current && (pending || (!data && busy) || (initialDraw.current && !error && canDraw));
  const newLetter = current && reveal === current.id;
  const reward = rewards && (rewards.creator > 0 || rewards.recipient > 0) && <div className={w.reward}>
    {rewards.creator > 0 && <span>{words.perReply}<b>+{rewards.creator}</b>{words.replyLimit(rewards.limit)}</span>}
    {rewards.recipient > 0 && <span>{words.firstFilm}<b>+{rewards.recipient}</b></span>}
    <span>{words.noExpiry}</span>
  </div>;
  const create = (text: string) => {
    if (!shortcut) return beginFilm(text);
    shortcut.close();
    shortcut.insert(text);
  };
  const answer = (wish: Wish) => <>
    <Reply late={late} busy={busy} en={en} available={choices}
      send={async film => { if (await run({action:'reply', wishId:wish.id, film})) choose('inbox'); }}/>
    {!late && <button className={w.back} disabled={busy} onClick={() => selecting(false)}>{words.backToLetter}</button>}
  </>;
  const uses = (wish: Wish) => <>
    <button disabled={busy} onClick={() => { selecting(true); void run(); }}><Film size={15}/>{words.sendFilm}</button>
    <button disabled={busy} onClick={() => create(wish.text)}>{words.startCreating}<ArrowUpRight size={15}/></button>
  </>;
  return <>
    {!shortcut && <>
      <div className={w.invitation}>
        {open && <button disabled={busy} onClick={() => show('draw')}><WishParcel size={24}/>{current ? words.continue :
          exhausted ? words.wishBox : words.drawWish}</button>}
        {open && eligible && <button disabled={busy} onClick={() => show('write')}><PenLine size={15}/>{labels.write}</button>}
        {late && current && <button disabled={busy} onClick={() => show('draw')}><Film size={16}/>{words.sendFilm}</button>}
        <button onClick={() => show('inbox')}><Inbox size={16}/>{labels.inbox}{!!mine?.films.length && ' · ' + mine.films.length}</button>
      </div>
      {open && <div className={w.allowance}>{balance ?? (en ? '3 free draws every 3 hours' : '每 3 小时免费抽 3 封')}</div>}
      {reward}
    </>}
    {owner && tab && <Participation en={en} title={words.wishBox} close={close} ink
      headingAction={shortcut && <button type="button" className={w.details} onClick={shortcut.details}>
        {en ? 'Event details' : '活动详情'}<ArrowUpRight size={14}/></button>}>
      {open && <div className={w.tabs}>{(['draw','write','inbox'] as const).map(k =>
        <button key={k} aria-pressed={tab === k} disabled={busy} onClick={() => { if (tab !== k || k === 'inbox') choose(k); }}>{labels[k]}</button>)}</div>}
      <Notice error={error} busy={busy && tab !== 'draw'} en={en} refresh={run}/>
      {!error && conflict && <div role="status" className={w.message}>{conflict}</div>}
      {tab === 'draw' && busyOpening && <div className={w.loading} role="status" aria-label={words.waiting}>
        <WishParcel size={86} mode="waiting"/>
      </div>}
      {data && tab === 'draw' && !busyOpening && <>
        {current ? <>
          <div className={w.reveal} data-opening={newLetter || undefined} key={current.id}>
            {newLetter && <span className={w.burst}><WishParcel size={88} mode="opening"/></span>}
            <Letter en={en} wish={current}/>
          </div>
          {late && answer(current)}
          {canWrite && (select ? answer(current) : <>
            <div className={w.tools}>
              {balance}
              <button disabled={busy || !canDraw || !!reveal || returning} onClick={draw}><RefreshCw size={14} className={pending ? w.spin : undefined}/>{words.drawAgain}</button>
            </div>
            {empty && <div className={w.message} role="status">{en ? 'No new wishes. You keep this one and your draw.' : '暂时没有新信，已保留这封心愿，没有扣次数。'}</div>}
            {returning ? <div className={w.confirm}>
              <span>{words.putBackNote}</span>
              <div className={s.actions}>
                <button disabled={busy} onClick={() => confirmReturn(false)}>{words.cancel}</button>
                <button disabled={busy} onClick={async () => {
                  if (await run({action:'release',expectedWishId:current.id})) choose('draw');
                }}>{en ? 'Return wish' : '确认放回'}</button>
              </div>
            </div> : <div className={w.controls}>
              <button className={w.quiet} disabled={busy} onClick={() => confirmReturn(true)}>{words.putBack}</button>
              {uses(current)}
            </div>}
          </>)}
        </> : <div className={w.unopened}>
          <WishParcel size={85} mode={exhausted ? 'empty' : 'ready'}/>
          <h3>{exhausted ? (en ? 'All ' + quota?.limit + ' wishes drawn for now' : '这一轮的 ' + quota?.limit + ' 封都抽过了') :
            empty ? words.empty : words.invitation}</h3>
          {balance}
          {exhausted ?
            <button className={w.start} onClick={() => choose(eligible ? 'write' : 'inbox')}>{eligible ? words.write : words.mailbox}<ArrowUpRight size={14}/></button> :
            <button className={w.start} disabled={busy || !canDraw} onClick={draw}>{words.drawWish}</button>}
        </div>}
        {!quota && canWrite && <button className={w.back} disabled={busy} onClick={() => run()}>
          {words.noBalance}</button>}
      </>}
      {data && tab === 'write' && (eligible ? <>
        {mine?.note && <p>{mine.note}</p>}
        <label className={w.paper}>
          <header>{words.prompt}<span className={w.stamp} aria-hidden="true"/></header>
          <textarea aria-label={words.prompt} value={draft} onChange={e => write(e.target.value)} rows={4} maxLength={300}
            placeholder={words.example}/>
          <footer>{count} / 140</footer>
        </label>
        <p>{words.limit}</p>
        <div className={s.actions}><button className={s.primary} disabled={busy || count < 4 || count > 140 || !canWrite} onClick={async () => {
          if (await run({action:'post',text})) { write(''); choose('inbox'); }
        }}><Send size={15}/>{words.sendWish}</button></div>
      </> : <div className={s.info}><h3>{words.sent}</h3><p>{mine?.text}</p>
        <button onClick={() => choose('inbox')}>{words.seeReplies}</button></div>)}
      {data && tab === 'inbox' && past && <>
        <Letter en={en} wish={past}/>
        {past.answered ? <div className={w.message}>{en ? 'You sent a film for this wish.' : '你已为这封心愿寄出影片。'}</div>
          : late || (canWrite && select) ? answer(past)
          : canWrite && <div className={w.controls}>{uses(past)}</div>}
        <button className={w.back} disabled={busy} onClick={() => { read(''); selecting(false); }}>{en ? 'Back to mailbox' : '返回信箱'}</button>
      </>}
      {data && tab === 'inbox' && !past && <div className={s.stack}>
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
        <h3>{en ? 'Wishes I drew' : '抽过的信'}{letters.length > 0 && ' · ' + letters.length}</h3>
        {letters.length ? <div className={w.letters}>
          {(all ? letters : letters.slice(0,FEW)).map(letter => <button key={letter.id} onClick={() => read(letter.id)}>
            <span>{letter.text}</span>
            <small>{new Date(letter.drawnAt).toLocaleString(en ? 'en-US' : 'zh-CN', {month:'numeric', day:'numeric', hour:en ? 'numeric' : '2-digit', minute:'2-digit'})}
              {letter.answered && (en ? ' · Film sent' : ' · 已回信')}</small>
          </button>)}
          {!all && letters.length > FEW && <button className={w.back} onClick={() => showAll(true)}>{en ? 'Show all' : '全部显示'}</button>}
        </div> : <p>{words.drawnStay}</p>}
        <h3>{words.filmsSent}</h3>
        {!replies.length && <p>{words.reviewHistory}</p>}
        {replies.map((item,i) => <div key={item.film + i} className={s.info}>
          <div>{item.text}</div><small>{state(item.state)}{credits(item.credits)}</small>{item.note && <p>{item.note}</p>}
          {(canWrite || late) && item.canRetry && (retry === item.wishId
            ? <><Reply key={item.wishId} late={late} busy={busy} en={en} available={choices}
                send={async film => { if (await run({action:'reply', wishId:item.wishId, film})) setRetry(''); }}/>
              <button className={w.back} disabled={busy} onClick={() => setRetry('')}>{words.cancel}</button></>
            : <button disabled={busy} onClick={() => { setRetry(item.wishId); void run(); }}>{words.retryFilm}</button>)}
        </div>)}
      </div>}
    </Participation>}
  </>;
}
