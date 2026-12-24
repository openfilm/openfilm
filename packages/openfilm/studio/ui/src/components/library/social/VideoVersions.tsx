import * as React from 'react';
import { ChevronRight, Clapperboard, Film, Loader2, RotateCcw } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { versionWords } from '@/i18n/social-versions';
import { studioHost, type HostSocialExport } from '@/lib/host';
import { PublishDialog } from '../PublishDialog';
import { changeTarget } from './compose';
import { useOwner } from './store';
import { Channel } from './Channel';
import { sameSelection } from './projectDeliveries';
import { ProjectVersions } from './ProjectVersions';
import { copyFor, platformLabel, sameFile, type Draft, type Source, type Target } from './model';
import { assignVideos, defaultChoices, fileName, frameOf, frames, fromPlan, groupChoices, isFrame, planFor, readPlan, recommendedFrame,
  resolveVideos, sharedCount, sourcesOf, videoFor, videoKey, type Fill } from './versions';
import styles from './VideoVersions.module.css';

type Props = { draft: Draft; target?: Target; onChange: (d: Draft) => void };
type Words = ReturnType<typeof versionWords>;
const media = () => studioHost!.social!;
const editable = (draft: Draft) => draft.targets.filter(t => t.selected && t.status === 'draft');

export function placementName(t: Target, w: Words) {
  if (t.account.platform === 'youtube') return w(t.placement === 'shorts' ? 'shorts' : 'long');
  if (t.account.platform === 'instagram') return w(t.placement === 'feed' ? 'feed' : 'reels');
  return '';
}

export function videoText(source: Source) {
  return [fileName(source), frameOf(source), source.duration.toFixed(1) + ' s'].filter(Boolean).join(' · ');
}

export function VideoVersions({ draft, target, onChange }: Props) {
  const lang = useLanguage();
  const w = versionWords(lang);
  const [open, setOpen] = React.useState(false);
  const items = target ? [target] : editable(draft);
  const source = target && videoFor(draft, target);
  const count = new Set(items.map(t => videoKey(videoFor(draft, t)))).size;
  const locked = target && target.status !== 'draft';
  const place = target && placementName(target, w);
  if (!items.length) return null;

  return <div className={styles.bound} data-social-versions="">
    {place && target && <label className={styles.row}>
      {w('position')}
      <select aria-label={w('position')} data-social-position="" disabled={locked} value={target.placement ?? ''}
        onChange={e => onChange(changeTarget(draft, target.account.id, t => {
          const next = { ...t };
          if (e.target.value === '') delete next.placement;
          else next.placement = t.account.platform === 'youtube' ? 'shorts' : 'feed';
          return next;
        }))}>
        {target.account.platform === 'youtube' ?
          <><option value="">{w('long')}</option><option value="shorts">{w('shorts')}</option></> :
          <><option value="">{w('reels')}</option><option value="feed">{w('feed')}</option></>}
      </select>
      <small>{w('purpose')}</small>
    </label>}
    <div className={styles.row}>
      <Clapperboard size={16} aria-hidden />
      <div className={styles.grow}>
        <b>{source ? source.path ? videoText(source) : w('missing') : w('count', count)}</b>
        <small>{target && source ? [w('suggested') + ' ' + recommendedFrame(target),
          w('shared', sharedCount(draft, source))].join(' · ') : w('commonNote')}</small>
      </div>
      {!locked && <button type="button" data-social-adapt="" className={styles.action} onClick={() => setOpen(true)}>
        {w(target ? 'replace' : 'adapt')}<ChevronRight size={14} /></button>}
    </div>
    {target?.video && !locked && <button className={styles.link} type="button" data-social-video-reset=""
      onClick={() => onChange(assignVideos(draft, new Map([[target.account.id, draft.source]])))}>
      <RotateCcw size={12} />{w('useOriginal')}</button>}
    {open && !locked && <AssignmentDialog draft={draft} target={target} onChange={onChange} onClose={() => setOpen(false)} />}
  </div>;
}

async function available(s: Source) {
  if (!s.path) return false;
  const info = await media().inspect(s.path);
  return !!info && sameFile(s, info);
}

