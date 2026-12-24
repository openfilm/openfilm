import * as React from 'react';
import { Check, ChevronDown, CircleAlert, House, Leaf, LoaderCircle, Mic, Radio, RotateCcw,
  ScanLine, SlidersHorizontal, WandSparkles, Wind, X } from 'lucide-react';
import { audioRepairOf, type AudioRepair } from '@openfilm/film/page';
import { pluginApi } from 'openfilm/studio';
import { usePageInFront, useProject, useT } from 'openfilm/studio/react';
import type { CutAudioClip, cut, CutState } from 'openfilm/workbench/cut';
import { Audition } from './lib/audition';
import { passage, profiles, sourceWindow, unpack, type Preview, type RepairSettings, type Sample, type Channel } from './lib/repair';
import { RepairArt, RepairMonitor } from './RepairMonitor';
import { Slider, stamp } from './Monitor';

type Props = { editor: typeof cut; plugin: string; now: CutState; setSaving: (value: boolean) => void };
type Words = (key: string) => string;
type Scene = keyof typeof profiles;
const scenes: Record<Scene, typeof Mic> = { natural: Leaf, indoor: House, outdoor: Wind };
const same = (a: RepairSettings, b: RepairSettings) =>
  a.denoise === b.denoise && a.room === b.room && a.wind === b.wind && a.declip === b.declip;
const dspKey = (v: RepairSettings) => [v.wind, v.room, v.declip].join('/');
const uiError = (e: unknown) => {
  const code = (e as {status?: number})?.status;
  return code === 409 ? 'repairStale' : code === 413 ? 'repairSize' : code === 415 ? 'repairChannels'
    : code === 507 ? 'repairSpace' : 'repairFailed';
};

export function RepairPanel({ editor, plugin, now, setSaving }: Props) {
  const t = useT(), w: Words = k => t('plugin.sound.' + k);
  const project = useProject(now.projectId);
  const visible = usePageInFront(now.projectId) && project?.shown === 'cut';
  const [manual, choose] = React.useState('');
  const [rendering, setRendering] = React.useState(false);
  const save = React.useCallback((yes: boolean) => { setRendering(yes); setSaving(yes); }, [setSaving]);
  const available = React.useMemo(() => now.audio.filter(c => !c.locked && !c.muted && c.endMs > c.startMs), [now.audio]);
  const selected = available.find(c => now.clips.some(s => s.id === c.id));
  React.useEffect(() => { if (!rendering) choose(''); }, [selected?.id]);
  const chosen = available.find(c => c.id === manual) ?? selected ??
    available.find(c => c.role === 'voice') ?? available.find(c => c.kind === 'video') ?? available[0];
  const clip = now.film?.tracks.flatMap(track => track.clips).find(c => c.id === chosen?.id);
  const repair = audioRepairOf(clip);
  const missing = !!repair && !!project?.files.length && !project.files.some(f => f.path === repair.src);
  return <div className="sm-panel sr-panel" data-repair-panel="" onKeyDown={e => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) e.stopPropagation();
  }}>
    <div className="sm-header"><h3><Mic />{w('chooseSound')}</h3><span className="sm-local"><Radio />{w('localRepair')}</span></div>
    {chosen ? <>
      <label className="sr-source">
        <select value={chosen.id} onChange={e => choose(e.target.value)} disabled={rendering} data-repair-source=""
          title={chosen.src} aria-label={w('chooseSound')}>
          {available.map(c => <option value={c.id} key={c.id}>{c.title || c.src}  ·  {stamp(c.startMs)}</option>)}
        </select>
        <ChevronDown aria-hidden />
      </label>
      <ClipRepair key={JSON.stringify([chosen.id, chosen.src, chosen.stream, chosen.inMs, chosen.endMs - chosen.startMs, chosen.speed, repair?.src])}
        {...{ editor, plugin, now, setSaving: save, chosen, repair, missing, visible, w }} />
    </> : <div className="sm-cover"><RepairArt busy={false} /><p>{w(now.audio.length ? 'repairBlocked' : 'empty')}</p></div>}
  </div>;
}

