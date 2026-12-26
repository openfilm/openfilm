/** A skill or a connector made by OpenFilm, in the window of all the tools: said here in a line, then a conversation of its own in which it is made. */
import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import { fillIn } from '../../library-page/words';
import bits from './bits.module.css';
import css from './Bring.module.css';

const KINDS = ['skills', 'connectors'] as const;
type Kind = (typeof KINDS)[number];
/* what is written stays while one looks elsewhere */
const kept: Record<Kind, string> = { skills: '', connectors: '' };

export function Create({ kind: first, busy, failed, onStart }: { kind: Kind; busy: boolean; failed: string | null; onStart: (words: string, name: string, begun: () => void) => void }) {
  const t = useT();
  const [kind, setKind] = React.useState(first), [said, setSaid] = React.useState(kept[first]);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const write = (words: string) => { kept[kind] = words; setSaid(words); };
  const turn = (next: Kind) => { setKind(next); setSaid(kept[next]); field.current?.focus(); };
  const what = said.trim();
  const start = () => { if (what && !busy) onStart(fillIn(t(`homeTools.say_${kind}`), { what }), what, () => { kept[kind] = ''; }); };
  return (
    <div className={css.create} data-create={kind}>
      <div role="tablist" className={css.kinds}>{KINDS.map((id) => <button key={id} type="button" role="tab" aria-selected={kind === id} data-create-kind={id} onClick={() => turn(id)}>{t(id === 'skills' ? 'libraryKinds.skill' : 'libraryKinds.connector')}</button>)}</div>
      <h3>{t(`homeTools.create_${kind}`)}</h3>
      <textarea ref={field} className={css.say} value={said} maxLength={2000} autoFocus aria-label={t(`homeTools.create_${kind}`)} placeholder={t(`homeTools.createHint_${kind}`)} onChange={({ target }) => write(target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); start(); } }} />
      {what ? null : <div className={css.tries}>{t(`homeTools.createTries_${kind}`).split('|').map((one) => <button key={one} type="button" onClick={() => { write(one); field.current?.focus(); }}>{one}</button>)}</div>}
      {failed ? <p role="alert" className={bits.wrong}>{failed}</p> : null}
      <div className={css.go}><small>{t('homeTools.createNote')}</small><button type="button" className={bits.main} data-round="" data-create-go="" disabled={!what || busy} onClick={start}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : null}{t('homeTools.createGo')}</button></div>
    </div>
  );
}
