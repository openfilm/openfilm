/**
 * What frames a page where the Library stands beside a film (components/film-library), under the bar that says which kind
 * it is: down the left what the kind comes in, each a box, the one shown lit; at the end of the search's line what the
 * page itself can do; and over the things, where one has gone in to something, the way back and what that is. Where
 * there is nothing to say of one of these, it is not there.
 */
import * as React from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { filmOf, useLibrarySpot } from '@/lib/library-kinds';
import { useFileSpaces } from '@/lib/file-spaces';
import { SpacePicker } from './SpacePicker';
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
  const spot = useLibrarySpot();
  /* which library, where there is more than one */
  const several = useFileSpaces().scope.spaces.length > 1;
  const files = several && spot.kind === 'files' && !filmOf(spot.at);
  return <>
    {chips?.length ? (
      <nav ref={parts} className={css.rail} aria-label={t('libraryPage.parts')} data-library-rail="">
        {chips.map((one) => (
          <button key={one.id} type="button" aria-current={one.id === chip ? 'true' : undefined} title={one.note ?? one.label} data-chip={one.id} {...one.data} onClick={() => onChip?.(one.id)}>
            <span>{one.label}</span>{one.count !== undefined ? <small>{one.count.toLocaleString()}</small> : null}
          </button>
        ))}
      </nav>
    ) : null}
    {tools || own ? <div className={css.tools}>{tools}{own}</div> : null}
    {files || back || more || conditions?.length ? (
      <header className={css.head} data-library-head="">
        {files ? <SpacePicker compact /> : null}
        {back ? <button type="button" className={css.back} data-library-back="" aria-label={back.label} title={back.label} onClick={back.onBack}><ChevronLeft size={15} strokeWidth={1.8} /></button> : null}
        {back ? <span className={css.title}>{title}</span> : null}
        {conditions?.map((one) => <button key={one.id} type="button" className={css.cond} title={t('libraryPage.dropCondition')} onClick={one.onDrop}>{one.label}<X size={11} strokeWidth={2} /></button>)}
        {more}
      </header>
    ) : null}
  </>;
}
