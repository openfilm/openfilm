import { watchKeepsakeScope } from '@/lib/keepsakes';
import { screeningLabels } from './i18n/screening';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Clapperboard, Link2, Mail, Plus, Play, RefreshCw } from 'lucide-react';
import { MenuSelect } from '../MenuSelect';
import { participationLabels } from './i18n/participation';
import { currentOwner, explain, festivalDraft, useRecord, withAccount, useOwner } from './festival-client';
import { Participation, Notice } from './Participation';
import { useLanguage } from '@/i18n';
import { linkLabels } from './i18n/screening-link';
import { EditScreening, ScreeningFields, ScreeningLink, validPassword, type CopyResult, type Edit, type Ticket } from './ScreeningLink';
import links from './ScreeningLink.module.css';
import { ScreeningEntry } from './ScreeningEntry';
import { ScreeningPreview } from './ScreeningPreview';
import { useScreeningFilm } from './use-screening-film';
import styles from './Participation.module.css';
import art from './PrivateScreening.module.css';

type Tickets = { items: Ticket[] };
const useScreeningDraft = festivalDraft({ to: '', note: '' });

function FilmPicker({ en, film }: { en: boolean; film: ReturnType<typeof useScreeningFilm> }) {
  const { projects, selected, progress, video, error, choose } = film;
  const t = screeningLabels(en);
  const words = participationLabels(en);
  if (!projects) return <Notice en={en} busy={!film.listFailed} error={film.listFailed ? t.listError : ''} refresh={film.reload}/>;
  return <div className={art.projects}>
    <div><span><Clapperboard size={16}/>{t.chooseProject}</span>
      <button type="button" disabled={film.exporting} onClick={film.reload} aria-label={words.refresh} title={words.refresh}>
        <RefreshCw size={15}/>
      </button>
    </div>
    {!!projects.length && <MenuSelect label={t.chooseProject} size="md" className={art.projectPicker}
      value={selected} onPick={id => void choose(id)} groups={[{ choices: [
        {value:'', label:t.pick},
        ...projects.map(item => ({value:item.id, label:item.name + (item.current ? t.current : '')})),
      ] }]}/>}
    {!projects.length ? <small>{t.noProjects}</small> :
      progress !== undefined ? <>
        <div role="status"><small>{progress >= 0.75 ? t.uploading : t.exporting} {Math.floor(progress * 100)}%</small>
          <button type="button" onClick={() => void choose()}>{words.cancel}</button></div>
        <progress max={1} value={progress} aria-label={progress >= 0.75 ? t.uploading : t.exporting}/>
      </> :
      error ? <div role="alert"><small>{error}</small><button type="button" onClick={() => void choose(selected)}>{t.retry}</button></div> :
      video ? <span role="status"><Check size={15}/>{t.ready}</span> : <small>{t.source}</small>}
  </div>;
}

