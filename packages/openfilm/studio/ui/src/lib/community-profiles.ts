/**
 * The Community's profiles as last read, kept on this computer (localStorage) so a page opens at once, as a social
 * app's does, and is read afresh under it: the person's own (with whether they are signed in, and the @name the
 * Community would give), and anyone's whose page was opened (with whether it is the person's own and whether they
 * follow them). The person's own is read as the desktop window opens (`prefetchOwnProfile`), before it is asked for.
 *
 * The person's own is who they are wherever the app shows it (the sidebar's account, the account menu's head): drawn at
 * once from what was kept, the same in every tab of the window (each page hears another's change), read again under it
 * at most once a minute (`refreshOwnProfile`), and changed the moment they save their profile or picture
 * (community-share tells of it).
 */
import * as React from 'react';
import { shareApi, type CommunityProfile } from './community-share.ts';

const KEY = 'openfilm.community.profiles';
/** How many others' pages are kept (the ones opened last). */
const KEPT = 60;

/** `account`: the OpenFilm account it was read for (another signed in: not theirs) */
export interface OwnProfileSeen { signedIn: boolean; profile: CommunityProfile | null; suggested: string; account?: string }
export interface ProfileSeen { profile: CommunityProfile; own: boolean; signedIn: boolean; following: boolean | null }

let own: OwnProfileSeen | null = null;
const theirs = new Map<string, ProfileSeen>();

try {
  const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { own?: OwnProfileSeen | null; theirs?: [string, ProfileSeen][] } | null;
  if (kept?.own && typeof kept.own.signedIn === 'boolean') own = kept.own;
  for (const [name, seen] of kept?.theirs ?? []) if (seen?.profile) theirs.set(name, seen);
} catch { /* nothing kept, or not readable: read afresh */ }

/* who hears the person's own change: this page's, and (through storage) the other tabs' */
const ownListeners = new Set<() => void>();
const ownChanged = () => { for (const l of ownListeners) l(); };
/* another tab kept a newer one: taken up here, not written back */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    try {
      const kept = JSON.parse(event.newValue ?? 'null') as { own?: OwnProfileSeen | null } | null;
      own = kept?.own && typeof kept.own.signedIn === 'boolean' ? kept.own : null;
      ownChanged();
    } catch { /* not readable: this page's own stays */ }
  });
  /* saved here (community-share: the profile, the picture): who they are now */
  window.addEventListener('openfilm:own-profile', (event) => {
    const profile = (event as CustomEvent<CommunityProfile>).detail;
    if (profile?.name) profilesSeen.setOwn({ signedIn: true, profile, suggested: own?.suggested ?? '' });
  });
}

let writing = 0;
function keep(): void {
  if (writing) return;
  writing = window.setTimeout(() => {
    writing = 0;
    try { localStorage.setItem(KEY, JSON.stringify({ own, theirs: [...theirs].slice(-KEPT) })); } catch { /* full or private: kept for this run only */ }
  }, 300);
}

export const profilesSeen = {
  own: (): OwnProfileSeen | null => own,
  /** the person's own as read now (null: signed out, nothing of theirs kept) */
  setOwn(next: OwnProfileSeen | null): void {
    own = next ? { ...next, ...(next.account ?? own?.account ? { account: next.account ?? own?.account } : {}) } : null;
    ownChanged();
    if (next?.profile) theirs.set(next.profile.name, { profile: next.profile, own: true, signedIn: true, following: theirs.get(next.profile.name)?.following ?? null });
    keep();
  },
  of: (name: string): ProfileSeen | undefined => theirs.get(name),
  set(name: string, seen: ProfileSeen): void {
    theirs.delete(name);
    theirs.set(name, seen);
    keep();
  },
};

/* the person's own being read (one at a time), and when it was last read, for which account */
let reading: Promise<void> | null = null;
let readAt = 0;
let readFor: string | null = null;
const AGAIN_MS = 60_000;
/**
 * Read the person's own afresh (for `account`, the OpenFilm account signed in), unless it was read for it within the
 * last minute (`force`: anyway). What was kept stays shown meanwhile; not reached, it stays.
 */
export function refreshOwnProfile({ account = null, force = false }: { account?: string | null; force?: boolean } = {}): Promise<void> {
  const key = account ?? readFor;
  if (!force && reading) return reading;
  if (!force && key === readFor && Date.now() - readAt < AGAIN_MS) return Promise.resolve();
  reading = shareApi.profile().then((r) => {
    readAt = Date.now();
    readFor = key;
    profilesSeen.setOwn(r.signedIn ? { signedIn: true, profile: r.profile, suggested: r.suggested ?? '', ...(key ? { account: key } : {}) } : null);
  }, () => { /* not reached: what was kept stays */ }).finally(() => { reading = null; });
  return reading;
}

/** The person's own profile, read once as the window opens: their page is there when they open it. */
export function prefetchOwnProfile(): void { void refreshOwnProfile(); }

/** The person's own as last read (kept, then read again), heard as it changes. */
export function useOwnProfileSeen(): OwnProfileSeen | null {
  return React.useSyncExternalStore((l) => { ownListeners.add(l); return () => { ownListeners.delete(l); }; }, () => own, () => own);
}

/**
 * Who the person is in the Community, for the OpenFilm account signed in (`account`; null: signed out): their page as
 * last read, at once, read again under it (at most once a minute); null with none, or one read for another account.
 */
export function useOwnCommunityProfile(account: string | null): CommunityProfile | null {
  const seen = useOwnProfileSeen();
  React.useEffect(() => { if (account) void refreshOwnProfile({ account }); }, [account]);
  if (!account || !seen?.profile) return null;
  return !seen.account || seen.account === account ? seen.profile : null;
}

/**
 * The person's own @name in the Community (null: signed out, no page, or not known yet): what tells their own works'
 * pages from anyone else's.
 */
export function useMyName(): string | null {
  const seen = useOwnProfileSeen();
  React.useEffect(() => { void refreshOwnProfile(); }, []);
  return seen?.profile?.name ?? null;
}
