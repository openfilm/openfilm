// Keep the dismissed festival phase of the title-bar banner across page switches,
// separate project windows, and restarts, with an in-memory fallback when storage is unavailable.
export type BannerPeriod = 'early' | 'open';

const BANNER_STORAGE_NAME = 'ny27.banner.dismissed';
const PREVIEW_BANNER_STORAGE_NAME = 'ny27.preview.banner.dismissed';

type FallbackEntry = { period: BannerPeriod; baseline: BannerPeriod | null | undefined };

const fallbackDismissed = new Map<string, FallbackEntry>();
const listeners = new Set<() => void>();
let watchingStorage = false;

const isBannerPeriod = (value: unknown): value is BannerPeriod => value === 'early' || value === 'open';

export function bannerDismissedKey(preview = false): string {
  return preview ? PREVIEW_BANNER_STORAGE_NAME : BANNER_STORAGE_NAME;
}

function readStored(key: string): BannerPeriod | null | undefined {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return undefined;
    const value = storage.getItem(key);
    return isBannerPeriod(value) ? value : null;
  } catch {
    return undefined;
  }
}

function notify() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  try {
    if (event.storageArea && event.storageArea !== globalThis.localStorage) return;
  } catch {
    return;
  }
  if (event.key === null) {
    fallbackDismissed.clear();
    notify();
    return;
  }
  if (event.key !== BANNER_STORAGE_NAME && event.key !== PREVIEW_BANNER_STORAGE_NAME) return;
  fallbackDismissed.delete(event.key);
  notify();
}

export function dismissedBannerPeriod(preview = false): BannerPeriod | null {
  const key = bannerDismissedKey(preview);
  const stored = readStored(key);
  const fallback = fallbackDismissed.get(key);
  if (fallback) {
    if (stored !== undefined && stored !== fallback.baseline) {
      fallbackDismissed.delete(key);
      return stored;
    }
    return fallback.period;
  }
  return stored ?? null;
}

export function dismissBanner(period: BannerPeriod, preview = false): void {
  const key = bannerDismissedKey(preview);
  const prev = dismissedBannerPeriod(preview);
  const baseline = readStored(key);
  let persisted = false;
  try {
    const storage = globalThis.localStorage;
    if (storage) {
      storage.setItem(key, period);
      persisted = storage.getItem(key) === period;
    }
  } catch {
    /* keep the in-memory fallback when storage is unavailable */
  }
  if (persisted) fallbackDismissed.delete(key);
  else fallbackDismissed.set(key, { period, baseline });
  if (prev !== period) notify();
}

export function subscribeBannerDismissed(listener: () => void): () => void {
  listeners.add(listener);
  if (!watchingStorage && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    watchingStorage = true;
    window.addEventListener('storage', onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && watchingStorage && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      watchingStorage = false;
      window.removeEventListener('storage', onStorage);
    }
  };
}
