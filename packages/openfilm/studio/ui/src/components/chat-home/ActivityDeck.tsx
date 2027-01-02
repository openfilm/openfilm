/**
 * The Community's activities at the head of the home's cards (lib/activities): those running now, written and changed at
 * any time in OpenFilm's own console, or the last few that ended while none is. One is read about and taken part in on
 * its page in the Community, which a press opens. With none at all there is no card, and the tools have the whole width.
 */
import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { activityPicture, inLanguage, openActivity, type Activity } from '@/lib/activities';
import { loadActivityCover } from '@/lib/activity-cover';
import { type useFestival, showFestival } from '../festival/campaign';
import { firstEditionsLast, outsideFestival } from '../festival/catalog';
import { communityOpen, type Phase } from '../festival/schedule';
import { contestIds } from '../festival/prizes';
import { FestivalSlide } from '../festival/FestivalArt';
import { ActivityTitle } from '../library/ActivityCards';
import { ActivityTag } from './ActivityTag';
import styles from './ActivityDeck.module.css';

const ROTATION_MS = 6000, MOST = 5, ENDED = 3;
/* its name without the day it begins and its number: next week's stands where this week's was put */
const series = (id: string) => id.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-?\d+$/, '');
/** Those there is a card for; `order`: the ones the console put on the home, first to last, each with its later editions. */
export const onHome = (all: readonly Activity[], order: readonly string[] | null = null): readonly Activity[] => {
  const on = all.filter((one) => one.running && one.state === 'on'), put = [...new Set((order ?? []).flatMap((id) => on.filter((one) => one.id === id || series(one.id) === series(id))))], running = put.length ? put : on;
  return running.length ? running.sort(firstEditionsLast).slice(0, MOST) : all.filter(one => one.state === 'over').slice(0, ENDED);
};

/** Home reserves space only for slides it can show. Judging stays in the Events tab. */
export function homeSlides(all: readonly Activity[], order: readonly string[] | null, festival: ReturnType<typeof useFestival>) {
  const { visible, selected, phase, freeChat, sale } = festival;
  if (!visible) return onHome(all, order);
  const cards = onHome(all.filter(item => outsideFestival(item) && communityOpen(item, selected)), order);
  if (phase === 'review') return cards;
  const edition = phase === 'payout' || phase === 'ended'
    ? contestIds : ['film', 'whale', ...(freeChat ? ['free'] : []), ...(sale ? ['sale'] : []), 'contribute', 'invite'];
  return [...edition, ...cards];
}

export function ActivityDeck({ slides, phase }: { slides: readonly (Activity | string)[]; phase: Phase }) {
  const t = useT(), language = useLanguage();
  const deck = React.useRef<HTMLElement>(null);
  const count = slides.length;
  // The parent rebuilds the array on render. Only restart loading if the actual set of picture URLs changes.
  const sources = slides.flatMap(card => typeof card !== 'string' && card.picture ? [activityPicture(card)] : []).join(' ');
  const [covers, setCovers] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    const stops = sources.split(' ').filter(Boolean).map(src =>
      loadActivityCover(src, url => setCovers(old => ({ ...old, [src]: url }))));
    return () => stops.forEach(stop => stop());
  }, [sources]);
  // Consecutive keys keep both neighbours in place across the last-to-first transition.
  const [position, move] = React.useState(0);
  const index = (offset: number) => ((position + offset) % count + count) % count;
  const turn = (by: number) => move(n => n + by);

  React.useEffect(() => {
    const el = deck.current;
    if (!el || count < 2) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    let visible = false;
    const schedule = () => {
      window.clearInterval(timer);
      if (!visible || reduced.matches || document.hidden || el.matches(':hover, :has(:focus-visible)')) return;
      timer = window.setInterval(() => move(n => n + 1), ROTATION_MS);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      schedule();
    });
    observer.observe(el);
    const events = ['pointerenter', 'pointerleave', 'focusin', 'focusout'];
    // Wait until focus and hover state reflect the new target.
    const refresh = () => queueMicrotask(schedule);
    events.forEach(type => el.addEventListener(type, refresh));
    reduced.addEventListener('change', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      visible = false;
      window.clearInterval(timer);
      observer.disconnect();
      events.forEach(type => el.removeEventListener(type, refresh));
      reduced.removeEventListener('change', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [count]);

  // Sideways gestures loop. At either end, a new vertical scroll moves the page.
  const canScroll = React.useEffectEvent((by: number) => {
    const current = (position % count + count) % count;
    return current + by >= 0 && current + by < count;
  });
  const scroll = React.useEffectEvent(turn);
  React.useEffect(() => {
    const el = deck.current;
    if (!el || count < 2) return;
    let last = 0, sum = 0, taken = false;
    const wheel = (event: WheelEvent) => {
      const { deltaX, deltaY, timeStamp } = event;
      if (event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
      const horizontal = Math.abs(deltaX) > Math.abs(deltaY);
      const delta = horizontal ? deltaX : deltaY;
      if (!delta) return;
      if (timeStamp - last > 140 || delta * sum < 0) { sum = 0; taken = false; }
      last = timeStamp;
      const by = Math.sign(delta);
      if (!horizontal && !taken && !canScroll(by)) return;
      event.preventDefault();
      sum += event.deltaMode === 0 ? delta : delta * 32;
      if (!taken && Math.abs(sum) >= 24) {
        taken = true;
        scroll(by);
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [count]);

  if (!count) return null;
  const active = slides[index(0)];
  const activeId = typeof active === 'string' ? active : active.id;
  return (
    <section ref={deck} className={styles.deck} aria-label={t('activity.creative')}
      onKeyDown={event => {
        if (count < 2 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        turn(event.key === 'ArrowLeft' ? -1 : 1);
      }}>
      <button type="button" className={styles.poster} data-home-activity={activeId} onClick={() => typeof active === 'string' ? showFestival(active) : openActivity(active.id, true)}>
        {(count > 1 ? [-1, 0, 1] : [0]).map(offset => {
          const card = slides[index(offset)];
          if (typeof card === 'string') return (
            <span key={position + offset} aria-hidden={offset !== 0} className={styles.slide}
              style={{ transform: `translateX(${offset * 100}%)` }}>
              <FestivalSlide id={card} phase={phase} />
            </span>
          );
          const note = inLanguage(card.reward, language) || inLanguage(card.text, language);
          const cover = card.picture && covers[activityPicture(card)];
          return (
            <span key={position + offset} aria-hidden={offset !== 0} className={styles.slide} data-over={card.running ? undefined : ''}
              style={{ transform: `translateX(${offset * 100}%)` }}>
              {cover ? <img src={cover} alt="" draggable={false} /> : null}
              <ActivityTag>{t(card.running ? 'activity.creative' : 'activity.over')}</ActivityTag>
              <span className={styles.copy}><strong><ActivityTitle activity={card} lines /></strong>{note ? <span>{note}</span> : null}</span>
            </span>
          );
        })}
      </button>
      {count > 1 && <div className={styles.controls}>
        <button type="button" data-activity-turn="prev" aria-label={t('chatHome.earlier')} onClick={() => turn(-1)}><ChevronLeft size={14} strokeWidth={2} aria-hidden /></button>
        <button type="button" data-activity-turn="next" aria-label={t('chatHome.later')} onClick={() => turn(1)}><ChevronRight size={14} strokeWidth={2} aria-hidden /></button>
      </div>}
    </section>
  );
}
