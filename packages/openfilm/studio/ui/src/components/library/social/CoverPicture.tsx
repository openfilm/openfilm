import * as React from 'react';
import { Check, LoaderCircle, RotateCcw } from 'lucide-react';
import { keptCrop, largestCrop, leastCropWidth } from 'openfilm/kernel/cover-crop';
import { useLanguage, useT } from '@/i18n';
import { composeWords } from '@/i18n/social-compose';
import { socialCoverWords } from '@/i18n/social-cover';
import { loadFilmExports, type CoverDesign, type FilmExports } from './projectDeliveries';
import { PublishDialog } from '../PublishDialog';
import { allRatios, coverJPEG, coverRatios, outputSize, zoomCrop, type Crop, type Ratio, type Size } from './coverImage';
import styles from './Composer.module.css';
import ui from './CoverPicture.module.css';

interface Result {
  onClose: () => void;
  onPick: (image: string, ratio?: Ratio, original?: string) => void;
}

type PictureProps = Result & {
  input: string | File;
  initial?: Ratio;
  shared: boolean;
  existing: boolean;
  keepOriginal: boolean;
};

/** Editing and previewing are local to the dialog. Persist only the explicitly accepted JPEG. */
export function CoverPicture({ input, initial, shared, existing, keepOriginal, onPick, onClose }: PictureProps) {
  const language = useLanguage();
  const w = composeWords[language];
  const c = socialCoverWords[language];
  const t = useT();
  const [ratio, setRatio] = React.useState<Ratio | undefined>(initial);
  const [size, setSize] = React.useState<Size>();
  const [crop, setCrop] = React.useState<Crop>();
  const [failed, setFailed] = React.useState(false);
  const [url, setUrl] = React.useState('');
  const image = React.useRef<HTMLImageElement>(null);
  const press = React.useRef<{ x: number; y: number; crop: Crop; scale: number } | null>(null);
  React.useEffect(() => {
    if (typeof input === 'string') {
      if (!/^data:image\/(?:jpeg|png);base64,/.test(input)) { setFailed(true); return; }
      setUrl(input);
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(input.type) || input.size > 48 * 1024 * 1024) {
      setFailed(true);
      return;
    }
    const local = URL.createObjectURL(input);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [input]);

  const stage = ratio && coverRatios[ratio];
  const full = stage && size && largestCrop(size, stage);
  const rect = crop || full;
  const maxZoom = stage && size && full && Math.max(1, full.w / leastCropWidth(size, stage));
  const move = (start: Crop, dx: number, dy: number) => {
    if (stage && size) setCrop(keptCrop({ ...start, x: start.x + dx, y: start.y + dy }, size, stage));
  };
  const fit = size && outputSize(rect ?? size, 1600, ratio);
  const apply = () => {
    if (!image.current || !fit) return;
    if (existing && !ratio) { onClose(); return; }
    try {
      const original = keepOriginal && !existing && ratio ? coverJPEG(image.current, 'cover') : undefined;
      onPick(coverJPEG(image.current, 'cover', ratio && rect ? { ratio, crop: rect } : undefined), ratio, original);
    } catch { setFailed(true); }
  };

  return (
    <PublishDialog title={c.adjust} note={shared ? c.shared : c.independent} onClose={onClose}
      data={{ 'data-social-compose-dialog': '', 'data-social-cover-dialog': '' }}
      foot={<>
        <button type="button" className={styles.quiet} onClick={onClose}>{w.back}</button>
        <button type="button" className={styles.primary} disabled={!fit || failed} data-social-cover-save="" onClick={apply}>
          <Check size={14} aria-hidden />{ratio ? c.apply : t('filmPublish.coverFrameSet')}
        </button>
      </>}>
      <div className={ui.stack}>
        <div className={styles.shapes} role="group" aria-label={c.adjust}>
          {([undefined, ...allRatios] as const).map(value => <button key={value ?? 'original'} type="button"
            aria-pressed={value === ratio} data-social-cover-ratio={value ?? 'original'}
            onClick={() => { press.current = null; setRatio(value); setCrop(undefined); }}>
            {value || w.original}
          </button>)}
        </div>
        <div className={ui.canvas}>
          {!size && !failed && <LoaderCircle className={styles.spinner} size={18} aria-hidden />}
          {!!url && <div className={ui.picture}>
            <img ref={image} draggable={false} alt={w.cover} src={url}
              onLoad={({ currentTarget: img }) => setSize({ w: img.naturalWidth, h: img.naturalHeight })}
              onError={() => setFailed(true)} />
            {rect && size && <div className={ui.crop} tabIndex={0} role="group" aria-label={c.crop} data-social-cover-region=""
              style={{ left: rect.x / size.w * 100 + '%', top: rect.y / size.h * 100 + '%',
                width: rect.w / size.w * 100 + '%', height: rect.h / size.h * 100 + '%' }}
              onPointerDown={event => {
                if (event.button !== 0 || !event.isPrimary || !image.current) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                press.current = { x: event.clientX, y: event.clientY, crop: rect, scale: size.w / image.current.getBoundingClientRect().width };
              }}
              onPointerMove={event => {
                const start = press.current;
                if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                move(start.crop, (event.clientX - start.x) * start.scale, (event.clientY - start.y) * start.scale);
              }}
              onLostPointerCapture={() => { press.current = null; }}
              onKeyDown={event => {
                const n = event.shiftKey ? 10 : 1;
                if (event.key === 'ArrowLeft') move(rect, -n, 0);
                else if (event.key === 'ArrowRight') move(rect, n, 0);
                else if (event.key === 'ArrowUp') move(rect, 0, -n);
                else if (event.key === 'ArrowDown') move(rect, 0, n);
                else return;
                event.preventDefault();
                event.stopPropagation();
              }} />}
          </div>}
        </div>
        {size && stage && full && rect && maxZoom && <>
          <div className={styles.track}>
            <span className={styles.stamp}>{c.zoom}</span>
            <input type="range" min="1" max={maxZoom} step="0.01" value={full.w / rect.w} disabled={maxZoom <= 1}
              aria-label={c.zoom} data-social-cover-zoom=""
              onChange={event => setCrop(zoomCrop(rect, event.currentTarget.valueAsNumber, size, stage))} />
            <button type="button" aria-label={c.reset} title={c.reset} onClick={() => setCrop(undefined)}>
              <RotateCcw size={15} aria-hidden />
            </button>
          </div>
          <p className={styles.note}>{c.crop}</p>
        </>}
        {failed ? <p role="alert" className={styles.error}>{w.badPicture}</p> :
          size && !fit && <p role="alert" className={styles.error}>{c.tiny}</p>}
      </div>
    </PublishDialog>
  );
}

type Library = { covers: CoverDesign[]; main: string | null; page: FilmExports };

/** Read saved designs through the local Film plugin and render the chosen cover at export quality. */
export function ProjectCovers({ projectId, onClose, onPick }: Result & { projectId: string }) {
  const c = socialCoverWords[useLanguage()];
  const [library, setLibrary] = React.useState<Library>();
  const [busy, setBusy] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    let live = true;
    void loadFilmExports().then(async page => {
      const result = await page.coversApi.list(projectId);
      if (live) setLibrary({ ...result, page });
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; mounted.current = false; };
  }, [projectId]);
  const pick = async (folder: string) => {
    if (busy || !library) return;
    setBusy(folder);
    setFailed(false);
    try {
      const { url } = await library.page.coversApi.still(projectId, folder);
      if (mounted.current) onPick(url);
    } catch {
      if (mounted.current) { setFailed(true); setBusy(''); }
    }
  };
  return <PublishDialog title={c.project} onClose={onClose}
    data={{ 'data-social-compose-dialog': '', 'data-social-project-dialog': '' }}>
    {failed && <p className={styles.error} role="alert">{c.loadError}</p>}
    {!library && !failed && <LoaderCircle size={18} className={styles.spinner} aria-hidden />}
    {library && (library.covers.length ? <div className={ui.designs}>
      {library.covers.map(cover => {
        const { folder, name, stage } = cover;
        return <button key={folder} type="button" disabled={!!busy} aria-busy={busy === folder}
          data-social-cover-design={folder} onClick={() => void pick(folder)}>
          <img loading="lazy" alt="" src={library.page.coverThumb(projectId, cover, 250)} />
          <bdi>{name}</bdi>
          <small>{busy === folder && <LoaderCircle size={14} className={styles.spinner} aria-hidden />}
            {stage.w} × {stage.h}{library.main === folder && ' · ' + c.main}</small>
        </button>;
      })}
    </div> : <p className={styles.note}>{c.empty}</p>)}
  </PublishDialog>;
}
