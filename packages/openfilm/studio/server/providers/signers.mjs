// @ts-check
/**
 * Signatures the door makes with a service's key, for services that sign each request with it instead of sending it
 * (door.mjs `key.sign`). The service's code sends its request unsigned; the door signs it as it leaves, so the secret
 * stays in the door. Each scheme here is one service family's, held to that family's published examples
 * (signers.test.mjs):
 *
 *   aws4   AWS Signature Version 4 (AWS4-HMAC-SHA256): Amazon Web Services and the services that took its scheme
 *   volc4  Volcengine's OpenAPI signature (HMAC-SHA256, X-Date and X-Content-Sha256): Volcengine's visual, speech and
 *          other OpenAPI services (Ark's own API takes a bearer key instead)
 *   tc3    Tencent Cloud API 3.0 (TC3-HMAC-SHA256, X-TC-Timestamp)
 *   basic  HTTP Basic: `Authorization: Basic base64(<user>:<secret>)`
 *
 * The first three are one construction (a canonical request, hashed, signed with a key derived from the secret through
 * the date, region and service) with different names, prefixes and headers. The access key's id is not secret: it is
 * what was pasted before the secret (`<id>:<secret>`, the shape's group `id`), given as `account.id`; a region comes
 * from the declaration or the shape's `region`.
 */
import { createHash, createHmac } from 'node:crypto';

/**
 * A signature a service declares: its scheme, the service's name in it (`service`) and its region (`region`, or the
 * pasted value's `region`).
 * @typedef {{ scheme: 'aws4' | 'volc4' | 'tc3' | 'basic', service?: string, region?: string }} Sign
 */

