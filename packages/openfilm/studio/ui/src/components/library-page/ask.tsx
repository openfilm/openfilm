/** One short question over the page: a new folder's name, an address pasted. One line, one button, Enter answers it. A name that is there already is changed where it is read (naming.tsx). */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { cell } from './cell';
import { toldOf } from './words';
import css from './ask.module.css';
import page from './page.module.css';

export interface Asked {
  title: string;
  note?: string;
  placeholder?: string;
  /** the button's words */
  action: string;
  /** what it throws is said in the box, when it is said in words of ours (words.ts Told) */
  run: (value: string) => Promise<unknown> | unknown;
}
export const askCell = cell<Asked | null>(null);

export function Ask() {
  const asked = askCell.use();
  return asked ? <AskBox key={asked.title} asked={asked} /> : null;
}

function AskBox({ asked }: { asked: Asked }) {
  const t = useT();
  const [value, setValue] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);
  const close = () => askCell.set(null);
  React.useEffect(() => { field.current?.focus(); }, []);
  const go = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    setError(null);
    try { await asked.run(value.trim()); close(); } catch (e) { setError(toldOf(e, t('libraryPage.failed'))); setBusy(false); }
  };
  return createPortal(
    <div className={css.veil} onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}
      onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
      <form className={css.box} role="dialog" aria-modal="true" aria-label={asked.title} onSubmit={(event) => { event.preventDefault(); void go(); }}>
        <h2>{asked.title}</h2>
        {asked.note ? <p>{asked.note}</p> : null}
        <input ref={field} value={value} placeholder={asked.placeholder} aria-label={asked.title} onChange={(event) => { setValue(event.target.value); setError(null); }} />
        {error ? <p role="alert" className={css.wrong}>{error}</p> : null}
        <div>
          <button type="button" className={`${page.button} ${page.quietButton}`} onClick={close}>{t('libraryPage.cancel')}</button>
          <button type="submit" className={`${page.button} ${page.full}`} disabled={!value.trim() || busy}>{asked.action}</button>
        </div>
      </form>
    </div>, document.body,
  );
}
