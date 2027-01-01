import { useLanguage } from '@/i18n';
import { activitySchedule } from '../../i18n/activity-schedule';
import type { Activity } from '@/lib/activities';
import styles from './ActivityPage.module.css';

const day = 86_400_000;
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function beijing(at: number) {
  const parts = Object.fromEntries(clock.formatToParts(at).map(part => [part.type, part.value]));
  return { date: `${parts.month}.${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function ActivitySchedule({ activity }: { activity: Activity }) {
  const t = activitySchedule[useLanguage()] ?? activitySchedule.en;
  const open = Date.parse(activity.from), close = Date.parse(activity.closes ?? '');
  if (!Number.isFinite(open) || !Number.isFinite(close) || close < open || !activity.judging) return null;
  const from = beijing(open), end = beijing(close), due = beijing(close + activity.judging * day);
  const reviewing = activity.state === 'judging';
  const published = activity.state === 'over' && activity.winners.length > 0;
  const steps = [
    [from.date + '  ' + from.time, t.opens],
    [end.date + '  ' + end.time, t.closes],
    [end.date + ' – ' + due.date, reviewing ? t.now : t.judging],
    [t.by.replace('{time}', due.date + '  ' + due.time), published ? t.announced : t.results],
  ];
  const current = published ? 3 : reviewing ? 2 : 0;
  return <aside className={styles.schedule} data-activity-schedule="" aria-label={t.title}>
    <h2>{t.title}<small>{t.zone}</small></h2>
    <dl>{steps.map(([when, what], i) => <div key={i} aria-current={current === i ? 'step' : undefined} data-past={i < current || undefined}>
      <dt>{when}</dt><dd>{what}</dd>
    </div>)}</dl>
    {reviewing && <p>{t.note}</p>}
  </aside>;
}