const sha256 = (/** @type {string | Uint8Array} */ data) => createHash('sha256').update(data).digest('hex');
const hmac = (/** @type {string | Buffer} */ key, /** @type {string} */ data) => createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 encoding: only the unreserved characters left as they are. */
const rfc3986 = (/** @type {string} */ s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The scheme's names: its algorithm, what the secret is prefixed with, the scope's last word, its date header. */
const SCHEMES = /** @type {const} */ ({
  aws4: { algorithm: 'AWS4-HMAC-SHA256', prefix: 'AWS4', terminator: 'aws4_request', date: 'x-amz-date', hash: null },
  volc4: { algorithm: 'HMAC-SHA256', prefix: '', terminator: 'request', date: 'x-date', hash: 'x-content-sha256' },
  tc3: { algorithm: 'TC3-HMAC-SHA256', prefix: 'TC3', terminator: 'tc3_request', date: 'x-tc-timestamp', hash: null },
});

/** A body's bytes as signed (what fetch sends for a string, bytes or none). A stream or a form cannot be signed. */
function bodyBytes(/** @type {unknown} */ body) {
  if (body === undefined || body === null) return new Uint8Array();
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf8');
  throw new Error('A signed request\'s body is text or bytes: a stream or a form cannot be signed.');
}

/** The headers each scheme signs: the host and the body's type, and its own (AWS's x-amz-*, Volcengine's x-*, Tencent's action). */
const SIGNED = /** @type {Record<'aws4' | 'volc4' | 'tc3', (name: string) => boolean>} */ ({
  aws4: (name) => name === 'host' || name === 'content-type' || name === 'content-md5' || name.startsWith('x-amz-'),
  volc4: (name) => name === 'host' || name === 'content-type' || name === 'content-md5' || name.startsWith('x-'),
  tc3: (name) => name === 'host' || name === 'content-type' || name === 'x-tc-action',
});

/**
 * The key a request is signed with, derived from the secret through the date (and the region, but for TC3), the
 * service and the scheme's last word.
 * @param {'aws4' | 'volc4' | 'tc3'} name @param {string} secret @param {string} date @param {string} region @param {string} service
 */
export function signingKey(name, secret, date, region, service) {
  const scheme = SCHEMES[name];
  let key = hmac(`${scheme.prefix}${secret}`, date);
  if (name !== 'tc3') key = hmac(key, region);
  return hmac(hmac(key, service), scheme.terminator);
}

/** `20150830T123600Z` from a time. */
const amzDate = (/** @type {Date} */ d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * The canonical request and what it signs, as the three schemes build it: the method, the path (encoded once more
 * for AWS services other than S3), the query sorted, the headers signed (lower-cased names, trimmed values; TC3 also
 * lower-cases their values), and the body's hash.
 * @param {{ method: string, url: URL, headers: Record<string, string>, signed: string[], payload: string, encodePath: boolean, lowerValues: boolean, withQuery?: boolean }} r
 */
export function canonicalRequest({ method, url, headers, signed, payload, encodePath, lowerValues, withQuery = true }) {
  const path = url.pathname || '/';
  const uri = encodePath ? path.split('/').map((s) => rfc3986(s)).join('/') : path;
  const query = !withQuery ? '' : [...url.searchParams].map(([k, v]) => [rfc3986(k), rfc3986(v)]).sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join('&');
  const lines = signed.map((name) => {
    const value = String(headers[name] ?? '').trim().replace(/\s+/g, ' ');
    return `${name}:${lowerValues ? value.toLowerCase() : value}\n`;
  }).join('');
  return [method.toUpperCase(), uri, query, lines, signed.join(';'), payload].join('\n');
}

/**
 * Sign a request in place: its headers get the date (and the body's hash where the scheme has one) and
 * `authorization`. `url` is where it goes (its key already filled in where it is written); `account` the pasted
 * parts that are not secret; `now` for tests.
 * @param {Sign} sign @param {{ url: string, init: RequestInit & { headers: Record<string, string> }, secret: string, account: Readonly<Record<string, string>>, now?: number }} request
 */
export async function signRequest(sign, { url, init, secret, account, now = Date.now() }) {
  const headers = /** @type {Record<string, string>} */ (init.headers);
  if (sign.scheme === 'basic') {
    const user = account.user ?? account.id;
    headers.authorization = `Basic ${Buffer.from(user === undefined ? secret : `${user}:${secret}`, 'utf8').toString('base64')}`;
    return;
  }
  const kind = /** @type {'aws4' | 'volc4' | 'tc3'} */ (sign.scheme);
  const scheme = SCHEMES[kind];
  if (!scheme) throw new Error(`There is no signature "${String(sign.scheme)}".`);
  const id = account.id;
  if (!id) throw new Error('A signed key is pasted as <access key id>:<secret>.');
  const region = account.region ?? sign.region ?? '';
  const service = sign.service ?? '';
  if (!service || (!region && sign.scheme !== 'tc3')) throw new Error('A signature names its service and region.');
  const at = new URL(url);
  const when = new Date(now);
  const payload = sha256(bodyBytes(init.body));
  const method = (init.method ?? 'GET').toUpperCase();
  /** @type {Record<string, string>} */
  const named = { ...headers, host: at.host };
  let date, stamp;
  if (sign.scheme === 'tc3') {
    stamp = String(Math.floor(now / 1000));
    date = when.toISOString().slice(0, 10);
    named[scheme.date] = stamp;
  } else {
    stamp = amzDate(when);
    date = stamp.slice(0, 8);
    named[scheme.date] = stamp;
    if (scheme.hash) named[scheme.hash] = payload;
    if (account.token) named[sign.scheme === 'aws4' ? 'x-amz-security-token' : 'x-security-token'] = account.token;
  }
  const signed = Object.keys(named).filter((name) => SIGNED[kind](name)).sort();
  /* TC3 signs the query of a GET only: a POST's canonical query is empty */
  const request = canonicalRequest({ method, url: at, headers: named, signed, payload,
    encodePath: sign.scheme === 'aws4' && service !== 's3', lowerValues: sign.scheme === 'tc3', withQuery: sign.scheme !== 'tc3' || method === 'GET' });
  const scope = sign.scheme === 'tc3' ? `${date}/${service}/${scheme.terminator}` : `${date}/${region}/${service}/${scheme.terminator}`;
  const toSign = [scheme.algorithm, stamp, scope, sha256(request)].join('\n');
  const signature = createHmac('sha256', signingKey(kind, secret, date, region, service)).update(toSign, 'utf8').digest('hex');
  for (const name of Object.keys(named)) if (name !== 'host') headers[name] = named[name];
  headers.authorization = `${scheme.algorithm} Credential=${id}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}`;
}
