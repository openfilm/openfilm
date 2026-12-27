import * as React from 'react';
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Loader2 } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { flowWords } from '@/i18n/social-flow';
import { analyticsWords } from '@/i18n/social-analytics';
import { accountWords } from '@/i18n/social-accounts';
import { studioHost, type AuthorizedProfile, type CreatorProfile } from '@/lib/host';
import { PublishDialog } from '../PublishDialog';
import { creatorRoute, overseas, platforms, sites, type Account, type Platform } from './model';
import { addAccount, directory, localAvatar } from './accounts';
import { Channel } from './Channel';
import { YouTubePreview } from './YouTubePreview';
import { useOwner } from './store';
import styles from './Accounts.module.css';
import base from './Social.module.css';

export type SaveAccounts = (accounts: Account[], selectedId?: string) => Promise<boolean>;

interface Props {
  accounts: Account[];
  onSave: SaveAccounts;
  onClose: (notice?: string) => void;
  platform?: Platform;
  update?: Account;
  useNow?: boolean;
}

type Pending = { id: string; platform: Platform; requestId: string; method: 'site' | 'identity' | 'browser' };
type State = 'choose' | 'ready' | 'opening' | 'external' | 'channels' | 'failed' | 'saving';

export function AccountPicker({ accounts, onSave, onClose, platform, update, useNow }: Props) {
  const owner = useOwner();
  const api = studioHost!.social!;
  const lang = useLanguage();
  const s = socialWords(lang);
  const w = accountWords(lang);
  const f = flowWords(lang);
  const initial = update?.platform ?? platform;
  const [target, setTarget] = React.useState<Platform | undefined>(initial);
  const [state, setState] = React.useState<State>(initial ? 'ready' : 'choose');
  const [local, setLocal] = React.useState(false);
  const [error, setError] = React.useState('');
  const [choices, setChoices] = React.useState<AuthorizedProfile[]>([]);
  const [providers, setProviders] = React.useState<Platform[]>();
  const pending = React.useRef<Pending | undefined>(undefined);
  const panel = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    // The previous step's button has unmounted. Keep Esc inside the dialog.
    panel.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  }, [state]);
  const save = React.useRef(onSave);
  save.current = onSave;
  const current = React.useRef(accounts);
  current.current = accounts;
  const saved = directory(accounts);
  const chosen = target && saved.filter(a => a.platform === target);
  React.useEffect(() => {
    let mounted = true;
    (api.identity?.({ op: 'providers' }) ?? Promise.resolve({ platforms: [] }))
      .then(r => { if (mounted) setProviders(r.platforms); }, () => { if (mounted) setProviders([]); });
    return () => {
      mounted = false;
      const item = pending.current;
      pending.current = undefined;
      if (!item) return;
      const { method, platform, id, requestId } = item;
      if (method === 'site') void api.bilibili({ op: 'stop', owner, accountId: id, requestId, ...creatorRoute(platform) }).catch(() => {});
      if (method === 'identity') void api.identity?.({ op: 'cancel', owner, requestId }).catch(() => {});
    };
  }, [api, owner]);

  async function finish(p: Platform, id: string, info?: CreatorProfile, authorized?: AuthorizedProfile) {
    pending.current = undefined;
    if (update && !current.current.some(a => a.id === id && a.platform === p)) { onClose(); return; }
    if (update?.profile?.subject && update.profile.subject !== authorized?.subject) {
      setError(w('mismatch')); setState('failed'); return;
    }
    setState('saving');
    const result = addAccount(current.current, p, id, w('number'), info, authorized);
    if (!await save.current(result.accounts, useNow ? result.account.id : undefined)) { onClose(); return; }
    onClose(w(result.updated ? 'updated' : 'added') + ' · ' + result.account.label);
  }

  function methodFor(p: Platform): Pending['method'] {
    if (update) return update.profile?.subject ? 'identity' : p === 'youtube' ? 'browser' : 'site';
    return providers?.includes(p) ? 'identity' : p === 'youtube' ? 'browser' : 'site';
  }

  async function begin(p: Platform, method?: Pending['method']) {
    if (pending.current) return;
    setTarget(p);
    setError('');
    const id = update?.id ?? crypto.randomUUID();
    if (local) return finish(p, id);
    const requestId = crypto.randomUUID();
    const action = method ?? methodFor(p);
    const item = pending.current = { id, requestId, platform: p, method: action };
    setState('opening');
    try {
      if (action === 'identity') {
        const result = await api.identity?.({ op: 'authorize', platform: p, owner, requestId });
        if (pending.current !== item) return;
        if (result?.status === 'connected') {
          const profiles = result.profiles.filter(a => a.subject);
          if (profiles.length) { setChoices(profiles); setState('channels'); return; }
        } else if (result?.status === 'cancelled') { onClose(); return; }
      } else if (action === 'browser') {
        await api.open(sites[p][0]);
        if (pending.current === item) setState('external');
        return;
      } else {
        const response = await api.bilibili({ op: 'connect', owner, accountId: id, requestId, ...(update && { update: true as const }), ...creatorRoute(p) });
        if (pending.current === item && response.status === 'connected') return finish(p, id, response.profile);
        // A cancelled brand-new partition must not leave a signed-in orphan on this device.
        if (!update && response.status !== 'busy') void api.bilibili({ op: 'clear', owner, accountId: id, ...creatorRoute(p) }).catch(() => {});
        if (pending.current !== item) return;
        if (response.status === 'closed' || response.status === 'cancelled') { onClose(); return; }
        if (response.status === 'busy') setError(s('siteBusy'));
      }
    } catch { /* Keep explicit fallback choices on screen. */ }
    if (pending.current === item) { pending.current = undefined; setState('failed'); }
  }

  const close = () => { if (state !== 'saving') onClose(); };
  const group = (global: boolean) => <section key={String(global)}>
    <h3>{f(global ? 'global' : 'domestic')}</h3>
    <div className={styles.grid}>
      {platforms.filter(p => overseas.includes(p) === global).map(p => {
        const count = saved.filter(a => a.platform === p).length;
        return <button key={p} type="button" data-social-platform={p} disabled={!providers}
          onClick={() => count && !local ? (setTarget(p), setState('ready')) : void begin(p)}>
          <Channel platform={p} size={19} /><span>{s(p)}</span>{count > 0 && <small aria-label={w('existing') + ' ' + count}>{count}</small>}
        </button>;
      })}
    </div>
  </section>;
  const item = pending.current;
  const action = target && methodFor(target);
  const method = item?.method ?? action;
  const hint = method === 'browser' ? w(target === 'youtube' ? 'channelHint' : 'external') :
    method === 'identity' ? w('authorize') :
    w(target === 'bilibili' ? 'spacePreview' : 'profilePreview').replace('{action}', w(update ? 'saveProfile' : 'done'));
  const unavailable = !!(update?.profile?.subject && providers && !providers.includes(update.platform));
  const title = state === 'choose' ? w('pick') : state === 'channels' ? w(choices.length === 1 ? 'confirmProfile' : 'choose') :
    (update ? w('refresh') : s('add')) + ' · ' + (target ? s(target) : '');
  return <PublishDialog title={title} data={{ 'data-social-add-dialog': state }}
    note={useNow ? w('selectHint') : undefined} onClose={close}>
    <div ref={panel} className={styles.picker}>
      {state === 'choose' ? <>
        {(lang === 'zh-CN' ? [false, true] : [true, false]).map(group)}
        <label className={styles.local}><input type="checkbox" data-social-local="" checked={local} onChange={e => setLocal(e.target.checked)} />{w('local')}</label>
      </> : state === 'saving' ? <Loader2 className="animate-spin" size={20} /> :
      state === 'channels' ? choices.map(profile => <button className={styles.candidate} key={profile.subject}
        onClick={() => { if (item) void finish(item.platform, item.id, undefined, profile); }}>
        {localAvatar(profile.avatar) ? <img src={profile.avatar} alt="" /> : <Channel platform={target!} />}
        <span>{profile.name || profile.handle || s(target!)} {profile.name && <small>{profile.handle}</small>}</span><ChevronRight size={16} />
      </button>) : target && <>
        <div className={styles.step}>
          <Channel platform={target} size={32} />
          {state === 'ready' && chosen && chosen.length > 0 && !update && <p>{w('existing')} · {chosen.map(a => a.label).join(' · ')}</p>}
          {unavailable ? <p role="alert">{w('unavailable')}</p> :
            state === 'failed' ? <p role="alert">{error || (update ? s('failedOpen') : w('loginFailed'))}</p> :
            <p>{hint}</p>}
          {state === 'opening' && (item?.method === 'site' ?
            <button className={base.button} onClick={() => void api.bilibili({ op: 'focus', owner, accountId: item.id, ...creatorRoute(target) })}>
              {analyticsWords[lang].focus}</button> : <Loader2 size={17} className="animate-spin" />)}
          {!unavailable && (state === 'ready' || state === 'failed') && <>
            <button className={base.primary} disabled={!providers} data-social-connect={target} onClick={() => void begin(target)}>
              {state === 'failed' ? w('retry') : action === 'browser' ? w('browser') : w('open')}
            </button>
            {!update && <button className={base.button} data-social-add-later="" onClick={() => void finish(target, crypto.randomUUID())}>{w('local')}</button>}
            {!update && state === 'failed' && target !== 'youtube' && <button className={base.button}
              onClick={() => void begin(target, 'browser')}>{w('browser')}<ArrowUpRight size={14} /></button>}
          </>}
          {state === 'external' && item && (target === 'youtube' ?
            <YouTubePreview owner={owner} update={!!update} useNow={useNow}
              onConfirm={info => void finish(target, item.id, info)} /> : <button className={base.primary} data-social-add-confirm=""
            onClick={() => void finish(target, item.id)}><Check size={15} />{useNow ? w('select') : w('done')}</button>)}
        </div>
        <div className={styles.actions}>
          {!update && (state === 'ready' || state === 'failed') && <button className={base.textButton} onClick={() => setState('choose')}><ArrowLeft size={14} /> {w('pick')}</button>}
          <button className={base.button} onClick={close}>{s('cancel')}</button>
        </div>
      </>}
    </div>
  </PublishDialog>;
}

