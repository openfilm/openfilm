import * as React from 'react';
import { kept } from '@/lib/sidebar-state';
import { RightSidebarToggle } from './RightSidebarToggle';
import { wideCell } from './room';
import css from './ContributionGuide.module.css';

const folded = kept('openfilm.library.pack-guide.folded', raw => raw === '1', value => value ? '1' : '0');

/** A library column on the desktop, a temporary sheet when there isn't room for three columns. */
export function ContributionGuide({ title, artwork, steps, action, secondary, embedded }: {
  title: string;
  artwork: string;
  steps: readonly { title: string; description: string; extra?: React.ReactNode }[];
  action: React.ReactNode;
  secondary?: React.ReactNode;
  embedded: boolean;
}) {
  const id = React.useId();
  // Leave room for two cards. Measuring only the results would make the guide
  // open and close repeatedly as it changes their width.
  const narrow = wideCell.use() < 1040 || embedded;
  const hidden = React.useSyncExternalStore(folded.subscribe, folded.get);
  const [sheet, setSheet] = React.useState(false);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const toggle = React.useRef<HTMLButtonElement>(null);
  const restore = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!narrow && sheet) setSheet(false);
    if (sheet && narrow) dialog.current?.showModal();
    if (restore.current) {
      toggle.current?.focus({ preventScroll: true });
      restore.current = false;
    }
  }, [narrow, sheet, hidden]);

  const docked = !narrow && !hidden;
  const setFolded = (value: boolean) => {
    restore.current = true;
    folded.set(value);
  };
  const body = <>
    <div className={css.head}>
      <h2 id={id}>{title}</h2>
      <RightSidebarToggle open data-pack-collapse="" ref={docked ? toggle : undefined}
        onClick={() => docked ? setFolded(true) : dialog.current?.close()} />
    </div>
    <div className={css.scroll}>
      <img className={css.art} src={artwork} draggable={false} alt="" />
      <ol className={css.steps}>
        {steps.map((step, index) => (
          <li key={step.title}>
            <span className={css.number} aria-hidden>{index + 1}</span>
            <div>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
              {step.extra}
            </div>
          </li>
        ))}
      </ol>
    </div>
    <div className={css.action} onClick={event => {
      if ((event.target as Element).closest('button')) dialog.current?.close();
    }}>{action}{secondary}</div>
  </>;
  if (docked) return <aside className={css.guide} aria-labelledby={id} data-pack-guide="">{body}</aside>;

  return <div className={css.launch} data-pack-launch="">
    {!sheet && action}
    <RightSidebarToggle open={sheet} ref={toggle} data-pack-expand="" aria-haspopup={narrow ? 'dialog' : undefined}
      onClick={() => narrow ? setSheet(true) : setFolded(false)} />
    {narrow && sheet && <dialog ref={dialog} className={css.sheet} role="dialog" aria-modal="true" aria-labelledby={id}
      onClose={() => setSheet(false)} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className={css.guide} data-pack-guide="">{body}</div>
    </dialog>}
  </div>;
}
