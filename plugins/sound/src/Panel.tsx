import * as React from 'react';
import { AudioLines, Check, ChevronDown, CircleAlert, Disc3, Headphones, LockKeyhole, Mic, Music2, Pause,
  Play, Radio, RotateCcw, ScanLine, SlidersHorizontal, VolumeX, WandSparkles, Waves, X } from 'lucide-react';
import { pluginApi, type ProjectFile } from 'openfilm/studio';
import { usePageInFront, useProject, useT } from 'openfilm/studio/react';
import { MenuSelect } from 'openfilm/studio/ui';
import type { CutState, cut, CutChange } from 'openfilm/workbench/cut';
import { defaults, inRange, mixOf, roles, rowsOf, type Analysis, type Range, type Readings,
  type Role, type Row, type Settings } from './lib/mix';
import { Monitor, Ribbon, Slider, stamp } from './Monitor';
import { RepairPanel } from './RepairPanel';
import './sound.css';
import './repair.css';

type Props = { editor: typeof cut; plugin: string; now: CutState };
type Words = (key: string) => string;
const icons = { voice: Mic, music: Music2, sfx: AudioLines, ambience: Waves, mixed: Disc3 };
const original: CutChange[] = [];
const noFiles: ProjectFile[] = [];

/** Key by source range and revision. Moving a clip reuses its analysis, trimming it remeasures just that range. */
function useAnalysis(plugin: string, project: string, files: readonly ProjectFile[], rows: Row[], run: number) {
  const cache = React.useRef(new Map<string, Analysis>());
  const request = React.useMemo(() => {
    const modified = new Map(files.map(f => [f.path, f.mtimeMs]));
    const sources = new Map<string, string>();
    for (const c of rows) if (!c.muted) sources.set(c.sourceKey, JSON.stringify([c.sourceKey,
      modified.get(c.measuredSrc), modified.get(c.src), modified.get(c.src.replace(/\.[^./]+$/, '.vtt'))]));
    return JSON.stringify([...sources].sort());
  }, [files, rows]);
  const [scan, setScan] = React.useState<{ request: string; run: number; n: number; data?: Readings }>();
  React.useEffect(() => {
    if (!run) { setScan(undefined); cache.current.clear(); return; }
    const task = new AbortController();
    const api = pluginApi(plugin, { project });
    const queue: [string, string][] = JSON.parse(request);
    const data: Readings = new Map();
    let i = 0;
    const worker = async () => {
      while (i < queue.length && !task.signal.aborted) {
        const [key, revision] = queue[i++];
        let reading = cache.current.get(revision);
        if (!reading) {
          try {
            reading = await api.post<Analysis>('projects/' + encodeURIComponent(project) + '/analyze', JSON.parse(key), task.signal);
            if (task.signal.aborted) return;
            cache.current.set(revision, reading);
          } catch { if (task.signal.aborted) return; }
        }
        data.set(key, reading ?? null);
        if (!task.signal.aborted) setScan({ request, run, n: data.size });
      }
    };
    void Promise.all([worker(), worker()]).then(() => {
      if (!task.signal.aborted) setScan({ request, run, n: data.size, data });
    });
    return () => task.abort();
  }, [run, plugin, project, request]);
  return scan?.request === request && scan.run === run ? scan : undefined;
}

function Controls({ w, setup, change, music }: { w: Words; setup: Settings; change: (v: Settings) => void; music: boolean }) {
  const patch = (v: Partial<Settings>) => change({ ...setup, ...v });
  return <div className="sm-controls">
    <label className="sm-toggle"><span>{w('match')}</span><input type="checkbox" role="switch" checked={setup.match}
      onChange={e => patch({ match: e.target.checked })} /></label>
    <Slider label={w('target')} min={-30} max={-14} unit="dBFS" disabled={!setup.match}
      value={setup.targetDb} change={targetDb => patch({ targetDb })} />
    <Slider label={w('clean')} min={0} max={100} unit="%" value={setup.clean} change={clean => patch({ clean })} />
    <p>{w('cleanupHint')}</p>
    {music && <>
      <Slider label={w('duck')} min={0} max={24} unit="dB" value={setup.duckDb} change={duckDb => patch({ duckDb })} />
      <Slider label={w('release')} min={150} max={1500} step={50} unit="ms" disabled={!setup.duckDb}
        value={setup.releaseMs} change={releaseMs => patch({ releaseMs })} />
    </>}
    <button className="sm-reset" type="button" onClick={() => change(defaults)}><RotateCcw />{w('reset')}</button>
  </div>;
}

