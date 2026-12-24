import * as React from 'react';
import { ArrowUpRight, Check, Copy as CopyIcon, Download, GripVertical, FolderOpen, Pencil } from 'lucide-react';
import { formatBytes } from '@/lib/project-sources';
import { useCreatorUpload } from './CreatorBrowser';
import { downloadKit } from './kit';
import { useLanguage } from '@/i18n';
import { creatorLabels, socialWords } from '@/i18n/social';
import { studioHost } from '@/lib/host';
import { changeStatus, copyFor, reviewable, postLink, sameFile, sites, supportsCreator, validLink, type Draft, type Platform, type Target } from './model';
import styles from './Social.module.css';

export function SourceBar({ draft, ready }: { draft: Draft; ready: boolean }) {
  const language = useLanguage();
  const s = socialWords(language);
  const { source } = draft;
  const icon = draft.common.cover;
  return <div className={styles.media}>
    <button type="button" draggable={ready} disabled={!ready} title={s('drag') + ' · ' + source.path} className={styles.drag}
      onDragStart={event => { event.preventDefault(); studioHost!.social!.dragVideo(source.path); }}
      onClick={() => void studioHost!.social!.reveal(source.path)}>
      <GripVertical size={15} aria-hidden />{icon && <img src={icon} alt="" draggable={false} />}
      <span><b>{source.path.split(/[\\/]/).pop()}</b>
        <small>{source.duration.toFixed(1)} s · {formatBytes(source.bytes)}{source.finishedAt ? ' · ' + new Date(source.finishedAt).toLocaleString(language) : ''}</small>
      </span>
    </button>
    {ready && <button type="button" className={styles.button} onClick={() => void studioHost!.social!.reveal(source.path)}>
      <FolderOpen size={14} />{s('reveal')}</button>}
  </div>;
}

function CopyLine({ value }: { value: string }) {
  const s = socialWords(useLanguage());
  const [copied, setCopied] = React.useState(false);
  const words = React.useRef<HTMLSpanElement>(null);
  return <div className={styles.copy}>
    <span ref={words}>{value}</span>
    <button type="button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } catch {
        if (words.current) window.getSelection()?.selectAllChildren(words.current);
      }
    }}>{copied ? <Check size={14} /> : <CopyIcon size={14} />}{s(copied ? 'copied' : 'copy')}</button>
  </div>;
}

interface ReviewProps {
  draft: Draft;
  ready: boolean;
  focus?: string;
  onRefresh: () => Promise<void>;
  onSave: (draft: Draft) => Promise<boolean>;
  onOpen: (platform: Platform) => void;
  onEdit: (id: string) => void;
  onAnalytics: () => void;
  onInvalid: () => void;
}

