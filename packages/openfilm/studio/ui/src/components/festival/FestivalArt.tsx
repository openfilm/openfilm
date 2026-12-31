import { MakersArtwork } from './MakersArtwork';
import { festivalLabels } from './i18n/labels';
import { MARKS } from '@/lib/provider-marks';
import { ActivityTag } from '../chat-home/ActivityTag';
import { getEvent, categoryLabel, dedicationTitle } from './catalog';
import { poolCredits, totalPool } from './prizes';
import { useFestivalEnglish } from './locale';
import type { Phase } from './schedule';
import styles from './FestivalArt.module.css';

export function FilmTitle() {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  return <span className={styles.film} aria-label={dedicationTitle(en)}>
    {t.filmPrefix}<span className={styles.slot} aria-hidden />{t.filmSuffix}
  </span>;
}

export function DoorTitle() {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  if (en) return <span className={styles.englishGate}>
    <svg viewBox="0 0 108 112" aria-hidden fill="currentColor">
      <path d="M12 103V8h80v95h-8V16H20v87Z" />
      <path fill="#ffda92" d="M20 30l22-9v77l-22 4z"/><path fill="#f7cc8c" opacity=".76" d="M44 98l28 5H28Z"/>
    </svg>{t.doorTitle}
  </span>;
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 0 634 112" className={styles.gate} role="img" aria-label={t.doorTitle} fill="currentColor"><g fill="currentColor">
    <path d="M4 24h7v79H4zM17 7l12 11h-8L9 7zm16 4h63v92H78v-5h11V16H33z"/>
    <path fill="#ffda92" d="M20 30l22-9v77l-22 4z"/><path fill="#f7cc8c" opacity=".76" d="M44 98l28 5H28Z"/>
    <path d="M146 18L222 8v5l-70 10v15h81v5h-81v18l-10 40h-8l11-41zM164 56h63v46h-63zm7 5v36h49V61Z" fillRule="evenodd"/>
    <path d="M276 20h11l6-13h7l-6 13h18v82h-36zM283 25v32h22V25zm0 37v35h22V62zm46-55h7l-4 14h38v81h-22v-5h15V26h-32l-6 15h-7zm-3 37h7l15 28h-7z" fillRule="evenodd"/>
    <path d="M399 34h15V12h7v22h22V7h7v27h22V7h7v27h20v5h-20v36h-36V39h-22v56h78v5h-85V39h-15zm51 5v31h22V39z" fillRule="evenodd"/>
    <path fillRule="evenodd" d="M540 10h84v47h-84zm7 5v16h31V15zm0 21v16h31V36zm38-21v16h32V15zm0 21v16h32V36zM563 57h9l-30 24h-12zm29 0h9l32 24h-11zm-36 17h7v12l-12 17h-9l14-19zm46 0h7v29h-7z"/>
    </g></svg>;
}

export function WhaleMark() {
  return <svg viewBox={MARKS.deepseek.viewBox} width="1em" height="1em" fill="currentColor" aria-hidden><path d={MARKS.deepseek.d} /></svg>;
}

export function PoolLine({ compact = false }: { compact?: boolean }) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const amount = totalPool.usd.toLocaleString('en-US');
  if (en && compact) return <span className={styles.pool} aria-label={`Total across four contests: $${amount} in Apple Gift Cards and ${poolCredits(totalPool.points, true)}`}>
    <span>Total</span><b>${amount} Apple Gift Cards</b> + <b>{totalPool.points / 1_000_000}M credits</b>
  </span>;
  return <span className={styles.pool}><span>{t.totalPrizes}</span>{' '}
    <b>${amount} {t.giftCards}</b> + <b>{poolCredits(totalPool.points, en)}</b>
  </span>;
}

export function FestivalSlide({ id, phase }: { id: string; phase: Phase }) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const item = getEvent(id, en);
  const closed = phase === 'review' || phase === 'payout' || phase === 'ended';
  const label = closed ? (phase === 'review' ? t.inReview : t.results)
    : categoryLabel(item.category, en);
  return <span className={styles.slide} data-edition={id} lang={en ? 'en' : 'zh-CN'}>
    {id === 'contribute' ? <MakersArtwork src={item.image} compact /> : <img alt="" src={item.image} draggable={false} />}
    <ActivityTag>{label}</ActivityTag>
    <span className={styles.caption}>
      <strong>{id === 'film' ? <FilmTitle /> : id === 'whale' ? <DoorTitle /> : id === 'free' ? <span className={styles.whale}><WhaleMark />DeepSeek</span> : item.title}</strong>
      {item.contest ? <PoolLine compact /> : <span>{item.subtitle}</span>}
    </span>
  </span>;
}