function RoleRow({ c, w, change, skip, delta, seek }: {
  c: Row; w: Words; change: (role: Role) => void; skip?: boolean; delta?: number; seek: () => void;
}) {
  const Icon = c.muted ? VolumeX : c.locked ? LockKeyhole : icons[c.role];
  const note = c.muted ? w('muted') : c.locked ? w('locked') : c.reading === null ? w('unavailable') : skip ? w('protected') : '';
  return <div className="sm-clip" data-muted={c.muted} data-role={c.role}>
    <button type="button" className="sm-clip-name" title={c.src} onClick={seek}>
      <span className="sm-mark"><Icon /></span>
      <span className="sm-info"><strong>{c.title || c.src}</strong>
        <small>{stamp(c.startMs)}{note ? '  ·  ' + note : delta != null ? '  ·  ' + (delta > 0 ? '+' : '') + delta.toFixed(1) + ' dB' : ''}</small>
      </span>
    </button>
    <div className="sm-role">
      <MenuSelect label={w('choose').replace('{clip}', c.title || c.src)} data-sound-role={c.id}
        value={c.role} disabled={c.locked || c.muted} onPick={role => change(role as Role)} menuWidth="content"
        groups={[{ choices: roles.map(value => ({ value, label: w(value) })) }]} />
    </div>
  </div>;
}

export function SoundPanel({ editor, plugin, now }: Props) {
  const t = useT();
  const [repair, setRepair] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  return <>
    <div className="sm-modes" role="group" aria-label={t('plugin.sound.chooseSound')}>
      <button type="button" aria-pressed={!repair} disabled={saving} onClick={() => setRepair(false)} data-sound-mix-mode="">
        <AudioLines />{t('plugin.sound.mixMode')}
      </button>
      <button type="button" aria-pressed={repair} disabled={saving} onClick={() => setRepair(true)} data-sound-repair-mode="">
        <WandSparkles />{t('plugin.sound.repairMode')}
      </button>
    </div>
    <div hidden={repair}><MixPanel editor={editor} plugin={plugin} now={now} shown={!repair} /></div>
    {repair && <RepairPanel editor={editor} plugin={plugin} now={now} setSaving={setSaving} />}
  </>;
}

