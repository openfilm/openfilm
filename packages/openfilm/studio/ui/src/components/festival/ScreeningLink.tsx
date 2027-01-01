import { useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, Copy, Eye, EyeOff, Link2Off, LockKeyhole, Mail, MoreHorizontal, Pencil, QrCode } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { ScreeningInvite } from './ScreeningInvite';
import { ContextMenu } from '../ContextMenu';
import { participationLabels } from './i18n/participation';
import { screeningLabels } from './i18n/screening';
import { linkLabels } from './i18n/screening-link';
import styles from './Participation.module.css';
import art from './PrivateScreening.module.css';
import links from './ScreeningLink.module.css';

type Greeting = { to: string; note: string };
export type Ticket = Greeting & { id: string; url: string; createdAt: string; passwordProtected?: boolean; hosted?: boolean };
export type CopyResult = { id: string; kind: 'link' | 'invitation' | 'qr' | 'qrError'; manual?: string };

// Keep a stored password by omission. Only a deliberate removal sends null.
type Password = string | null | undefined;
export const validPassword = (value: Password) => value == null || (Array.from(value).length >= 6 &&
  Array.from(value).length <= 64 && !!value.replace(/[\s\p{Cf}]/gu, '') && !/[\p{Cc}\p{Cs}]/u.test(value));

export function ScreeningFields({ en, draft, update, password, setPassword, item }: {
  en: boolean; draft: Greeting; update: (value: Greeting) => void;
  password: Password; setPassword: (next: Password) => void; item?: Ticket;
}) {
  const words = participationLabels(en), t = screeningLabels(en), labels = linkLabels[useLanguage()];
  const [visible, show] = useState(false);
  const hasPassword = !!item?.passwordProtected;
  const locked = typeof password === 'string' || (password === undefined && hasPassword);
  function change(next: Password) { setPassword(next); show(false); }
  return <>
    <label>{words.recipient}<input autoFocus={!!item} value={draft.to} onChange={e => update({ ...draft, to: e.currentTarget.value })} maxLength={36}
      placeholder={t.recipientPlaceholder} /></label>
    <label>{words.dedication}<textarea value={draft.note} onChange={e => update({ ...draft, note: e.currentTarget.value })} maxLength={200}
      rows={3} placeholder={t.dedicationPlaceholder} /></label>
    {(!item || item.hosted) && <div className={art.access}>
      <button type="button" role="switch" aria-checked={locked}
        onClick={() => change(hasPassword ? (locked ? null : undefined) : (locked ? undefined : ''))}>
        <LockKeyhole size={16}/>{t.password}<span aria-hidden/>
      </button>
      {password === null && <small className={links.warning} role="status">{labels.warning}</small>}
      {locked && hasPassword && <div className={links.keep}>
        {password === undefined && <small>{labels.keep}</small>}
        <button type="button" onClick={() => change(password === undefined ? '' : undefined)}>
          {password === undefined ? labels.change : labels.restore}
        </button>
      </div>}
      {typeof password === 'string' && <>
        <div className={art.secret}>
          <input aria-label={t.password} type={visible ? 'text' : 'password'} autoComplete="new-password" maxLength={128}
            value={password} spellCheck={false} placeholder={t.passwordHint} onChange={e => setPassword(e.currentTarget.value)}/>
          <button type="button" aria-label={visible ? t.hidePassword : t.showPassword}
            onClick={() => show(!visible)}>{visible ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
        </div>
        <small>{password && !validPassword(password) ? t.invalidPassword : t.passwordTip}</small>
      </>}
    </div>}
  </>;
}

export type Edit = Greeting & { id: string; password?: Password };

export function EditScreening({ item, en, busy, cancel, save }: {
  item: Ticket; en: boolean; busy: boolean; cancel: () => void; save: (fields: Edit) => void;
}) {
  const labels = linkLabels[useLanguage()];
  const [draft, update] = useState<Greeting>({ to: item.to, note: item.note });
  const [password, setPassword] = useState<Password>();
  const to = draft.to.trim().replace(/\s+/gu, ' '), note = draft.note.trim();
  const changed = to !== item.to || note !== item.note || password !== undefined;
  const ready = !busy && changed && validPassword(password);
  return <form autoComplete="off" className={art.composer + ' ' + links.editor}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); if (!busy) cancel(); }
    }}
    onSubmit={event => {
      event.preventDefault();
      if (ready) save({ id:item.id, to, note, ...(password === undefined ? {} : { password }) });
    }}>
    <small>{labels.stable}</small>
    <fieldset className={styles.stack} disabled={busy}>
      <ScreeningFields en={en} item={item} draft={draft} update={update} password={password} setPassword={setPassword}/>
    </fieldset>
    <div className={art.bottom}>
      <div className={styles.actions}>
        <button type="button" onClick={cancel} disabled={busy}>{participationLabels(en).cancel}</button>
        <button type="submit" className={styles.primary} disabled={!ready}>
          {busy ? labels.saving : password === null ? labels.remove : labels.save}
        </button>
      </div>
    </div>
  </form>;
}

