import { useEffect, useRef, useState } from 'react';
import { useFestival } from './campaign';
import { type Contest, currentOwner, explain, request, useRecord } from './festival-client';
import { screeningFormat } from './screening-export';
import { screeningLabels } from './i18n/screening';
import { participationLabels } from './i18n/participation';
import { Notice } from './Participation';
import styles from './Participation.module.css';
import art from './PrivateScreening.module.css';

type Props = { video: string; owner: string; en: boolean };

// Only receive an opaque movie reference. No screening metadata or credentials belong in an entry.
export function ScreeningEntry(props: Props) {
  const { phase } = useFestival();
  const [open, edit] = useState(false);
  if (phase !== 'open') return null;
  const { type } = screeningFormat(props.video);
  const t = screeningLabels(props.en);
  if (type !== 'video/mp4') return <small>{t.format}</small>;
  return open ? <EntryForm {...props} cancel={() => edit(false)}/> :
    <button type="button" className={art.enter} onClick={() => edit(true)}>{t.enter}</button>;
}

function EntryForm({ video, owner, en, cancel }: Props & { cancel: () => void }) {
  const { data, busy, error, run } = useRecord<Contest>('contests/film', en);
  const t = screeningLabels(en);
  const words = participationLabels(en);
  const task = useRef<AbortController | null>(null);
  const work = useRef('');
  const [sending, wait] = useState(false);
  const [sent, finish] = useState(false);
  const [issue, fail] = useState('');
  useEffect(() => () => task.current?.abort(), []);
  if (sent) return <p role="status">{words.received}</p>;
  if (!data) return <Notice en={en} busy={busy} error={error} refresh={() => void run()}/>;
  if (data.entries.length) return <p>{t.entered}</p>;
  if (!data.open || data.late) return <p>{explain({ code: 'not_open' }, en)}</p>;

  async function submit(fields: FormData) {
    if (task.current || busy || fields.get('rights') !== 'on' || currentOwner() !== owner) return;
    const controller = task.current = new AbortController();
    fail(''); wait(true);
    try {
      if (!work.current) {
        const result = await request<{work: string}>('screenings/contest', { video }, 'POST', controller.signal);
        const format = screeningFormat(result.work);
        if (format.type !== 'video/mp4') throw { code: 'invalid_media' };
        work.current = result.work;
      }
      if (controller.signal.aborted || currentOwner() !== owner) return;
      const response = await run({ work: work.current, title: fields.get('title'), author: fields.get('author'),
        description: fields.get('description'), rights: true, showcase: false });
      if (response) finish(true);
    } catch (err) {
      if (!controller.signal.aborted) fail(explain(err, en));
    } finally {
      task.current = null;
      wait(false);
    }
  }
  return <form autoComplete="off" className={styles.stack} onSubmit={event => {
    event.preventDefault();
    void submit(new FormData(event.currentTarget));
  }}>
    <h3>{t.enter}</h3>
    <small>{t.enterTip}</small>
    <fieldset className={styles.stack} disabled={sending || busy}>
      <label>{words.title}<input name="title" required maxLength={160}/></label>
      <label>{words.publicCredit}<input name="author" required maxLength={80}/></label>
      <label>{words.aboutWork}<textarea name="description" rows={3} required maxLength={2000}/></label>
      <label><input name="rights" type="checkbox" required/>{words.rights}</label>
    </fieldset>
    {issue && <small className={styles.error} role="alert">{issue}</small>}
    {error && <Notice en={en} busy={busy} error={error} refresh={() => void run()}/>}
    <div className={styles.actions}>
      <button type="button" disabled={sending || busy} onClick={cancel}>{words.cancel}</button>
      <button type="submit" className={styles.primary + ' ' + art.emphasis} disabled={sending || busy}>
        {sending ? t.submitting : t.confirmEntry}
      </button>
    </div>
  </form>;
}
