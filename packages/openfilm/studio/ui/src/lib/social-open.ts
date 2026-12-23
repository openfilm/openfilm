import { currentAccount } from './community-profiles.ts';
import type { HostSocialExport } from './host.ts';
import { openPlugins } from './plugins-window.ts';

// Keep the path out of history. Revisiting this step after a reload just shows the picker.
let pending: { token: string; source: HostSocialExport; owner: string | null } | null = null;

export function openSocialExport(source: HostSocialExport): void {
  const token = crypto.randomUUID();
  pending = { token, source, owner: currentAccount() };
  openPlugins({ line: 'studio', sub: 'social:import:' + token });
}

export function finishImport(token: string) {
  if (pending?.token === token) pending = null;
}

export function requestedExport(token: string) {
  return pending?.token === token && pending.owner === currentAccount() ? pending.source : null;
}