function ClipRepair({ editor, plugin, now, setSaving, chosen, repair, missing, visible, w }: Props & {
  chosen: CutAudioClip; repair: AudioRepair | null; missing: boolean; visible: boolean; w: Words;
}) {
  const [player] = React.useState(() => new Audition());
  const [sample, setSample] = React.useState<Sample & { from: number; key: string }>();
  const [mode, monitor] = React.useState<Channel>('cleanedSound');
  const initial = { ...profiles.natural, ...repair?.settings };
  const [settings, change] = React.useState<RepairSettings>(initial);
  const [expanded, expand] = React.useState(false);
  const [busy, setBusy] = React.useState<'preview' | 'render' | 'commit'>();
  const [error, setError] = React.useState('');
  const [percent, progress] = React.useState(0);
  const task = React.useRef<AbortController | null>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const open = React.useRef(false);
  const panel = React.useRef<HTMLDivElement>(null);
  const { projectId } = now;
  const api = React.useMemo(() => pluginApi(plugin, { project: projectId }), [projectId, plugin]);
  const prefix = 'projects/' + encodeURIComponent(projectId) + '/repair-';
  const source = { src: chosen.src, stream: chosen.stream };
  const active = !!sample && sample.key === dspKey(settings);
  const saving = busy === 'render' || busy === 'commit';
  const identical = !!repair && !missing && same(initial, settings);
  const long = (chosen.endMs - chosen.startMs) * chosen.speed > passage * 1000;
  const pauseCut = () => { if (editor.state()?.playing) editor.pause(); };

  React.useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      window.clearTimeout(timer.current);
      task.current?.abort();
      player.dispose();
      setSaving(false);
    };
  }, [player, setSaving]);
  React.useEffect(() => {
    if (now.playing || !visible) player.pause();
    if (!visible && !saving) { window.clearTimeout(timer.current); task.current?.abort(); setBusy(undefined); }
  }, [player, visible, now.playing, saving]);
  React.useEffect(() => {
    const quiet = () => { if (document.hidden) player.pause(); };
    document.addEventListener('visibilitychange', quiet);
    return () => document.removeEventListener('visibilitychange', quiet);
  }, [player]);
  React.useEffect(() => { player.mix(mode, settings.denoise); }, [player, mode, settings.denoise]);
  React.useEffect(() => {
    if (expanded) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);

  const cancel = () => {
    window.clearTimeout(timer.current);
    task.current?.abort();
    player.pause();
    setBusy(undefined); setSaving(false); setError('');
    if (!saving) setSample(undefined);
  };
  const listen = async (value: RepairSettings, update = false) => {
    task.current?.abort();
    const request = task.current = new AbortController();
    const range = update && sample ? { from: sample.from, to: sample.from + sample.duration } : sourceWindow(chosen, now.timeMs);
    setBusy('preview'); setError('');
    try {
      if (!update) {
        progress(0);
        pauseCut(); player.pause(); player.prepare(); monitor('cleanedSound');
      }
      const result = await api.post<Preview>(prefix + 'preview', { ...source, ...range, settings: value }, request.signal);
      if (request.signal.aborted || !open.current) return;
      const next = unpack(result);
      const autoplay = !document.hidden && !editor.state()?.playing && (!update || player.playing);
      player.set(next, autoplay, update ? Math.min(player.time, next.duration) : 0);
      setSample({ ...next, from: range.from, key: dspKey(value) });
    } catch (e) {
      if (!request.signal.aborted) { setError(w(uiError(e))); player.pause(); }
    } finally {
      if (!request.signal.aborted) setBusy(undefined);
    }
  };
  const adjust = (value: RepairSettings) => {
    change(value); setError('');
    if (mode === 'originalSound') monitor('cleanedSound');
    if (!sample || dspKey(settings) === dspKey(value)) return;
    window.clearTimeout(timer.current);
    task.current?.abort();
    if (sample.key === dspKey(value)) { setBusy(undefined); return; }
    setBusy('preview');
    timer.current = window.setTimeout(() => void listen(value, true), 320);
  };
  const apply = async (restore: boolean) => {
    if (busy || (!restore && (!sample || !active))) return;
    const request = task.current = new AbortController();
    const ticket = crypto.randomUUID();
    let stop: (() => void) | undefined;
    player.pause(); pauseCut(); setSaving(true); setError(''); progress(0);
    try {
      let value: AudioRepair | null = null;
      if (!restore && sample) {
        setBusy('render');
        stop = api.events(projectId, data => {
          const event = data as { ticket: string; duration: number; seconds: number };
          if (event?.ticket === ticket && event.duration > 0) progress(Math.min(99, Math.round(100 * event.seconds / event.duration)));
        });
        const result = await api.post<{src: string}>(prefix + 'render',
          { ...source, settings, revision: sample.revision, ticket }, request.signal);
        value = { src: result.src, source: chosen.src, stream: chosen.stream, settings };
      }
      if (!open.current || request.signal.aborted) return;
      const state = editor.state();
      const target = state?.audio.find(c => c.id === chosen.id);
      const current = state?.film?.tracks.flatMap(t => t.clips).find(c => c.id === chosen.id);
      if (state?.projectId !== projectId || !target || target.locked || target.muted || target.src !== chosen.src ||
        target.stream !== chosen.stream || audioRepairOf(current)?.src !== repair?.src) { setError(w('changed')); return; }
      setBusy('commit');
      const problem = await editor.edit([{ clip: chosen.id, prop: 'audioRepair', value }]);
      if (problem && open.current) setError(problem);
    } catch (e) {
      if (!request.signal.aborted && open.current) setError(w(uiError(e)));
    } finally {
      stop?.();
      if (!request.signal.aborted && open.current) { setBusy(undefined); setSaving(false); }
    }
  };
  const wait = saving || (busy === 'preview' && !sample);
  return <>
    {repair && <div className="sr-saved">
      {missing ? <p className="sm-error">{w('repairMissing')}</p> : <span><Check />{w('repairApplied')}</span>}
      <button type="button" onClick={() => void apply(true)} disabled={!!busy} data-repair-restore=""><RotateCcw />{w('undoRepair')}</button>
    </div>}
    {sample ? <RepairMonitor {...{ player, sample, mode, w, pauseCut }} from={sample.from} strength={settings.denoise} setMode={monitor} />
      : <div className="sr-cover"><RepairArt busy={!!busy} /><p>{w('repairLead')}</p></div>}
    {wait ? <div className="sm-busy" role="status">
      <span>{w(busy === 'preview' ? 'repairWait' : busy === 'commit' ? 'saving' : 'repairWrite')}{percent ? ' ' + percent + '%' : ''}</span>
      {busy !== 'commit' && <button type="button" data-repair-cancel="" onClick={cancel}>{w('cancel')}</button>}
      <progress max={100} value={percent || undefined} />
    </div> : sample ? <div className="sm-actions">
      <button type="button" className="sm-primary" disabled={!!busy || (!error && (identical || !Object.values(settings).some(Boolean)))}
        data-repair-apply="" onClick={() => error || !active ? void listen(settings) : void apply(false)}>
        {busy ? <LoaderCircle className="sr-spin" /> : <Check />}{w(busy ? 'repairUpdating' : error || !active ? 'newPreview' : 'repairApply')}
      </button>
      <button type="button" aria-label={w('discard')} title={w('discard')} className="sm-close" onClick={cancel}><X /></button>
    </div> : <button type="button" className="sm-primary" data-repair-preview="" onClick={() => void listen(settings)}>
      <WandSparkles />{w(repair ? 'newPreview' : 'repairNow')}</button>}
    <div className="sm-status" role="status">
      {error && <p className="sm-error"><CircleAlert />{error}</p>}
      {!error && !wait && <p>{w(!sample ? 'repairClipHint' : mode === 'residual' ? 'repairListen' : identical ? 'repairSame' : 'repairMedia')}</p>}
    </div>
    {long && sample && <button type="button" className="sm-reset sr-jump" disabled={!!busy}
      onClick={() => void listen(settings)}><ScanLine />{w('previewAt')} · {stamp(sourceWindow(chosen, now.timeMs).from * 1000)}</button>}
    <fieldset disabled={wait} className="sr-controls">
      <div className="sm-heading"><h4>{w('repairPreset')}</h4>
        {!same(settings, profiles.natural) && <button type="button" className="sm-reset" onClick={() => adjust(profiles.natural)}><RotateCcw />{w('reset')}</button>}
      </div>
      <div className="sr-presets">
        {(Object.keys(scenes) as Scene[]).map(id => {
          const Icon = scenes[id];
          return <button type="button" key={id} data-repair-preset={id} aria-pressed={same(settings, profiles[id])}
            onClick={() => adjust(profiles[id])}><Icon />{w(id)}</button>;
        })}
      </div>
      <Slider label={w('noiseAmount')} value={settings.denoise} min={0} max={100} unit="%"
        change={denoise => adjust({ ...settings, denoise })} />
      <p>{w('repairSceneHelp')}</p>
      <div className="sm-part" ref={panel}>
        <button className="sm-fold" type="button" aria-expanded={expanded} onClick={() => expand(v => !v)} data-repair-fine="">
          <SlidersHorizontal />{w('repairMore')}<ChevronDown />
        </button>
        {expanded && <div className="sm-controls">
          {(['wind','room','declip'] as const).map(k => <Slider key={k} label={w(k + 'Amount')} value={settings[k]}
            min={0} max={100} unit="%" change={n => adjust({ ...settings, [k]: n })} />)}
          <p>{w('repairDetail')}</p>
        </div>}
      </div>
    </fieldset>
  </>;
}
