/**
 * Whatever in the Community is done with the person's OpenFilm account (liking, commenting, following,
 * reporting, publishing, signing up for an activity) asked for while no one is signed in: one window says what signing in is for and signs them
 * in (components/SignInDialog, mounted once for the whole app), and what they asked for then carries on by itself.
 * It opens the moment the button is pressed, in place of a toast saying to go and sign in or
 * a page of its own. The service saying so (`sign-in`: signed out since, or the sign-in ran out) opens the same window.
 *
 * Kept apart from lib/community-profiles (it hears the account from lib/providers' `openfilm:account`), so that
 * lib/community-share and lib/community-social can ask through it without importing each other.
 */
import * as React from 'react';

export type SignInReason = 'publish' | 'like' | 'comment' | 'follow' | 'report' | 'join' | 'community' | 'group';

export interface SignInAsk {
  reason: SignInReason;
  /** following: whom, as their page names them */
  name?: string | undefined;
  /** signed in here, yet the service said to sign in: the sign-in ran out, and is done again before carrying on */
  expired?: boolean;
  /** what was asked, carried on once they are signed in and their Community page is there */
  then?: (() => void) | undefined;
  /** let go of (Not now, Esc, a press beside it) */
  onDismiss?: (() => void) | undefined;
}

/* the OpenFilm account in use as lib/providers told it (its email, `openfilm` for a key, null: none); undefined: not told yet */
let account: string | null | undefined;
if (typeof window !== 'undefined') {
  window.addEventListener('openfilm:account', (event) => { account = (event as CustomEvent<string | null>).detail ?? null; });
}

/** The account kept from before (lib/community-profiles), until lib/providers tells: the window's host passes it once. */
export function keptAccount(kept: string | null): void {
  if (account === undefined) account = kept;
}

/** Signed in to OpenFilm, as this window last heard. */
export const signedInNow = (): boolean => Boolean(account);

/** An ask as the window holds it: `id` tells one from the next. */
export type HeldAsk = SignInAsk & { id: number };
let asked: HeldAsk | null = null;
let asks = 0;
const listeners = new Set<() => void>();
const tell = () => { for (const l of listeners) l(); };

/** Opens the window for `reason` (one asked before is let go of). */
export function askSignIn(reason: SignInReason, options: Omit<SignInAsk, 'reason'> = {}): void {
  const before = asked;
  asks += 1;
  asked = { ...options, reason, id: asks };
  tell();
  before?.onDismiss?.();
}

/**
 * Signed in: true. Not: the window asks (`then` carried on once they are) and false, what was pressed doing nothing
 * meanwhile.
 */
export function requireAccount(reason: SignInReason, then?: () => void, options: Pick<SignInAsk, 'name' | 'onDismiss'> = {}): boolean {
  if (signedInNow()) return true;
  askSignIn(reason, { ...options, then });
  return false;
}

/** `run` at once for one signed in; for one who is not, the window asks and it runs once they are. */
export function withAccount(reason: SignInReason, run: () => void): void {
  if (requireAccount(reason, run)) run();
}

/** What failed was the service asking for a sign-in (code `sign-in`): the window asks, `then` tried again once they are, and true. */
export function askedToSignIn(error: unknown, reason: SignInReason, then?: () => void, options: Pick<SignInAsk, 'name' | 'onDismiss'> = {}): boolean {
  if ((error as { code?: unknown } | null)?.code !== 'sign-in') return false;
  askSignIn(reason, { ...options, expired: signedInNow(), then });
  return true;
}

/** The window's: what it asks now. */
export function useSignInAsk(): HeldAsk | null {
  return React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => asked, () => asked);
}

/**
 * The window let go of: carried on (`then` is the window's to run) or not (`onDismiss`). False when it was let go of
 * already (another asked since, or dismissed while it was carrying on).
 */
export function endSignInAsk(ask: HeldAsk, dismissed: boolean): boolean {
  if (asked !== ask) return false;
  asked = null;
  tell();
  if (dismissed) ask.onDismiss?.();
  return true;
}
