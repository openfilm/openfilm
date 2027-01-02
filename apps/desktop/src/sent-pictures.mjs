/**
 * A conversation's pictures go up to OpenFilm's own service once. Every step sends the whole conversation, and what the
 * agent looked at is most of it: 1 to 20 MB each time, over a line that may lose the whole request. So each picture goes by
 * itself, once (`PUT <service>/pictures/<its SHA-256>`), and the request names it; one lost on the way costs that picture,
 * and the next try goes on with those still to send. The service keeps a picture for an hour after it was last used and
 * says which it no longer has (409, `pictures_missing`); those go up again. A service that does not take them by themselves
 * (404), or not this one, gets them in the request, as every other service does (model-line.mjs).
 */
import { createHash } from 'node:crypto';

export const PICTURE_NAME = 'openfilm-picture:';
/* as JSON.stringify writes a picture of a Chat Completions message; in any text the quotes are escaped */
const BEFORE = '"image_url":{"url":"';
const MARK = `${BEFORE}data:image/`;
/* a small one is not worth a request of its own */
const NAME_FROM = 8 * 1024;
const AT_ONCE = 4;
/* one known to be there for less than this is not asked after; the service keeps it an hour */
const SURE_MS = 30 * 60_000;
/* this many new ones are sent without asking first whether they are there: a new look nearly always is not */
const SEND_UNASKED = 2;
/* how long a service that does not take them is not tried again */
const REST_MS = 10 * 60_000;

/** A request's body in pieces: its text, and each picture large enough with its id. */
export function piecesOf(/** @type {string} */ body) {
  /** @type {({ text: string } | { id: string, url: string })[]} */
  const pieces = [];
  /** @type {Map<string, Buffer>} */
  const pictures = new Map();
  let done = 0;
  for (let at = body.indexOf(MARK); at >= 0; at = body.indexOf(MARK, at + MARK.length)) {
    const start = at + BEFORE.length;
    const end = body.indexOf('"', start);
    if (end < 0) break;
    const comma = body.indexOf(';base64,', start);
    if (end - start < NAME_FROM || comma < 0 || comma > end) continue;
    const url = body.slice(start, end);
    const bytes = Buffer.from(body.slice(comma + 8, end), 'base64');
    const id = createHash('sha256').update(bytes).digest('hex');
    pictures.set(id, bytes);
    pieces.push({ text: body.slice(done, start) }, { id, url });
    done = end;
  }
  pieces.push({ text: body.slice(done) });
  return { pieces, pictures };
}

/** The pictures sent to the service at `base`, asked with `fetch`. */
export function sentPictures(/** @type {string} */ base, /** @type {typeof globalThis.fetch} */ fetch, now = Date.now) {
  /** @type {Map<string, number>} when each was last known to be there */
  const there = new Map();
  let restsUntil = 0;
  const address = (/** @type {string} */ path) => `${base.replace(/\/$/, '')}/pictures/${path}`;

  /** Sends those not there yet; → the ids to send in the request after all, or null when the service takes none by themselves. */
  async function hold(pictures, authorization, signal) {
    const ask = (path, method, type, body) => fetch(address(path), { method, body, signal, headers: { 'content-type': type, ...(authorization ? { authorization } : {}) } });
    let todo = [...pictures.keys()].filter((id) => !(now() - (there.get(id) ?? -Infinity) < SURE_MS));
    const inside = new Set();
    if (todo.length > SEND_UNASKED) {
      const asked = todo.slice(0, 1000);
      const answer = await ask('missing', 'POST', 'application/json', JSON.stringify({ pictures: asked }));
      const said = await answer.json().catch(() => null);
      if (!answer.ok || !Array.isArray(said?.missing)) return null;
      const missing = new Set(said.missing);
      for (const id of asked) if (!missing.has(id)) there.set(id, now());
      todo = todo.filter((id, i) => i >= asked.length || missing.has(id));
    }
    let refused = false;
    /** @type {unknown} */
    let lost = null;
    const next = async () => {
      for (let id = todo.shift(); id && !refused && !lost; id = todo.shift()) {
        try {
          const answer = await ask(id, 'PUT', 'application/octet-stream', pictures.get(id));
          await answer.arrayBuffer();
          if (answer.ok) there.set(id, now());
          else if (answer.status === 404 || answer.status === 405) refused = true;
          else inside.add(id);
        } catch (error) { lost ??= error; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, next));
    /* the line failed, not the service: said as any lost request is, and the next try sends the rest */
    if (lost) throw lost;
    return refused ? null : inside;
  }

  /**
   * Send a request whose body is `body` with `send`, its pictures named where the service has them.
   * @param {string} body @param {{ authorization?: string | null, signal?: AbortSignal | null }} from
   * @param {(body: string) => Promise<Response>} send
   */
  return async function withPictures(body, { authorization, signal }, send) {
    if (now() < restsUntil || !body.includes(MARK)) return send(body);
    const { pieces, pictures } = piecesOf(body);
    if (!pictures.size) return send(body);
    for (let tries = 0; tries < 2; tries += 1) {
      const inside = await hold(pictures, authorization, signal ?? undefined);
      if (!inside) { restsUntil = now() + REST_MS; return send(body); }
      const answer = await send(pieces.map((p) => ('text' in p ? p.text : inside.has(p.id) ? p.url : PICTURE_NAME + p.id)).join(''));
      if (answer.status !== 409) {
        for (const id of pictures.keys()) if (!inside.has(id)) there.set(id, now());
        return answer;
      }
      const said = await answer.clone().json().catch(() => null);
      if (said?.error?.code !== 'pictures_missing') return answer;
      for (const id of pictures.keys()) there.delete(id);
    }
    return send(body);
  };
}
