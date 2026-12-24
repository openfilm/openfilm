/**
 * What a dialog of Chat's home shows of what will be made: it plays, in the shape it will have, on a ground made of its
 * own picture. How it looks is picked right under it, each look shown as it is, and what the person gave takes the
 * place of ours. One that is a before and an after has its line dragged across.
 */
import * as React from 'react';
import { Clock3, Images, Music2, Pause, Play } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { drawsHere, type HeldFile } from '@/lib/held-files';
import { itemByCid, posterUrl } from '@/lib/library';
import { choicesOf } from '@/lib/scene-picks';
import { ratioOf, type Picked, type Scene } from '@/lib/scenes';
import { drawnBy } from './HeldFiles';
import { Shown } from './Shown';
import { hasSplit, pictureUrl, wears, type Own } from './sample/Sample';
import styles from './Dialog.module.css';

/** What the person gave, as it is drawn: its shape, and a picture of it (a video's, a moment in). `from`: the address the
 * file is held by (lib/held-files), which `url` is not for a picture the page cannot draw itself. */
export interface Drawn extends Own { ratio: number; still: string; from: string }

/* a moment of a video as a small picture: many of it are shown at once */
function stillOf(video: HTMLVideoElement): string {
  const { videoWidth: w, videoHeight: h } = video, by = Math.min(1, 560 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * by);
  canvas.height = Math.round(h * by);
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.84);
}

/** The pictures and videos among `files` that can be drawn: a picture the page cannot draw itself (a HEIC photo) as
 * Studio draws it (HeldFiles `drawnBy`). */
export function useDrawn(files: readonly HeldFile[]): readonly Drawn[] {
  /* by the address each is held by: its width over its height (0 for one nothing draws), and a picture of it */
  const [seen, setSeen] = React.useState<Readonly<Record<string, { ratio: number; still: string }>>>({});
  React.useEffect(() => {
    let live = true;
    const loading = new Set<HTMLVideoElement>();
    for (const held of files) {
      const { url, kind } = held;
      if (!url || url in seen) continue;
      const is = (ratio: number, still = url) => { if (live) setSeen((now) => (url in now ? now : { ...now, [url]: { ratio, still } })); };
      if (kind === 'video') {
        const video = document.createElement('video');
        /* Another project's video is served on the film origin. Read its frame on this page's canvas. */
        if (!held.file) video.crossOrigin = 'anonymous';
        video.muted = true;
        video.preload = 'auto';
        loading.add(video);
        video.onloadeddata = () => {
          if (video.videoHeight) is(video.videoWidth / video.videoHeight, stillOf(video)); else is(0);
          loading.delete(video);
          video.removeAttribute('src');
        };
        video.onerror = () => { loading.delete(video); is(0); };
        video.src = `${url}#t=0.4`;
      } else {
        const read = (src: string, failed: () => void) => {
          const picture = new Image();
          picture.onload = () => is(picture.naturalWidth / picture.naturalHeight, src);
          picture.onerror = failed;
          picture.src = src;
        };
        /* its own would not draw, or cannot: the one Studio makes of it */
        const made = () => void drawnBy(held).then((src) => (src ? read(src, () => is(0)) : is(0)));
        if (!held.file || drawsHere(held.name)) read(url, made); else made();
      }
    }
    return () => {
      live = false;
      for (const video of loading) {
        video.onloadeddata = video.onerror = null;
        video.removeAttribute('src');
        video.load();
      }
    };
  }, [files]); // eslint-disable-line react-hooks/exhaustive-deps
  return React.useMemo(() => files.flatMap(({ url, kind }) => {
    const it = url ? seen[url] : undefined;
    return url && it?.ratio ? [{ url: kind === 'video' ? url : it.still, video: kind === 'video', from: url, ...it }] : [];
  }), [files, seen]);
}

