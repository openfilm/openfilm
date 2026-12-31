import * as React from 'react';
import { Pause, Play } from 'lucide-react';
import { filmReceipt, audioRepairOf, type AudioRepair } from '@openfilm/film/page';
import { keepsakeScope, pluginApi } from 'openfilm/studio';
import { usePageInFront, useProject, useT } from 'openfilm/studio/react';
import { Fold, Note, Progress, Segmented, SliderField, ToggleRow, fieldStyles, type CutAudioClip, type CutState, type cut } from 'openfilm/workbench/cut';
import { applyRepair, applyingKey, forget, keepRepair, useApplying, wentWrong } from './lib/applying';
import { Audition } from './lib/audition';
import { channels, profiles, RepairComparison, sourceWindow, unpack, type Channel, type Preview, type RepairSettings, type Sample, type Scene } from './lib/repair';

type Props = { editor: typeof cut; plugin: string; now: CutState };

const same = (a: RepairSettings, b: RepairSettings) => a.denoise === b.denoise && a.room === b.room && a.wind === b.wind && a.declip === b.declip;
/** What is worked out again on the server when it changes; how strong the voice is taken out is mixed here. */
const made = (v: RepairSettings) => [v.wind, v.room, v.declip].join('/');

/**
 * AI repair of the recording a clip plays: turned on, a passage of it at the playhead is heard repaired at once; the
 * scene and the strengths are tried on that, and Apply repairs the whole recording for this clip. Off: the recording
 * as it was.
 */
export function RepairRow({ editor, plugin, now }: Props) {
  const project = useProject(now.projectId);
  const chosen = now.audio.find((c) => c.id === now.clips[0]?.id);
  if (!chosen) return null;
  const repair = audioRepairOf(now.film?.tracks.flatMap((track) => track.clips).find((c) => c.id === chosen.id));
  const missing = !!repair && !!project?.files.length && !project.files.some((f) => f.path === repair.src);
  return <ClipRepair key={JSON.stringify([chosen.id, chosen.src, chosen.stream, chosen.inMs, chosen.endMs - chosen.startMs, chosen.speed, repair?.src])}
    {...{ editor, plugin, now, chosen, repair, missing }} />;
}

