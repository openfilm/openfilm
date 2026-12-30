import * as React from 'react';
import { LoaderCircle, Sparkles } from 'lucide-react';
import { api } from '@/api';
import { ModelTag } from '@/components/models/ModelMenu';
import { useLanguage, useT } from '@/i18n';
import { composeWords } from '@/i18n/social-compose';
import { frameUrl } from '@/lib/file-refs';
import { studioHost, type HostWritingModel } from '@/lib/host';
import { IMAGE_RATIOS, receiptOf } from '@/lib/make';
import { resolvePick, type Pick as ModelPick } from '@/lib/models';
import { useProviders } from '@/lib/providers';
import { quoteWords, useMediaQuote } from '@/lib/quote';
import { connectService, openSettings } from '@/studio';
import { PublishDialog } from '../PublishDialog';
import { Choose } from './Choose';
import { suggestedText, textFields, writingFrames, type TextField } from './compose';
import { socialCoverWords } from '@/i18n/social-cover';
import { localJPEG, type Ratio } from './coverImage';
import type { Copy, Source } from './model';
import styles from './Composer.module.css';

interface Props {
  mode: 'text' | 'image';
  source: Source;
  projectId: string;
  copy: Copy;
  platform?: string;
  initialRatio?: Ratio;
  overrides?: Partial<Copy>;
  onClose: () => void;
  onApply: (change: Partial<Copy>) => void;
}

