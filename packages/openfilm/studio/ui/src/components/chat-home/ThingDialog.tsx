/**
 * What one of the things of Chat's home is, for those that are no skill of OpenFilm's own (those have SceneDialog): its
 * picture or its film at the left, or its icon where it has none, and at the right what it does, what one could say to
 * it and what its maker says it can do. From here it is used at once, with one of those sentences if one likes, or put
 * on the home to have it at hand. ← and → go on to the ones beside it.
 */
import * as React from 'react';
import { ArrowUpRight, CornerDownRight, Loader2, Pause, Pin, Play } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { HomeDialog, type Left } from './HomeDialog';
import type { Hearing } from './hearing';
import { StagePane } from './SceneStage';
import { Cover } from './Shown';
import { ThingIcon, coverOf, filmOf, isKeptThing, isWorkbench, kindOf, pageOf, pointsOf, triesOf, type Thing } from './things';
import styles from './Dialog.module.css';

const TITLE = 'thing-dialog-title';
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How wide `src` is for its height, once that is known; within what a stage shows well. */
function useRatio(src: string | undefined): number {
  const [ratio, setRatio] = React.useState<{ src: string; is: number } | null>(null);
  React.useEffect(() => {
    if (!src) return undefined;
    const picture = new Image();
    let live = true;
    picture.onload = () => { if (live && picture.naturalHeight) setRatio({ src, is: Math.min(16 / 9, Math.max(9 / 16, picture.naturalWidth / picture.naturalHeight)) }); };
    picture.src = src;
    return () => { live = false; };
  }, [src]);
  return ratio && ratio.src === src ? ratio.is : 16 / 10;
}

export function ThingDialog({ thing, on, using, hearing, onUse, onStand, ...left }: Left & {
  thing: Thing;
  /** it stands on the home; it is in what is being written */
  on: boolean; using: boolean;
  hearing: Hearing;
  /** into what is being written, with `words` for it; or opened, for what is opened */
  onUse: (words?: string) => void;
  onStand: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [playing, setPlaying] = React.useState(() => !still());
  const cover = coverOf(thing), film = filmOf(thing), ratio = useRatio(cover);
  const heard = hearing.can(thing), sounds = hearing.now?.id === thing.id;
  const tries = triesOf(thing, language, t), points = pointsOf(thing, language), page = pageOf(thing);
  const lit = cover ?? (isKeptThing(thing) ? thing.keep.pic : thing.kind === 'plugin' ? thing.plugin.appIcon : thing.kind === 'skill' ? thing.skill.appIcon : undefined);
  /* one that is heard stops as another is come to */
  React.useEffect(() => () => { if (sounds) hearing.hear(thing); }, [thing.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const opens = isWorkbench(thing) || thing.kind === 'project';
  return (
    <HomeDialog label={TITLE} {...left}>
      <StagePane picture={lit ?? null} ratio={cover ? ratio : 16 / 10} mark={kindOf(thing, t)} playing={heard ? sounds : playing} onPlaying={heard ? () => hearing.hear(thing) : film ? setPlaying : undefined}>
        {cover ? <Cover poster={cover} film={film ?? null} playing={playing} /> : <span className={styles.alone}><ThingIcon thing={thing} size={148} /></span>}
        {heard ? <button type="button" className={styles.hear} aria-label={t(sounds ? 'homePage.quiet' : 'homePage.hear').replace('{name}', thing.name)} onClick={() => hearing.hear(thing)} data-thing-hear="">{sounds && hearing.now?.coming ? <Loader2 size={24} className="animate-spin" aria-hidden /> : sounds ? <Pause size={24} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={24} fill="currentColor" strokeWidth={0} aria-hidden />}</button> : null}
      </StagePane>
      <div className={styles.form} data-thing-dialog={thing.id}>
        <div key={thing.id} className={styles.scroll}>
          <header>
            {cover ? <span className={styles.icon}><ThingIcon thing={thing} size={56} /></span> : null}
            <h2 id={TITLE}>{thing.name}</h2>
            <p className={styles.whole}>{thing.said ?? thing.gist}</p>
          </header>
          {tries.length ? (
            <section className={styles.sayings} aria-label={t('homePage.trySay')}>
              <h3>{t('homePage.trySay')}</h3>
              {tries.map((words) => <button key={words} type="button" onClick={() => onUse(words)} data-thing-try=""><CornerDownRight size={15} strokeWidth={1.8} aria-hidden /><span>{words}</span></button>)}
            </section>
          ) : null}
          {points.length ? <dl className={styles.points}>{points.map(({ title, text }) => <div key={title}><dt>{title}</dt><dd>{text}</dd></div>)}</dl> : null}
          {page ? <button type="button" className={styles.addNote} onClick={() => { left.onClose(); page(); }} data-thing-page="">{t(thing.kind === 'film' ? 'chatHome.whole' : 'homePage.fullPage')}<ArrowUpRight size={15} strokeWidth={1.9} aria-hidden /></button> : null}
        </div>
        <footer className={styles.both}>
          <button type="button" className={styles.second} aria-pressed={on} onClick={onStand} data-thing-stand=""><Pin size={16} strokeWidth={1.9} fill={on ? 'currentColor' : 'none'} aria-hidden />{t(on ? 'homePage.on' : 'homePage.putOn')}</button>
          <button type="button" className={styles.make} onClick={() => onUse()} data-thing-use="">{t(using ? 'homePage.takeOut' : opens ? 'homePage.open' : 'homePage.use')}</button>
        </footer>
      </div>
    </HomeDialog>
  );
}
