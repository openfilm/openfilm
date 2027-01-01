import { useT } from '@/i18n';
import { useActivities } from '@/lib/activities';
import { useFestival } from '../festival/campaign';
import { FestivalHub, FestivalUnavailable } from '../festival/FestivalHub';
import { ActivityTile } from '../library/ActivityCards';
import styles from './Inspiration.module.css';

/** Unlike the rotating posters, the tab keeps every published result and ongoing review. */
export function ActivityTab() {
  const t = useT(), all = useActivities();
  const { visible, offlineBanner } = useFestival();
  if (visible) return <FestivalHub all={all} fromHome />;
  const offline = offlineBanner && <FestivalUnavailable />;
  if (offline && !all?.length) return offline;
  if (!all) return <div aria-busy="true" />;
  if (!all.length) return <p role="status" className={styles.none}>{t('activity.none')}</p>;
  return <>{offline}{all.map(one => <div key={one.id} className={styles.tile} data-inspiration-item={'activity:' + one.id}>
    <ActivityTile activity={one} fromHome />
  </div>)}</>;
}
