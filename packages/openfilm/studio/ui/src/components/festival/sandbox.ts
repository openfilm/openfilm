// Local desktop review only. No cloud writes, invitations, payouts or third-party sign-ins.
import { prompts } from './i18n/examples.ts';
import type { Box, Contest, Entry, Payload, Perks } from './festival-client';

const screenings = new Map<string,Array<{id:string;to:string;note:string;url:string;createdAt:string;hosted:boolean;passwordProtected:boolean}>>();
const wishes = new Map<string, Box['mine']>();
const gifts = new Set<string>();
const entries = new Map<string, Contest>();

export function preview(path: string, data: Payload | undefined, method: string, owner: string) {
  if (path === 'perks' || path === 'gift') {
    if (path === 'gift') gifts.add(owner);
    return {giftClaimed: gifts.has(owner), thanksEligible: false, thanksClaimed: false,
      inviteUrl: null, registrations: 0, subscriptions: 0, creations: 0, signupCredits: 0, subscriptionCredits: 0,
      discount: {monthly:88, yearly:75} } satisfies Perks;
  }
  if (path === 'screenings') {
    let items = [...(screenings.get(owner) ?? [])];
    if (data?.action === 'create') items.unshift({id:crypto.randomUUID(),to:String(data.to),note:String(data.note),hosted:true,passwordProtected:!!data.password,url:'',createdAt:new Date().toISOString()});
    if (data?.action === 'edit') items = items.map(item => item.id === data.id ? {
      ...item, to: String(data.to), note: String(data.note),
      passwordProtected: data.password === undefined ? item.passwordProtected : !!data.password,
    } : item);
    if (data?.action === 'revoke') items = items.filter(item => item.id !== data.id);
    screenings.set(owner, items);
    return {items};
  }
  if (path === 'wishes') return wishBox(owner, data);
  if (path === 'results') return {winners:[]};
  if (path.startsWith('contests/')) {
    const [, event, id] = path.split('/');
    const key = owner + ':' + event;
    const state: Contest = structuredClone(entries.get(key) ?? {open:true, entries:[], works:[]});
    if (method === 'DELETE') state.entries = state.entries.filter(item => item.id !== id);
    if (method === 'POST' && data && !id) {
      const kind = event === 'contribute' ? String(data.work).split('/').pop() : undefined;
      const entry = {...data, kind, id:crypto.randomUUID(), state:'pending', credits:0, note:null, tier:null, card:null, gift:null, delivered:false} as unknown as Entry;
      state.entries = [entry, ...state.entries.filter(item => event === 'contribute' && item.work !== entry.work)];
    }
    entries.set(key,state);
    return state;
  }
  throw {code:'disabled'};
}

// The preview keeps only sample indexes and draw counts across reloads. User-written
// wishes stay in memory, separate from the signed-in festival and community stores.
type Sample = { index: number; language: 0 | 1 };
type Drawn = Sample & { at: number };
type History = { resetsAt: number; seen: number[]; letters: Drawn[]; current: Sample | null; sent: Sample | null };
const history = new Map<string, History>();
const drawsEach = 3;
const period = 3 * 3_600_000, beijing = 8 * 3_600_000;
const sampleFilm = {id:'example:demo/winter', title:'Winter Letters', kind:'example', state:'listed'};

function historyFor(key: string, resetsAt: number): History {
  let saved = history.get(key);
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const candidate: History = JSON.parse(raw);
      const valid = (s: Sample | null) => !s || (Number.isInteger(s.index) && prompts[s.index] && (s.language === 0 || s.language === 1));
      const letters = Array.isArray(candidate.letters) ? candidate.letters.filter(letter => letter && valid(letter)) : [];
      if (Array.isArray(candidate.seen) && valid(candidate.current) && valid(candidate.sent)) saved = {...candidate, letters};
    }
  } catch { /* Some offline previews do not provide storage. */ }
  return {
    resetsAt, seen: saved?.resetsAt === resetsAt ? [...saved.seen] : [], letters: [...(saved?.letters ?? [])],
    current: saved?.current ?? null, sent: saved?.sent ?? null,
  };
}

function wishBox(owner: string, data?: Payload): Box {
  const key = 'openfilm.ny27.preview.wishes.v1:' + owner;
  const resetsAt = (Math.floor((Date.now() + beijing) / period) + 1) * period - beijing;
  const box = historyFor(key, resetsAt);
  const held = box.current ? String(box.current.index) : null;
  if ((data?.action === 'release' || data?.action === 'draw') &&
      data.expectedWishId !== undefined && data.expectedWishId !== held) throw {code:'wish_changed'};
  switch (data?.action) {
    case 'draw': {
      if (box.seen.length >= drawsEach) throw {code:'draw_limit'};
      const pool = prompts.map((_, i) => i).filter(i =>
        i !== box.current?.index && i !== box.sent?.index && !box.seen.includes(i));
      const unread = pool.filter(i => !box.letters.some(letter => letter.index === i));
      const from = unread.length ? unread : pool;
      if (from.length) {
        const index = from[Math.floor(Math.random() * from.length)];
        box.current = { index, language: data.locale === 'en' ? 1 : 0 };
        box.seen.push(index);
        box.letters = [{ ...box.current, at:Date.now() }, ...box.letters.filter(letter => letter.index !== index)];
      }
      break;
    }
    case 'post':
      if (wishes.get(owner)?.text === data.text) break;
      if (wishes.has(owner)) throw {code:'already_posted'};
      wishes.set(owner, {id:'local', text:String(data.text), state:'pending', films:[], credits:0});
      break;
    case 'release':
      box.current = null;
      break;
    case 'reply':
      if (data.film !== sampleFilm.id) throw {code:'invalid_film'};
      if (box.sent) {
        if (String(box.sent.index) === data.wishId) break;
        throw {code:'duplicate_film'};
      }
      const letter = box.letters.find(letter => String(letter.index) === data.wishId);
      if (!letter) throw {code:'wish_changed'};
      box.sent = { index: letter.index, language: letter.language };
      if (data.wishId === held) box.current = null;
      break;
  }
  if (data) {
    history.set(key,box);
    try { window.localStorage.setItem(key,JSON.stringify(box)); } catch { /* Use in-memory state. */ }
  }
  const text = (sample:Sample) => prompts[sample.index][sample.language];
  return {
    open:true, works:box.sent ? [] : [{...sampleFilm}], rewards:{creator:100, recipient:50, limit:3},
    drawQuota:{limit:drawsEach, remaining:Math.max(0, drawsEach - box.seen.length), resetsAt},
    current:box.current && {id:String(box.current.index), text:text(box.current), official:true},
    letters:box.letters.map(letter => ({id:String(letter.index), text:text(letter), official:true, drawnAt:letter.at, answered:letter.index === box.sent?.index})),
    mine:wishes.get(owner) ?? null,
    replies:box.sent ? [{wishId:String(box.sent.index),text:text(box.sent),film:sampleFilm.id,state:'pending',credits:0}] : [],
  };
}
