import assert from 'node:assert/strict';
import { test } from 'node:test';

type BannerModule = typeof import('./banner-dismiss.ts');

let seq = 0;
const fresh = () => import(`./banner-dismiss.ts?case=${++seq}`) as Promise<BannerModule>;

function installStorage(t: test.TestContext, storage: Partial<Storage> | null) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  if (storage === null) {
    Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true, writable: true });
  } else {
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  }
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, 'localStorage', prev);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value); },
      removeItem: (key: string) => { map.delete(key); },
      clear: () => { map.clear(); },
    } as Partial<Storage>,
  };
}

test('dismissing a festival banner period persists across reloads, reopens on the next phase, and isolates preview mode', async t => {
  const { map, storage } = memoryStorage();
  installStorage(t, storage);
  const first = await fresh();
  assert.equal(first.dismissedBannerPeriod(false), null);
  assert.equal(first.dismissedBannerPeriod(true), null);

  let notifications = 0;
  const unsubscribe = first.subscribeBannerDismissed(() => { notifications++; });
  first.dismissBanner('early', false);
  first.dismissBanner('early', false);
  assert.equal(notifications, 1);
  assert.equal(map.get(first.bannerDismissedKey(false)), 'early');
  assert.equal(first.dismissedBannerPeriod(false), 'early');
  assert.equal(first.dismissedBannerPeriod(true), null);

  const reloaded = await fresh();
  assert.equal(reloaded.dismissedBannerPeriod(false), 'early');
  assert.equal(reloaded.dismissedBannerPeriod(true), null);

  // Dismissing the open phase updates the stored phase and notifies once.
  first.dismissBanner('open', false);
  unsubscribe();
  assert.equal(notifications, 2);
  assert.equal(map.get(first.bannerDismissedKey(false)), 'open');
  assert.equal(reloaded.dismissedBannerPeriod(false), 'open');

  reloaded.dismissBanner('early', true);
  assert.equal(map.get(reloaded.bannerDismissedKey(true)), 'early');
  assert.equal(reloaded.dismissedBannerPeriod(true), 'early');
  assert.equal(reloaded.dismissedBannerPeriod(false), 'open');
});

test('unexpected stored values are ignored instead of hiding the banner', async t => {
  const { map, storage } = memoryStorage();
  installStorage(t, storage);
  const mod = await fresh();
  for (const invalid of ['', '1', 'ended', 'review']) {
    map.set(mod.bannerDismissedKey(false), invalid);
    assert.equal(mod.dismissedBannerPeriod(false), null);
  }
});

test('banner dismissal falls back to memory when localStorage throws on read or write', async t => {
  installStorage(t, {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  });
  const mod = await fresh();
  assert.equal(mod.dismissedBannerPeriod(false), null);
  mod.dismissBanner('early', false);
  assert.equal(mod.dismissedBannerPeriod(false), 'early');
  mod.dismissBanner('open', false);
  assert.equal(mod.dismissedBannerPeriod(false), 'open');
});

test('banner dismissal falls back to memory when localStorage allows reads but throws on write, even over an earlier stored period', async t => {
  const { map, storage } = memoryStorage();
  installStorage(t, {
    getItem: storage.getItem,
    setItem: () => { throw new Error('QuotaExceededError'); },
  });
  const mod = await fresh();
  map.set(mod.bannerDismissedKey(false), 'early');
  assert.equal(mod.dismissedBannerPeriod(false), 'early');

  mod.dismissBanner('open', false);
  assert.equal(mod.dismissedBannerPeriod(false), 'open');

  // If another window clears storage while unsubscribed, the stale write-failure fallback invalidates.
  map.delete(mod.bannerDismissedKey(false));
  assert.equal(mod.dismissedBannerPeriod(false), null);
});

test('storage events sync dismissal across windows and unregister when unsubscribed', async t => {
  const { map, storage } = memoryStorage();
  installStorage(t, storage);
  const listeners = new Map<string, Set<(event: StorageEvent) => void>>();
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener(type: string, fn: (event: StorageEvent) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (event: StorageEvent) => void) {
        listeners.get(type)?.delete(fn);
      },
    },
  });
  t.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  const emit = (event: Partial<StorageEvent>) => {
    for (const fn of listeners.get('storage') ?? []) fn(event as StorageEvent);
  };

  const mod = await fresh();
  let calls = 0;
  const off = mod.subscribeBannerDismissed(() => { calls++; });
  assert.equal(listeners.get('storage')?.size, 1);

  // Unrelated keys and other storage areas are ignored.
  emit({ key: 'unrelated', newValue: 'open', storageArea: storage as Storage });
  emit({ key: mod.bannerDismissedKey(false), newValue: 'open', storageArea: {} as Storage });
  assert.equal(calls, 0);
  assert.equal(mod.dismissedBannerPeriod(false), null);

  // Another window dismisses the banner.
  map.set(mod.bannerDismissedKey(false), 'open');
  emit({ key: mod.bannerDismissedKey(false), newValue: 'open', storageArea: storage as Storage });
  assert.equal(calls, 1);
  assert.equal(mod.dismissedBannerPeriod(false), 'open');

  // Clearing storage resets the flag.
  map.clear();
  emit({ key: null, newValue: null, storageArea: storage as Storage });
  assert.equal(calls, 2);
  assert.equal(mod.dismissedBannerPeriod(false), null);

  off();
  assert.equal(listeners.get('storage')?.size, 0);
});

test('clearing localStorage while unsubscribed does not leave a stale in-memory dismissal', async t => {
  const { map, storage } = memoryStorage();
  installStorage(t, storage);
  const mod = await fresh();

  mod.dismissBanner('open', false);
  assert.equal(mod.dismissedBannerPeriod(false), 'open');

  // Another window clears storage while this page has no active listener.
  map.delete(mod.bannerDismissedKey(false));
  assert.equal(mod.dismissedBannerPeriod(false), null);
});
