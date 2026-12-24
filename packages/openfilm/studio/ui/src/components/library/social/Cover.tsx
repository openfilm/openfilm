import * as React from 'react';
import { ChevronLeft, ChevronRight, Crop, Film, Images, ImagePlus, LoaderCircle, Sparkles, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { socialCoverWords } from '@/i18n/social-cover';
import { CoverPicture, ProjectCovers } from './CoverPicture';
import { coverJPEG, previewRatios, verifiedFrame, type Ratio } from './coverImage';
import { composeWords } from '@/i18n/social-compose';
import { timeOf } from '@/lib/film-pages';
import { studioHost } from '@/lib/host';
import { PublishDialog } from '../PublishDialog';
import type { Platform, Source } from './model';
import styles from './Composer.module.css';

/** Re-encode local pictures and decoded frames. Keep drafts bounded and drop file metadata. */
export async function localJPEG(input: string | Blob, purpose: 'cover' | 'writing' = 'cover'): Promise<string> {
  const image = new Image();
  const url = typeof input === 'string' ? input : URL.createObjectURL(input);
  try {
    image.src = url;
    await image.decode();
    return coverJPEG(image, purpose);
  } finally {
    if (typeof input !== 'string') URL.revokeObjectURL(url);
  }
}

interface Props {
  source: Source;
  projectId?: string;
  cover: string;
  platform?: Platform;
  locked: boolean;
  onChange: (cover: string) => void;
  onGenerate: () => void;
}

export function Cover({ source, projectId = source.projectId, cover, platform, locked, onChange, onGenerate }: Props) {
  const lang = useLanguage();
  const w = composeWords[lang];
  const t = useT();
  const c = socialCoverWords[lang];
  const upload = React.useRef<HTMLInputElement>(null);
  const [picking, setPicking] = React.useState(false);
  const [project, setProject] = React.useState(false);
  const [candidate, setCandidate] = React.useState<{ input: File | string; initial?: Ratio }>();
  const [crop, setCrop] = React.useState<Ratio>();
  const [loaded, setLoaded] = React.useState<{ value: string; w: number; h: number }>();
  const canPick = Boolean(studioHost?.social && source.duration > 0 && !locked);
  const shapes = previewRatios(platform);
  const shape = crop && shapes.includes(crop) ? crop : undefined;
  const picture = loaded?.value === cover ? loaded : undefined;
  const padWide = platform === 'xiaohongshu' && picture && picture.w * 3 > picture.h * 4;
  const fitted = (platform === 'douyin' || padWide) && Boolean(shape);
  const save = (image: string) => {
    setCandidate(undefined);
    setCrop(undefined);
    setPicking(false);
    onChange(image);
  };

  return (
    <div className={styles.cover}>
      {cover ? (
        <>
          <div className={styles.preview} style={{
            aspectRatio: shape ? shape.replace(':', '/') : picture ? picture.w + '/' + picture.h : '16/9',
            maxWidth: !shape && picture ? 216 * picture.w / picture.h : undefined,
          }}>
            <img src={cover} alt={w.cover} onLoad={({ currentTarget: img }) =>
              setLoaded({ value: cover, w: img.naturalWidth, h: img.naturalHeight })} style={fitted ? {
              // Show the optional narrower crops within the fitted landscape JPEG.
              objectFit: 'contain', background: '#0e2324', position: 'absolute', top: 0, left: '50%',
              transform: 'translateX(-50%)', width: (shape === '3:4' ? 16 / 9 : shape === '1:1' ? 4 / 3 : 1) * 100 + '%', maxWidth: 'none',
            } : { objectFit: shape ? 'cover' : 'contain' }} data-social-cover="" />
            {!locked && <button type="button" title={w.remove} aria-label={w.remove} onClick={() => save('')}><X size={14} aria-hidden /></button>}
          </div>
          <div className={styles.shapes} role="group" aria-label={w.crop}>
            {([undefined, ...shapes] as const).map((ratio) => (
              <button type="button" key={ratio ?? 'original'} aria-pressed={shape === ratio} onClick={() => setCrop(ratio)}>{ratio || w.original}</button>
            ))}
            {shape ? <small>{w.crop}</small> : picture && <small>{picture.w} × {picture.h}</small>}
          </div>
        </>
      ) : locked ? <p className={styles.note}>{t('filmPublish.coverNone')}</p> : null}
      {!locked && (
        <>
          <div className={styles.actions}>
            {cover && <button type="button" className={styles.secondary} data-social-cover-adjust=""
              onClick={() => setCandidate({ input: cover, initial: shape ?? shapes[0] })}>
              <Crop size={14} aria-hidden />{c.adjust}
            </button>}
            {projectId && <button type="button" className={styles.secondary} data-social-project-covers=""
              onClick={() => setProject(true)}>
              <Images size={14} aria-hidden />{c.project}
            </button>}
            {canPick && (
              <button type="button" className={styles.secondary} onClick={() => setPicking(true)} data-social-frame="">
                <Film size={14} aria-hidden />{t('filmPublish.coverFrame')}
              </button>
            )}
            <button type="button" className={styles.secondary} onClick={() => upload.current?.click()}>
              <ImagePlus size={14} aria-hidden />{w.picture}
            </button>
            <input ref={upload} hidden type="file" accept="image/jpeg,image/png,image/webp" data-social-cover-input=""
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) setCandidate({ input: file });
              }} />
            {projectId && (
              <button type="button" className={styles.secondary} onClick={onGenerate} data-social-ai-cover="">
                <Sparkles size={14} aria-hidden />{w.generateCover}
              </button>
            )}
          </div>
          <p className={styles.note}>{padWide ? w.fitWide : w.coverNote}{!projectId && ' ' + w.needsProject}</p>
          {picking && <FrameDialog source={source} onClose={() => setPicking(false)} onPick={save}
            onAdjust={input => { setPicking(false); setCandidate({ input, initial: shape ?? shapes[0] }); }} />}
          {project && projectId && <ProjectCovers key={projectId} projectId={projectId} onClose={() => setProject(false)}
            onPick={input => { setProject(false); setCandidate({ input }); }} />}
          {candidate && <CoverPicture input={candidate.input} initial={candidate.initial} shared={!platform} existing={candidate.input === cover}
            onPick={save} onClose={() => setCandidate(undefined)} />}
        </>
      )}
    </div>
  );
}

