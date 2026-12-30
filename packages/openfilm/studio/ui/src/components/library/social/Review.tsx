import * as React from 'react';
import { ArrowUpRight, Check, Copy as CopyIcon, Download, GripVertical, FolderOpen, Pencil } from 'lucide-react';
import { formatBytes } from '@/lib/project-sources';
import { coverSlots, savedCovers } from './coverImage';
import { composeWords } from '@/i18n/social-compose';
import { socialCoverWords } from '@/i18n/social-cover';
import { useCreatorUpload } from './CreatorBrowser';
import { Channel, trial } from './Channel';
import { Sequence, type RecordsStore } from './Sequence';
import { versionWords } from '@/i18n/social-versions';
import { fileName, frameOf, videoFor, videoKey } from './versions';
import { placementName } from './VideoVersions';
import { batchWords } from '@/i18n/social-batch';
import { youtubeFields } from './flow';
import { flowWords } from '@/i18n/social-flow';
import ui from './Flow.module.css';
import coverUI from './CoverPicture.module.css';
import { downloadKit } from './kit';
import { useLanguage } from '@/i18n';
import { creatorLabels, socialWords } from '@/i18n/social';
import { studioHost } from '@/lib/host';
import { captionFor, changeStatus, copyFor, reviewable, postLink, sameFile, sites, supportsCreator, validLink, type Draft, type Platform, type Source, type Target } from './model';
import styles from './Social.module.css';

export function SourceBar({ draft, ready, target }: { draft: Draft; ready: boolean; target?: Target }) {
  const language = useLanguage();
  const s = socialWords(language);
  const source = target ? videoFor(draft, target) : draft.source;
  const icon = !target && draft.common.cover;
  return <div className={styles.media} data-social-current-video={target?.account.id || 'original'}>
    <button type="button" draggable={ready} disabled={!ready} title={s('drag') + ' · ' + source.path} className={styles.drag}
      onDragStart={event => { event.preventDefault(); studioHost!.social!.dragVideo(source); }}
      onClick={() => void studioHost!.social!.reveal(source.path)}>
      <GripVertical size={15} aria-hidden />{icon && <img src={icon} alt="" draggable={false} />}
      <span><b>{fileName(source)}</b>
        <small>{frameOf(source) && frameOf(source) + ' · '}{source.duration.toFixed(1)} s · {formatBytes(source.bytes)}{source.finishedAt ? ' · ' + new Date(source.finishedAt).toLocaleString(language) : ''}</small>
      </span>
    </button>
    {ready && <button type="button" className={styles.button} onClick={() => void studioHost!.social!.reveal(source.path)}>
      <FolderOpen size={14} />{s('reveal')}</button>}
  </div>;
}

function CopyLine({ value, full, field }: { value: string; full?: string; field?: 'title' | 'body' | 'tags' }) {
  const s = socialWords(useLanguage());
  const [copied, setCopied] = React.useState(false);
  const words = React.useRef<HTMLSpanElement>(null);
  return <div className={styles.copy}>
    <span ref={words} className={full ? ui.sr : undefined}>{value}</span>
    <button type="button" data-social-youtube-copy={field} aria-label={field ? s('copy') + ' · ' + s(field) : undefined} onClick={async () => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } catch {
        if (words.current) window.getSelection()?.selectAllChildren(words.current);
      }
    }}>{copied ? <Check size={14} /> : <CopyIcon size={14} />}{copied ? s('copied') : full ?? s('copy')}</button>
  </div>;
}

interface ReviewProps {
  store: RecordsStore;
  draft: Draft;
  ready: boolean;
  focus?: string;
  onRefresh: () => Promise<void>;
  onSave: (draft: Draft) => Promise<boolean>;
  onOpen: (platform: Platform) => void;
  onEdit: (id: string) => void;
  onAnalytics: () => void;
  files: ReadonlyMap<string, Source | null>;
  onInvalid: (video: Source) => void;
}

type RowProps = ReviewProps & { visit?: { id: string }; target: Target; activeId: string; onActive: (id: string) => void };

