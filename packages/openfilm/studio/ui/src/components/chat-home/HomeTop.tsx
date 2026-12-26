/** What stands over the place to write (lib/home-page `top`): a question, words of one's own, or the time. */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import type { HomeLook } from '@/lib/home-page';
import styles from './ChatHome.module.css';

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

export const HomeTop = React.memo(function HomeTop({ top, words, halves }: Pick<HomeLook, 'top' | 'words' | 'halves'>) {
  const t = useT();
  /* the page is named for who does not see it whatever stands there; no words written yet: the question stands in for
     them, so that one sees where they go */
  return (
    <>
      {top === 'clock' ? <Clock halves={halves} /> : null}
      <h1 className={top === 'clock' || top === 'none' ? 'sr-only' : undefined} data-home-words="">{(top === 'words' && words.trim()) || t('chatHome.title')}</h1>
    </>
  );
});
