import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, X } from 'lucide-react';
import { useActivities } from '@/lib/activities';
import { useOwner } from './festival-client';
import { entryName, getEvent } from './catalog';
import { changeGuestPage, listedOffer, showFestival, useFestival, useGuestResultsFor } from './campaign';
import { festivalModal } from './dialog';
import { festivalLabels } from './i18n/labels';
import { FestivalHub } from './FestivalHub';
import { FestivalDetail } from './FestivalDetail';
import styles from './GuestCatalog.module.css';

function GuestHub({ resultsFor }: { resultsFor: string }) {
  const all = useActivities();
  return <FestivalHub all={all} fromHome resultsFor={resultsFor} />;
}

export default function GuestCatalog({page, en}: {page:string; en:boolean}) {
  const ref = useRef<HTMLDialogElement>(null);
  const owner = useOwner();
  const resultsFor = useGuestResultsFor();
  const labels = festivalLabels(en);
  useLayoutEffect(() => {
    const popup = ref.current!;
    popup.showModal();
    return () => popup.close();
  }, []);
  useLayoutEffect(() => {
    if (owner) { changeGuestPage(null); showFestival(page, resultsFor); }
  }, [owner, page, resultsFor]);
  const festival = useFestival();
  const home = page === 'hub' || !listedOffer(page, festival);
  return createPortal(<dialog {...festivalModal} ref={ref} className={styles.catalog}
    aria-label={labels.festivalName} onCancel={() => changeGuestPage(null)}>
    <div className={styles.bar}>
      <button disabled={home} onClick={() => changeGuestPage('hub')}>{labels.festivalName}</button>
      {!home && <><ChevronRight size={13}/><span>{entryName(getEvent(page,en))}</span></>}
      <button aria-label={labels.close} onClick={() => changeGuestPage(null)}><X size={19}/></button>
    </div>
    {home ? <div className={styles.index}><GuestHub resultsFor={resultsFor ?? 'film'} /></div> : <FestivalDetail id={page} key={page}/>}
  </dialog>, document.body);
}