function ScreeningRoom({ en, close, owner }: { en: boolean; close: () => void; owner: string }) {
  const words = participationLabels(en);
  const t = screeningLabels(en);
  const { data, busy, error, errorCode, run } = useRecord<Tickets>('screenings', en);
  const [compose, setCompose] = useState(true);
  const labels = linkLabels[useLanguage()];
  const [draft, update, discard] = useScreeningDraft(owner);
  const [password, setPassword] = useState<string | null>();
  const [editing, edit] = useState<Ticket>();
  const [saved, setSaved] = useState('');
  const [chosen, select] = useState('');
  const [copied, setCopied] = useState<CopyResult>();
  const success = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!editing && (saved || chosen)) success.current?.focus(); }, [chosen, editing, saved]);
  useEffect(() => {
    if (!copied || copied.manual) return;
    const timer = window.setTimeout(() => setCopied(undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const film = useScreeningFilm(owner, en);
  const items = data?.items ?? [];
  const locked = typeof password === 'string';
  const [preview, setPreview] = useState(false);
  const [offered, offer] = useState('');
  const canCreate = !busy && !!film.video && validPassword(password) && items.length < 30 && !!data;
  const to = draft.to.trim().replace(/\s+/gu, ' ');
  const note = draft.note.trim();
  const create = async () => {
    if (currentOwner() !== owner) return;
    const ref = film.video;
    const result = await run({ action: 'create', to, note, video: ref, ...(locked ? { password } : {}), locale: en ? 'en' : 'zh-CN' });
    const first = result?.items[0];
    if (!first || currentOwner() !== owner) return;
    offer(ref); discard(); void film.choose(); setPassword(undefined);
    select(first.id); setCopied(undefined); setCompose(false);
    if (first.url) await copy(first);
  };
  const copy = async (item: Ticket, content?: string | Blob) => {
    const value = content ?? item.url;
    if (typeof value !== 'string') {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': value })]);
        setCopied({ id: item.id, kind: 'qr' });
      } catch { setCopied({ id: item.id, kind: 'qrError' }); }
      return;
    }
    const result: CopyResult = { id: item.id, kind: content === undefined ? 'link' : 'invitation' };
    try { await navigator.clipboard.writeText(value); setCopied(result); }
    catch { setCopied({ ...result, manual: value }); }
  };
  const save = async (fields: Edit) => {
    if (currentOwner() !== owner || fields.id !== editing?.id) return;
    const result = await run({ action: 'edit', ...fields });
    if (!result || currentOwner() !== owner) return;
    edit(undefined);
    if (result.items.some(item => item.id === fields.id)) setSaved(fields.id);
  };
  const changeTab = () => {
    if (compose) void run();
    setCompose(!compose); offer(''); select(''); setSaved(''); setCopied(undefined);
  };
  const cancel = () => { edit(undefined); if (error) void run(); };
  return <Participation en={en} title={editing ? labels.title : words.screening} className={compose || editing ? art.room : art.history}
    close={() => { discard(); close(); }} hold={film.exporting || busy || !!editing || (compose && (!!film.video || !!to || !!note || !!password))}
    headingAction={!editing && <button type="button" className={art.switchView} disabled={busy || film.exporting} onClick={changeTab}>
      {compose ? <><Link2 size={15}/>{words.links}{items.length ? ' · ' + items.length : ''}</> : <><Plus size={15}/>{words.newScreening}</>}
    </button>}>
    {compose ? <form className={art.composer} autoComplete="off" onSubmit={e => { e.preventDefault(); if (canCreate) void create(); }}>
      <fieldset className={styles.stack} disabled={busy || !data || errorCode === 'forbidden'}>
        <FilmPicker en={en} film={film}/>
        <ScreeningFields en={en} draft={draft} update={update} password={password} setPassword={setPassword}/>
      </fieldset>
      <div className={art.bottom}>
        <small>{items.length >= 30 ? words.linkLimit : words.linkPrivacy}</small>
        <div className={styles.actions}>
          <button type="button" disabled={!film.video || busy} onClick={() => setPreview(true)}>
            <Play size={15}/>{t.preview}
          </button>
          <button type="submit" className={styles.primary + ' ' + art.emphasis} disabled={!canCreate}>
            <Link2 size={16}/>{busy && data ? t.creating : words.createLink}
          </button>
        </div>
      </div>
      {preview && film.video && <ScreeningPreview owner={owner} video={film.video} en={en}
        to={to} note={note} locked={locked} close={() => setPreview(false)}/>}
    </form> : <>
      {editing && <EditScreening en={en} item={editing} busy={busy} cancel={cancel} save={save}/>}
      <div className={links.list} hidden={!!editing}>
        {!items.length && !busy && !error && <div className={styles.info}><p>{words.noScreenings}</p>
          <div className={styles.actions}><button type="button" onClick={changeTab}><Plus size={15}/>{words.createScreening}</button></div></div>}
        {items.map(item => <div key={item.id} ref={item.id === (saved || chosen) ? success : null} tabIndex={-1}>
          <ScreeningLink en={en} item={item} created={chosen === item.id} saved={saved === item.id}
            busy={busy} copied={copied?.id === item.id ? copied : undefined} copy={copy}
            edit={() => { setCopied(undefined); setSaved(''); edit(item); }}
            revoke={() => void run({ action: 'revoke', id: item.id })}>
            {item.id === chosen && offered && <ScreeningEntry owner={owner} en={en} video={offered}/>}
          </ScreeningLink>
        </div>)}
      </div>
    </>}
    <Notice en={en} error={errorCode === 'forbidden' ? explain({code:'sign-in'}, en) : errorCode === 'screening_missing' ? labels.missing : error}
      busy={busy && !data} refresh={() => { if (errorCode === 'screening_missing') edit(undefined); void run(); }} />
  </Participation>;
}

export function PrivateScreening({ en }: { en: boolean }) {
  const words = participationLabels(en);
  const [visible, show] = useState(false);
  const owner = useOwner();
  useEffect(() => visible && owner ? watchKeepsakeScope(() => show(false)) : undefined, [visible, owner]);
  return <>
    <button type="button" className={art.ticket} onClick={() => withAccount(() => show(true))}>
      <Mail size={23} strokeWidth={1.45}/>
      <span><b>{words.sendScreening}</b>
        <small>{words.guestAccess}</small></span>
      <ChevronRight size={17}/>
    </button>
    {visible && owner && <ScreeningRoom key={owner} owner={owner} en={en} close={() => show(false)}/>}
  </>;
}
