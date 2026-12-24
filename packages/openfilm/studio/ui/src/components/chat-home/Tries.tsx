/**
 * Under the place to write while something is picked for it: a few things one could say to it, and its film. One pressed
 * is put in the place to write, to be sent as it is or changed.
 */
import * as React from 'react';
import { CornerDownRight } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { ThingCover } from './ThingCover';
import { coverOf, triesOf, type Thing } from './things';
import styles from './Home.module.css';

const moving = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Tries({ thing, onSay, onAbout }: { thing: Thing; onSay: (words: string) => void; onAbout: () => void }) {
  const t = useT();
  const tries = triesOf(thing, useLanguage()), filmed = Boolean(coverOf(thing));
  /* its film begins once the page has settled */
  const [playing, setPlaying] = React.useState(false);
  React.useEffect(() => { const timer = window.setTimeout(() => setPlaying(moving()), 420); return () => window.clearTimeout(timer); }, []);
  if (!tries.length && !filmed) return null;
  return (
    <div className={styles.tries} data-filmed={filmed || undefined} data-home-tries="">
      {tries.length ? <div>{tries.map((words) => <button key={words} type="button" title={words} onClick={() => onSay(words)} data-try=""><CornerDownRight size={15} strokeWidth={1.8} aria-hidden /><span>{words}</span></button>)}</div> : null}
      {filmed ? <button type="button" className={styles.film} aria-label={t('homePage.introOf').replace('{name}', thing.name)} onClick={onAbout}><ThingCover thing={thing} playing={playing} /></button> : null}
    </div>
  );
}
