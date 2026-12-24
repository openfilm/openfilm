/**
 * The video one wants a film like, as it is watched and once it is known (lib/watching): in its dialog on the stage at
 * the left, played, with its shots under it, each as wide as it is long; on Chat's home in the drawer under the words.
 * Nobody hears or sees the playing itself: what is shown while it goes on are small pictures of what was there.
 */
import * as React from 'react';
import { CircleAlert, LoaderCircle } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import type { Reference } from '@/lib/references';
import { createWatching, watchedReference, type Watched, type Watching } from '@/lib/watching';
import { clock, fillIn, seconds } from '../library-page/words';
import { StagePane } from './SceneStage';
import dialog from './Dialog.module.css';
import css from './Watched.module.css';

export const watching = createWatching(() => ({ ...(studioHost?.web?.watch ? { play: studioHost.web.watch } : {}), had: api.watched, apart: api.takeApart }));
export const isGoing = (it: Watching | null): boolean => Boolean(it && it.state !== 'known' && it.state !== 'failed');

/* so many show each: with the last of them gone it is watched no longer */
const shown = new Map<string, number>();
/* a link still being typed is not looked for */
const TYPED = 250;
/** `of` (a link, a file's path; '': none) watched for as long as this is there. */
export function useWatching(of: string): Watching | null {
  const now = React.useSyncExternalStore(watching.subscribe, watching.get);
  const none = now === null;
  React.useEffect(() => {
    if (!of) return undefined;
    shown.set(of, (shown.get(of) ?? 0) + 1);
    return () => {
      const left = (shown.get(of) ?? 1) - 1;
      if (left) shown.set(of, left); else shown.delete(of);
      if (!left && watching.get()?.of === of && !watching.get()?.awaited) watching.end();
    };
  }, [of]);
  React.useEffect(() => {
    if (!of || watching.get()?.of === of) return undefined;
    const timer = window.setTimeout(() => watching.begin(of), TYPED);
    return () => window.clearTimeout(timer);
  }, [of, none]);
  return now?.of === of ? now : null;
}

type T = (path: string) => string;
/** How long it is and of how many shots, in words. */
const measured = ({ length, shots }: Watched, t: T) => fillIn(t(shots.length > 1 ? 'watched.known' : 'watched.oneShot'), { s: seconds(length, t), n: shots.length });
const titleOf = ({ seen, watched }: Watching) => watched?.title ?? seen?.title ?? '';

/** What it is told as, with the first message of its film; and what that film is called. */
export const referenceOfWatched = (watched: Watched, t: T): Reference => watchedReference(watched, [
  ...(watched.site ? [[t('watched.site'), watched.site] as [string, string]] : []),
  [t('watched.length'), clock(watched.length)], [t('watched.shots'), String(watched.shots.length)],
]);
const NAME = 28;
export const projectOfWatched = ({ title }: Watched, t: T): string => fillIn(t('watched.project'), { title: title.length > NAME ? `${title.slice(0, NAME - 1).trimEnd()}…` : title });

/** A cover as its page shows it, or as Studio is given it where the site shows it on its own pages only. */
function Cover({ it, onRatio }: { it: Watching; onRatio?: ((ratio: number) => void) | undefined }) {
  const [tries, setTries] = React.useState(0);
  const { cover, url } = it.seen ?? {};
  const src = cover ? [cover, `/api/saved/web/picture?${new URLSearchParams({ at: cover, page: url ?? '' })}`][tries] : undefined;
  return src ? <img src={src} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setTries(tries + 1)} onLoad={(event) => onRatio?.(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight)} />
    : <span className={css.empty}>{isGoing(it) ? <LoaderCircle size={20} strokeWidth={2} aria-hidden /> : null}</span>;
}

/* as many places as pictures come while it is played (apps/desktop web-watch.mjs) */
const PLACES = 24;
/** What was seen of it so far; once it is known its shots, each as wide as it is long, which show where it begins. */
function Reel({ it, now = -1, onShot }: { it: Watching; now?: number; onShot?: ((at: number) => void) | undefined }) {
  const t = useT();
  const { watched, stills } = it;
  if (!watched) {
    return <div className={css.reel} data-going="" aria-hidden>{Array.from({ length: PLACES }, (_, i) => { const still = stills.find(({ share }) => Math.min(PLACES - 1, Math.floor(share * PLACES)) === i); return <span key={i}>{still ? <img src={still.src} alt="" draggable={false} /> : null}</span>; })}</div>;
  }
  const at = watched.shots.findLastIndex((shot) => shot.at <= now + 20);
  const Part = onShot ? 'button' : 'span';
  return (
    <div className={css.reel} data-close={watched.shots.length > 48 || undefined} data-watched-shots={watched.shots.length}>
      {watched.shots.map((shot, i) => (
        <Part key={shot.at} {...(onShot ? { type: 'button' as const, tabIndex: -1, onClick: () => onShot(shot.at) } : {})} style={{ flexGrow: shot.for }} data-now={(now >= 0 && i === at) || undefined} title={fillIn(t('watched.shot'), { n: i + 1, s: seconds(shot.for, t) })}>
          {i < watched.stills ? <img src={`/api/watched/${watched.id}/${i}.jpg`} alt="" draggable={false} loading="lazy" decoding="async" /> : null}
        </Part>
      ))}
    </div>
  );
}

