// @ts-check
/** The desktop main process's view of the same account Services uses. Never served to an editor page. */
import { canKeepAccountView, openAccountView, providerKey, readSettings } from './keys.mjs';
import { accountId } from './accounts.mjs';
import { signInState } from './sign-in.mjs';
import openfilm from './providers/openfilm.mjs';
import { serviceUrl } from './providers/common.mjs';
export { onDesktopAccountChanged, onDesktopAccountRemoved } from './keys.mjs';

/** @typedef {{ status: number, catalog: any, error: string | null }} Connection */
/** One shared validation result for Services and the desktop agent; no inference request is made. */
let cached = /** @type {{ key: string, baseUrl: string, until: number, result: Connection } | null} */ (null);
let checking = /** @type {{ key: string, baseUrl: string, promise: Promise<Connection> } | null} */ (null);
const agentBaseUrl = () => `${serviceUrl('API', 'https://openfilm.dev')}/v1/agent`;

/** A disconnected device must not repopulate the connection cache. */
export function forgetAccountConnection(/** @type {string} */ key) {
  if (cached?.key === key) cached = null;
  if (checking?.key === key) checking = null;
}

/** The last known credential check for this account. Reading it never waits on the network. */
export function lastAccountConnection(/** @type {string | undefined} */ key) {
  return cached && cached.key === key && cached.baseUrl === agentBaseUrl() ? cached.result : null;
}

/** @param {string} key @param {string} baseUrl @param {{ fresh?: boolean, fetch?: typeof fetch }} options */
async function connection(key, baseUrl, { fresh = false, fetch: fetchImpl = fetch }) {
  if (checking?.key === key && checking.baseUrl === baseUrl) return checking.promise;
  if (!fresh && cached?.key === key && cached.baseUrl === baseUrl && Date.now() < cached.until) return cached.result;
  const promise = (async () => {
    let result;
    try {
      const response = await fetchImpl(`${baseUrl}/models`, {
        headers: { authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      const body = await response.json().catch(() => null);
      const message = typeof body?.error?.message === 'string' ? body.error.message
        : typeof body?.message === 'string' ? body.message : `OpenFilm answered ${response.status}.`;
      result = { status: response.status, catalog: response.ok ? body : null, error: response.ok ? null : message.replaceAll(key, '[redacted]') };
    } catch {
      result = { status: 0, catalog: null, error: 'OpenFilm could not be reached. Try connecting again.' };
    }
    return result;
  })().then(result => {
    /* not reached (status 0) asked again sooner than an answer that was an error: a first connection just after the
       app starts can take longer than its 5 s, and the desktop agent reads as offline until it is asked again */
    if (checking?.promise === promise) cached = { key, baseUrl, result, until: Date.now() + (result.status === 200 ? 5 * 60_000 : result.status === 0 ? 10_000 : 30_000) };
    return result;
  }).finally(() => { if (checking?.promise === promise) checking = null; });
  checking = { key, baseUrl, promise };
  return promise;
}

/**
 * `strict` (the desktop agent): a moment the file cannot be read throws rather than reading as signed out, so the
 * agent keeps the account it had.
 * @param {{ fresh?: boolean, overview?: boolean, strict?: boolean, fetch?: typeof fetch, settings?: import('./keys.mjs').ProviderSettings }} options
 */
export async function desktopAccount(options = {}) {
  const settings = options.settings ?? await readSettings(undefined, { strict: options.strict === true });
  const credential = providerKey(openfilm, settings);
  const signing = signInState();
  const baseUrl = agentBaseUrl();
  // The summary endpoint checks the read credential, its owner and the device itself.
  // Never request the generation catalog or send a generation key to the account view.
  if (options.overview === true) {
    const status = lastAccountConnection(credential?.key)?.status;
    const email = settings.accounts.openfilm;
    const allowed = baseUrl === 'https://openfilm.dev/v1/agent' && credential?.source === 'file' &&
      credential.key && email && !settings.off.includes('openfilm') && !signing.provider &&
      status !== 401 && status !== 403;
    return {
      overview: true, baseUrl, connection: null, signingIn: Boolean(signing.provider),
      accountId: allowed ? accountId(credential.key) : null, email: allowed ? email : null,
      canKeepView: canKeepAccountView(),
      ...(allowed ? { accountToken: openAccountView(settings) } : {}),
    };
  }
  /* adding another account in the browser leaves the one in use working meanwhile */
  const waiting = signing.provider === 'openfilm' && !(signing.adding && credential?.key);
  const checked = credential?.key && !waiting ? await connection(credential.key, baseUrl, options) : null;
  return {
    key: credential?.key ?? null,
    email: credential?.source === 'file' ? settings.accounts.openfilm ?? null : null,
    baseUrl,
    connection: checked,
    signingIn: waiting,
    error: signing.errorFor === 'openfilm' ? signing.error : null,
  };
}
