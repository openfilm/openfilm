import type { AuthorizedProfile, CreatorProfile } from '../../../lib/host.ts';
import { isSavedAccount, type Account, type Platform } from './model.ts';

export const directory = (accounts: Account[]) => accounts.filter(isSavedAccount);

export function localAvatar(data?: string) {
  return typeof data === 'string' && data.length < 100_000 && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(data)
    ? data : undefined;
}

function clean(value?: string) {
  return typeof value === 'string' ? Array.from(value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim()).slice(0, 64).join('') : '';
}

function displayLabel(accounts: Account[], row: Account, fallback: string) {
  const { name, handle, note, number } = row.profile!;
  const base = note || name || handle || fallback + ' ' + number;
  const taken = (label: string) => accounts.some(a => a.platform === row.platform && a.id !== row.id && a.label === label);
  if (!taken(base)) return base;
  if (handle && handle !== base && !taken(base + ' · ' + handle)) return base + ' · ' + handle;
  let i = number;
  while (taken(base + ' · ' + i)) i++;
  return base + ' · ' + i;
}

/** Only an official authorization subject permits matching a previous account.
 * A sign-in window, site-selected text or the same name never identifies another partition. */
export function addAccount(accounts: Account[], platform: Platform, id: string, fallback: string,
  info: CreatorProfile = {}, authorized?: AuthorizedProfile) {
  const site = directory(accounts).filter(a => a.platform === platform);
  const subject = authorized?.subject;
  const previous = subject ? site.find(a => a.profile?.subject === subject) :
    site.find(a => a.id === id && !a.profile?.subject);
  const source = authorized ?? info;
  const number = previous?.profile?.number ?? 1 + site.reduce((n, a) => Math.max(n, a.profile?.number ?? 0), 0);
  // A web session may have switched accounts. Do not merge a partial page
  // preview with an earlier person's photo or name. OAuth subjects are stable.
  const confirmed = subject ? previous?.profile : undefined;
  const profile = { number, subject, note: previous && noteFor(previous),
    name: clean(source.name) || confirmed?.name, handle: clean(source.handle) || confirmed?.handle,
    avatar: localAvatar(source.avatar) ?? confirmed?.avatar };
  const account: Account = { id: previous?.id ?? id, platform, profile, label: '' };
  account.label = displayLabel(site, account, fallback);
  return { account, updated: !!previous, accounts: previous
    ? accounts.map(a => a === previous ? account : a) : [...accounts, account] };
}

export function noteFor(account: Account) {
  return account.profile ? account.profile.note ?? '' : account.label;
}

export function editNote(accounts: Account[], account: Account, input: string, fallback: string) {
  const site = directory(accounts).filter(a => a.platform === account.platform);
  const number = account.profile?.number ?? 1 + site.reduce((n, a) => Math.max(n, a.profile?.number ?? 0), 0);
  const updated = { ...account, profile: { ...account.profile, number, note: clean(input) } };
  updated.label = displayLabel(site, updated, fallback);
  return accounts.map(a => a.id === account.id ? updated : a);
}

