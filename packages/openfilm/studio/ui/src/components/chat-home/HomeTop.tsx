/** What stands over the place to write (lib/home-page `top`), where the season has nothing of its own there: a question, or the time. */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import type { Top } from '@/lib/home-page';
import styles from './Home.module.css';

function Clock() {
  const language = useLanguage();
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), 60_000 - (Date.now() % 60_000) + 20);
    return () => window.clearTimeout(timer);
  }, [now]);
  return (
    <time className={styles.clock} dateTime={now.toISOString()} data-home-clock="">
      <b>{new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)}</b>
      <span>{new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric', weekday: 'long' }).format(now)}</span>
    </time>
  );
}

export function HomeTop({ top }: { top: Top }) {
  const t = useT();
  return top === 'clock' ? <Clock /> : top === 'question' ? <span>{t('chatHome.title')}</span> : null;
}