function ReviewRow({ draft, target, ready, files, focus, visit, onRefresh, onSave, onOpen, onEdit, onAnalytics, onInvalid, activeId, onActive }: RowProps) {
  const lang = useLanguage();
  const s = socialWords(lang);
  const f = flowWords(lang);
  const w = versionWords(lang);
  const b = batchWords(lang);
  const video = videoFor(draft, target);
  const individual = draft.targets.some(t => t.selected && t.video);
  const row = React.useRef<HTMLElement>(null);
  const { id, platform, label } = target.account;
  const [link, setLink] = React.useState(target.link);
  React.useEffect(() => { if (focus === id) row.current?.scrollIntoView({ block: 'nearest' }); }, [focus, id]);
  React.useLayoutEffect(() => {
    if (visit?.id !== id || !row.current) return;
    row.current.focus({ preventScroll: true });
    row.current.scrollIntoView({ block: 'start' });
  }, [visit, id]);
  // Reset any unsaved URL too, even when the persisted link was already empty.
  React.useEffect(() => setLink(target.link), [draft.id, target.link, target.status]);
  const permalink = postLink(platform, link);
  const invalid = Boolean(permalink && !validLink(platform, permalink));
  const labels = supportsCreator(platform) ? creatorLabels[platform] : null;
  const hint = s(labels?.link ?? 'link');
  const [failed, setFailed] = React.useState(false);
  const [launching, setBusy] = React.useState(false);
  const upload = useCreatorUpload(draft, target.account, onRefresh);
  const internal = platform !== 'youtube' && labels && Boolean(studioHost?.social?.bilibili);
  const busy = launching || upload.waiting;
  React.useLayoutEffect(() => {
    if (!busy) return;
    onActive(id);
    return () => onActive('');
  }, [busy, id, onActive]);
  const started = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const edit = target.status === 'draft';
  const checking = target.status === 'checking';
  const copy = copyFor(draft, target);
  const covers = savedCovers(copy);
  const primary = copy.coverRatio ?? 'original';
  const slots = [primary, ...coverSlots.filter(key => key !== primary && !!covers[key])];
  const [view, setView] = React.useState<typeof coverSlots[number]>();
  const slot = view && covers[view] ? view : primary;
  const shown = covers[slot];
  const coverWords = socialCoverWords[lang];
  const youtube = platform === 'youtube' && (edit || checking);
  const reopenStudio = async () => {
    setFailed(false);
    try { await studioHost!.social!.open(sites.youtube.join('')); }
    catch { setFailed(true); }
  };
  const locked = Boolean(target.link && target.observations.length);
  const record = (status: Target['status']) => onSave(changeStatus(draft, id, status, status === 'draft' ? '' : permalink));

  const launch = async () => {
    if (started.current) return;
    setFailed(false);
    setBusy(true);
    started.current = true;
    try {
      const api = studioHost!.social!;
      const info = await api.inspect(video.path).catch(() => null);
      if (!mounted.current) return;
      if (!info || !sameFile(video, info)) { onInvalid(video); return; }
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

  return <fieldset className={ui.frame} disabled={!!activeId && activeId !== id}><section ref={row} tabIndex={-1} className={styles.card}
      data-social-youtube-materials={youtube ? id : undefined} data-social-row={id} data-status={target.status}>
    <header>
      <h2 className={ui.platformTitle}><Channel platform={platform} />{placementName(target, w) || s(platform)} <small>{label || s('verify')}</small></h2>
      <span className={styles.badge} data-pending={checking}>{youtube && checking ? b('manual') : s(target.status)}{target.recordedAt ? ' · ' + new Date(target.recordedAt).toLocaleString(lang) : ''}</span>
    </header>
    {youtube && <div className={ui.youtube}>
      <p>{checking ? b('handoff') : f('youtube')}</p>
      {checking && <button type="button" className={styles.button} data-social-youtube-studio="" onClick={reopenStudio}>
        {b('studio')}<ArrowUpRight size={14} /></button>}
    </div>}
    {(individual || youtube) && <div data-social-bound-file={id}>
      <SourceBar draft={draft} target={target} ready={ready} />
      {files.get(videoKey(video)) === null && <p className={styles.warning} role="alert">{w('missing')}</p>}
    </div>}
    <div className={styles.prepared}>
      <div className={styles.cover}>
        {shown ? <>
          <img alt={s('original')} src={shown} draggable title={s('dragCover')}
            onDragStart={e => { e.preventDefault(); studioHost!.social!.dragCover(shown); }} />
          {slots.length > 1 && <div role="group" className={coverUI.choices} aria-label={coverWords.versions}>
            {slots.map(key => <button key={key} type="button" aria-pressed={slot === key} data-social-review-cover={key}
              title={key === primary ? coverWords.primary : undefined} onClick={() => setView(key)}>
              {key === primary && <Check size={11} aria-hidden />}{key === 'original' ? composeWords[lang].original : key}</button>)}
          </div>}
          <a download={platform + '-cover' + (slot === 'original' ? '' : '-' + slot.replace(':', 'x')) + '.jpg'} href={shown}>
            <Download size={13} />{s('saveCover')}</a>
        </> : s('onSite')}
      </div>
      <div className={styles.stack}>
        {!edit && <small>{s('original')}</small>}
        {youtube ? youtubeFields(copy).map(({ key, value, length, limit, over }) =>
          <div key={key} className={ui.youtubeField}>
            <small>{s(key)} {limit && <span className={over ? styles.warning : undefined}>{length} / {limit}</span>}</small>
            {over && <p role="alert" className={styles.warning}>{b('tooLong')}</p>}
            <CopyLine value={value} field={key} />
          </div>) : <>
          {[copy.title, copy.body, copy.tags].map((v, i) => v ? <CopyLine key={i} value={v} /> : null)}
          <CopyLine value={captionFor(platform, copy)} full={f('allCopy')} />
        </>}
        {copy.time && <p>{s('planned')} · {copy.time.replace('T', ' ')}</p>}
      </div>
    </div>
    {failed && <p className={styles.warning} role="alert">{s('failedOpen')}</p>}
    {edit && !reviewable(copy) && <p className={styles.warning}>{s('missing')}</p>}
    {internal && edit && <p>{s(labels.hint)}
      {copy.cover && (platform === 'x' || platform === 'threads') && ' ' + f('manualCover')}</p>}
    {internal && (checking || edit) && upload.notice}
    {checking && !youtube && (!target.assisted || !upload.notice) && <p className={styles.warning}>{s('checkFirst')}</p>}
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
        <button type="button" className={internal || draft.targets.some(t => t.selected && t !== target) ? styles.button : styles.primary} data-social-launch="" data-social-external={platform} disabled={busy || !ready || !reviewable(copy)} onClick={launch}>{internal ? s('manualSite') : youtube ? b('studio') : f('manual')}<ArrowUpRight size={14} /></button>
        {internal && <button type="button" className={styles.button}
          data-social-assist={platform}
          data-social-bili={platform === 'bilibili' ? '' : undefined} data-social-douyin={platform === 'douyin' ? '' : undefined}
          data-social-xiaohongshu={platform === 'xiaohongshu' ? '' : undefined}
          disabled={busy || !ready || !reviewable(copy)} onClick={upload.prepare}>{s(labels.assist)}</button>}
      </> : <>
        {!youtube && <button type="button" data-social-open={platform} className={styles.button} onClick={() => onOpen(platform)}>{s('open')}<ArrowUpRight size={14} /></button>}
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
  </section></fieldset>;
}

export function Review(props: ReviewProps) {
  const lang = useLanguage();
  const s = socialWords(lang);
  const f = flowWords(lang);
  const b = batchWords(lang);
  const [running, setRunning] = React.useState(false);
  const targets = props.draft.targets.filter(t => t.selected);
  const w = versionWords(lang);
  const missing = targets.filter(t => t.status === 'draft' && props.files.get(videoKey(videoFor(props.draft, t))) === null);
  const confirmed = (t: Target) => Boolean(props.files.get(videoKey(videoFor(props.draft, t))));
  const [visit, setVisit] = React.useState<{ id: string }>();
  const [show, setShow] = React.useState(props.focus || '');
  const [activeId, setActiveId] = React.useState('');
  const compact = targets.length > 3;
  const first = targets.find(t => t.status === 'draft') ?? targets.find(t => t.status === 'checking') ?? targets[0];
  const active = activeId || (show && targets.some(t => t.account.id === show) ? show : first?.account.id);
  const index = targets.findIndex(t => t.account.id === active);
  const next = [...targets.slice(index + 1), ...targets.slice(0, index)].find(t => t.status === 'draft');
  const submitted = targets.filter(t => ['submitted', 'live'].includes(t.status));
  return <div className={styles.stack} data-social-checklist="">
    <div className={styles.row}>
      <p style={{ flex: '1 1 240px' }}>{targets.some(t => trial(t.account.platform)) ? f('fallback') : s('mixedHint')}</p>
      <button type="button" className={styles.button} data-social-kit="" onClick={() => downloadKit(props.draft, lang)}><Download size={14} />{s('kit')}</button>
    </div>
    {compact && !!missing.length && <p role="alert" className={styles.warning}>
      {w('missing')} {missing.map(t => [s(t.account.platform), t.account.label].filter(Boolean).join(' · ')).join(', ')}
    </p>}
    <Sequence store={props.store} mode="prepare" accepts={confirmed} draft={props.draft} disabled={!props.ready || !!activeId}
      onDetails={id => { setShow(id); setVisit({ id }); }} onLock={setRunning} />
    <fieldset disabled={running} className={ui.frame}>
      {compact && <div className={ui.switcher} role="group" aria-label={f('sites')}>
        {targets.map(t => {
          const a = t.account;
          return <button type="button" key={a.id} aria-pressed={active === a.id} disabled={!!activeId} data-social-review-target={a.id}
            onClick={() => setShow(a.id)}>
            <Channel platform={a.platform} size={15} />
            <span>{[s(a.platform), a.label].filter(Boolean).join(' · ')}</span>
            <small>{missing.includes(t) ? '⚠' : a.platform === 'youtube' && t.status === 'checking' ? b('manual') :
              t.status !== 'draft' ? s(t.status) : a.platform === 'youtube' ? f('siteStep') :
              reviewable(copyFor(props.draft, t)) ? f('queued') : s('draft')}</small>
          </button>;
        })}
      </div>}
      {targets.map(t => <div key={t.account.id} hidden={compact && active !== t.account.id}>
        <ReviewRow {...props} visit={visit} ready={props.ready && confirmed(t)} target={t} activeId={activeId} onActive={setActiveId} />
      </div>)}
      {compact && <div className={styles.row}>
        {submitted.length > 0 && <button className={styles.button} onClick={props.onAnalytics}>{s('analytics')} · {submitted.length}</button>}
        {next && <button className={styles.button} disabled={!!activeId} onClick={() => setShow(next.account.id)}>
          {f('openNext')} · {[s(next.account.platform), next.account.label].filter(Boolean).join(' · ')}<ArrowUpRight size={14} />
        </button>}
      </div>}
    </fieldset>
  </div>;
}
