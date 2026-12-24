/**
 * What the app does, seen instead of read: one sentence with three photos, a film of them, a ring round what is not right
 * yet, and it is right. Twelve seconds, again and again; at its last picture where the system wants no motion.
 */
import * as React from 'react';
import { ArrowUp } from 'lucide-react';
import { useT } from '@/i18n';
import { sampleUrl } from './samples';
import css from './first.module.css';

const PICTURES = ['coast', 'train', 'beach'] as const;
const photo = (name: (typeof PICTURES)[number]): React.CSSProperties => ({ backgroundImage: `url("${sampleUrl(name)}")` });
/* typed letter by letter: as many steps as there are letters */
const typed = (words: string): React.CSSProperties => ({ '--n': [...words].length }) as React.CSSProperties;

export function Demo() {
  const t = useT();
  const ask = t('firstTime.demoAsk');
  const change = t('firstTime.demoChange');
  return (
    <div className={css.demo} aria-hidden="true" data-first-demo="">
      <div className={css.screen}>
        {PICTURES.map((name) => <i key={name} style={photo(name)} />)}
        <b>{t('firstTime.demoTitle')}</b>
        <svg viewBox="0 0 220 96"><path pathLength="1" d="M34 60C16 34 62 9 116 8c58-1 96 17 95 41-1 26-52 41-108 39C54 86 18 72 20 48 22 28 58 12 104 11" /></svg>
        <span className={css.change}><em style={typed(change)}>{change}</em></span>
      </div>
      <div className={css.ask}>
        <span>{PICTURES.map((name) => <i key={name} style={photo(name)} />)}</span>
        <em style={typed(ask)}>{ask}</em>
        <u><ArrowUp size="1em" strokeWidth={2.2} /></u>
      </div>
    </div>
  );
}
