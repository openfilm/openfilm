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
 *
 * Kept per OpenFilm account (lib/account `accountOf`): several can be signed in and switched between (the account
 * menu). The account in use is told by lib/providers (`openfilm:account`) and by every tab to the others; switched, the
 * new account's own is shown at once (as kept from when it was last in use), whether a page is theirs and whether they
 * follow its maker are read again, and whatever else keeps things per account hears of it (`onAccountChange`).
 */
import { keepsakeScope, useKeepsakeScope } from './keepsakes.ts';
import * as React from 'react';
import { shareApi, type CommunityProfile } from './community-share.ts';
import { namesOf } from './community-names.ts';

export { namesOf };

const KEY = 'openfilm.community.profiles';
/** How many others' pages are kept (the ones opened last). */
const KEPT = 60;

/** `account`: the OpenFilm account it was read for (another signed in: not theirs) */
export interface OwnProfileSeen { signedIn: boolean; profile: CommunityProfile | null; suggested: string; account?: string }
export interface ProfileSeen { profile: CommunityProfile; own: boolean; signedIn: boolean; following: boolean | null }
interface Kept { account?: string | null; owns?: [string, OwnProfileSeen][]; theirs?: [string, ProfileSeen][] }

/* the OpenFilm account in use (null: none; undefined: not heard yet), each account's own as last read, and the one in use's */
let current: string | null | undefined;
const owns = new Map<string, OwnProfileSeen>();
let own: OwnProfileSeen | null = null;
const theirs = new Map<string, ProfileSeen>();
const isOwn = (seen: OwnProfileSeen | undefined): seen is OwnProfileSeen => Boolean(seen && typeof seen.signedIn === 'boolean');

function takeOwns(kept: Kept | null): void {
  owns.clear();
  for (const [account, seen] of kept?.owns ?? []) if (isOwn(seen)) owns.set(account, { ...seen, account });
}
try {
  const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null;
  if (kept && kept.account !== undefined) current = kept.account;
  takeOwns(kept);
  own = current ? owns.get(current) ?? null : null;
  for (const [name, seen] of kept?.theirs ?? []) if (seen?.profile) theirs.set(name, seen);
} catch { /* nothing kept, or not readable: read afresh */ }

/* who hears the person's own change: this page's, and (through storage) the other tabs' */
const ownListeners = new Set<() => void>();
const ownChanged = () => { for (const l of ownListeners) l(); };
/* who hears the account in use change (notifications, what the Community said) */
const accountListeners = new Set<(account: string | null) => void>();
/* one more each time the account changes: a read begun before is not taken as the new account's */
let era = 0;

/**
 * Another account in use (`next`; null: signed out): its own shown at once as kept, what is told per viewer of others'
 * pages (whether it is theirs, whether they follow) read again, and those that keep things per account told.
 * `told`: heard from another tab, which wrote it down already.
 */
function switchTo(next: string | null, told = false): void {
  if (next === current) return;
  const first = current === undefined;
  current = next;
  era += 1;
  readAt = 0;
  own = next ? owns.get(next) ?? null : null;
  for (const [name, seen] of theirs) theirs.set(name, { ...seen, own: own?.profile?.name === name, signedIn: next !== null, following: null });
  follows.clear();
  followsChanged();
  ownChanged();
  if (!told) keep();
  /* the first heard is not a change: what was kept (none, here) was for no one yet */
  if (!first) for (const l of accountListeners) l(next);
  if (next) void refreshOwnProfile({ force: true });
}

