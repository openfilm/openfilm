/** What stands over the place to write (lib/home-page `top`), where the season has nothing of its own there: a question, words of one's own, or the time. */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import type { HomeLook } from '@/lib/home-page';
import styles from './Home.module.css';

function Clock({ halves }: { halves: boolean }) {
  const language = useLanguage();
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), 60_000 - (Date.now() % 60_000) + 20);
    return () => window.clearTimeout(timer);
  }, [now]);
  /* the hour alone, however the language says the half of the day it is in */
  const time = new Intl.DateTimeFormat(language, { hour: halves ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: halves ? 'h12' : 'h23' }).formatToParts(now)
    .filter(({ type }) => type !== 'dayPeriod').map(({ value }) => value).join('').trim();
  return (
    <time className={styles.clock} dateTime={now.toISOString()} data-home-clock="">
      <b>{time}</b>
      <span>{new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric', weekday: 'long' }).format(now)}</span>
    </time>
  );
}

export function HomeTop({ look: { top, words, halves } }: { look: Pick<HomeLook, 'top' | 'words' | 'halves'> }) {
  const t = useT();
  if (top === 'clock') return <Clock halves={halves} />;
  /* none written yet: the question stands in for them, so that one sees where they go */
  return top === 'none' ? null : <span data-home-words="">{(top === 'words' && words.trim()) || t('chatHome.title')}</span>;
}
