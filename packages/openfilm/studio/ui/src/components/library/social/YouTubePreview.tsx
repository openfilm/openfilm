import * as React from 'react';
import { Check, Loader2 } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { accountWords } from '@/i18n/social-accounts';
import { studioHost, type CreatorProfile } from '@/lib/host';
import { localAvatar } from './accounts';
import { Channel } from './Channel';
import styles from './Accounts.module.css';
import base from './Social.module.css';

interface Props {
  owner: string;
  update: boolean;
  useNow?: boolean;
  onConfirm: (profile?: CreatorProfile) => void;
}

// External sign-in belongs to the browser. A pasted public link is only a
// display hint, and is never used to choose a channel in the browser.
export function YouTubePreview({ owner, update, useNow, onConfirm }: Props) {
  const w = accountWords(useLanguage());
  const identity = studioHost!.social!.identity;
  const [link, setLink] = React.useState('');
  const [profile, setProfile] = React.useState<CreatorProfile>();
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const active = React.useRef<string | undefined>(undefined);
  React.useEffect(() => () => {
    const requestId = active.current;
    active.current = undefined;
    if (requestId) void identity?.({ op: 'cancel', owner, requestId }).catch(() => {});
  }, [identity, owner]);
  async function load() {
    if (active.current || !link.trim()) return;
    const requestId = active.current = crypto.randomUUID();
    setFailed(false);
    setLoading(true);
    const result = await identity?.({ op: 'channel', platform: 'youtube', link: link.trim(), owner, requestId }).catch(() => undefined);
    if (active.current !== requestId) return;
    active.current = undefined;
    setLoading(false);
    if (result?.status === 'preview') setProfile(result.profile);
    else setFailed(true);
  }
  return <>
    <form className={styles.link} onSubmit={e => { e.preventDefault(); void load(); }}>
      <input data-social-channel-link="" aria-label={w('channelLink')} placeholder={w('channelLink')} maxLength={2048}
        value={link} disabled={loading} onChange={e => { setLink(e.target.value); setProfile(undefined); setFailed(false); }} />
      {!profile && <button className={base.primary} disabled={loading || !link.trim()} data-social-channel-preview="">
        {loading && <Loader2 size={15} className="animate-spin" />}{w('previewChannel')}</button>}
    </form>
    {failed && <p role="alert">{w('noChannel')}</p>}
    {profile && <div className={styles.candidate} role="status">
      {localAvatar(profile.avatar) ? <img src={profile.avatar} alt="" /> : <Channel platform="youtube" />}
      <span>{profile.name} <small>{profile.handle}</small></span>
    </div>}
    {(profile || !update) && <button type="button" data-social-add-confirm="" disabled={loading}
      className={profile ? base.primary : base.textButton} onClick={() => onConfirm(profile)}>
      {profile && <Check size={15} />}{profile ? w(update ? 'saveProfile' : useNow ? 'select' : 'done') : w('local')}
    </button>}
  </>;
}
