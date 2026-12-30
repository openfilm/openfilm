import { explain } from './i18n/issues';
import { useCallback, useEffect, useRef, useState } from 'react';
import { currentAccount, useCurrentAccount } from '@/lib/community-profiles';
import { requireAccount, askedToSignIn } from '@/lib/sign-in-gate';
import { demoMode, signInFromCatalog } from './campaign';

export type Perks = {
  previewRequiresSignIn?: boolean;
  freeChat?: 'sign_in' | 'available' | 'unavailable';
  giftClaimed: boolean; thanksEligible: boolean; thanksClaimed: boolean;
  inviteUrl: string | null; registrations: number; subscriptions: number; creations: number;
  signupCredits: number; subscriptionCredits: number;
  discount: {monthly: number; yearly: number} | null;
};
type Moderation = { state: 'pending' | 'approved' | 'rejected'; note?: string; credits: number };
export type Box = {
  open: boolean; works: Work[]; rewards: { creator: number; recipient: number; limit: number };
  current: { id: string; text: string; official?: boolean } | null;
  mine: null | (Moderation & { id: string; text: string; films: string[] });
  replies: Array<Moderation & {canRetry?: boolean; wishId: string; text: string; film: string}>;
};
export type Work = {id: string; title: string; kind: string; state: string};
export type Entry = {
  id: string; title: string; author: string; description: string; work: string;
  link: string | null; proof: string | null; showcase: boolean; state: 'pending'|'returned'|'approved'|'awarded';
  note: string | null; credits: number; tier: number | null; card: 'apple'|'jd'|null;
  gift: {apple: number; jd: number} | null; delivered: boolean; timecode: string | null;
};
export type Contest = { open: boolean; entries: Entry[]; works: Work[] };
export type Winners = { winners: Array<{ event: string; prize: number; name: string; timecode?: string | null }> };

export type Payload = Record<string, unknown>;
export function useOwner() {
  const account = useCurrentAccount();
  return demoMode ? 'preview-' + (account || 'guest') : account;
}

export async function request<T>(path: string, data?: Payload, method = data ? 'POST' : 'GET'): Promise<T> {
  if (demoMode) {
    const { preview } = await import('./sandbox');
    return preview(path, data, method, currentAccount() || 'guest') as T;
  }
  const owner = currentAccount();
  if (!owner && path !== 'results' && !(path === 'wishes' && method === 'GET')) throw { code: 'sign-in' };
  const response = await fetch('/api/festival/' + path, {
    method, cache: 'no-store',
    headers: { 'x-openfilm-account': owner ?? '', 'content-type': 'application/json' },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (owner !== currentAccount() && path !== 'results') throw { code: 'sign-in' };
  if (!response.ok || !result) throw { code: result?.code || 'network' };
  return result as T;
}

export { explain };

// Discard late reads on account switches or after a newer write. No optimistic credits.
export function useRecord<T>(path: string, en: boolean) {
  const owner = useOwner();
  const key = (owner ?? '') + ':' + path;
  const [record, set] = useState<{ key: string; data: T }>();
  const [busy, waiting] = useState(true);
  const [error, fail] = useState('');
  const seq = useRef(0);
  const run = useCallback(async (body?: Payload, suffix = '', method?: string) => {
    const token = ++seq.current;
    waiting(true);
    fail('');
    try {
      const data = await request<T>(path + suffix, body, method);
      if (seq.current !== token) return;
      set({ key, data });
      return data;
    } catch (err) {
      if (seq.current === token) {
        fail(explain(err, en));
        if (!demoMode) askedToSignIn(err, 'join');
      }
    } finally {
      if (seq.current === token) waiting(false);
    }
  }, [key, path, en]);
  useEffect(() => {
    if (owner || path === 'results' || path === 'wishes') void run();
    else { waiting(false); fail(''); }
    return () => { seq.current++; };
  }, [owner, path, run]);
  return { data: record?.key === key ? record.data : undefined, busy, error, run, owner };
}

export function withAccount(next: () => void) {
  if (!signInFromCatalog() && (demoMode || requireAccount('join', next))) next();
}