/** Where it stands, in a line. */
function said(it: Watching, t: T): string {
  if (it.watched) return measured(it.watched, t);
  if (it.state === 'failed') return it.why === 'left' ? '' : t(`watched.why_${it.why}`);
  return t(`watched.${it.state}`);
}

/** The dialog's left side. `src`: a file of one's own, as it is shown. */
export function WatchedStage({ it, src }: { it: Watching; src?: string | undefined }) {
  const t = useT();
  const { state, watched, stills, why } = it;
  const film = src ?? (watched ? `/api/watched/${watched.id}/film` : undefined);
  const video = React.useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = React.useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [at, setAt] = React.useState(-1);
  const [seen, setSeen] = React.useState(0);
  React.useEffect(() => { const el = video.current; if (!el) return; if (playing) void el.play().catch(() => setPlaying(false)); else el.pause(); }, [playing, film]);
  const last = stills.at(-1), failed = state === 'failed' && why !== 'left';
  /* nothing of it was seen at all: why, and what still can be done, where it would stand */
  if (failed && !last && !it.seen?.cover && !film) {
    return (
      <div className={dialog.stage}>
        <div className={dialog.ground} aria-hidden />
        <div className={css.nothing} role="status" data-watched={state}><CircleAlert size={26} strokeWidth={1.6} aria-hidden /><p>{said(it, t)}</p><small>{t('watched.still')}</small></div>
      </div>
    );
  }
  return (
    <StagePane picture={watched ? `/api/watched/${watched.id}/0.jpg` : stills[0]?.src ?? null} ratio={watched ? watched.w / watched.h : seen || 9 / 16} mark={t('watched.original')} playing={playing} onPlaying={film ? setPlaying : undefined}
      foot={(
        <div className={css.foot} data-watched={state}>
          {failed ? <p className={css.why} role="status"><CircleAlert size={16} strokeWidth={2} aria-hidden />{said(it, t)}</p> : (
            <>
              <Reel it={it} now={at} onShot={film ? (ms) => { const el = video.current; if (el) { el.currentTime = ms / 1000; setAt(ms); setPlaying(true); } } : undefined} />
              <p role="status"><b>{said(it, t)}</b>{watched ? <span className={css.inks} aria-hidden>{watched.colors.map((hex) => <i key={hex} style={{ background: hex }} />)}</span> : state === 'playing' && it.length ? <em>{clock(it.at)} / {clock(it.length)}</em> : null}</p>
            </>
          )}
          <small>{failed ? t('watched.still') : watched?.part ? fillIn(t('watched.part'), { s: seconds(watched.length, t) }) : watched ? t('watched.unused') : src ? '' : t('watched.private')}</small>
        </div>
      )}>
      {film ? <video ref={video} className={css.film} src={film} poster={watched ? `/api/watched/${watched.id}/0.jpg` : undefined} muted loop playsInline onLoadedMetadata={(event) => { const { videoWidth: w, videoHeight: h } = event.currentTarget; if (h) setSeen(w / h); }} onTimeUpdate={(event) => setAt(event.currentTarget.currentTime * 1000)} data-watched-film="" />
        : <span className={css.film}>{last ? <img src={last.src} alt="" draggable={false} onLoad={(event) => setSeen(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight)} /> : <Cover key={it.seen?.cover} it={it} onRatio={setSeen} />}</span>}
    </StagePane>
  );
}

/** In the drawer of Chat's home: what it looks like, in the place of the cover of what makes one like it. */
export function WatchedFace({ it }: { it: Watching }) {
  const last = it.stills.at(-1);
  return <span className={css.face}>{it.watched ? <img src={`/api/watched/${it.watched.id}/0.jpg`} alt="" draggable={false} /> : last ? <img src={last.src} alt="" draggable={false} /> : <Cover key={it.seen?.cover} it={it} />}</span>;
}
/** And beside it which it is, how far it is watched, and its shots. */
export function WatchedLines({ it }: { it: Watching }) {
  const t = useT();
  const failed = it.state === 'failed';
  return (
    <div className={css.lines} data-watched={it.state}>
      <p title={titleOf(it)}>{titleOf(it) || t('watched.looking')}</p>
      <small role="status" data-failed={failed || undefined} title={failed ? said(it, t) : undefined}>
        <span>{it.awaited ? t('watched.waits') : said(it, t)}{it.state === 'playing' && it.length ? ` ${clock(it.at)} / ${clock(it.length)}` : ''}</span>
        {it.awaited ? <button type="button" onClick={watching.skip} data-watched-skip="">{t('watched.skip')}</button> : null}
      </small>
      {failed ? null : <Reel it={it} />}
    </div>
  );
}