/** The host decodes the chosen export, never the current timeline. Queue only the latest seek behind a running one. */
function FrameDialog({ source, onClose, onPick, onAdjust }: {
  source: Source; onClose: () => void; onPick: (image: string) => void; onAdjust: (frame: string) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const w = composeWords[lang];
  const c = socialCoverWords[lang];
  const end = Math.max(0, Math.floor((source.duration - 1 / 30) * 1000));
  const [at, setAt] = React.useState(0);
  const [shown, setShown] = React.useState<{ ms: number; image: string | null; frame?: string | null }>();
  const pending = React.useRef(Promise.resolve());
  React.useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      pending.current = pending.current.then(async () => {
        if (!live) return;
        try {
          const media = studioHost?.social;
          const frame = media && await verifiedFrame(source, at / 1000, media, () => live);
          const image = frame && live ? await localJPEG(frame) : null;
          if (live) setShown({ ms: at, image, frame });
        } catch {
          if (live) setShown({ ms: at, image: null });
        }
      });
    }, 110);
    return () => { live = false; window.clearTimeout(timer); };
  }, [source, at]);
  const current = shown?.ms === at;
  const seek = (ms: number) => setAt(Math.max(0, Math.min(end, Math.round(ms))));
  const stamp = timeOf(at / 1000) + '.' + String(at % 1000).padStart(3, '0');

  return (
    <PublishDialog title={t('filmPublish.coverFrame')} note={w.scrub} onClose={onClose} data={{ 'data-social-compose-dialog': '', 'data-social-frame-dialog': '' }}
      tools={<button type="button" className={styles.secondary} disabled={!current || !shown.frame}
        title={c.adjust} aria-label={c.adjust} data-social-frame-adjust=""
        onClick={() => { if (current && shown.frame) onAdjust(shown.frame); }}><Crop size={16} aria-hidden /></button>}
      foot={
        <>
          <span className={styles.stamp}>{stamp} / {timeOf(source.duration)}</span>
          <button type="button" className={styles.primary} disabled={!current || !shown.image}
            onClick={() => { if (current && shown.image) onPick(shown.image); }}>{t('filmPublish.coverFrameSet')}</button>
        </>
      }>
      <div className={styles.picture}>
        {shown?.image && <img src={shown.image} alt={w.cover} />}
        {!current && <LoaderCircle aria-hidden size={20} className={styles.spinner} />}
        {current && !shown.image && <span role="alert">{t('filmPublish.coverFrameFailed')}</span>}
      </div>
      <div className={styles.track}>
        <button type="button" aria-label={w.prev} onClick={() => seek(at - 1000 / 30)} disabled={at === 0}><ChevronLeft size={18} /></button>
        <input type="range" min={0} max={end} value={at} autoFocus aria-label={t('filmPublish.coverFrame')} aria-valuetext={stamp}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            seek(at + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1000 : 1000 / 30));
          }} />
        <button type="button" aria-label={w.next} onClick={() => seek(at + 1000 / 30)} disabled={at === end}><ChevronRight size={18} /></button>
      </div>
    </PublishDialog>
  );
}