function ClipRepair({ editor, plugin, now, chosen, repair, missing }: Props & { chosen: CutAudioClip; repair: AudioRepair | null; missing: boolean }) {
  const t = useT(), w = (key: string) => t(`plugin.sound.${key}`);
  const { projectId } = now;
  const project = useProject(projectId);
  const visible = usePageInFront(projectId) && project?.shown === 'cut';
  const applying = useApplying(applyingKey(projectId, chosen.id));
  const [, heard] = React.useReducer((n: number) => n + 1, 0);
  const [player] = React.useState(() => new Audition());
  const [trying, setTrying] = React.useState(false);
  const [sample, setSample] = React.useState<(Sample & { from: number; made: string }) | null>(null);
  const [mode, setMode] = React.useState<Channel>('cleanedSound');
  const saved: RepairSettings = { ...profiles.natural, ...repair?.settings };
  const [settings, setSettings] = React.useState(saved);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const task = React.useRef<AbortController | null>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const api = React.useMemo(() => pluginApi(plugin, { project: projectId }), [projectId, plugin]);

  React.useEffect(() => {
    player.changed = heard;
    return () => { window.clearTimeout(timer.current); task.current?.abort(); player.dispose(); };
  }, [player]);
  /* one sound at a time: the film playing, or another page in front, stops it */
  React.useEffect(() => { if (now.playing || !visible) player.pause(); }, [player, now.playing, visible]);
  React.useEffect(() => { player.mix(mode, settings.denoise); }, [player, mode, settings.denoise]);

  /* Hearing the removed sound and then the result belongs to the same sample and settings. Neither a
     mode click nor a suspended audio clock is a listen. Only a successful full repair can consume this. */
  const [comparison] = React.useState(() => new RepairComparison());
  const settingKey = JSON.stringify(settings);
  const audible = player.playing && visible;
  React.useEffect(() => {
    const scope = keepsakeScope();
    if (!scope || !audible || !sample || !document.hasFocus() || mode === 'originalSound') return;
    const from = player.time;
    const timer = window.setTimeout(() => {
      if (scope !== keepsakeScope() || document.hidden || !document.hasFocus()) return;
      comparison.heard(mode, sample, scope, settingKey, player.time - from);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [audible, comparison, mode, player, sample, settingKey]);
  const quiet = () => { window.clearTimeout(timer.current); task.current?.abort(); player.pause(); setLoading(false); setError(''); forget(applyingKey(projectId, chosen.id)); };
  /** A passage at the playhead (or the one listened to, worked out again), heard. */
  const listen = async (value: RepairSettings, again = false) => {
    task.current?.abort();
    const request = task.current = new AbortController();
    const range = again && sample ? { from: sample.from, to: sample.from + sample.duration } : sourceWindow(chosen, now.timeMs);
    setLoading(true);
    setError('');
    if (!again) { editor.pause(); player.pause(); player.prepare(); }
    try {
      const said = await api.post<Preview>(`projects/${encodeURIComponent(projectId)}/repair-preview`, { src: chosen.src, stream: chosen.stream, ...range, settings: value }, request.signal);
      if (request.signal.aborted) return;
      const next = unpack(said);
      player.set(next, !document.hidden && !editor.state()?.playing && (!again || player.playing), again ? Math.min(player.time, next.duration) : 0);
      setSample({ ...next, from: range.from, made: made(value) });
    } catch (e) {
      if (!request.signal.aborted) { setError(w(wentWrong(e))); player.pause(); }
    } finally { if (!request.signal.aborted) setLoading(false); }
  };
  const adjust = (value: RepairSettings) => {
    setSettings(value);
    setError('');
    if (mode === 'originalSound') setMode('cleanedSound');
    window.clearTimeout(timer.current);
    if (!sample || made(settings) === made(value)) return;
    task.current?.abort();
    setLoading(false);
    if (sample.made !== made(value)) timer.current = window.setTimeout(() => void listen(value, true), 320);
  };
  const turn = (on: boolean) => {
    quiet();
    applying?.stop();
    setTrying(on);
    if (on) { void listen(settings); return; }
    setSample(null);
    setSettings(saved);
    if (repair) void keepRepair(editor, projectId, chosen, repair.src, null).then((problem) => { if (problem) setError(problem === 'changed' ? w('changed') : problem); });
  };
  const apply = () => {
    quiet();
    const compared = comparison.matched(sample, keepsakeScope(), settingKey);
    const record = compared ? filmReceipt(projectId) : undefined;
    void applyRepair({ plugin, editor, projectId, clip: chosen, was: repair?.src, settings, revision: sample?.revision, words: w,
      kept: () => { if (compared) record?.((session) => session.repair(compared.removedMs, compared.cleanedMs)); } });
  };
  const play = () => { if (player.playing) player.pause(); else if (sample) { editor.pause(); player.play(); } else void listen(settings); };

  const scene = (Object.keys(profiles) as Scene[]).find((id) => same(settings, profiles[id]));
  const wrong = error || applying?.error || (missing ? w('missing') : '');
  const strength = (key: keyof RepairSettings, label: string) => (
    <SliderField key={key} label={w(label)} value={settings[key]} min={0} max={100} reset={profiles[scene ?? 'natural'][key]} unit="%"
      {...(key === 'denoise' ? { onPreview: (n: number) => player.mix(mode, n), onRevert: () => player.mix(mode, settings.denoise) } : {})}
      onCommit={(n) => adjust({ ...settings, [key]: Math.round(Math.min(100, Math.max(0, n))) })} />
  );
  return (
    <div data-repair="">
      <ToggleRow label={w('repair')} on={trying || !!repair || !!applying} onChange={turn}>
        <Segmented label={w('scene')} value={scene ?? ''} onChange={(id) => adjust(profiles[id as Scene])}
          options={(Object.keys(profiles) as Scene[]).map((id) => ({ value: id, label: w(id) }))} />
        {strength('denoise', 'strength')}
        <Fold id="sound-repair" label={w('more')}>
          {strength('wind', 'wind')}
          {strength('room', 'room')}
          {strength('declip', 'declip')}
        </Fold>
        <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: 8 }}>
          <button type="button" className={fieldStyles.button} style={{ padding: '0 9px' }} data-repair-play="" aria-label={w(player.playing ? 'pause' : 'play')} title={w(player.playing ? 'pause' : 'play')}
            disabled={loading && !sample} onClick={play}>{player.playing ? <Pause size={13} /> : <Play size={13} />}</button>
          <Segmented label={w('play')} value={mode} options={channels.map((one) => ({ value: one, label: w(one) }))}
            onChange={(one) => { setMode(one as Channel); if (!player.playing && !loading) play(); }} />
        </div>
        {loading && !sample ? <Progress label={w('finding')} /> : null}
        {applying?.busy ? (
          <>
            <Progress label={w('applying')} value={applying.share} />
            <button type="button" className={fieldStyles.button} data-repair-cancel="" onClick={applying.stop}>{w('cancel')}</button>
          </>
        ) : !repair || missing || !same(saved, settings) ? (
          <button type="button" className={fieldStyles.button} data-repair-apply="" disabled={loading || !Object.values(settings).some(Boolean)} onClick={apply}>{w('apply')}</button>
        ) : null}
      </ToggleRow>
      {wrong ? <Note bad role="alert">{wrong}</Note> : null}
    </div>
  );
}
