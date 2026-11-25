/**
 * The Community's profiles as last read, kept on this computer (localStorage) so a page opens at once, as a social
 * app's does, and is read afresh under it: the person's own (with whether they are signed in, and the @name the
 * Community would give), and anyone's whose page was opened (with whether it is the person's own and whether they
 * follow them). The person's own is read as the desktop window opens (`prefetchOwnProfile`), before it is asked for.
 */
import * as React from 'react';
import { shareApi, type CommunityProfile } from './community-share.ts';

const KEY = 'openfilm.community.profiles';
/** How many others' pages are kept (the ones opened last). */
const KEPT = 60;

export interface OwnProfileSeen { signedIn: boolean; profile: CommunityProfile | null; suggested: string }
export interface ProfileSeen { profile: CommunityProfile; own: boolean; signedIn: boolean; following: boolean | null }

let own: OwnProfileSeen | null = null;
const theirs = new Map<string, ProfileSeen>();

try {
  const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { own?: OwnProfileSeen | null; theirs?: [string, ProfileSeen][] } | null;
  if (kept?.own && typeof kept.own.signedIn === 'boolean') own = kept.own;
  for (const [name, seen] of kept?.theirs ?? []) if (seen?.profile) theirs.set(name, seen);
} catch { /* nothing kept, or not readable: read afresh */ }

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
    own = next;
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

let asked = false;
/** The person's own profile, read once as the window opens: their page is there when they open it. */
export function prefetchOwnProfile(): void {
  if (asked) return;
  asked = true;
  void shareApi.profile().then((r) => {
    profilesSeen.setOwn(r.signedIn ? { signedIn: true, profile: r.profile, suggested: r.suggested ?? '' } : null);
  }, () => { asked = false; });
}

/* the person's @name, asked once a run (what was kept shows at once) */
let mine: Promise<string | null> | null = null;
/**
 * The person's own @name in the Community (null: signed out, no page, or not known yet): what tells their own works'
 * pages from anyone else's.
 */
export function useMyName(): string | null {
  const [name, setName] = React.useState<string | null>(() => own?.profile?.name ?? null);
  React.useEffect(() => {
    let live = true;
    mine ??= shareApi.profile().then((r) => r.profile?.name ?? null, () => { mine = null; return own?.profile?.name ?? null; });
    void mine.then((n) => { if (live) setName(n); });
    return () => { live = false; };
  }, []);
  return name;
}
