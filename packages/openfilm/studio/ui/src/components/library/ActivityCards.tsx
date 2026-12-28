/**
 * The Community's activities as they are listed (lib/activities). On a page of their own (ActivitiesPage) one that is on
 * has the line to itself, its picture beside what it is, each prize and how long is left. Any other there, and every one
 * under 活动 on Chat's home (chat-home/Inspiration), is a tile the size of a film's. The whole of either opens its page.
 */
import * as React from 'react';
import { Trophy } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { activityPicture, inLanguage, openActivity, prizeName, useActivityDays, useTimeLeft, withoutPicture, type Activity } from '@/lib/activities';
import { editionOf, letteredOf } from '@/lib/activity-words';
import styles from './ActivityCards.module.css';

/** Its name, the edition quieter beside it. */
export function ActivityName({ activity }: { activity: Activity }) {
  const { name, edition } = editionOf(activity.id, inLanguage(activity.title, useLanguage()));
  return edition ? <>{name} <small>{edition}</small></> : name;
}

/** Any words in the events' own lettering. */
export const Lettered = ({ children }: { children: string }) => <span className={styles.lettering}><span>{children}</span></span>;

/** Its name in the events' own lettering. `lines`: as a poster has it, in two lines; else in one, as long as there is room. */
export function ActivityTitle({ activity, lines = false }: { activity: Activity; lines?: boolean }) {
  const title = inLanguage(activity.title, useLanguage()), poster = letteredOf(activity.id, title);
  return <span className={styles.lettering} data-long={(lines && poster.long) || undefined}>{(lines ? poster.lines : [title]).map((line) => <span key={line}>{line}</span>)}</span>;
}

const Picture = ({ activity, children }: { activity: Activity; children?: React.ReactNode }) => (
  <span className={styles.picture}>
    <Trophy aria-hidden size={34} strokeWidth={1.4} />
    {activity.picture ? <img src={activityPicture(activity)} alt="" loading="lazy" decoding="async" draggable={false} onError={withoutPicture} /> : null}
    {children}
  </span>
);

/** One that is on, across the page. */
export function ActivityCard({ activity }: { activity: Activity }) {
  const t = useT(), language = useLanguage(), left = useTimeLeft()(activity), { days } = useActivityDays()(activity), number = new Intl.NumberFormat(language);
  const text = inLanguage(activity.text, language), reward = inLanguage(activity.reward, language), prizes = activity.prizes.length;
  return (
    <div className={styles.one}>
      <button type="button" className={styles.card} data-activity-open={activity.id} onClick={() => openActivity(activity.id)}>
        <Picture activity={activity} />
        <span className={styles.said}>
          <strong className={styles.name}><ActivityTitle activity={activity} /></strong>
          {text ? <span className={styles.text}>{text}</span> : null}
          {prizes ? (
            <span className={styles.prizes}>{activity.prizes.slice(0, 3).map(({ credits, places }, prize) => (
              <span key={prize}><span>{prizeName(t, prize)}</span><b>{number.format(credits)}</b><span>{t(places === 1 ? 'activity.place' : 'activity.places').replace('{n}', number.format(places))}</span></span>
            ))}</span>
          ) : reward ? <span className={styles.reward}>{reward}</span> : null}
          <span className={styles.foot}>
            <span className={styles.when}>{left ? <b>{left}</b> : null}<span>{days}</span></span>
            <span className={styles.go}>{t(activity.join ? 'activity.join' : 'activity.see')}</span>
          </span>
        </span>
      </button>
    </div>
  );
}

/** One as a tile. On: how long is left, and what is won; being judged or over: when the winners are named, or who they are, else when it was. `fromHome`: its page is left for the home again. */
export function ActivityTile({ activity, fromHome = false }: { activity: Activity; fromHome?: boolean }) {
  const t = useT(), language = useLanguage(), { days, stands } = useActivityDays()(activity), left = useTimeLeft()(activity), reward = activity.running ? inLanguage(activity.reward, language) : '';
  const names = [...new Set(activity.winners.map(({ name, film }) => name || film?.slice('example:'.length).split('/')[0] || '').filter(Boolean))], first = names.slice(0, 2).join(t('assetDrawer.listSep'));
  const won = !first ? '' : names.length > 2 ? t('activity.wonByMore').replace('{names}', first).replace('{n}', String(activity.winners.length)) : t('activity.wonBy').replace('{names}', first);
  return (
    <button type="button" className={styles.tile} data-activity-open={activity.id} onClick={() => openActivity(activity.id, fromHome)}>
      <Picture activity={activity}><span className={styles.stands}>{left || stands}</span></Picture>
      <strong className={styles.name}><ActivityName activity={activity} /></strong>
      <span className={styles.note}>{won || reward || days}</span>
    </button>
  );
}
