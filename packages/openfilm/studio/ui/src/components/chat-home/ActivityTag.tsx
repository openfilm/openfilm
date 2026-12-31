import { BrandLogo } from '../BrandLogo';
import styles from './ActivityDeck.module.css';

export function ActivityTag({ children }: { children: string }) {
  return <span className={styles.tag}><span aria-hidden><BrandLogo size={13} /></span>{children}</span>;
}
