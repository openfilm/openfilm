// @ts-check
import { accountId } from './accounts.mjs';
import { lastAccountConnection } from './account.mjs';
import { HttpError } from './http.mjs';
import { providerKey, readSettings } from './keys.mjs';
import openfilm from './providers/openfilm.mjs';

/** A model key in the environment is not a desktop sign-in. */
export async function communityMember() {
  const settings = await readSettings();
  const credential = providerKey(openfilm, settings);
  if (credential?.source !== 'file' || !credential.key || !settings.accounts.openfilm || settings.off.includes('openfilm')) return null;
  const status = lastAccountConnection(credential.key)?.status;
  return status === 401 || status === 403 ? null : credential.key;
}

/** @param {string | string[] | undefined} owner */
export async function festivalKey(owner) {
  const key = await communityMember();
  if (!key || !owner || accountId(key) !== owner) throw new HttpError(403, 'The active account changed.');
  return key;
}
