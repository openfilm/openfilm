// @ts-check
/** The account service alone decides which badges are earned. */
import { accountId } from './accounts.mjs';
import { lastAccountConnection } from './account.mjs';
import { ask } from './community-share.mjs';
import { HttpError } from './http.mjs';
import { providerKey, readSettings } from './keys.mjs';
import openfilm from './providers/openfilm.mjs';
import { issuedIds, validFacts } from './keepsake-facts.mjs';

/** A model key in the environment is not a desktop sign-in. */
export async function communityMember() {
  const settings = await readSettings();
  const credential = providerKey(openfilm, settings);
  if (credential?.source !== 'file' || !credential.key || !settings.accounts.openfilm || settings.off.includes('openfilm')) return null;
  const status = lastAccountConnection(credential.key)?.status;
  return status === 401 || status === 403 ? null : credential.key;
}

/** @param {string | string[] | undefined} owner */
export async function badgeKey(owner) {
  const key = await communityMember();
  if (!key || !owner || accountId(key) !== owner) throw new HttpError(403, 'The active account changed.');
  return key;
}

/** @param {unknown} body @param {string} key @param {{ fetch?: typeof fetch }} options */
export async function offerKeepsakes(body, key, options = {}) {
  if (!body || typeof body !== 'object' || !('facts' in body) || Object.keys(body).length !== 1 || !validFacts(body.facts)) {
    throw new HttpError(400, 'Invalid editing facts.');
  }
  const result = await ask('POST', '/v1/community/badges/device', {
    key, body: { facts: body.facts }, timeoutMs: 15_000, fetch: options.fetch,
  });
  const added = issuedIds(result);
  if (!added) throw new HttpError(502, 'Incomplete badge response.');
  return { added };
}
