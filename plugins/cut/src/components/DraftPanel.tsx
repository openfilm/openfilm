/**
 * The film itself, shown when nothing is selected: what matters of it and no more, in two lists. The film's own first (its
 * name, which is the project's, its canvas, its rate, its speed), then how it is kept and played. What can be changed is
 * changed where it stands: words until they are pointed at, then a field.
 */
import * as React from 'react';
import { FolderOpen } from 'lucide-react';
import { useProxyPrefs } from 'openfilm/studio/react';
import { MenuSelect } from 'openfilm/studio/ui';
import { filmFrameOf, filmFrameRatio, formatTimecode, FRAME_RATES, type FilmFrameId, type MotionBlur } from '@openfilm/film/page';
import { CANVAS_SIDE, canvasSide, originalShape, shaped } from '../lib/canvas-fit';
import { CANVAS_RATIOS, canvasRatioLabel } from './FramePicker';
import { NumField } from './inspector-fields';
import skin from './InspectorWorkspace.module.css';
import styles from './DraftPanel.module.css';

type T = (key: string) => string;
type Size = { w: number; h: number };
type Groups = React.ComponentProps<typeof MenuSelect>['groups'];

/** The film's speed (lib/clip-retime filmSpeed): what it plays at, how far it goes, and changing it. */
export interface FilmSpeed {
  now: number;
  min: number;
  max: number;
  /** How long the film is at a speed (ms). */
  lengthAt: (speed: number) => number;
  set: (speed: number) => void;
}

/** The project the film is kept in. */
export interface DraftProject {
  name: string;
  path: string;
  /** Under another name; false when it could not be (said by then). */
  rename: (name: string) => Promise<boolean>;
  /** Its folder, in the system's file manager. */
  reveal: () => void;
}

export interface MotionBlurControls { value?: MotionBlur; onChange: (value: MotionBlur) => Promise<void> }

/** The canvas's sizes by name: its short side. */
const TIERS = [{ side: 720, label: '720P' }, { side: 1080, label: '1080P' }, { side: 1440, label: '2K' }, { side: 2160, label: '4K' }];
const SPEEDS = [0.5, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 2];
const PROXY_HEIGHTS = [540, 720, 1080] as const;
const even = (n: number) => Math.round(n / 2) * 2;
const sized = (ratio: number, short: number): Size => (ratio >= 1 ? { w: even(short * ratio), h: short } : { w: short, h: even(short / ratio) });
const home = (path: string) => path.replace(/^(?:\/Users|\/home)\/[^/]+(?=\/|$)/, '~');
const times = (speed: number) => `${Number(speed.toFixed(2))}×`;
/* what a choice is, then what it makes: an ideographic space between the two */
const pair = (what: string, makes: string) => `${what}\u3000${makes}`;

