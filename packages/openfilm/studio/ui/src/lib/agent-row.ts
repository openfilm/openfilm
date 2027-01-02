import type { HostAgent, HostAgentId } from './host.ts';

/** Keep the welcome grid still during discovery. The remaining agents keep the desktop roster's order. */
const welcomeRank: Partial<Record<HostAgentId, number>> = {
  openfilm: 0, codex: 1, claude: 2, byok: 3, antigravity: 4, deepseek: 5,
};
export function welcomeAgentOrder(a: Pick<HostAgent, 'id'>, b: Pick<HostAgent, 'id'>) {
  return (welcomeRank[a.id] ?? 6) - (welcomeRank[b.id] ?? 6);
}

/** Setup and new chats use the desktop's discovery order, independent of the welcome grid. */
export function firstReadyLocalAgent(roster: readonly Pick<HostAgent, 'id' | 'shown' | 'status' | 'problem'>[] | null) {
  return roster?.find(a => a.id !== 'openfilm' && a.shown && a.status === 'ready' && !a.problem)?.id;
}

/**
 * What Settings › Agents offers for an agent that is not found: Locate (the program is somewhere else), and Install,
 * either its official installer run here (`run`) or its install page (`page`). Claude Code waiting in the Claude app
 * gets no installer: the app downloads it once its Code tab is opened. An existing CLI can still be selected.
 */
export function missingActions(agent: Pick<HostAgent, 'setupRequired' | 'install' | 'installer'>, host: { locate: boolean; install: boolean }) {
  if (agent.setupRequired === 'code-tab') return { locate: host.locate, install: null };
  const install: 'run' | 'page' | null = agent.installer && host.install ? 'run' : agent.install ? 'page' : null;
  return { locate: host.locate, install };
}

/**
 * How a connected agent switches account: `here`, one that signs out with its own command (the app signs it out and
 * opens its sign-in); `terminal`, one that switches in a session of its own (`switchIn`), which the app opens in
 * Terminal; `elsewhere`, in the agent itself or its maker's app, as the row then says. Null for the own key and for one
 * not connected.
 */
export function switchOffer(agent: Pick<HostAgent, 'id' | 'status' | 'signOut' | 'switchIn'>, host: { switchAccount: boolean }): 'here' | 'terminal' | 'elsewhere' | null {
  if (agent.id === 'byok' || agent.status !== 'ready') return null;
  if (!host.switchAccount) return 'elsewhere';
  return agent.signOut ? 'here' : agent.switchIn ? 'terminal' : 'elsewhere';
}

/** Keep a sign-in recognizable in Settings without showing a whole address or an unexpected credential. */
export function maskedAgentEmail(email?: string): string | null {
  const match = /^([^@\s]+)@([^@\s]+)$/.exec(email?.trim() ?? '');
  if (!match) return null;
  const name = Array.from(match[1]);
  return `${name.length > 1 ? name[0] : ''}•••${name.length > 3 ? name.at(-1) : ''}@${match[2]}`;
}

/** A personal Claude organization may contain the full email, even if the account omitted its email field. */
export function accountOrg(account: { org?: string | null; email?: string | null }): string | null {
  return account.org && !account.org.includes('@') ? account.org : null;
}

/**
 * Where an own model's address is, when it is on the person's own machines: 'computer' (localhost, 127.x.x.x, ::1) or
 * 'network' (a private address: 10.x, 172.16–31.x, 192.168.x, fc00::/7, or a .local name); null for anywhere else. A
 * service there needs no key and may be over http://: the desktop app's rule (apps/desktop/src/local-models.mjs
 * ownNetwork), said here as the address is typed.
 */
export function ownNetwork(baseUrl: string): 'computer' | 'network' | null {
  let url: URL;
  try { url = new URL(baseUrl.trim()); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host)) return 'computer';
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ? 'network' : null;
  }
  if (/^f[cd][0-9a-f]{0,2}:/.test(host)) return 'network';
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/.test(host) ? 'network' : null;
}

/**
 * Why one of the person's own models was not saved, in their language: the desktop app names each of its own
 * sentences by a code (agent-roster.mjs probeModel and saveOwnModel), with the address, status or reason it names.
 * The service's own words, and a code with no words here, are shown as the app said them.
 */
export function ownModelError(failure: { error: string; code?: string; url?: string; status?: number; reason?: string }, t: (path: string) => string): string {
  if (!failure.code) return failure.error;
  const path = `settings.agents.ownErrors.${failure.code.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}`;
  const words = t(path);
  if (words === path) return failure.error;
  return words.replace('{url}', failure.url ?? '').replace('{status}', String(failure.status ?? '')).replace('{reason}', failure.reason ?? '');
}
