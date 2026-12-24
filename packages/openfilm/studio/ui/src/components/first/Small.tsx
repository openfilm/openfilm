/**
 * The app's two ways of working as two small windows, drawn in the app's own colours: they are light or dark as it is.
 * Lines stand for words; what one works with is where it stands in the app.
 */
import * as React from 'react';
import { ArrowUp } from 'lucide-react';
import { useT } from '@/i18n';
import { sampleUrl, type Sample } from './samples';
import css from './first.module.css';

const photo = (name: Sample): React.CSSProperties => ({ backgroundImage: `url("${sampleUrl(name)}")` });
const Line = ({ w, as }: { w: string; as?: 'lit' | 'said' }) => <s style={{ width: w }} data-as={as} />;
const Send = () => <u><ArrowUp size={11} strokeWidth={2.4} /></u>;

export function SmallChat() {
  const t = useT();
  return (
    <span className={css.window} aria-hidden="true">
      <span className={css.side}><Line w="70%" as="lit" /><Line w="56%" /><Line w="64%" /><Line w="48%" /><Line w="60%" /></span>
      <span className={css.home}>
        <b>{t('firstTime.wayAsk')}</b>
        <span className={css.field}><Line w="46%" /><Send /></span>
        <span className={css.chips}><Line w="44px" /><Line w="52px" /><Line w="38px" /><Line w="48px" /></span>
        <span className={css.four}>{(['lane', 'picnic', 'latte', 'forest'] as const).map((name) => <i key={name} style={photo(name)} />)}</span>
      </span>
    </span>
  );
}

/** Titles, picture, sound and what is laid over them: from where, and how long (percent). */
const LANES = [['text', [6, 30], [44, 26]], ['video', [0, 33], [33, 36], [69, 31]], ['audio', [0, 100]], ['sticker', [22, 14], [62, 18]]] as const;
export function SmallStudio() {
  const t = useT();
  return (
    <span className={css.window} data-studio="" aria-hidden="true">
      <span className={css.side}>
        <Line w="58%" as="said" /><Line w="84%" /><Line w="72%" /><Line w="46%" as="said" /><Line w="80%" /><Line w="60%" />
        <span className={css.field}><Line w="50%" /><Send /></span>
      </span>
      <span className={css.desk}>
        <span className={css.picture} style={photo('beach')}><b>{t('firstTime.demoTitle')}</b></span>
        <span className={css.lanes}>
          {LANES.map(([kind, ...clips]) => <span key={kind}>{clips.map(([from, long]) => <i key={from} style={{ left: `${from}%`, width: `calc(${long}% - 2px)`, background: `var(--clip-${kind})` }} />)}</span>)}
          <em />
        </span>
      </span>
    </span>
  );
}
