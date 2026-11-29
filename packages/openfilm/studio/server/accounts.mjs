// @ts-check
/**
 * The accounts signed in to a provider on this computer (OpenFilm's: sign-in.mjs), as Notion's or X's: one in use, the
 * others kept signed in and switched to at once.
 *
 * The one in use is the provider's key and email as before (`keys`, `accounts` in providers.json, keys.mjs), so every
 * OpenFilm that reads the file (`npx openfilm`, an older app, Studio's own services) uses it; the others are `others`,
 * the last used first. Switching swaps them. Each account is told by its email (any case), else by its key.
 *
 * Each is named to the editor page by an id made from its key (`accountId`): never the key, and the same as long as
 * the key is. These change the settings in place (inside keys.mjs changeSettings); the keys they answer are the ones no
 * longer kept here, for the caller to revoke at the provider.
 */
import { createHash } from 'node:crypto';

/** @typedef {import('./keys.mjs').ProviderSettings} ProviderSettings @typedef {import('./keys.mjs').OtherAccount} OtherAccount */
/** @typedef {{ id: string, email: string | null, key: string, current: boolean }} SignedInAccount */

/** An account's name for the editor page: from its key, which it does not give away. */
export const accountId = (/** @type {string} */ key) => createHash('sha256').update(`account\n${key}`).digest('hex').slice(0, 16);

const sameEmail = (/** @type {string | null | undefined} */ a, /** @type {string | null | undefined} */ b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/** The account in use for `provider` as one of the list (null: none kept: signed out, or a key from the environment). */
const inUse = (/** @type {ProviderSettings} */ settings, /** @type {string} */ provider) => {
  const key = settings.keys[provider];
  return key ? { email: settings.accounts[provider] ?? null, key } : null;
};

/** @param {ProviderSettings} settings @param {string} provider @param {OtherAccount | null} account @param {OtherAccount[]} others */
function place(settings, provider, account, others) {
  if (account) {
    settings.keys[provider] = account.key;
    if (account.email) settings.accounts[provider] = account.email; else delete settings.accounts[provider];
  } else {
    delete settings.keys[provider];
    delete settings.accounts[provider];
  }
  settings.others ??= {};
  if (others.length) settings.others[provider] = others; else delete settings.others[provider];
}

/**
 * The accounts signed in to `provider` here: the one in use first, then the others, the last used first.
 * @param {ProviderSettings} settings @param {string} provider @returns {SignedInAccount[]}
 */
export function signedInAccounts(settings, provider) {
  const current = inUse(settings, provider);
  return [
    ...(current ? [{ id: accountId(current.key), ...current, current: true }] : []),
    ...(settings.others?.[provider] ?? []).map((a) => ({ id: accountId(a.key), email: a.email, key: a.key, current: false })),
  ];
}

/**
 * Signed in as `got` (sign-in.mjs's `done`): it is the account in use now. `add`: the one in use before stays signed
 * in, first among the others; else it is replaced. The same account signed in again (by email) keeps its place with
 * the new key. Answers the keys no longer kept, to revoke.
 * @param {ProviderSettings} settings @param {string} provider @param {{ key: string, email: string | null }} got
 * @param {{ add?: boolean }} [options] @returns {string[]}
 */
export function signedIn(settings, provider, got, { add = false } = {}) {
  const current = inUse(settings, provider);
  const dropped = /** @type {string[]} */ ([]);
  const others = (settings.others?.[provider] ?? []).filter((a) => {
    if (a.key !== got.key && !sameEmail(a.email, got.email)) return true;
    if (a.key !== got.key) dropped.push(a.key);
    return false;
  });
  if (current && current.key !== got.key) {
    if (add && !sameEmail(current.email, got.email)) others.unshift(current);
    else dropped.push(current.key);
  }
  place(settings, provider, { key: got.key, email: got.email }, others);
  return dropped;
}

/**
 * Switch to the account `id` (accountId): the one in use goes first among the others. false: no such account here.
 * @param {ProviderSettings} settings @param {string} provider @param {string} id
 */
export function useAccount(settings, provider, id) {
  const current = inUse(settings, provider);
  if (current && accountId(current.key) === id) return true;
  const others = settings.others?.[provider] ?? [];
  const chosen = others.find((a) => accountId(a.key) === id);
  if (!chosen) return false;
  place(settings, provider, chosen, [...(current ? [current] : []), ...others.filter((a) => a !== chosen)]);
  return true;
}

/**
 * Sign out of the account `id` (accountId; null: the one in use): forgotten here. The one in use signed out, the
 * next (the last used) is used in its place; none left, the provider is signed out. Answers its key, to revoke; null
 * when there is no such account.
 * @param {ProviderSettings} settings @param {string} provider @param {string | null} id @returns {string | null}
 */
export function forgetAccount(settings, provider, id) {
  const current = inUse(settings, provider);
  const others = settings.others?.[provider] ?? [];
  if (current && (id === null || accountId(current.key) === id)) {
    place(settings, provider, others[0] ?? null, others.slice(1));
    return current.key;
  }
  const gone = id === null ? undefined : others.find((a) => accountId(a.key) === id);
  if (!gone) return null;
  place(settings, provider, current, others.filter((a) => a !== gone));
  return gone.key;
}