export function DraftPanel({
  t, stage: kept, draft, onCanvas, onCanvasPreview, original, rate, speed, exportMotionBlur, project,
}: {
  t: T;
  stage: Size;
  /** The canvas size shown while W or H is dragged, not kept yet. */
  draft?: Size | null;
  onCanvas?: (next: FilmFrameId, size?: Size) => void;
  onCanvasPreview?: (size: Size | null) => void;
  /** The first picture's own size: the canvas's "Fit footage". */
  original: Size | null;
  rate: { fps: number; fromFootage: boolean; onChange: (fps: number) => void } | null;
  speed: FilmSpeed | null;
  exportMotionBlur?: MotionBlurControls | null;
  project: DraftProject | null;
}) {
  const say = (key: string) => t(`plugin.cut.draft.${key}`);
  /* what the picture shows: the size being dragged, else the film's */
  const stage = draft ?? kept;
  const preset = CANVAS_RATIOS.find((r) => shaped(stage, filmFrameRatio(r.id, stage)));
  const { frame: fit, current: isFit } = originalShape(stage, original);
  const tier = TIERS.find((x) => x.side === Math.min(stage.w, stage.h));
  const [freeSize, setFreeSize] = React.useState(false);
  const [freeSpeed, setFreeSpeed] = React.useState(false);
  const [proxies, setProxies] = useProxyPrefs();
  const put = (size: Size) => { if (size.w !== kept.w || size.h !== kept.h) onCanvas?.(filmFrameOf(size), size); else onCanvasPreview?.(null); };

  const fitted = fit ? pair(say('fit'), CANVAS_RATIOS.find((r) => original && shaped(original, filmFrameRatio(r.id, original)))?.id ?? '') : '';
  const shapes: Groups = [
    { choices: [...(fit ? [{ value: 'original', label: fitted.trim() }] : []), ...(preset || isFit ? [] : [{ value: 'custom', label: say('custom') }])] },
    { choices: CANVAS_RATIOS.filter((r) => r.group === 'wide').map((r) => ({ value: r.id, label: canvasRatioLabel(t, r) })) },
    { choices: CANVAS_RATIOS.filter((r) => r.group === 'tall').map((r) => ({ value: r.id, label: canvasRatioLabel(t, r) })) },
  ].filter((g) => g.choices.length);
  const custom = freeSize || !tier;
  const sizes: Groups = [
    { choices: TIERS.map((x) => { const s = sized(stage.w / stage.h, x.side); return { value: String(x.side), label: x.label, makes: `${s.w} × ${s.h}`, shown: pair(x.label, `${s.w} × ${s.h}`) }; }) },
    { choices: [{ value: 'custom', label: say(custom ? 'custom' : 'customAsk') }] },
  ];
  const near = speed ? SPEEDS.find((s) => Math.abs(s - speed.now) < 0.005) : undefined;
  const paces: Groups = speed ? [
    ...(near == null && !freeSpeed ? [{ choices: [{ value: 'now', label: times(speed.now) }] }] : []),
    { choices: SPEEDS.map((s) => ({
      value: String(s), label: times(s), makes: formatTimecode(speed.lengthAt(s)), disabled: s < speed.min - 1e-9 || s > speed.max + 1e-9,
    })) },
    { choices: [{ value: 'custom', label: say(freeSpeed ? 'custom' : 'customAsk') }] },
  ] : [];

  return (
    <div className={`${skin.skin} ${skin.workspace}`} data-inspector-workspace data-draft-panel="">
      <div className={styles.bar}><h3>{say('title')}</h3></div>
      <div className={styles.body}>
        <dl className={styles.list} data-section="film-stage">
          {project ? <Row name={say('name')}><NameField label={say('name')} name={project.name} onRename={project.rename} /></Row> : null}
          <Row name={t('plugin.cut.inspector.stageRatio')}>
            {onCanvas ? (
              <Choice label={t('plugin.cut.inspector.stageRatio')} value={isFit ? 'original' : preset?.id ?? 'custom'} groups={shapes}
                onPick={(id) => { if (id === 'original') { if (fit) onCanvas(fit); } else if (id !== 'custom') onCanvas(id as FilmFrameId); }} />
            ) : <p>{preset?.id ?? say('custom')}</p>}
          </Row>
          <Row name={say('resolution')}>
            {onCanvas ? (
              <Choice label={say('resolution')} value={custom ? 'custom' : String(tier.side)} groups={sizes}
                onPick={(v) => { setFreeSize(v === 'custom'); if (v !== 'custom') put(sized(stage.w / stage.h, Number(v))); }} />
            ) : <p>{tier ? pair(tier.label, `${stage.w} × ${stage.h}`) : `${stage.w} × ${stage.h}`}</p>}
            {onCanvas && custom ? (
              /* dragged, the canvas changes on the picture as the mark moves; kept when it is let go */
              <div className={styles.pair}>
                <NumField label={t('plugin.cut.inspector.width')} prefix="W" value={stage.w} step={8} min={CANVAS_SIDE.min} max={CANVAS_SIDE.max}
                  onCommit={(w) => put({ w: canvasSide(w, kept.h), h: kept.h })} onPreview={(w) => onCanvasPreview?.({ w: canvasSide(w, kept.h), h: kept.h })} onRevert={() => onCanvasPreview?.(null)} />
                <NumField label={t('plugin.cut.inspector.height')} prefix="H" value={stage.h} step={8} min={CANVAS_SIDE.min} max={CANVAS_SIDE.max}
                  onCommit={(h) => put({ w: kept.w, h: canvasSide(h, kept.w) })} onPreview={(h) => onCanvasPreview?.({ w: kept.w, h: canvasSide(h, kept.w) })} onRevert={() => onCanvasPreview?.(null)} />
              </div>
            ) : null}
          </Row>
          {rate ? (
            <Row name={t('plugin.cut.inspector.frameRate')} hint={t(rate.fromFootage ? 'plugin.cut.inspector.frameRateFootage' : 'plugin.cut.inspector.frameRateNote')}>
              <Choice label={t('plugin.cut.inspector.frameRate')} value={String(rate.fps)} onPick={(v) => rate.onChange(Number(v))}
                groups={[{ choices: FRAME_RATES.map((r) => ({ value: String(r), label: say('fps').replace('{n}', String(r)) })) }]} />
            </Row>
          ) : null}
          {speed ? (
            <Row name={say('speed')} hint={say('speedHint')}>
              <Choice label={say('speed')} value={freeSpeed ? 'custom' : near == null ? 'now' : String(near)} groups={paces}
                onPick={(v) => { setFreeSpeed(v === 'custom'); if (v !== 'custom' && v !== 'now') speed.set(Number(v)); }} />
              {freeSpeed ? (
                <div className={styles.pair}>
                  <NumField label={say('speed')} prefix="×" value={Number(speed.now.toFixed(2))} step={0.05} min={speed.min} max={speed.max} onCommit={(n) => speed.set(n)} />
                </div>
              ) : null}
            </Row>
          ) : null}
        </dl>

        <dl className={styles.list} data-section="film-files">
          {project ? (
            <Row name={say('place')}>
              <button type="button" className={styles.path} onClick={project.reveal} title={say('placeOpen')}><span>{home(project.path)}</span><FolderOpen size={14} aria-hidden /></button>
            </Row>
          ) : null}
          {proxies ? (
            <Row name={say('proxies')} hint={say('proxiesHint')}>
              <Choice label={say('proxies')} value={proxies.on ? String(proxies.height) : 'off'}
                groups={[{ choices: [{ value: 'off', label: say('off') }, ...PROXY_HEIGHTS.map((h) => ({ value: String(h), label: pair(say('on'), `${h}P`) }))] }]}
                onPick={(v) => setProxies(v === 'off' ? { on: false } : { on: true, height: Number(v) as (typeof PROXY_HEIGHTS)[number] })} />
            </Row>
          ) : null}
          <MotionBlurRows t={t} controls={exportMotionBlur ?? null} />
          <Row name={say('color')}><p>Rec.709 SDR</p></Row>
        </dl>
      </div>
    </div>
  );
}