/** Opening the dialog does not send the prompt or the video to a provider. A result is only a candidate. */
export function ComposeAI({ mode, source, projectId, copy, platform, initialRatio, overrides, onClose, onApply }: Props) {
  const t = useT();
  const language = useLanguage();
  const w = composeWords[language];
  const image = mode === 'image';
  const [prompt, setPrompt] = React.useState(() => (image ? [copy.title, copy.body] : [copy.title, copy.body, copy.tags]).filter(Boolean).join('\n'));
  const [folder, setFolder] = React.useState<string | null>();
  const [includeFrames, setIncludeFrames] = React.useState(false);
  const [result, setResult] = React.useState<Partial<Copy>>();
  const [selected, setSelected] = React.useState<TextField[]>([]);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const job = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    let live = true;
    void api.projects(true).then((projects) => {
      if (live) setFolder(projects.find((p) => p.id === projectId && !p.missing)?.path ?? null);
    }, () => { if (live) setFolder(null); });
    return () => { live = false; job.current?.abort(); };
  }, [projectId]);
  const media = studioHost?.social;
  const Picker = studioHost?.canvasWriting?.Picker;
  const [writing, setWriting] = React.useState<HostWritingModel | null>(null);
  const { state } = useProviders();
  const [pick, setPick] = React.useState<ModelPick | null>(null);
  const way = resolvePick(state, 'image', pick)?.way;
  const [ratio, setRatio] = React.useState<string>(initialRatio ?? '16:9');
  const shapes: readonly string[] = way?.spec?.ratios?.length ? way.spec.ratios : IMAGE_RATIOS;
  const shape = shapes.includes(ratio) ? ratio : shapes[0];
  const engine = way ? { via: way.via, model: way.model } : {};
  const quote = useMediaQuote(image && way ? 'image' : null, { ratio: shape }, engine);
  const ready = folder && (image ? way && prompt.trim() : writing && (prompt.trim() || (includeFrames && media)));

  const generate = async () => {
    if (job.current || !ready || !folder) return;
    const request = new AbortController();
    job.current = request;
    const { signal } = request;
    setBusy(true);
    setError('');
    try {
      if (image) {
        const out = 'cover-' + crypto.randomUUID();
        const receipt = receiptOf<{ src?: string; images?: { src?: string }[] }>(
          await api.make(folder, 'image', { prompt, ratio: shape, out }, engine, signal));
        const path = receipt.src ?? receipt.images?.[0]?.src;
        if (!path) throw new Error('Missing result');
        const response = await fetch(frameUrl(projectId, path, 0, 1600), { signal });
        if (!response.ok) throw new Error('Missing picture');
        const cover = await localJPEG(await response.blob());
        if (!signal.aborted) setResult({ cover });
      } else if (writing) {
        let frames: string[] | undefined;
        if (includeFrames && media) {
          const captured = await writingFrames(source, media, async frame =>
            (await localJPEG(frame, 'writing')).slice('data:image/jpeg;base64,'.length), signal);
          if (signal.aborted) return;
          if (!captured) {
            setError(w.changed);
            return;
          }
          frames = captured;
        }
        const task = [
          'Draft a short social video post in ' + language + (platform ? ' for ' + platform : '') + '.',
          'Use the supplied notes and any reference frames only. Never invent names, places, prices, events or claims.',
          'Respond only with JSON {"title":"short title","body":"caption without hashtags","tags":"space-separated hashtags"}.',
        ].join(' ');
        const answer = await api.agentWriteStream(projectId, task, [prompt], writing, [], () => {}, signal, frames);
        const text = suggestedText(answer.text);
        if (!signal.aborted) {
          setResult(text);
          setSelected(textFields.filter((field) => text[field] && !Object.hasOwn(overrides ?? {}, field)));
        }
      }
    } catch {
      if (!signal.aborted) setError(includeFrames ? w.frameFailed : w.generationFailed);
    } finally {
      job.current = null;
      if (!signal.aborted) setBusy(false);
    }
  };

  const foot = result ? (
    <>
      <button type="button" className={styles.quiet} onClick={() => setResult(undefined)}>{w.back}</button>
      <button type="button" disabled={!image && !selected.length} className={styles.primary}
        onClick={() => onApply(image ? result : Object.fromEntries(selected.map((key) => [key, result[key]])))}>
        {image ? socialCoverWords[language].adjust : w.apply}
      </button>
    </>
  ) : (
    <>
      <span className={styles.note}>{image && way ? [way.via, quoteWords(t, quote)].filter(Boolean).join(' · ') : null}</span>
      <button type="button" disabled={!ready || busy} className={styles.primary} onClick={(event) => {
        // Keep Escape working after the submit button is disabled or replaced with the result.
        event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
        void generate();
      }}>
        {busy ? <LoaderCircle className={styles.spinner} size={14} aria-hidden /> : <Sparkles size={14} aria-hidden />}
        {busy ? w.working : w.generate}
      </button>
    </>
  );

  return (
    <PublishDialog data={{ 'data-social-compose-dialog': '' }} title={image ? w.generateCover : w.write} note={result ? w.candidate : w.cost} foot={foot} onClose={onClose}>
      {result ? result.cover ? (
        <div className={styles.picture}><img src={result.cover} alt={w.cover} /></div>
      ) : (
        textFields.map((field) => result[field] ? (
          <label key={field} className={styles.suggestion}>
            <input type="checkbox" checked={selected.includes(field)} onChange={(event) =>
              setSelected(event.target.checked ? [...selected, field] : selected.filter((key) => key !== field))} />
            <span><b>{w[field]}</b>{result[field]}</span>
          </label>
        ) : null)
      ) : (
        <div className={styles.ai}>
          <textarea autoFocus rows={5} className={styles.input} aria-label={w.describe} placeholder={w.describe} value={prompt}
            disabled={busy} onChange={(event) => setPrompt(event.target.value)} />
          <div className={styles.actions}>
            {image ? (
              <>
                <ModelTag compact verb="image" label={t('assetGeneration.model')} state={state} follow pick={pick} disabled={busy}
                  layer={10080} onPick={setPick} onConnect={(provider) => { onClose(); connectService(provider); }}
                  onManage={() => { onClose(); openSettings('models'); }} />
                <Choose label={t('assetGeneration.ratio')} value={shape} disabled={busy} block={false} onPick={setRatio}
                  choices={shapes.map((ratio) => ({ value: ratio, label: ratio }))} />
              </>
            ) : Picker ? (
              <div className="min-w-0" inert={busy}><Picker isolated onSelection={setWriting} triggerClassName={styles.secondary} /></div>
            ) : null}
          </div>
          {!image && media ? (
            <label className={styles.attach}>
              <input type="checkbox" checked={includeFrames} disabled={busy} onChange={(event) => setIncludeFrames(event.target.checked)} />
              <span>{w.frames}</span>
            </label>
          ) : null}
          {image && <p className={styles.note}>{w.asset}</p>}
          {folder === null || error ? <p className={styles.error} role="alert">{folder === null ? w.missingProject : error}</p> : null}
        </div>
      )}
    </PublishDialog>
  );
}
