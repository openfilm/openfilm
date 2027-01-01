import { explain } from './i18n/issues';
import { useCallback, useEffect, useRef, useState } from 'react';
import { keepsakeScope, watchKeepsakeScope, useKeepsakeScope } from '@/lib/keepsakes';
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
export type Wish = { id: string; text: string; official?: boolean };
export type Box = {
  drawQuota?: { limit: number; remaining: number; resetsAt: number };
  /** closed, but a film sent in on time was listed since: it can still answer a wish I hold */
  late?: boolean;
  open: boolean; works: Work[]; rewards: { creator: number; recipient: number; limit: number };
  current: Wish | null;
  /** every letter I have drawn, the latest first */
  letters?: Array<Wish & { drawnAt: number; answered: boolean }>;
  mine: null | (Moderation & { id: string; text: string; films: string[] });
  replies: Array<Moderation & {canRetry?: boolean; wishId: string; text: string; film: string}>;
};
export type Work = {id: string; title: string; kind: string; state: string};
export type Entry = {
  kind?: string;
  id: string; title: string; author: string; description: string; work: string;
  link: string | null; proof: string | null; showcase: boolean; state: 'pending'|'returned'|'approved'|'awarded';
  note: string | null; credits: number; tier: number | null; serial?: number | null; card: 'apple'|'jd'|null;
  gift: {apple: number; jd: number} | null; delivered: boolean; timecode: string | null;
};
/** `late`: closed to everyone else. `works` are mine that were sent in on time and listed since. */
export type Contest = { open: boolean; late?: boolean; entries: Entry[]; works: Work[] };
export type Winners = { winners: Array<{ event: string; prize: number; name: string; timecode?: string | null }> };

export type Payload = Record<string, unknown>;
function ownerOf(account: string | null) {
  return demoMode ? 'preview-' + (account || 'guest') : account;
}
export function currentOwner() { return ownerOf(keepsakeScope()); }
export function useOwner() { return ownerOf(useKeepsakeScope()); }

// Status polling can unmount a form while someone is typing. Keep only its fields, in memory,
// for the same account. Remounting must still check the current status before allowing a write.
export function festivalDraft<T>(empty: T) {
  let saved: { owner: string; value: T } | undefined;
  watchKeepsakeScope(() => { saved = undefined; });
  return function useDraft(owner: string | null) {
    const [draft, set] = useState(() => saved?.owner === owner ? saved.value : empty);
    function update(value: T) {
      saved = owner && value !== empty ? { owner, value } : undefined;
      set(value);
    }
    return [draft, update, () => update(empty)] as const;
  };
}

export async function request<T>(path: string, data?: Payload, method = data ? 'POST' : 'GET', signal?: AbortSignal): Promise<T> {
  const owner = keepsakeScope();
  if (demoMode) {
    const { preview } = await import('./sandbox');
    if (owner !== keepsakeScope()) throw { code: 'sign-in' };
    return preview(path, data, method, owner || 'guest') as T;
  }
  if (!owner && path !== 'results' && !(path === 'wishes' && method === 'GET')) throw { code: 'sign-in' };
  const response = await fetch('/api/festival/' + path, {
    method, cache: 'no-store', signal,
    headers: { 'x-openfilm-account': owner ?? '', 'content-type': 'application/json' },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (owner !== keepsakeScope() && path !== 'results') throw { code: 'sign-in' };
  if (!response.ok || !result) throw { code: result?.code || 'network', status: response.status, retryAfter: result?.retryAfter };
  return result as T;
}

export { explain };

// Discard late reads on account switches or after a newer write. No optimistic credits.
export function useRecord<T>(path: string, en: boolean) {
  const owner = useOwner();
  const key = (owner ?? '') + ':' + path;
  const [record, set] = useState<{ key: string; data: T }>();
  const [busy, waiting] = useState(true);
  const [errorCode, fail] = useState('');
  const error = errorCode ? explain({code:errorCode}, en) : '';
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
        fail((err as {code?: string})?.code || 'network');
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
  return { data: record?.key === key ? record.data : undefined, busy, error, errorCode, run, owner };
}

export function withAccount(next: () => void) {
  if (!signInFromCatalog() && (demoMode || requireAccount('join', next))) next();
}