/* another tab kept a newer one: taken up here, not written back */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    try {
      const kept = JSON.parse(event.newValue ?? 'null') as Kept | null;
      takeOwns(kept);
      if (kept && kept.account !== undefined && kept.account !== current) { switchTo(kept.account, true); return; }
      own = current ? owns.get(current) ?? null : null;
      ownChanged();
    } catch { /* not readable: this page's own stays */ }
  });
  /* the account in use, as lib/providers heard it */
  window.addEventListener('openfilm:account', (event) => switchTo((event as CustomEvent<string | null>).detail ?? null));
  /* saved here (community-share: the profile, the picture): who they are now */
  window.addEventListener('openfilm:own-profile', (event) => {
    const profile = (event as CustomEvent<CommunityProfile>).detail;
    if (profile?.name) profilesSeen.setOwn({ signedIn: true, profile, suggested: own?.suggested ?? '' });
  });
}

let writing = 0;
function keep(): void {
  if (writing || typeof window === 'undefined') return;
  writing = window.setTimeout(() => {
    writing = 0;
    const kept: Kept = { account: current ?? null, owns: [...owns], theirs: [...theirs].slice(-KEPT) };
    try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* full or private: kept for this run only */ }
  }, 300);
}

/** The OpenFilm account in use as this page knows it (lib/account `accountOf`; null: none, or not heard yet). */
export const currentAccount = (): string | null => keepsakeScope() ? current ?? null : null;

/** Hear the account in use change (another switched to, signed in or out). */
export function onAccountChange(listener: (account: string | null) => void): () => void {
  accountListeners.add(listener);
  return () => { accountListeners.delete(listener); };
}

export const profilesSeen = {
  own: (): OwnProfileSeen | null => own,
  /** the person's own as read now (null: signed out, nothing of theirs kept), for the account in use */
  setOwn(next: OwnProfileSeen | null): void {
    own = next ? { ...next, ...(current ? { account: current } : next.account ? { account: next.account } : {}) } : null;
    if (current) { owns.delete(current); if (own) owns.set(current, own); }
    ownChanged();
    if (next?.profile) theirs.set(next.profile.name, { profile: next.profile, own: true, signedIn: true, following: theirs.get(next.profile.name)?.following ?? null });
    keep();
  },
  /** another account's own as kept from when it was last in use (its page, its picture), for the account menu */
  ownOf: (account: string): CommunityProfile | null => owns.get(account)?.profile ?? null,
  of: (name: string): ProfileSeen | undefined => theirs.get(name),
  set(name: string, seen: ProfileSeen): void {
    theirs.delete(name);
    theirs.set(name, seen);
    /* whether they are followed, as their page says it: every follow button shows it */
    if (seen.following !== null && follows.get(name.toLowerCase())?.on !== seen.following) followSeen(name, seen.following);
    keep();
  },
};

/*
 * Whether the person follows each maker, as read or changed lately on any page (a film's, a post's, the maker's own):
 * every follow button shows the same at once, and a change shows before the Community has answered. The account in use
 * changed: none known (each read again).
 */
const follows = new Map<string, { on: boolean; at: number }>();
const followListeners = new Set<() => void>();
let followVersion = 0;
const followsChanged = () => { followVersion += 1; for (const l of followListeners) l(); };
function followSeen(name: string, on: boolean): void {
  follows.set(name.toLowerCase(), { on, at: Date.now() });
  followsChanged();
}
/** read again, as a follow button shows, once older than this */
const FOLLOW_FRESH_MS = 60_000;

/**
 * Whether the person follows `name` (null: not known yet), read as a button shows it unless read in the last minute
 * (and again under another account), and `change` to follow or stop: shown at once, as the Community says after, put
 * back when it says no (what it threw is thrown on: sign in first …).
 */
