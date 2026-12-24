import * as React from 'react';
import { Film, Loader2 } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { projectVersionWords } from '@/i18n/social-project-versions';
import { versionWords } from '@/i18n/social-versions';
import { studioHost } from '@/lib/host';
import { Channel } from './Channel';
import { copyFor, platformLabel, type Draft, type Source, type Target } from './model';
import { deliveries, loadFilmExports, orderedJobs, sameSelection, verifyBatch,
  type Delivery, type DeliveryJob, type FilmExports, type Timeline } from './projectDeliveries';
import { frameOf, frames, isFrame, recommendedFrame, type Frame, type Fill } from './versions';
import styles from './VideoVersions.module.css';
import layout from './ProjectVersions.module.css';

type Props = {
  draft: Draft;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onApply: (assignments: Map<string, Source>) => void | Promise<void>;
  preview: React.ComponentType<{ video: Source; frame: string; fill: Fill; cover: string; label: string }>;
};

type Cut = { page: FilmExports; id: string; rev: string; fps: number; folder: string; stage?: { w: number; h: number } };
type Batch = { groups: Delivery[]; jobs: DeliveryJob[]; outputs?: Map<string, Source> };
const active = (j: DeliveryJob) => j.status === 'waiting' || j.status === 'running';

export function ProjectVersions({ draft, disabled, onBusy, onApply, preview: Preview }: Props) {
  const lang = useLanguage();
  const w = versionWords(lang);
  const p = projectVersionWords(lang);
  const origin = draft.source.projectId;
  const [timeline, setTimeline] = React.useState(origin);
  const [timelines, setTimelines] = React.useState<Timeline[]>([]);
  const [reload, setReload] = React.useState(0);
  const [cut, setCut] = React.useState<Cut>();
  const [problem, setProblem] = React.useState<'offline' | 'codec' | 'startError' | 'interrupted' | 'unchanged'>();
  const [fill, setFill] = React.useState<Fill>('contain');
  const [shortEdge, setSize] = React.useState(1080);
  const [choices, setChoices] = React.useState(new Map<string, { checked: boolean; frame: Frame }>());
  const [batch, setBatch] = React.useState<Batch>();
  const [selected, setSelected] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [stopping, setStopping] = React.useState(false);
  const [before] = React.useState(draft);
  const latest = React.useRef<Draft | null>(draft);
  const running = React.useRef(false);
  React.useLayoutEffect(() => {
    latest.current = draft;
    return () => { latest.current = null; };
  }, [draft]);

  React.useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setProblem(undefined);
    setCut(undefined);
    async function read() {
      if (!origin || !timeline) throw new Error();
      const page = await loadFilmExports();
      const list = await page.filmApi.timelines(origin);
      if (signal.aborted) return;
      setTimelines(list);
      if (!list.some(t => t.id === timeline)) throw new Error();
      const [film, settings, output] = await Promise.all([
        page.filmApi.film(timeline, signal), page.filmApi.settings(timeline), page.exportSettings(timeline, signal),
      ]);
      if (signal.aborted) return;
      if (!film.rev || film.filmMissing || !film.value || !output.folder) throw new Error();
      if (!output.can.h264) return setProblem('codec');
      setCut({ page, id: timeline, rev: film.rev, stage: film.value.stage,
        fps: settings.fps || page.DISPLAY_FPS, folder: output.folder });
    }
    void read().catch(() => { if (!signal.aborted) setProblem('offline'); });
    return () => controller.abort();
  }, [origin, timeline, reload]);

  const targets = draft.targets.filter(t => t.selected && t.status === 'draft');
  const name = (t: Target) => [platformLabel(t.account.platform, lang), t.account.label].filter(Boolean).join(' · ');
  const choice = (t: Target) => choices.get(t.account.id) ?? {
    frame: recommendedFrame(t), checked: !t.video && (timeline !== origin || frameOf(draft.source) !== recommendedFrame(t)),
  };
  const picks = targets.filter(t => choice(t).checked).map(t => ({ id: t.account.id, frame: choice(t).frame }));
  const count = new Set(picks.map(a => a.frame)).size;
  const focused = targets.find(t => t.account.id === selected);
  const output = focused && batch?.outputs?.get(focused.account.id);
  const stale = !sameSelection(before, draft, picks.map(a => a.id));
  const locked = disabled || busy || stale;

  // Retry polling by ID, never retry a POST whose response might have been lost.
  async function run(resume?: Batch) {
    if (running.current || locked || !cut || cut.id !== timeline || !count) return;
    running.current = true;
    setBusy(true);
    onBusy(true);
    setProblem(undefined);
    let queued = resume;
    try {
      const { id, page, folder, rev, fps } = cut;
      if (!queued) {
        const groups = deliveries(picks, { fill, shortEdge }, fps, page);
        const submitted = await page.startExports(id, groups.map(g => g.request), folder, rev);
        if (submitted.length !== groups.length) throw new Error();
        queued = { groups, jobs: orderedJobs(id, submitted.map(j => j.id), submitted) };
      }
      const { groups, jobs } = queued;
      const ids = jobs.map(j => j.id);
      let current = jobs;
      while (latest.current && current.some(active)) {
        setBatch({ groups, jobs: current });
        if (!resume) await new Promise(resolve => setTimeout(resolve, 1000));
        resume = undefined;
        if (!latest.current) return;
        current = orderedJobs(id, ids, (await page.listExports(id)).exports);
      }
      if (!latest.current) return;
      setBatch({ groups, jobs: current });
      const outputs = await verifyBatch(groups, current, studioHost!.social!);
      if (!latest.current) return;
      if (!outputs) return setProblem('unchanged');
      setBatch({ groups, jobs: current, outputs });
      setSelected(groups[0].ids[0]);
    } catch {
      if (latest.current) setProblem(queued ? 'interrupted' : 'startError');
    } finally {
      running.current = false;
      if (latest.current) { setBusy(false); setStopping(false); onBusy(false); }
    }
  }

  async function stop() {
    if (!cut || !batch || stopping) return;
    setStopping(true);
    await Promise.allSettled(batch.jobs.filter(active).map(job => cut.page.cancelExport(cut.id, job.id)));
    if (latest.current) setStopping(false);
  }

  function reset() {
    setBatch(undefined);
    setProblem(undefined);
    setReload(n => n + 1);
  }

  function apply() {
    if (locked || !batch?.outputs || !latest.current || !sameSelection(before, latest.current, [...batch.outputs.keys()])) return;
    // The dialog checks each file again, then commits to the current draft in one operation.
    void onApply(batch.outputs);
  }

  if (!origin) return null;
  return <div data-social-project-versions="" className={styles.container}>
    {!batch && <div className={styles.split}>
      <section>
        <div className={styles.head}><b>{w('position')}</b><b>{w('versions')}</b></div>
        {targets.map(t => {
          const id = t.account.id;
          const { checked, frame } = choice(t);
          const choose = (enable: boolean, next: Frame) => setChoices(prev => new Map(prev).set(id, { checked: enable, frame: next }));
          return <div key={id} className={styles.channel}>
            <label className={layout.account}>
              <input type="checkbox" checked={checked} disabled={locked} data-social-project-enable={id}
                onChange={e => choose(e.target.checked, frame)} />
              <Channel platform={t.account.platform} />
              <span><b>{name(t)}</b><small>{checked ? w('suggested') + ' ' + recommendedFrame(t) : p('keep')}</small></span>
            </label>
            <select aria-label={name(t) + ' · ' + w('versions')} value={frame} disabled={locked}
              data-social-project-frame={id} onChange={e => { if (isFrame(e.target.value)) choose(true, e.target.value); }}>
              {frames.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>;
        })}
      </section>
      <section className={styles.right}>
        <label className={layout.control}>{p('timeline')}
          <select value={timeline} disabled={locked || !timelines.length} data-social-project-timeline=""
            onChange={e => setTimeline(e.target.value)}>
            {timelines.map(t => <option key={t.id} value={t.id}>{t.name || p('main')}</option>)}
          </select>
        </label>
        <small>{p('source')}</small>
        <label className={layout.control}>{p('size')}
          <select value={shortEdge} disabled={locked} data-social-project-size="" onChange={e => setSize(Number(e.target.value))}>
            {[1080, 720, 360].map(v => <option key={v} value={v}>{v} px</option>)}
          </select>
        </label>
        <label className={layout.control}>{w('adapt')}
          <select value={fill} disabled={locked} data-social-project-fill="" onChange={e => setFill(e.target.value === 'cover' ? 'cover' : 'contain')}>
            <option value="contain">{w('fit')}</option><option value="cover">{w('crop')}</option>
          </select>
        </label>
        <small className={fill === 'cover' ? styles.warn : undefined}>{w(fill === 'cover' ? 'cropNote' : 'fitNote')}</small>
        {cut && <small className={layout.path}>
          {cut.stage && cut.stage.w + ' × ' + cut.stage.h + ' · '}{cut.fps} fps · H.264<br />
          {p('destination')} · {cut.folder}
        </small>}
      </section>
    </div>}

    {batch && <div className={styles.split}>
      <section>
        {batch.groups.map(({ request, ids }, i) => {
          const job = batch.jobs[i];
          const file = batch.outputs?.get(ids[0]);
          const label = job.status === 'running' ? Math.floor(job.progress * 100) + '%' : p(job.status);
          return <div key={job.id} className={layout.result}>
            <div className={styles.row}>
              <b className={styles.grow}>{request.frame} · {file ? file.width + ' × ' + file.height : request.shortEdge + ' px'}</b>
              <small>{label}</small>
              {file && <button type="button" className={styles.action} onClick={() => void studioHost!.social!.reveal(file.path)}>
                {p('show')}</button>}
            </div>
            {targets.filter(t => ids.includes(t.account.id)).map(t =>
              <button type="button" className={layout.account} key={t.account.id} disabled={!file}
                aria-pressed={selected === t.account.id} onClick={() => setSelected(t.account.id)}>
                <Channel platform={t.account.platform} />{name(t)}
              </button>)}
          </div>;
        })}
      </section>
      <section className={styles.right}>
        {output && focused ? <>
          <b>{name(focused)} · {output.duration.toFixed(1)} s</b>
          <Preview key={output.path} video={output} frame={frameOf(output)} fill="contain" cover={copyFor(draft, focused).cover}
            label={w(Object.hasOwn(focused.overrides, 'cover') ? 'customCover' : 'sharedCover')} />
          <small>{p('verify')}</small>
        </> : <small className={layout.path}>{p('destination')} · {cut?.folder}</small>}
      </section>
    </div>}
    {problem && <p className={styles.warn} role="alert">{p(problem)}</p>}
    <footer className={styles.row}>
      <span className={styles.grow} aria-live="polite">
        {busy ? (batch ? w('progress') : p('starting')) : !count ? p('choose') : w('outputs', count)}
      </span>
      {busy ? batch?.jobs.some(active) && <button type="button" className={styles.action} disabled={stopping}
        onClick={stop}>{w('cancel')}</button> : <>
        {batch && <button type="button" className={styles.action} onClick={reset}>{p('back')}</button>}
        {problem && problem !== 'unchanged' && <button type="button" disabled={locked} className={styles.action}
          onClick={() => batch ? void run(batch) : reset()}>{p('retry')}</button>}
        {!batch && !problem && <button type="button" className={styles.primary} disabled={locked || !cut || !count}
          data-social-project-start="" onClick={() => void run()}>
          {cut ? <Film size={15} /> : <Loader2 size={15} className="animate-spin" />}{p('export')}
        </button>}
        {batch?.outputs && <button type="button" className={styles.primary} disabled={locked}
          data-social-project-apply="" onClick={apply}>{w('apply')}</button>}
      </>}
    </footer>
  </div>;
}