function AssignmentDialog({ draft, target, onChange, onClose }: Props & { onClose: () => void }) {
  const w = versionWords(useLanguage());
  const [before] = React.useState(draft);
  const [snapshot] = React.useState(() => target ? { ...draft, targets: draft.targets.map(t => ({
    ...t, selected: t.account.id === target.account.id,
  })) } : draft);
  const [project, setProject] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const current = React.useRef<Draft | null>(draft);
  const abort = React.useRef<AbortController | null>(null);
  React.useLayoutEffect(() => {
    current.current = draft;
    return () => { current.current = null; };
  }, [draft]);
  React.useEffect(() => () => abort.current?.abort(), []);
  const stale = !sameSelection(before, draft, editable(snapshot).map(t => t.account.id), target?.account.id);
  const apply = async (changes: Map<string, Source>) => {
    if (!changes.size || stale || !current.current) return;
    setChecking(true);
    setError(false);
    try {
      for (const s of new Map([...changes.values()].map(v => [videoKey(v), v])).values()) {
        if (!await available(s)) throw new Error('Output changed');
      }
      const latest = current.current;
      if (!latest || !sameSelection(before, latest, [...changes.keys()], target?.account.id)) return;
      const next = assignVideos(latest, changes);
      if (next !== latest) onChange(next);
      onClose();
    } catch { setError(true); }
    finally { setChecking(false); }
  };
  const close = () => {
    if (project && (busy || checking)) return;
    abort.current?.abort();
    current.current = null;
    onClose();
  };
  const disabled = checking || stale;
  return <PublishDialog title={w('versions')} size="lg" onClose={close} data={{ 'data-social-version-dialog': '' }}
    note={videoText(snapshot.source)}>
    {draft.source.projectId && <div className={styles.tabs}>
      <button type="button" data-social-version-local="" disabled={busy || checking} aria-pressed={!project}
        onClick={() => { setError(false); setProject(false); }}>{w('local')}</button>
      <button type="button" data-social-version-project="" disabled={busy || checking} aria-pressed={project}
        onClick={() => { setError(false); setProject(true); }}>{w('timeline')}</button>
    </div>}
    {(stale || error) && <p className={styles.warn} role="alert">{w(stale ? 'stale' : 'failed')}</p>}
    {project ? <ProjectVersions preview={Preview} draft={snapshot} disabled={disabled} onBusy={setBusy} onApply={apply} /> :
      <LocalVersions draft={snapshot} disabled={disabled} onApply={apply} onBusy={setBusy} abort={abort} onClose={close} />}
  </PublishDialog>;
}

export function Preview({ video, frame, fill, cover, label }: {
  video: Source; frame: string; fill: Fill; cover: string; label: string;
}) {
  const w = versionWords(useLanguage());
  const [ms, setMs] = React.useState(0);
  const [image, setImage] = React.useState<string | null>();
  const [coverRatio, setCoverRatio] = React.useState('');
  const last = Math.max(0, Math.floor((video.duration - 0.04) * 1000));
  React.useEffect(() => {
    let valid = true;
    const timer = window.setTimeout(async () => {
      try {
        const frame = await available(video) && valid && await media().frame(video.path, ms / 1000);
        const checked = frame && valid && await available(video);
        if (valid) setImage(checked && frame ? frame : null);
      } catch { if (valid) setImage(null); }
    }, 120);
    return () => { valid = false; window.clearTimeout(timer); };
  }, [ms, video]);
  const ratio = (frame || '16:9').split(/[:×]/).map(Number);
  const aspect = ratio[0] / ratio[1];
  return <div className={styles.preview} data-social-version-preview="">
    <div className={styles.views}>
      <div>
        <div className={styles.stage}>
          <div style={{ aspectRatio: aspect, width: 'min(100%, ' + 206 * aspect + 'px)' }}>
            {image ? <img alt={w('preview')} src={image} style={{ objectFit: fill }} /> :
              image === null ? <small>{w('unavailable')}</small> : <Loader2 size={16} className="animate-spin" />}
          </div>
        </div>
        <b>{w('preview')} · {frame || w('original')}</b>
      </div>
      <div>
        <div className={styles.stage}>
          {cover ? <img alt={w('cover')} src={cover} onLoad={e => setCoverRatio(frameOf({
            width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight,
          }))} /> : <small>{w('noCover')}</small>}
        </div>
        <b>{label}{cover && coverRatio && ' · ' + coverRatio}</b>
      </div>
    </div>
    <label className={styles.row}>
      <input type="range" min={0} max={last} value={ms} step={1} aria-label={w('sample')}
        onChange={event => setMs(event.target.valueAsNumber)} />
      <small>{(ms / 1000).toFixed(1)} / {video.duration.toFixed(1)} s</small>
    </label>
  </div>;
}

type LocalProps = {
  draft: Draft; disabled: boolean; onApply: (assignments: Map<string, Source>) => Promise<void>;
  onBusy: (value: boolean) => void; abort: React.MutableRefObject<AbortController | null>; onClose: () => void;
};