function MixPanel({ editor, plugin, now, shown }: Props & { shown: boolean }) {
  const t = useT(), w: Words = k => t('plugin.sound.' + k);
  const project = useProject(now.projectId);
  const visible = usePageInFront(now.projectId) && project?.shown === 'cut' && shown;
  const [run, setRun] = React.useState(0);
  const [selected, select] = React.useState(false);
  const [setup, setSetup] = React.useState(defaults);
  const [overrides, setRoles] = React.useState(new Map<string, Role>());
  const [advanced, expand] = React.useState(false);
  const controls = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (advanced) controls.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [advanced]);
  const [all, showAll] = React.useState(false);
  const [enhanced, setEnhanced] = React.useState(true);
  const [working, setWorking] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 3500);
    return () => window.clearTimeout(timer);
  }, [message]);
  const selection = selected && now.clips.length > 0;
  const from = selection ? Math.min(...now.clips.map(c => c.startMs)) : 0;
  const to = selection ? Math.max(...now.clips.map(c => c.endMs)) : Math.max(1, ...now.audio.map(c => c.endMs));
  const span: Range = React.useMemo(() => [from, to], [from, to]);
  const range = selection ? span : undefined;
  const files = project?.files ?? noFiles;
  const sources = React.useMemo(() => new Set(files.map(f => f.path)), [files]);
  const base = React.useMemo(() => rowsOf({ audio: now.audio, film: now.film }, new Map(), overrides, sources)
    .filter(c => inRange(c, range)), [now.audio, now.film, overrides, range, sources]);
  const scan = useAnalysis(plugin, now.projectId, files, base, shown ? run : 0);
  const rows = React.useMemo(() => scan?.data
    ? rowsOf({ audio: now.audio, film: now.film }, scan.data, overrides, sources).filter(c => inRange(c, range))
    : base, [now.audio, now.film, overrides, scan?.data, base, range, sources]);
  const result = React.useMemo(() => scan?.data ? mixOf(rows, setup, range) : null, [rows, setup, range, scan?.data]);
  const active = React.useMemo(() => rows.filter(c => !c.muted), [rows]);
  const total = React.useMemo(() => new Set(active.map(c => c.sourceKey)).size, [active]);
  const busy = !!run && !result;
  const failed = !!result && result.failed > 0 && result.failed === active.length;
  const ready = result && !failed && total > 0 ? result : null;
  const audition = ready && enhanced && visible ? ready.preview : original;
  const backing = new Set(active.filter(c => c.role !== 'voice').map(c => c.role));
  React.useEffect(() => {
    if (!visible || editor.state()?.projectId !== now.projectId) return;
    editor.previewAudio(audition.length ? audition : null);
  }, [audition, visible, editor, now.projectId]);
  React.useEffect(() => () => {
    if (visible && editor.state()?.projectId === now.projectId) editor.previewAudio(null);
  }, [editor, now.projectId, visible]);

  const begin = () => { setRun(n => n + 1); setError(''); setMessage(''); setEnhanced(true); };
  const discard = () => { setRun(0); setError(''); setMessage(''); setRoles(new Map()); setEnhanced(true); };
  const apply = async () => {
    if (!ready?.edits.length || working) return;
    const current = editor.state();
    if (!visible || current?.projectId !== now.projectId || current.film !== now.film) { setError(w('changed')); return; }
    setWorking(true);
    try {
      const problem = await editor.edit(ready.edits);
      if (problem) { setError(problem); return; }
      discard(); setMessage(w('done'));
    } catch (e) { setError(e instanceof Error ? e.message : w('failed')); }
    finally { setWorking(false); }
  };
  const suggestion = () => { if (ready) editor.play(ready.previewMs); };
  const toggle = () => {
    if (now.playing) editor.pause();
    else if (now.timeMs <= from || now.timeMs >= to - 50) suggestion();
    else editor.play();
  };
  const changeSetup = (v: Settings) => { setSetup(v); setEnhanced(true); setMessage(''); };
  const hearVoice = ready?.voices.length ?? 0;
  const mixed = active.filter(c => c.role === 'mixed' && !c.locked && c.reading?.ranges.length);
  const offerDialogue = !hearVoice && mixed.length === 1 ? mixed[0] : null;
  const changeRole = (id: string, role: Role) => {
    setRoles(prev => new Map(prev).set(id, role)); setEnhanced(true); setMessage('');
  };
  const status = failed ? w('failed') : !total ? w(rows.length ? 'silent' : 'empty')
    : ready?.failed ? w('partial').replace('{n}', String(ready.failed))
    : ready && !hearVoice ? w('noVoice') : ready && !ready.preview.length ? w('unchanged')
    : ready?.voices.some(c => c.reading?.method === 'energy') ? w('energy') : '';

  return <div className="sm-panel" data-sound-panel="" data-advanced={advanced} onKeyDown={e => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) e.stopPropagation();
  }}>
    <fieldset disabled={working}>
      <div className="sm-header"><h3><Mic />{w('title')}</h3>
        {now.clips.length ? <div className="sm-scope">
          <MenuSelect label={w('selectionHint')} data-sound-scope="" menuWidth="content" disabled={working}
            value={selection ? 'selection' : 'all'} onPick={value => { select(value === 'selection'); setMessage(''); }}
            groups={[{ choices: [{ value: 'all', label: w('all') }, { value: 'selection', label: w('selection') }] }]} />
        </div> : <span className="sm-local"><Radio />{w('local')}</span>}
      </div>
      {selection && <p>{w('selectionHint')}</p>}
      {ready ? <>
        <div className="sm-player">
          <div className="sm-transport">
            <button className="sm-play" type="button" aria-label={w(now.playing ? 'pause' : 'play')} onClick={toggle} data-sound-play="">
              {now.playing ? <Pause /> : <Play />}
            </button>
            <span className="sm-clock">{stamp(now.timeMs)} <span>/ {stamp(to)}</span></span>
            {!!ready.preview.length && <button className="sm-jump" type="button" title={w('listen')} aria-label={w('listen')} onClick={suggestion}>
              <ScanLine /><span>{w('time')}</span>{stamp(ready.previewMs)}
            </button>}
          </div>
          <Monitor rows={rows} edits={audition} span={span} time={now.timeMs} seek={editor.seek} label={w('seek')} />
          <div className="sm-key">
            {active.some(c => c.role === 'voice') && <span>{w('voice')}</span>}
            {!!backing.size && <span className="sm-bed">{w(backing.size === 1 ? [...backing][0] : 'other')}</span>}
          </div>
        </div>
        {!!ready.preview.length && <div className="sm-ab" role="group" aria-label={w('listen')}>
          <button type="button" data-sound-before="" aria-pressed={!enhanced} onClick={() => setEnhanced(false)}>{w('before')}</button>
          <button type="button" data-sound-after="" aria-pressed={enhanced} onClick={() => setEnhanced(true)}>{w('after')}</button>
        </div>}
        <div className="sm-actions">
          {offerDialogue && !ready.edits.length
            ? <button type="button" className="sm-primary" onClick={() => changeRole(offerDialogue.id, 'voice')}><Mic />{w('asVoice')}</button>
            : <button type="button" className="sm-primary" disabled={!ready.edits.length}
              onClick={() => void apply()} data-sound-apply=""><Check />{w(working ? 'saving' : ready.preview.length || !ready.edits.length ? 'apply' : 'saveRoles')}</button>}
          <button type="button" className="sm-close" title={w('discard')} aria-label={w('discard')} onClick={discard}><X /></button>
        </div>
      </> : <>
        <div className="sm-cover"><Ribbon busy={busy} />{total > 0 && <p>{w('intro')}</p>}</div>
        {total > 0 && (busy ? <div className="sm-busy" role="status">
          <span>{w('analyzing').replace('{n}', String(scan?.n ?? 0)).replace('{total}', String(total))}</span>
          <button onClick={discard} type="button">{w('cancel')}</button>
          <progress max={total} value={scan?.n ?? 0} />
        </div> : <button className="sm-primary" type="button" data-sound-analyze="" onClick={begin}>
          <Headphones />{w(failed ? 'retry' : 'analyze')}</button>)}
      </>}
      <div role="status" className="sm-status">
        {message && <p className="sm-ok"><Check />{message}</p>}
        {error && <p className="sm-error"><CircleAlert />{error}</p>}
        {status && <p>{status}</p>}
      </div>
      {total > 0 && <div className="sm-part" ref={controls}>
        <button className="sm-fold" type="button" aria-expanded={advanced} onClick={() => expand(v => !v)} data-sound-fine="">
          <SlidersHorizontal />{w('detail')}<ChevronDown />
        </button>
        {advanced && <Controls w={w} setup={setup} change={changeSetup} music={rows.some(c => c.role === 'music')} />}
      </div>}
      {rows.length > 0 && <div className="sm-part">
        <div className="sm-heading"><h4>{w('roles')}</h4><span>{w('count').replace('{n}', String(rows.length))}</span></div>
        {(all ? rows : rows.slice(0, 5)).map(c => <RoleRow key={c.id} c={c} w={w} delta={ready?.deltas.get(c.id)}
          skip={ready?.protectedIds.has(c.id)} seek={() => editor.seek(Math.max(from, c.startMs))}
          change={role => changeRole(c.id, role)} />)}
        {rows.length > 5 && <button className="sm-more" type="button" onClick={() => showAll(v => !v)}>
          {all ? w('less') : w('more').replace('{n}', String(rows.length - 5))}</button>}
      </div>}
    </fieldset>
  </div>;
}