function ReviewRow({ draft, target, ready, focus, onRefresh, onSave, onOpen, onEdit, onAnalytics, onInvalid }: ReviewProps & { target: Target }) {
  const lang = useLanguage();
  const s = socialWords(lang);
  const row = React.useRef<HTMLElement>(null);
  const { id, platform, label } = target.account;
  const [link, setLink] = React.useState(target.link);
  React.useEffect(() => { if (focus === id) row.current?.scrollIntoView({ block: 'nearest' }); }, [focus, id]);
  // Reset any unsaved URL too, even when the persisted link was already empty.
  React.useEffect(() => setLink(target.link), [draft.id, target.link, target.status]);
  const permalink = postLink(platform, link);
  const invalid = Boolean(permalink && !validLink(platform, permalink));
  const labels = supportsCreator(platform) ? creatorLabels[platform] : null;
  const hint = s(labels?.link ?? 'link');
  const [failed, setFailed] = React.useState(false);
  const [launching, setBusy] = React.useState(false);
  const upload = useCreatorUpload(draft, target.account, onRefresh);
  const internal = labels && Boolean(studioHost?.social?.bilibili);
  const busy = launching || upload.waiting;
  const started = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const edit = target.status === 'draft';
  const checking = target.status === 'checking';
  const copy = copyFor(draft, target);
  const locked = Boolean(target.link && target.observations.length);
  const record = (status: Target['status']) => onSave(changeStatus(draft, id, status, status === 'draft' ? '' : permalink));

  const launch = async () => {
    if (started.current) return;
    setFailed(false);
    setBusy(true);
    started.current = true;
    try {
      const api = studioHost!.social!;
      const info = await api.inspect(draft.source.path).catch(() => null);
      if (!mounted.current) return;
      if (!info || !sameFile(draft.source, info)) { onInvalid(); return; }
      const next = changeStatus(draft, id, 'checking');
      if (next === draft || !await onSave(next) || !mounted.current) return;
      try {
        const [root, upload] = sites[platform];
        await api.open(root + upload);
      } catch {
        await onSave({ ...draft, revision: draft.revision + 1 });
        setFailed(true);
      }
    } finally {
      started.current = false;
      setBusy(false);
    }
  };

  return <section ref={row} className={styles.card} data-social-row={id} data-status={target.status}>
    <header>
      <h2>{s(platform)} <small>{label || s('verify')}</small></h2>
      <span className={styles.badge} data-pending={checking}>{s(target.status)}{target.recordedAt ? ' · ' + new Date(target.recordedAt).toLocaleString(lang) : ''}</span>
    </header>
    <div className={styles.prepared}>
      <div className={styles.cover}>
        {copy.cover ? <><img alt={s('original')} src={copy.cover} draggable title={s('dragCover')}
          onDragStart={e => { e.preventDefault(); studioHost!.social!.dragCover(copy.cover); }} />
          <a download={platform + '-cover.jpg'} href={copy.cover}><Download size={13} />{s('saveCover')}</a></> : s('onSite')}
      </div>
      <div className={styles.stack}>
        {!edit && <small>{s('original')}</small>}
        {[copy.title, copy.body, copy.tags].map((v, i) => v ? <CopyLine key={i} value={v} /> : null)}
        {copy.time && <p>{s('planned')} · {copy.time.replace('T', ' ')}</p>}
      </div>
    </div>
    {failed && <p className={styles.warning} role="alert">{s('failedOpen')}</p>}
    {edit && !reviewable(copy) && <p className={styles.warning}>{s('missing')}</p>}
    {internal && edit && <p>{s(labels.hint)}</p>}
    {internal && (checking || edit) && upload.notice}
    {checking && (!target.assisted || !upload.notice) && <p className={styles.warning}>{s('checkFirst')}</p>}
    {!edit && <div className={styles.row}>
      <input type={supportsCreator(platform) ? 'text' : 'url'} aria-label={hint} placeholder={hint} value={link} data-social-link="" readOnly={locked}
        aria-invalid={invalid} onChange={e => setLink(e.target.value)} />
      {!checking && target.link !== permalink && !locked && <button type="button" disabled={invalid} className={styles.button}
        onClick={() => void record(target.status)}>{s('save')}</button>}
      {invalid && <span className={styles.warning}>{s('invalid')}</span>}
    </div>}
    <div className={styles.row}>
      {upload.waiting ? upload.actions : edit ? <>
        <button type="button" className={styles.textButton} data-social-existing="" disabled={busy} onClick={() => {
          void onSave({ ...draft, targets: draft.targets.map(t => t === target ?
            { ...t, status: 'checking', beforeCheck: t.overrides, overrides: copy } : t) });
        }}>{s('later')}</button>
        <button type="button" className={styles.button} onClick={() => onEdit(id)}><Pencil size={14} />{s('prepare')}</button>
        <button type="button" className={internal ? styles.button : styles.primary} data-social-launch="" disabled={busy || !ready || !reviewable(copy)} onClick={launch}>{s(internal ? 'manualSite' : 'next')}<ArrowUpRight size={14} /></button>
        {internal && <button type="button" className={styles.primary}
          data-social-bili={platform === 'bilibili' ? '' : undefined} data-social-douyin={platform === 'douyin' ? '' : undefined}
          data-social-xiaohongshu={platform === 'xiaohongshu' ? '' : undefined}
          disabled={busy || !ready || !reviewable(copy)} onClick={upload.prepare}>{s(labels.assist)}</button>}
      </> : <>
        <button type="button" className={styles.button} onClick={() => onOpen(platform)}>{s('open')}<ArrowUpRight size={14} /></button>
        {internal && checking && target.assisted && upload.resume}
        {checking && <>
          <button type="button" disabled={busy} className={styles.button} data-social-reset-task="" onClick={() => { upload.reset(); void record('draft'); }}>{s('restart')}</button>
          {copy.time && <button type="button" disabled={invalid || busy} className={styles.button} onClick={() => void record('scheduled')}>{s('plan')}</button>}
        </>}
        {(checking || target.status === 'scheduled') ?
          <button type="button" className={styles.primary} disabled={invalid || busy} data-social-submit="" onClick={() => void record('submitted')}>{s('mark')}</button> :
          <button type="button" className={styles.primary} data-social-view-results="" onClick={onAnalytics}>{s('analytics')}</button>}
      </>}
    </div>
  </section>;
}

export function Review(props: ReviewProps) {
  const s = socialWords(useLanguage());
  const targets = props.draft.targets.filter(t => t.selected);
  return <div className={styles.stack} data-social-checklist="">
    <div className={styles.row}>
      <p style={{ flex: '1 1 240px' }}>{s(targets.some(t => supportsCreator(t.account.platform)) ? 'mixedHint' : 'checkHint')}</p>
      <button type="button" className={styles.button} data-social-kit="" onClick={() => downloadKit(props.draft)}><Download size={14} />{s('kit')}</button>
    </div>

    {targets.map(t => <ReviewRow key={t.account.id} {...props} target={t} />)}
  </div>;
}
