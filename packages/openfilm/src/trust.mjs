// @ts-check
/**
 * What OpenFilm vouches for, signed with OpenFilm's own key, which only its owner's keychain holds (the cloud's
 * scripts/trust-sign.mjs signs with it, asking the keychain each time):
 *
 *   · the plugins OpenFilm trusts (`trustedSigned` in its index): one installed runs its program and its element from
 *     the start (src/skills.mjs pluginTrusted);
 *   · a version approved that runs outside a page's sandbox (a program, an element in the editor, scripts an agent
 *     runs), its entry's `approval`: only such a version updates by itself (studio/server/skill-catalog.mjs
 *     autoUpdateSkills); one without waits for the person to update it.
 *
 * The Community's server passes the signatures on and cannot make them: a server, or a reviewer's key, that is not
 * OpenFilm's own can list a version, never have it trusted or updated by itself on anyone's computer.
 *
 * Ed25519 over the words below (UTF-8), the signature base64url. The public keys are here, raw and base64url: a new key
 * is added before an old one goes, so what was signed stays good through a change of key.
 */
import { createPublicKey, verify } from 'node:crypto';

/** OpenFilm's public keys, the newest first. */
const OPENFILM_KEYS = ['IKyJQ0aWExWUSNtECALeBGyRT5Wf_tgjCc-rbXmvpIM'];
let keys = OPENFILM_KEYS;

/** The DER head of an Ed25519 public key (SPKI), before its 32 bytes. */
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const UID = /^[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;

/** The words the plugins OpenFilm trusts are signed as, at `at` (an ISO time). @param {readonly string[]} uids @param {string} at */
export const trustedWords = (uids, at) => `openfilm-trusted-v1\n${at}\n${JSON.stringify([...new Set(uids)].sort())}`;

/** The words a version's approval is signed as. @param {string} uid @param {string} version @param {string} commit */
export const approvedWords = (uid, version, commit) => `openfilm-approved-v1\n${uid}\n${version}\n${commit}`;

/** Whether `signature` is one of OpenFilm's keys' over `words`. @param {string} words @param {unknown} signature */
export function signedByOpenFilm(words, signature) {
  if (typeof signature !== 'string' || !SIGNATURE.test(signature)) return false;
  const signed = Buffer.from(signature, 'base64url');
  return keys.some((key) => {
    try {
      return verify(null, Buffer.from(words, 'utf8'), createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(key, 'base64url')]), format: 'der', type: 'spki' }), signed);
    } catch { return false; }
  });
}

/**
 * The plugins OpenFilm trusts as its index carries them signed (`{ trusted, at, signature }`), or null when it is not
 * OpenFilm's signature, or older than one taken before (`after`: an old list sent again cannot bring back a plugin
 * trusted then). @param {unknown} signed @param {{ after?: string | null }} [options]
 * @returns {{ trusted: string[], at: string, signature: string } | null}
 */
export function trustedSigned(signed, { after = null } = {}) {
  const s = /** @type {{ trusted?: unknown, at?: unknown, signature?: unknown } | null} */ (signed && typeof signed === 'object' ? signed : null);
  if (!s || !Array.isArray(s.trusted) || !s.trusted.every((u) => typeof u === 'string' && UID.test(u)) || typeof s.at !== 'string') return null;
  const at = Date.parse(s.at);
  if (!Number.isFinite(at) || (after && at < Date.parse(after))) return null;
  const trusted = /** @type {string[]} */ (s.trusted);
  if (!signedByOpenFilm(trustedWords(trusted, s.at), s.signature)) return null;
  return { trusted: [...new Set(trusted)].sort(), at: s.at, signature: /** @type {string} */ (s.signature) };
}

/** Whether OpenFilm approved this version, by its entry's `approval` signature. @param {string} uid @param {string} version @param {string} commit @param {unknown} approval */
export function approvedByOpenFilm(uid, version, commit, approval) {
  const signature = /** @type {{ signature?: unknown } | null} */ (approval && typeof approval === 'object' ? approval : null)?.signature;
  return typeof version === 'string' && typeof commit === 'string' && signedByOpenFilm(approvedWords(uid, version, commit), signature);
}

/** The keys checked, for a test that signs with a key of its own (`null`: OpenFilm's again). @param {string[] | null} list */
export function trustKeysForTests(list) {
  keys = list ?? OPENFILM_KEYS;
}
