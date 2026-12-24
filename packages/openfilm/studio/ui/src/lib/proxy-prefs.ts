import React from 'react';
import { api, PROXY_PREFS_EVENT, type StudioPrefs } from '@/api';

export type ProxyPrefs = StudioPrefs['proxies'];

/**
 * Whether the preview plays small copies of heavy footage, and how tall they are: one setting for every project on this
 * computer (Settings has it too). Null until it is read; a change shows at once, and goes back when it could not be kept.
 */
export function useProxyPrefs(): [ProxyPrefs | null, (patch: Partial<ProxyPrefs>) => void] {
  const [now, setNow] = React.useState<ProxyPrefs | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = () => { void api.prefs().then((p) => { if (alive) setNow(p.proxies); }, () => {}); };
    read();
    window.addEventListener(PROXY_PREFS_EVENT, read);
    return () => { alive = false; window.removeEventListener(PROXY_PREFS_EVENT, read); };
  }, []);
  const change = React.useCallback((patch: Partial<ProxyPrefs>) => {
    setNow((p) => (p ? { ...p, ...patch } : p));
    void api.setPrefs({ proxies: patch }).then((p) => setNow(p.proxies), () => { void api.prefs().then((p) => setNow(p.proxies), () => {}); });
  }, []);
  return [now, change];
}
