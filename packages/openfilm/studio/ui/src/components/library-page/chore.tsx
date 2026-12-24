/** What 整理 is made of: one thing to put in order after another, each saying what it is, with the button that does all of it. */
import * as React from 'react';
import { lookup } from '@/i18n';
import { say } from '@/lib/library-undo';
import type { OwnFile } from '@/lib/library-wall';
import { largeCell } from './desk';
import page from './page.module.css';
import { fileThing } from './things';
import css from './tidy.module.css';
import { leave, tidyAt } from './tidying';

export function Chore({ id, title, note, action, onAction, children }: { id: string; title: string; note?: string; action?: string | undefined; onAction?: (() => Promise<void>) | undefined; children: React.ReactNode }) {
  const [busy, setBusy] = React.useState(false);
  const own = React.useRef<HTMLElement>(null);
  /* what one came to look at is what one sees */
  React.useEffect(() => { const at = tidyAt.get(); if (at?.part !== id) return; own.current?.scrollIntoView({ block: 'start' }); tidyAt.set({ from: at.from }); }, [id]);
  return (
    <section ref={own} className={css.chore} data-library-chore={id}>
      <header>
        <div><h2>{title}</h2>{note ? <p>{note}</p> : null}</div>
        {action ? <button type="button" className={`${page.button} ${page.outlined}`} disabled={busy} onClick={() => { setBusy(true); void onAction!().finally(() => setBusy(false)); }}>{action}</button> : null}
      </header>
      {children}
    </section>
  );
}
export const Quiet = ({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) => <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} disabled={disabled} onClick={onClick}>{children}</button>;
export const see = (files: readonly OwnFile[], at: number): void => largeCell.set({ list: files.map(fileThing), at });
/** Left as it is, and not brought up again; said, so that a press by mistake is taken back. */
export const letBe = (keys: readonly string[], words = 'libraryPage.leftAlone'): void => { leave(keys); say(lookup(words), { undo: async () => leave(keys, false) }); };
