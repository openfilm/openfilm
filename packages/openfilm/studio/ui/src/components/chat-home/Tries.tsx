/** Under the place to write while something is picked and nothing is written yet: a few things one could say to it. One pressed is put in the place to write, to be sent as it is or changed. */
import { useLanguage, useT } from '@/i18n';
import { triesOf, type Thing } from './things';
import styles from './Home.module.css';

export function Tries({ thing, onSay }: { thing: Thing; onSay: (words: string) => void }) {
  const t = useT();
  const tries = triesOf(thing, useLanguage());
  if (!tries.length) return null;
  return (
    <div className={styles.below} data-home-tries="">
      <span>{t('homePage.trySay')}</span>
      {tries.map((words) => <button key={words} type="button" title={words} onClick={() => onSay(words)} data-try="">{words}</button>)}
    </div>
  );
}
