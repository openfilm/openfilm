/**
 * The head of a page where the Library stands beside a film (components/film-library): one line. The list at its left
 * says which kind it is, so there is no name over it: only its parts, and where one has gone in to something, the way
 * back and what that is. Where there is nothing to say, no line at all.
 */
import * as React from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { FrameProps } from './Frame';
import css from './small-head.module.css';

/** What the room itself can do on the page in front, at the end of its line. */
export const HeadToolsContext = React.createContext<React.ReactNode>(null);

export function SmallHead({ title, back, more, conditions, chips, chip, onChip, tools }: Pick<FrameProps, 'back' | 'more' | 'conditions' | 'chips' | 'chip' | 'onChip' | 'tools'> & {
  /** what one has gone in to: shown with the way back only */
  title: React.ReactNode;
}) {
  const t = useT();
  const own = React.useContext(HeadToolsContext);
  /* the part shown comes into sight when it was chosen elsewhere */
  const parts = React.useRef<HTMLElement>(null);
  React.useEffect(() => { parts.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [chip]);
  if (!back && !conditions?.length && !chips && !tools && !own) return null;
  return (
    <header className={css.head} data-library-head="">
      {back ? <button type="button" className={css.back} data-library-back="" aria-label={back.label} title={back.label} onClick={back.onBack}><ChevronLeft size={15} strokeWidth={1.8} /></button> : null}
      {back ? <span className={css.title}>{title}</span> : null}
      {/* a wheel that goes only up and down goes along the line */}
      <nav ref={parts} className={css.chips} aria-label={t('libraryPage.parts')} onWheel={(event) => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY; }}>
        {conditions?.map((one) => <button key={one.id} type="button" className={css.cond} title={t('libraryPage.dropCondition')} onClick={one.onDrop}>{one.label}<X size={11} strokeWidth={2} /></button>)}
        {chips?.map((one) => (
          <button key={one.id} type="button" aria-current={one.id === chip ? 'true' : undefined} title={one.note} data-chip={one.id} {...one.data} onClick={() => onChip?.(one.id)}>
            {one.label}{one.count !== undefined ? <small>{one.count.toLocaleString()}</small> : null}
          </button>
        ))}
      </nav>
      {more}
      {tools || own ? <div className={css.tools}>{tools}{own}</div> : null}
    </header>
  );
}