function Row({ name, hint, children }: { name: string; hint?: string; children: React.ReactNode }) {
  return <><dt title={hint}>{name}</dt><dd title={hint}>{children}</dd></>;
}

function Choice(props: { label: string; value: string; groups: Groups; onPick: (value: string) => void; disabled?: boolean }) {
  return <MenuSelect {...props} menuWidth="content" className={styles.pick} />;
}

/** The project's name, typed where it stands: Enter or leaving it keeps it, Esc puts it back. */
function NameField({ label, name, onRename }: { label: string; name: string; onRename: (name: string) => Promise<boolean> }) {
  const [text, setText] = React.useState(name);
  const back = React.useRef(false);
  React.useEffect(() => { setText(name); }, [name]);
  const keep = () => {
    const next = text.trim();
    if (back.current || !next || next === name) { back.current = false; setText(name); return; }
    void onRename(next).then((done) => { if (!done) setText(name); });
  };
  return (
    <input className={styles.name} value={text} aria-label={label} spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={keep}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') { e.stopPropagation(); back.current = true; }
        if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
      }} />
  );
}

/** Motion blur on export, there once a film has it on; turned off here, it stays until the film is left. */
function MotionBlurRows({ t, controls }: { t: T; controls: MotionBlurControls | null }) {
  const [saving, setSaving] = React.useState<MotionBlur | null>(null);
  const value = saving ?? controls?.value ?? { enabled: false, samples: 8, shutter: 0.5 };
  const [seen, setSeen] = React.useState(value.enabled);
  React.useEffect(() => { if (value.enabled) setSeen(true); }, [value.enabled]);
  if (!controls || !seen) return null;
  const save = (next: MotionBlur) => {
    if (saving) return;
    setSaving(next);
    void controls.onChange(next).finally(() => setSaving(null));
  };
  const name = t('plugin.cut.inspector.exportMotionBlur');
  return (
    <>
      <Row name={name} hint={t('plugin.cut.inspector.exportMotionBlurNote')}>
        <Choice label={name} value={value.enabled ? 'on' : 'off'} disabled={Boolean(saving)} onPick={(v) => save({ ...value, enabled: v === 'on' })}
          groups={[{ choices: [{ value: 'on', label: t('plugin.cut.draft.on') }, { value: 'off', label: t('plugin.cut.draft.off') }] }]} />
      </Row>
      {value.enabled ? (
        <>
          <Row name={t('plugin.cut.inspector.motionSamples')}>
            <div className={styles.pair}><NumField label={t('plugin.cut.inspector.motionSamples')} bare value={value.samples} min={2} max={64} disabled={Boolean(saving)} onCommit={(n) => save({ ...value, samples: Math.round(n) })} /></div>
          </Row>
          <Row name={t('plugin.cut.inspector.motionShutter')}>
            <div className={styles.pair}><NumField label={t('plugin.cut.inspector.motionShutter')} bare value={value.shutter} step={0.05} min={0} max={1} disabled={Boolean(saving)} onCommit={(shutter) => save({ ...value, shutter })} /></div>
          </Row>
        </>
      ) : null}
    </>
  );
}
