import { MakersArtwork } from './MakersArtwork';
import { BrandLogo } from '../BrandLogo';
import { categoryLabel, type FestivalEvent } from './catalog';
import { DoorTitle, FilmTitle, WhaleMark } from './FestivalArt';
import { OfferArt } from './OfferArt';
import { festivalLabels } from './i18n/labels';
import styles from './FestivalHub.module.css';

export function cardCaption(event: FestivalEvent, en: boolean) {
  return event.id === 'film' ? festivalLabels(en).shortFilms : event.subtitle;
}

/** One poster for the festival grid and the welcome calendar, including the title artwork. */
export function FestivalCover({ event, en }: { event: FestivalEvent; en: boolean }) {
  const { id, title, image, badge, category, contest } = event;
  return (
    <span className={styles.picture} data-festival-cover={id}>
      {id === 'contribute' ? <MakersArtwork src={image} compact /> : <img src={image} loading="lazy" draggable={false} alt="" />}
      {!badge && <span className={styles.mark}><BrandLogo size={13} />{categoryLabel(category, en)}</span>}
      {id === 'free' && <span className={styles.deepseek} aria-hidden><WhaleMark />DeepSeek</span>}
      {id === 'sale' && <OfferArt id={id} en={en} />}
      {contest && <span className={styles.poster}>
        <strong>{id === 'film' ? <FilmTitle /> : id === 'whale' ? <DoorTitle /> : title}</strong>
      </span>}
    </span>
  );
}
