import * as React from 'react';
import { ArrowUpRight, Ellipsis, Plus, UsersRound } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { analyticsWords } from '@/i18n/social-analytics';
import { socialWords } from '@/i18n/social';
import { accountWords } from '@/i18n/social-accounts';
import { studioHost } from '@/lib/host';
import { ContextMenu, type ContextMenuEntry } from '../../ContextMenu';
import { Toast, useToast } from '../../Toast';
import { ConfirmDialog } from '../../ConfirmDialog';
import { PublishDialog } from '../PublishDialog';
import { AccountPicker, type SaveAccounts } from './AccountPicker';
import { directory, editNote, localAvatar, noteFor } from './accounts';
import { Choose } from './Choose';
import { Channel } from './Channel';
import { creatorRoute, isSavedAccount, sites, type Account, type Platform } from './model';
import { useOwner } from './store';
import styles from './Accounts.module.css';
import base from './Social.module.css';

interface Props {
  accounts: Account[];
  disabled: boolean;
  onSave: SaveAccounts;
  onLookup: (id: string) => void;
  home?: boolean;
}

export function Accounts({ accounts, onSave, onLookup, disabled, home }: Props) {
  const owner = useOwner();
  const api = studioHost!.social!;
  const lang = useLanguage();
  const w = accountWords(lang);
  const s = socialWords(lang);
  const toast = useToast();
  const [picker, setPicker] = React.useState<{ platform?: Platform; update?: Account }>();
  const [menu, setMenu] = React.useState<{ rect: DOMRect; id: string }>();
  const [edit, setEdit] = React.useState<{ id: string; action: 'clear' | 'remove' | 'note' }>();
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const saved = directory(accounts);
  const platforms = [...new Set(saved.map(a => a.platform))];
  const [quick, setQuick] = React.useState<Platform>('bilibili');
  const legacy = accounts.filter(a => !isSavedAccount(a) && a.platform !== 'youtube');
  const slot = legacy.find(a => a.platform === quick);
  const active = saved.find(a => a.id === menu?.id);
  const editing = accounts.find(a => a.id === edit?.id);
  const blocked = busy || disabled;

  async function open(account: Account, external = false) {
    const { platform, id: accountId } = account;
    try {
      if (external || platform === 'youtube') return await api.open(sites[platform][0]);
      const reply = await api.bilibili({ op: 'login', owner, accountId, ...creatorRoute(platform) });
      if (reply.status !== 'opened') toast.showError(s(reply.status === 'busy' ? 'siteBusy' : 'failedOpen'));
    } catch { toast.showError(s('failedOpen')); }
  }

  async function commit() {
    if (!edit || !editing || blocked) return;
    const { platform, id: accountId } = editing;
    setBusy(true);
    try {
      if (edit.action === 'note') {
        await onSave(editNote(accounts, editing, note, w('number')));
      } else {
        if (platform !== 'youtube') {
          const result = await api.bilibili({ op: 'clear', owner, accountId, ...creatorRoute(platform) });
          if (result.status !== 'cleared') { toast.showError(s(result.status === 'busy' ? 'siteBusy' : 'failure')); return; }
        }
        if (edit.action === 'remove') await onSave(accounts.filter(a => a.id !== accountId));
        else toast.show(s('cleared'));
      }
    } catch { toast.showError(s('failure')); }
    finally { setBusy(false); setEdit(undefined); }
  }

  function options(a: Account) {
    const items: ContextMenuEntry[] = [
      { id: 'note', label: w('note'), onSelect: () => { setNote(noteFor(a)); setEdit({ id: a.id, action: 'note' }); } },
      { id: 'lookup', label: analyticsWords[lang].lookup, onSelect: () => onLookup(a.id) },
    ];
    items.push({ id: 'refresh', label: w('refresh'), onSelect: () => setPicker({ update: a }) });
    if (a.platform !== 'youtube') items.push(
      { id: 'external', label: w('browser'), icon: <ArrowUpRight />, note: w('external'), onSelect: () => void open(a, true) },
      { id: 'clear', label: w('clear'), onSelect: () => setEdit({ id: a.id, action: 'clear' }) });
    items.push({ id: 'line', separator: true },
      { id: 'remove', label: w('remove'), danger: true, onSelect: () => setEdit({ id: a.id, action: 'remove' }) });
    return items;
  }

  const add = <button type="button" disabled={blocked} data-social-add="" className={home && !saved.length ? base.button : base.primary}
    onClick={() => setPicker({})}><Plus size={15} />{saved.length ? s('add') : w('first')}</button>;
  const close = () => { if (!busy) setEdit(undefined); };
  return <section className={styles.directory} data-social-accounts="">
    {!saved.length ? <div className={styles.empty}>
      <span className={styles.avatar}><UsersRound size={21} /></span>
      <div><h3>{w('empty')}</h3><p>{w('intro')}</p></div>
      {add}
    </div> : <>
      <header className={styles.heading}>
        <div>{home && <h3>{s('accounts')}</h3>}<p>{w('count').replace('{p}', String(platforms.length)).replace('{n}', String(saved.length))}</p></div>
        {add}
      </header>
      {platforms.map(p => <section className={styles.group} key={p}>
        <header><Channel platform={p} size={18} /><h3>{s(p)}</h3>
          <button type="button" disabled={blocked} onClick={() => setPicker({ platform: p })} data-social-another={p}>
            <Plus size={14} />{w('another')}</button>
        </header>
        {saved.filter(a => a.platform === p).map(a => {
          const { name, handle, avatar } = a.profile ?? {};
          const detail = [name, handle].filter(x => x && x !== a.label && !a.label.includes(' · ' + x)).join(' · ');
          return <div className={styles.row} key={a.id} data-social-account-row={a.id}>
            <span className={styles.avatar}>{localAvatar(avatar) ? <img src={avatar} alt="" /> : <Channel platform={p} size={18} />}</span>
            <div className={styles.name}><b dir="auto">{a.label}</b>{detail && <small dir="auto">{detail}</small>}</div>
            <button type="button" className={base.button} data-social-open={a.id} onClick={() => void open(a)} disabled={blocked}>
              {p === 'youtube' ? <>{w('browser')}<ArrowUpRight size={14} /></> : w('open')}</button>
            <button type="button" className={styles.more} aria-label={w('more') + ' · ' + a.label} data-social-more=""
              aria-haspopup="menu" aria-expanded={active === a} disabled={blocked}
              onClick={e => setMenu({ id: a.id, rect: e.currentTarget.getBoundingClientRect() })}><Ellipsis size={17} /></button>
          </div>;
        })}
      </section>)}
    </>}
    {!home && slot && <details className={styles.legacy}>
      <summary>{w('previous')}</summary>
      <p>{w('earlier')}</p>
      <div className={base.row}>
        <Choose label={analyticsWords[lang].platform} value={quick} block={false} onPick={v => setQuick(v as Platform)}
          choices={legacy.map(a => ({ value: a.platform, label: s(a.platform) }))} />
        <button className={base.button} disabled={blocked} onClick={() => void open(slot)}>{w('open')}</button>
        <button className={base.button} disabled={blocked} onClick={() => setEdit({ id: slot.id, action: 'clear' })}>{w('clear')}</button>
      </div>
    </details>}
    {active && menu && !blocked && <ContextMenu x={menu.rect.right} y={menu.rect.bottom} align="end" flipTo={menu.rect.top}
      items={options(active)} onClose={() => setMenu(undefined)} />}
    {editing && edit && (edit.action === 'note' ?
      <PublishDialog title={w('note') + ' · ' + s(editing.platform)} note={w('noteHint')} onClose={close}>
        <form className={styles.form} onSubmit={e => { e.preventDefault(); void commit(); }}>
          <input data-social-note="" autoFocus aria-label={w('note')} value={note} placeholder={editing.profile?.name || editing.label}
            onChange={e => setNote(e.target.value)} maxLength={64} />
          <button className={base.button} type="button" onClick={close}>{s('cancel')}</button>
          <button className={base.primary} type="submit" disabled={blocked}>{s('save')}</button>
        </form>
      </PublishDialog> :
      <ConfirmDialog open title={[w(edit.action), s(editing.platform), editing.label].filter(Boolean).join(' · ')} danger initialFocus="cancel"
        description={w(edit.action === 'remove' ? 'removeHint' : 'clearHint')} confirmLabel={w(edit.action)} confirmDisabled={blocked}
        onCancel={close} onConfirm={() => void commit()} />)}
    {picker && <AccountPicker {...picker} accounts={accounts} onSave={onSave}
      onClose={notice => { setPicker(undefined); if (notice) toast.show(notice); }} />}
    <Toast toast={toast.current} />
  </section>;
}