function LocalVersions({ draft, disabled, onApply, onBusy, abort, onClose }: LocalProps) {
  const lang = useLanguage();
  const w = versionWords(lang);
  const targets = editable(draft);
  const [choices, setChoices] = React.useState(() => defaultChoices(draft, draft.source, targets));
  const [active, setActive] = React.useState(targets[0]?.account.id);
  const [videos, setVideos] = React.useState(() => sourcesOf(draft));
  const [jobs, setJobs] = React.useState<HostSocialExport[]>([]);
  const [crops, setCrops] = React.useState(new Set<string>());
  const preference = 'openfilm.studio.framing.' + useOwner();
  const [plan, setPlan] = React.useState(() => {
    try { return readPlan(localStorage.getItem(preference)); }
    catch { return readPlan(null); }
  });
  const [saveError, setSaveError] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const selected = targets.find(t => t.account.id === active) ?? targets[0];
  const key = choices.get(active) ?? '';
  const video = videos.find(s => videoKey(s) === key) ?? draft.source;
  const groups = groupChoices(choices, crops);
  const outputs = groups.filter(g => isFrame(g.choice)).length;
  const group = groups.find(g => g.ids.includes(active))?.ids.length ?? 0;
  const fill = crops.has(active) ? 'cover' : 'contain';
  const different = groups.find(g => g.choice === key && g.fill !== fill);
  const setFill = (mode: Fill, ids = [active]) => {
    const next = new Set(crops);
    for (const id of ids) mode === 'cover' ? next.add(id) : next.delete(id);
    setCrops(next);
  };
  const recipe = planFor(draft, choices, crops);
  const remembered = [...recipe].every(([id, v]) => plan.get(id)?.frame === v.frame && plan.get(id)?.fill === v.fill);
  const savePlan = () => {
    const next = new Map([...plan, ...recipe]);
    try {
      localStorage.setItem(preference, JSON.stringify([...next]));
      setPlan(next);
      setSaveError(false);
    } catch { setSaveError(true); }
  };
  const preset = fromPlan(draft, plan);
  // An unapplied local pick in this dialog must also survive a preset.
  const matches = [...preset.choices].filter(([id]) => {
    const value = choices.get(id);
    return value && (isFrame(value) || value === videoKey(draft.source));
  });
  const reuse = () => {
    const next = new Set(crops);
    for (const [id] of matches) preset.crops.has(id) ? next.add(id) : next.delete(id);
    setCrops(next);
    setChoices(new Map([...choices, ...matches]));
    setActive(matches[0][0]);
    setFailed(false);
  };
  const lock = disabled || busy;
  const displayName = (t: Target) => [placementName(t, w) || platformLabel(t.account.platform, lang), t.account.label].filter(Boolean).join(' · ');

  React.useEffect(() => {
    let live = true;
    if (draft.source.projectId) void media().recent(draft.source.projectId)
      .then(items => { if (live) setJobs(items); }).catch(() => {});
    return () => { live = false; };
  }, [draft.source.projectId]);

  async function run(fn: (signal: AbortSignal) => Promise<void>) {
    if (abort.current || lock) return;
    const task = abort.current = new AbortController();
    setFailed(false);
    onBusy(true);
    setBusy(true);
    try { await fn(task.signal); }
    catch { if (!task.signal.aborted) setFailed(true); }
    finally {
      if (abort.current === task) {
        abort.current = null;
        setBusy(false);
        setProgress('');
        onBusy(false);
      }
    }
  }
  const pick = (id: string, value: string) => {
    setActive(id);
    setFailed(false);
    if (value === 'pick' || value.startsWith('export:')) {
      void run(async signal => {
        const item = value === 'pick' ? undefined : jobs[Number(value.slice(7))];
        const source = item ? await media().authorizeExport(item) : null;
        if (item && !source) throw new Error('Export missing');
        const path = source?.path ?? await media().pickVideo();
        if (!path || signal.aborted) return;
        const info = await media().inspect(path);
        signal.throwIfAborted();
        if (!info || path === draft.source.path && !sameFile(draft.source, info)) throw new Error('Cannot use video');
        const file: Source = { name: path.split(/[\\/]/).pop() || path, path, ...source, ...info };
        const key = videoKey(file);
        setFill('contain', [id]);
        if (!videos.some(s => videoKey(s) === key)) setVideos([...videos, file]);
        setChoices(new Map(choices).set(id, key));
      });
    } else {
      const choice = isFrame(value) ? value : videoKey(videos[Number(value)]);
      setFill('contain', [id]);
      setChoices(new Map(choices).set(id, choice));
    }
  };
  const apply = () => run(async signal => {
    const assigned = await resolveVideos({ choices, source: draft.source, videos, crops, signal, inspect: available,
      derive: async (frame, fill) => {
        setProgress(frame);
        const requestId = crypto.randomUUID();
        const stop = () => void media().cancelDerive(requestId).catch(() => {});
        signal.addEventListener('abort', stop, { once: true });
        try { return await media().derive({ source: draft.source, frame, fill, requestId }); }
        finally { signal.removeEventListener('abort', stop); }
      },
    });
    signal.throwIfAborted();
    await onApply(assigned);
  });
  if (!selected) return null;
  return <div className={styles.container}>
    <div className={styles.split}>
      <section aria-label={w('position')}>
        <div className={styles.head}><b>{w('position')}</b><b>{w('versions')}</b></div>
        {targets.map(t => {
          const id = t.account.id;
          const choice = choices.get(id) ?? '';
          const frame = recommendedFrame(t);
          return <div key={id} className={styles.channel} data-active={id === active}>
            <button type="button" aria-pressed={id === active} data-social-preview-video={id} onClick={() => setActive(id)}>
              <Channel platform={t.account.platform} />
              <span><b>{displayName(t)}</b><small>{w('suggested')} {frame}{isFrame(choice) && crops.has(id) && ' · ' + w('crop')}</small></span>
            </button>
            <select value={isFrame(choice) ? choice : videos.findIndex(v => videoKey(v) === choice)}
              data-social-version-for={id} aria-label={displayName(t) + ' · ' + w('versions')} disabled={lock}
              onFocus={() => setActive(id)} onChange={event => pick(id, event.target.value)}>
              <optgroup label={w('available')}>
                {videos.map((v, i) => <option key={i} value={i} disabled={!v.path}>
                  {!v.path ? w('missing') : i ? videoText(v) : [w('original'), frameOf(v)].filter(Boolean).join(' · ')}
                </option>)}
                <option value="pick">{w('localFile')}</option>
              </optgroup>
              <optgroup label={w('new')}>
                {frames.filter(f => f !== frameOf(draft.source)).map(f =>
                  <option key={f} value={f}>{w('new')} · {f}</option>)}
              </optgroup>
              {!!jobs.length && <optgroup label={w('recent')}>
                {jobs.map((job, i) => !videos.some(v => v.jobId === job.jobId) &&
                  <option key={job.jobId} value={'export:' + i}>{job.path.split(/[\\/]/).pop()} · {new Date(job.finishedAt).toLocaleString(lang)}</option>)}
              </optgroup>}
            </select>
          </div>;
        })}
        <div className={styles.presets}>
          {!!recipe.size && <button type="button" className={styles.action} data-social-remember-frames=""
            disabled={lock || remembered} onClick={savePlan}>{w(remembered ? 'remembered' : 'remember')}</button>}
          {!!matches.length && !remembered && <button type="button" className={styles.link} data-social-reuse-frames=""
            disabled={lock} onClick={reuse}>{w('preset', matches.length)}</button>}
        </div>
        {!!recipe.size && <small>{w(saveError ? 'preferenceError' : 'presetsNote')}</small>}
      </section>
      <section className={styles.right}>
        <div className={styles.row}><b className={styles.grow}>{displayName(selected)}</b>
          {group > 1 && <small>{w('shared', group)}</small>}</div>
        <Preview key={videoKey(video)} video={video} frame={isFrame(key) ? key : frameOf(video)} fill={isFrame(key) ? fill : 'contain'}
          cover={copyFor(draft, selected).cover} label={w(Object.hasOwn(selected.overrides, 'cover') ? 'customCover' : 'sharedCover')} />
        {isFrame(key) && <>
          <div className={styles.tabs}>
            {(['contain', 'cover'] as const).map(mode => <button key={mode} type="button" data-social-fill={mode}
              disabled={lock} aria-pressed={fill === mode} onClick={() => setFill(mode)}>{w(mode === 'cover' ? 'crop' : 'fit')}</button>)}
          </div>
          {different && <button type="button" data-social-sync-fill="" className={styles.link}
            disabled={lock} onClick={() => setFill(fill, different.ids)}>{w('sync', different.ids.length)}</button>}
          <small className={fill === 'cover' ? styles.warn : undefined}>{w(fill === 'cover' ? 'cropNote' : 'fitNote')}</small>
        </>}
      </section>
    </div>
    {failed && <p role="alert" className={styles.warn}>{w('failed')}</p>}
    <footer className={styles.row}>
      <span className={styles.grow} aria-live="polite">
        {busy ? w('progress') + ' ' + progress : [w('reused', groups.length - outputs), w('outputs', outputs)].join(' · ')}
      </span>
      <button type="button" className={styles.action} onClick={onClose}>{w('cancel')}</button>
      <button type="button" className={styles.primary} disabled={lock} data-social-apply-versions="" onClick={apply}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Film size={15} />}
        {w(outputs ? 'generate' : 'apply')}
      </button>
    </footer>
  </div>;
}