/** The dialog's left side: a ground of `picture`, or of a look's `tone`, and what stands on it. */
export function StagePane({ picture, tone, ratio, mark, playing, onPlaying, foot, children }: {
  picture: string | null;
  /** what lights the wall in place of a picture: the ground of the look picked, or of what is drawn */
  tone?: string | undefined; ratio: number;
  /** what it is: a sample, or about what the person's will be */
  mark: string; playing: boolean; onPlaying?: ((playing: boolean) => void) | undefined; foot?: React.ReactNode; children: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className={styles.stage}>
      <div className={styles.ground} data-tone={picture ? undefined : tone} aria-hidden>{picture ? <img key={picture} src={picture} alt="" draggable={false} /> : null}</div>
      <div className={styles.stageHead}>
        <span className={styles.tag}>{mark}</span>
        {onPlaying ? <button type="button" className={styles.play} aria-label={t(playing ? 'chatHome.pause' : 'chatHome.play')} onClick={() => onPlaying(!playing)} data-scene-play="">{playing ? <Pause size={15} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={15} fill="currentColor" strokeWidth={0} aria-hidden />}</button> : null}
      </div>
      <div className={styles.screen}><div className={styles.film} style={{ '--r': ratio } as React.CSSProperties} data-scene-stage="" data-frame="">{children}</div></div>
      {foot}
    </div>
  );
}

/* what is drawn with no picture lights the wall with a colour of its own */
const TONES: Readonly<Record<string, string>> = { letter: 'wine', kings: 'night', route: 'map', screen: 'desk' };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function SceneStage({ scene, picked, onPick, own, said }: { scene: Scene; picked: Picked; onPick: (id: keyof Picked, choice: string) => void; own: readonly Drawn[]; said: string }) {
  const t = useT();
  const language = useLanguage();
  const [playing, setPlaying] = React.useState(() => !still());
  /* how far across the line between before and after was put; null: it goes by itself */
  const [split, setSplit] = React.useState<number | null>(null);
  const { look: id } = scene, look = id && picked[id];
  const template = scene.template ? itemByCid(`template/${scene.template}`) : null;
  /* what is drawn on a ground of its own has no picture to light the wall with */
  const drawn = id === 'film' || id === 'board';
  /* what is of the person's: of what they gave, as far as that can be shown */
  const mine = wears(scene.shows) && !template ? own : [], about = mine.length > 0 || (wears(scene.shows) && !template && Boolean(said.trim()));
  const ground = template ? posterUrl(template) : mine[0] ? mine[0].still : drawn ? null : (look && pictureUrl(look)) || pictureUrl(scene.shows[1] ?? '');
  const choices = id ? choicesOf(id, language) : [];
  /* many small videos at once would be slow: the looks are tried on pictures of them */
  const tried = React.useMemo(() => own.map(({ still }) => ({ url: still, video: false })), [own]);
  return (
    <StagePane picture={ground || null} tone={drawn ? look : TONES[scene.shows[0]]} ratio={template ? 16 / 9 : ratioOf(scene, picked, mine[0]?.ratio)} mark={t(about ? 'chatHome.about' : 'chatHome.sample')} playing={playing} onPlaying={setPlaying}
      foot={id && choices.length > 1 ? (
        <div role="radiogroup" aria-label={t(`chatPick.${id}`)} className={styles.looks} data-scene-looks={id}>
          {choices.map((choice) => (
            <label key={choice}>
              <input type="radio" name="scene-look" value={choice} checked={choice === look} onChange={() => onPick(id, choice)} />
              <span><Shown scene={scene} look={choice} picks={picked} own={tried} said={said} /></span>
              {t(`chatPick.${id}_${choice}`)}
            </label>
          ))}
        </div>
      ) : template ? (
        <ul className={styles.holds}>
          {template.slots ? <li><Images size={14} strokeWidth={1.9} aria-hidden />{t('chatHome.holds').replace('{n}', String(template.slots))}</li> : null}
          {template.durationMs ? <li><Clock3 size={14} strokeWidth={1.9} aria-hidden />{t('chatHome.seconds').replace('{n}', String(Math.round(template.durationMs / 1000)))}</li> : null}
          {template.music || scene.music ? <li><Music2 size={14} strokeWidth={1.9} aria-hidden />{t('chatHome.withMusic')}</li> : null}
        </ul>
      ) : null}>
      <div className={styles.split} data-held={split === null ? undefined : ''} style={split === null ? undefined : { '--held': `${split}%` } as React.CSSProperties}>
        <Shown scene={scene} look={look} picks={picked} own={own} said={said} playing={playing} />
        {hasSplit(scene.shows) ? <input type="range" min={0} max={100} value={split ?? 50} aria-label={t('chatHome.compare')} title={t('chatHome.compare')} onChange={(event) => setSplit(Number(event.target.value))} data-scene-split="" /> : null}
      </div>
    </StagePane>
  );
}