function More({ en, item, busy, invite, confirm }: {
  en: boolean; item: Ticket; busy: boolean; invite: () => void; confirm: () => void;
}) {
  const labels = linkLabels[useLanguage()];
  const trigger = useRef<HTMLButtonElement>(null);
  const [anchor, set] = useState<DOMRect>();
  return <>
    <button type="button" ref={trigger} className={links.more} aria-label={labels.more} title={labels.more}
      aria-haspopup="menu" aria-expanded={!!anchor} disabled={busy}
      onClick={event => set(anchor ? undefined : event.currentTarget.getBoundingClientRect())}><MoreHorizontal size={18}/></button>
    {anchor && <ContextMenu trigger={trigger} x={anchor.right} y={anchor.bottom + 4} flipTo={anchor.top - 4}
      align="end" container={trigger.current?.closest('dialog')} onClose={escape => { set(undefined); if (escape) trigger.current?.focus(); }}
      items={[
        ...(item.url ? [{id:'invitation', label:labels.invitation, icon:<Mail/>, onSelect:invite}] : []),
        {id:'revoke', label:participationLabels(en).revoke, icon:<Link2Off/>, danger:true, onSelect:confirm},
      ]}/>}
  </>;
}

export function ScreeningLink({ en, item, created, saved, busy, copied, copy, edit, revoke, children }: {
  en: boolean; item: Ticket; created: boolean; saved: boolean; busy: boolean; copied?: CopyResult;
  copy: (item: Ticket, content?: string | Blob) => void; edit: () => void; revoke: () => void; children?: ReactNode;
}) {
  const words = participationLabels(en), t = screeningLabels(en), labels = linkLabels[useLanguage()];
  const [confirm, ask] = useState(false);
  const [showCode, toggleCode] = useState(created);
  function invite() {
    copy(item, [labels.message, item.passwordProtected && labels.separate, item.url].filter(Boolean).join('\n'));
  }
  const manual = copied?.manual;
  return <article className={links.card}>
    <div className={links.header}>
      {saved || created ? <small role="status" className={links.status}><Check size={14}/>{saved ? labels.saved : words.readyToShare}</small>
        : <small>{new Date(item.createdAt).toLocaleDateString(en ? 'en-US' : 'zh-CN')}</small>}
      {item.passwordProtected && <small><LockKeyhole size={13}/>{t.locked}</small>}
      {!confirm && <More en={en} item={item} busy={busy} invite={invite} confirm={() => ask(true)}/>}
    </div>
    <h3>{item.to ? words.forRecipient + item.to : t.anyRecipient}</h3>
    {item.note && <p dir="auto" className={art.dedication}>{item.note}</p>}
    {confirm ? <>
      <p role="alert">{words.revokeQuestion}</p>
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={() => ask(false)}>{words.cancel}</button>
        <button type="button" className={styles.primary + ' ' + art.emphasis} disabled={busy} onClick={revoke}>{words.revokeLink}</button>
      </div>
    </> : <>
      {item.url && showCode && <ScreeningInvite key={item.url} url={item.url} locked={!!item.passwordProtected} invite={invite}
        copy={png => copy(item, png)} copied={copied?.kind === 'qr'} failed={copied?.kind === 'qrError'}/>}
      {created && !showCode && item.passwordProtected && <p>{t.copyPasswordTip}</p>}
      {copied?.kind === 'invitation' && !manual && <small className={links.status} role="status"><Check size={14}/>{labels.copied}</small>}
      {manual && copied.kind === 'invitation' ? <label className={links.manual}>
        <small role="status">{labels.manual}</small>
        <textarea readOnly rows={4} className={art.manual} value={manual} onFocus={event => event.currentTarget.select()}/>
      </label> : item.url && (manual || created) && <div className={links.manual}>
        {manual && <small role="status">{t.manualCopyTip}</small>}
        <input className={art.manual} readOnly value={item.url} onFocus={event => event.currentTarget.select()} aria-label={words.manualCopy}/>
      </div>}
      <div className={styles.actions + ' ' + links.footer}>
        <button type="button" className={links.edit} disabled={busy} onClick={edit}><Pencil size={14}/>{labels.edit}</button>
        {item.url && <>
          <button type="button" className={links.qr} aria-expanded={showCode} aria-label={labels.qr} title={labels.qr}
            onClick={() => toggleCode(!showCode)}><QrCode size={15}/><span>{labels.qr}</span></button>
          <a href={item.url} target="_blank" rel="noopener noreferrer">{t.openPage}<ArrowUpRight size={14}/></a>
          <button type="button" className={styles.primary + ' ' + art.emphasis} onClick={() => copy(item)}>
            {copied?.kind === 'link' && !manual ? <><Check size={15}/>{words.copied}</> : <><Copy size={15}/>{words.copyLink}</>}
          </button>
        </>}
      </div>
    </>}
    <div className={links.entry} hidden={confirm || !children}>{children}</div>
  </article>;
}
