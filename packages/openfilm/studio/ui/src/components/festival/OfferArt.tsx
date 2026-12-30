import { festivalLabels } from './i18n/labels';
import { BrandLogo } from '../BrandLogo';
import styles from './OfferArt.module.css';

// Live type keeps benefits legible at different widths and lets amounts follow the app language.
export function OfferArt({ id, en }: { id: string; en: boolean }) {
  const t = festivalLabels(en);
  if (id === 'sale') {
    return <div className={styles.offer} data-offer={id} aria-hidden>
      {[false, true].map(year => <div key={String(year)} className={styles.ticket}>
        <div><BrandLogo />{year ? t.annual : t.monthly}</div>
        <b>{en ? year ? '25%' : '12%' : year ? '75' : '88'}<small>{t.discountUnit}</small></b>
        <div className={styles.perf} />
      </div>)}
    </div>;
  }
  const gift = id === 'red';
  return <div className={styles.offer} data-offer={id} aria-hidden>
    <div className={styles.pass}>
      <div><BrandLogo />OpenFilm</div>
      <b>{gift ? '+100' : '+1,000'}</b>
      <span>{t.permanentCredits}</span>
    </div>
  </div>;
}