export function useFollow(name: string): { following: boolean | null; change: (on: boolean) => Promise<void> } {
  React.useSyncExternalStore((l) => { followListeners.add(l); return () => { followListeners.delete(l); }; }, () => followVersion, () => followVersion);
  const key = name.toLowerCase();
  const account = useCurrentAccount();
  React.useEffect(() => {
    const had = follows.get(key);
    if (!account || !key || (had && Date.now() - had.at < FOLLOW_FRESH_MS)) return;
    const began = era;
    void shareApi.follow(key).then((r) => { if (began === era) followSeen(key, Boolean(r.following)); }, () => {});
  }, [key, account]);
  const change = React.useCallback(async (on: boolean) => {
    const before = follows.get(key);
    const began = era;
    followSeen(key, on);
    try {
      const r = await shareApi.follow(key, on);
      if (began !== era) return;
      followSeen(key, r.following ?? on);
      const seen = theirs.get(key);
      if (seen && typeof r.followers === 'number') profilesSeen.set(key, { ...seen, profile: { ...seen.profile, followers: r.followers }, following: r.following ?? on });
    } catch (e) {
      if (began === era) { if (before) follows.set(key, before); else follows.delete(key); followsChanged(); }
      throw e;
    }
  }, [key]);
  return { following: account ? follows.get(key)?.on ?? theirs.get(key)?.following ?? null : null, change };
}

/* the person's own being read (one at a time), and when it was last read */
let reading: Promise<void> | null = null;
let readAt = 0;
const AGAIN_MS = 60_000;
/**
 * Read the person's own afresh (for `account`, the OpenFilm account in use: another one is switched to first), unless
 * it was read within the last minute (`force`: anyway). What was kept stays shown meanwhile; not reached, it stays. A
 * read the account changed under is not kept (the new account's is read).
 */
export function refreshOwnProfile({ account, force = false }: { account?: string | null; force?: boolean } = {}): Promise<void> {
  if (!keepsakeScope()) return Promise.resolve();
  if (account !== undefined && account !== current) switchTo(account);
  if (!force && reading) return reading;
  if (!force && Date.now() - readAt < AGAIN_MS) return Promise.resolve();
  const began = era;
  const read: Promise<void> = shareApi.profile().then((r) => {
    if (began !== era) return;
    readAt = Date.now();
    profilesSeen.setOwn(r.signedIn ? { signedIn: true, profile: r.profile, suggested: r.suggested ?? '' } : null);
  }, () => { /* not reached: what was kept stays */ }).finally(() => { if (reading === read) reading = null; });
  reading = read;
  return read;
}

/** The person's own profile, read once as the window opens: their page is there when they open it. */
export function prefetchOwnProfile(): void { void refreshOwnProfile(); }

/** The person's own as last read (kept, then read again), heard as it changes. */
export function useOwnProfileSeen(): OwnProfileSeen | null {
  const scope = useKeepsakeScope();
  const seen = React.useSyncExternalStore((l) => { ownListeners.add(l); return () => { ownListeners.delete(l); }; }, () => own, () => own);
  return scope ? seen : null;
}

const publicReads = new Map<string, { at: number; read: Promise<CommunityProfile | null> }>();
/*
 * Makers' pages asked for in one moment (a list's cards, each its byline and picture) read in one request, at most
 * MAKERS_AT_ONCE names in each: one request each kept every connection the page opens to Studio while the service was
 * reached, and the Community's other reads waited behind them (2026-12-11: sixteen makers, 1.5 s).
 */
