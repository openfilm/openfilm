import * as React from 'react';
import { ChevronLeft, ChevronRight, Film, ImagePlus, LoaderCircle, Sparkles, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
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
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas unavailable');
    const writing = purpose === 'writing';
    for (const side of writing ? [640, 480] : [1600, 1280, 960, 720]) {
      const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL('image/jpeg', side === 1600 ? 0.9 : 0.8);
      if (jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length <= (writing ? 340_000 : 440_000)) return jpeg;
    }
    throw new Error('Image too large');
  } finally {
    if (typeof input !== 'string') URL.revokeObjectURL(url);
  }
}

interface Props {
  source: Source;
  cover: string;
  platform?: Platform;
  locked: boolean;
  onChange: (cover: string) => void;
  onGenerate: () => void;
}

export function Cover({ source, cover, platform, locked, onChange, onGenerate }: Props) {
  const w = composeWords[useLanguage()];
  const t = useT();
  const upload = React.useRef<HTMLInputElement>(null);
  const [picking, setPicking] = React.useState(false);
  const [candidate, setCandidate] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [crop, setCrop] = React.useState('');
  const [wideImage, setWideImage] = React.useState('');
  const canPick = Boolean(studioHost?.social && source.duration > 0 && !locked);
  const shapes = platform === 'xiaohongshu' ? ['4:3', '3:4', '1:1'] :
    platform === 'douyin' ? ['4:3', '3:4'] : platform === 'bilibili' ? ['4:3', '16:9'] : ['3:4', '16:9'];
  const shape = shapes.includes(crop) ? crop : '';
  const padWide = platform === 'xiaohongshu' && !!cover && wideImage === cover;
  const fitted = (platform === 'douyin' || padWide) && Boolean(shape);
  const pickFile = async (file: File) => {
    setFailed(false);
    setBusy(true);
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Unsupported image');
      setCandidate(await localJPEG(file));
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };

  return (
    <div className={styles.cover}>
      {cover ? (
        <>
          <div className={styles.preview} style={{ aspectRatio: shape ? shape.replace(':', '/') : '16/9' }}>
            <img src={cover} alt={w.cover} onLoad={({ currentTarget: img }) =>
              setWideImage(img.naturalWidth * 3 > img.naturalHeight * 4 ? cover : '')} style={fitted ? {
              // Show the optional narrower crops within the fitted landscape JPEG.
              objectFit: 'contain', background: '#0e2324', position: 'absolute', top: 0, left: '50%',
              transform: 'translateX(-50%)', width: (shape === '3:4' ? 16 / 9 : shape === '1:1' ? 4 / 3 : 1) * 100 + '%', maxWidth: 'none',
            } : { objectFit: shape ? 'cover' : 'contain' }} data-social-cover="" />
            {!locked && <button type="button" title={w.remove} aria-label={w.remove} onClick={() => { setCrop(''); onChange(''); }}><X size={14} aria-hidden /></button>}
          </div>
          <div className={styles.shapes} role="group" aria-label={w.crop}>
            {['', ...shapes].map((ratio) => (
              <button type="button" key={ratio} aria-pressed={shape === ratio} onClick={() => setCrop(ratio)}>{ratio || w.original}</button>
            ))}
            {shape && <small>{w.crop}</small>}
          </div>
        </>
      ) : locked ? <p className={styles.note}>{t('filmPublish.coverNone')}</p> : null}
      {!locked && (
        <>
          <div className={styles.actions}>
            {canPick && (
              <button type="button" className={styles.secondary} onClick={() => setPicking(true)} data-social-frame="">
                <Film size={14} aria-hidden />{t('filmPublish.coverFrame')}
              </button>
            )}
            <button type="button" className={styles.secondary} onClick={() => upload.current?.click()} disabled={busy}>
              <ImagePlus size={14} aria-hidden />{w.picture}
            </button>
            <input ref={upload} hidden type="file" accept="image/jpeg,image/png,image/webp" data-social-cover-input=""
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void pickFile(file);
              }} />
            {source.projectId && (
              <button type="button" className={styles.secondary} onClick={onGenerate} data-social-ai-cover="">
                <Sparkles size={14} aria-hidden />{w.generateCover}
              </button>
            )}
          </div>
          {failed ? <p className={styles.error} role="alert">{w.badPicture}</p> : null}
          <p className={styles.note}>{padWide ? w.fitWide : w.coverNote}{!source.projectId && ' ' + w.needsProject}</p>
          {picking && <FrameDialog source={source} onClose={() => setPicking(false)} onPick={(image) => { onChange(image); setPicking(false); }} />}
          {candidate && (
            <PublishDialog data={{ 'data-social-compose-dialog': '' }} title={w.picture} onClose={() => setCandidate('')} foot={
              <button type="button" className={styles.primary} onClick={() => { onChange(candidate); setCandidate(''); }}>
                {t('filmPublish.coverFrameSet')}
              </button>
            }>
              <div className={styles.picture}><img src={candidate} alt={w.cover} /></div>
            </PublishDialog>
          )}
        </>
      )}
    </div>
  );
}

/** The host decodes the chosen export, never the current timeline. Queue only the latest seek behind a running one. */
function FrameDialog({ source, onClose, onPick }: { source: Source; onClose: () => void; onPick: (image: string) => void }) {
  const t = useT();
  const w = composeWords[useLanguage()];
  const end = Math.max(0, Math.floor((source.duration - 1 / 30) * 1000));
  const [at, setAt] = React.useState(0);
  const [shown, setShown] = React.useState<{ ms: number; image: string | null }>();
  const pending = React.useRef(Promise.resolve());
  React.useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      pending.current = pending.current.then(async () => {
        if (!live) return;
        try {
          const frame = await studioHost?.social?.frame(source.path, at / 1000);
          const image = frame && live ? await localJPEG(frame) : null;
          if (live) setShown({ ms: at, image });
        } catch {
          if (live) setShown({ ms: at, image: null });
        }
      });
    }, 110);
    return () => { live = false; window.clearTimeout(timer); };
  }, [source.path, at]);
  const current = shown?.ms === at;
  const seek = (ms: number) => setAt(Math.max(0, Math.min(end, Math.round(ms))));
  const stamp = timeOf(at / 1000) + '.' + String(at % 1000).padStart(3, '0');

  return (
    <PublishDialog title={t('filmPublish.coverFrame')} note={w.scrub} onClose={onClose} data={{ 'data-social-compose-dialog': '', 'data-social-frame-dialog': '' }}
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
