// Local desktop review only. No cloud writes, invitations, payouts or third-party sign-ins.
import { prompts } from './i18n/examples';
import type { Box, Contest, Entry, Payload, Perks } from './festival-client';

const screenings = new Map<string,Array<{id:string;to:string;note:string;url:string;createdAt:string}>>();
const boxes = new Map<string, Box>();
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
    if (data?.action === 'create') items.unshift({id:crypto.randomUUID(),to:String(data.to),note:String(data.note),url:'',createdAt:new Date().toISOString()});
    if (data?.action === 'revoke') items = items.filter(item => item.id !== data.id);
    screenings.set(owner, items);
    return {items};
  }
  if (path === 'wishes') {
    const box: Box = boxes.get(owner) ?? {open:true, works:[{id:'example:demo/winter',title:'Winter Letters',kind:'example',state:'listed'}], rewards:{creator:100, recipient:50, limit:3}, current:null, mine:null, replies:[]};
    const next = structuredClone(box);
    if (data?.action === 'draw') {
      const index = ((Number(box.current?.id ?? -1) + 1) % prompts.length);
      next.current = {id: String(index), text: prompts[index][data.locale === 'en' ? 1 : 0], official:true};
    }
    if (data?.action === 'post') {
      if (box.mine) throw {code:'already_posted'};
      next.mine = {id:'local', text:String(data.text), state:'pending', films:[], credits:0};
    }
    if (data?.action === 'release') next.current = null;
    if (data?.action === 'reply' && box.current) {
      if (box.replies.some(reply => reply.film === data.film)) throw {code:'duplicate_film'};
      next.works = next.works.filter(film => film.id !== data.film);
      next.replies.unshift({wishId:box.current.id, text:box.current.text, film:String(data.film), state:'pending', credits:0});
      next.current = null;
    }
    boxes.set(owner, next);
    return next;
  }
  if (path === 'results') return {winners:[]};
  if (path.startsWith('contests/')) {
    const [, event, id] = path.split('/');
    const key = owner + ':' + event;
    const state: Contest = structuredClone(entries.get(key) ?? {open:true, entries:[], works:[]});
    if (method === 'DELETE') state.entries = state.entries.filter(item => item.id !== id);
    if (method === 'POST' && data && !id) {
      const entry = {...data, id:crypto.randomUUID(), state:'pending', credits:0, note:null, tier:null, card:null, gift:null, delivered:false} as unknown as Entry;
      state.entries = [entry, ...state.entries.filter(item => event === 'contribute' && item.work !== entry.work)];
    }
    entries.set(key,state);
    return state;
  }
  throw {code:'disabled'};
}
