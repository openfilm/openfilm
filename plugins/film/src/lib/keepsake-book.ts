/** Queue scoped, anonymous measurements. Only the service can assign an award or tier. */
import { keepsakeFields as fields, type KeepsakeEvidence } from 'openfilm/studio';
export type Kind = keyof typeof fields;
export type Measurement<K extends Kind = Kind> = K extends Kind ? {
  kind: K; data: Record<(typeof fields)[K][number], number>;
} : never;
export type Evidence = KeepsakeEvidence;
export type Offer = (scope: string, facts: Evidence[]) => Promise<boolean>;
export type Shelf = Pick<Storage, 'getItem' | 'setItem'>;

/** A short local equality key. Not an identity or a credential. */
export function mark(value: unknown): string {
  const s = JSON.stringify(value);
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const n = s.charCodeAt(i);
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b ^ n, 0x5bd1e995);
  }
  return (a >>> 0).toString(36).padStart(3, '0') + '.' + (b >>> 0).toString(36).padStart(3, '0');
}

type Delivery = { kinds: string[]; captions?: Measurement<'captions'> };
interface Records {
  queue: Evidence[];
  recent: string[];
  deliveries: Record<string, Delivery>;
  returns: Record<string, { session: string; rev: string }>;
  sources: Record<string, string>;
}
function empty(): Records {
  return { queue: [], recent: [], deliveries: {}, returns: {}, sources: {} };
}
function cap<T>(values: Record<string, T>, max: number) {
  const keys = Object.keys(values);
  for (let i = 0; i < keys.length - max; i++) delete values[keys[i]!];
}
const digest = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9.]{5,40}$/.test(s);
function valid(fact: Evidence) {
  if (!fact || typeof fact !== 'object' || Object.keys(fact).length !== 4 || !digest(fact.work) || !digest(fact.rev) ||
      typeof fact.kind !== 'string' || !Object.hasOwn(fields, fact.kind) || !fact.data || typeof fact.data !== 'object') return false;
  const keys = fields[fact.kind as Kind];
  return Object.keys(fact.data).length === keys.length && keys.every(key => {
    const value = fact.data[key];
    return Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
  });
}

export class Book {
  readonly scope: string;
  readonly session: string;
  private key: string;
  private shelf: Shelf;
  private data: Records = empty();
  private saved: string | null = null;
  private changed: () => void;

  constructor(scope: string, session: string, shelf: Shelf, changed: () => void) {
    this.scope = scope;
    this.session = session;
    // Earlier ledgers contain self-assigned awards. They are never imported as evidence.
    this.key = 'openfilm.keepsakes.v2.' + mark(scope);
    this.shelf = shelf;
    this.changed = changed;
    this.read();
  }

  private read() {
    try {
      const saved = this.shelf.getItem(this.key);
      if (saved === this.saved) return this.data;
      const value = saved && JSON.parse(saved);
      this.saved = saved;
      if (!Array.isArray(value?.queue) || !value.queue.every(valid) || !Array.isArray(value.recent) ||
          !value.recent.every(digest) || !value.returns || !value.deliveries || !value.sources) return this.data = empty();
      this.data = value;
    } catch { /* Storage can be unavailable. Keep the in-memory queue. */ }
    return this.data;
  }

  private save(sync = false) {
    try {
      const value = JSON.stringify(this.data);
      this.shelf.setItem(this.key, value);
      this.saved = value;
    } catch { /* Keep the in-memory queue if storage is full. */ }
    if (sync) this.changed();
  }

  record(work: string, rev: string, event: Measurement) {
    const fact: Evidence = { work, rev, kind: event.kind, data: {} };
    for (const [name, n] of Object.entries(event.data) as [string, number][]) {
      if (!Number.isFinite(n) || n < 0) return;
      fact.data[name] = Math.min(1_000_000, Math.round(n));
    }
    if (!valid(fact)) return;
    const records = this.read();
    const token = mark(fact);
    if (records.recent.includes(token)) return;
    records.recent.push(token);
    if (records.recent.length > 4096) records.recent.shift();
    records.queue.push(fact);
    this.save(true);
  }

  output(work: string, rev: string, kinds: string[], edited: boolean, captions?: Measurement<'captions'>) {
    const data = this.read();
    const key = mark([work, rev]);
    const before = data.deliveries[key];
    const set = new Set([...(before?.kinds ?? []), ...kinds]);
    const has = (name: string) => Number(set.has(name));
    const video = kinds.some((kind) => kind === 'wide' || kind === 'tall' || kind === 'square');
    const previous = data.returns[work];
    if (video && (!previous || previous.rev !== rev)) {
      data.returns[work] = { session: this.session, rev };
      cap(data.returns, 200);
    }
    data.deliveries[key] = { kinds: [...set], captions: captions ?? before?.captions };
    cap(data.deliveries, 200);
    this.save();
    const wide = has('wide'), tall = has('tall'), square = has('square');
    const timed = captions ?? before?.captions;
    if (timed) this.record(work, rev, { kind: 'captions', data: { ...timed.data, video: Number(!!(wide || tall || square)) } });
    if (wide || tall || square) this.record(work, rev, { kind: 'package', data: {
      wide, tall, square, audio: has('audio'), titles: has('titles'), cover: has('cover'), nle: has('nle'), project: has('project'),
      edited: Number(video && edited), later: Number(video && !!previous && previous.session !== this.session),
      revised: Number(video && !!previous && previous.rev !== rev),
    } });
  }

  remember(key: string, value: string) {
    this.read().sources[mark(key)] = mark(value);
    cap(this.data.sources, 600);
    this.save();
  }
  source(key: string) { return this.read().sources[mark(key)]; }
  sources() {
    const values = this.read().sources;
    return (key: string) => values[mark(key)];
  }

  pending() {
    const { queue } = this.read();
    return queue.length ? queue.slice(0, 32) : null;
  }

  async sync(offer: Offer) {
    const batch = this.pending();
    if (!batch) return true;
    if (!await offer(this.scope, batch)) return false;
    // Another window may have acknowledged some entries or enqueued more in the meantime.
    const accepted = new Set(batch.map(mark));
    const data = this.read();
    data.queue = data.queue.filter(row => !accepted.has(mark(row)));
    this.save();
    return true;
  }
}
