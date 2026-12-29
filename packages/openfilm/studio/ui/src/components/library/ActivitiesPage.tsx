/** The Community's activities (lib/activities), all of them: those on now, those being judged, and those before with who won. */
import { useT } from '@/i18n';
import { useActivities, type Activity } from '@/lib/activities';
import { ActivityCard, ActivityTile } from './ActivityCards';
import styles from './ActivitiesPage.module.css';

export function ActivitiesPage() {
  const t = useT(), all = useActivities(), of = (state: Activity['state']) => all?.filter((one) => one.state === state) ?? [], on = of('on');
  return (
    <div className={styles.page} data-community-scroll="" data-activities-page="" aria-busy={!all}>
      <div className={styles.column}>
        <header className={styles.head}><h1>{t('activity.creative')}</h1><p>{t('activity.about')}</p></header>
        {on.length ? <section aria-label={t('activity.running')} className={styles.on} data-activities="on">{on.map((one) => <ActivityCard key={one.id} activity={one} />)}</section> : null}
        {(['judging', 'over'] as const).map((state) => {
          const those = of(state);
          return those.length ? (
            <section key={state} data-activities={state}>
              <h2>{t(state === 'judging' ? 'activity.judging' : 'activity.past')}</h2>
              <div className={styles.grid}>{those.map((one) => <ActivityTile key={one.id} activity={one} />)}</div>
            </section>
          ) : null;
        })}
        {all && !all.length ? <p role="status" className={styles.none}>{t('activity.none')}</p> : null}
      </div>
    </div>
  );
}
