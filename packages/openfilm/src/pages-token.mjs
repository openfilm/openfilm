import { createHmac } from 'node:crypto';

/** The Studio pages server and the desktop film receiver must agree on the
 * current project's URL without asking the renderer for a project or path.
 * @param {string} secret @param {string} id */
export function pagesToken(secret, id) {
  return createHmac('sha256', secret).update(`pages origin\0${id}`).digest().subarray(0, 18).toString('base64url');
}