const MAKERS_AT_ONCE = 50;
let makersAsked: Map<string, Array<(profile: CommunityProfile | null) => void>> | null = null;
function readMaker(key: string): Promise<CommunityProfile | null> {
  return new Promise((resolve) => {
    if (!makersAsked) {
      const asked = (makersAsked = new Map());
      setTimeout(() => {
        if (makersAsked === asked) makersAsked = null;
        const names = [...asked.keys()];
        for (let i = 0; i < names.length; i += MAKERS_AT_ONCE) {
          const some = names.slice(i, i + MAKERS_AT_ONCE);
          void shareApi.authors(some).then((profiles) => { for (const name of some) for (const told of asked.get(name) ?? []) told(profiles[name] ?? null); });
        }
      }, 0);
    }
    const waiting = makersAsked.get(key);
    if (waiting) waiting.push(resolve);
    else makersAsked.set(key, [resolve]);
  });
}
/* makers' public pages as read last (bylines, avatars on cards), kept on this computer so they show at once next time */
const MAKERS_KEY = 'openfilm.community.makers';
const MAKERS_KEPT = 150;
const makers = new Map<string, CommunityProfile>();
try {
  const kept = JSON.parse(localStorage.getItem(MAKERS_KEY) ?? '[]') as Array<[string, CommunityProfile]>;
  for (const [name, profile] of Array.isArray(kept) ? kept : []) if (profile?.name) makers.set(name, profile);
} catch { /* nothing kept */ }
let writingMakers = 0;
function keepMaker(name: string, profile: CommunityProfile): void {
  makers.delete(name);
  makers.set(name, profile);
  if (writingMakers || typeof window === 'undefined') return;
  writingMakers = window.setTimeout(() => {
    writingMakers = 0;
    try { localStorage.setItem(MAKERS_KEY, JSON.stringify([...makers].slice(-MAKERS_KEPT))); } catch { /* kept for this run */ }
  }, 500);
}

/** Match the handle or the display name already shown on a creator card, without fetching more profiles. */
export function matchesMaker(name: string, words: string): boolean {
  const key = name.toLowerCase();
  if (!words || ('@' + key).includes(words)) return true;
  const profile = profilesSeen.of(key)?.profile ?? makers.get(key);
  return Boolean(profile?.displayName?.toLowerCase().includes(words));
}

/** The same public identity for creator cards, bylines and profile pictures. */
export function usePublicMaker(name: string): CommunityProfile | null {
  const key = name.toLowerCase();
  const ownProfile = useOwnProfileSeen()?.profile;
  const [loaded, setLoaded] = React.useState<{ key: string; profile: CommunityProfile | null }>();
  React.useEffect(() => {
    if (!key || ownProfile?.name === key) return;
    const kept = publicReads.get(key);
    const fresh = kept && Date.now() - kept.at < 60_000;
    const read = fresh ? kept.read : readMaker(key);
    if (!fresh) {
      publicReads.set(key, { at: Date.now(), read });
      /* kept for the next time; not reached (or no one has that name), what was kept stays */
      void read.then((profile) => { if (profile) keepMaker(key, profile); }, () => {});
    }
    let live = true;
    void read.then(profile => { if (live) setLoaded({ key, profile }); });
    return () => { live = false; };
  }, [key, ownProfile?.name]);
  if (ownProfile && ownProfile.name === key) return ownProfile;
  return (loaded?.key === key ? loaded.profile : null) ?? profilesSeen.of(key)?.profile ?? makers.get(key) ?? null;
}

const hearOwn = (l: () => void) => { ownListeners.add(l); return () => { ownListeners.delete(l); }; };
/** The OpenFilm account in use as this page knows it, heard as it changes: what keeps things per account is keyed by it. */
export function useCurrentAccount(): string | null {
  const scope = useKeepsakeScope();
  const name = React.useSyncExternalStore(hearOwn, currentAccount, currentAccount);
  return scope ? name : null;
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
 * The person's own @name in the Community (null: signed out, no page, or not known yet). To tell their own works from
 * anyone else's, ask useIsMine: what they shared before a rename is listed under the name they had then.
 */
export function useMyName(): string | null {
  const seen = useOwnProfileSeen();
  React.useEffect(() => { void refreshOwnProfile(); }, []);
  return seen?.profile?.name ?? null;
}

/**
 * Whether a name in the Community is the person's own, as they are named now or were before a rename (false while not
 * known): their own works' pages have no Follow, and are theirs to edit.
 */
export function useIsMine(): (name: string | null | undefined) => boolean {
  const seen = useOwnProfileSeen();
  React.useEffect(() => { void refreshOwnProfile(); }, []);
  const names = React.useMemo(() => namesOf(seen?.profile), [seen?.profile]);
  return React.useCallback((name: string | null | undefined) => Boolean(name && names.has(name.toLowerCase())), [names]);
}
