import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preview } from './sandbox.ts';
import { explain } from './i18n/issues.ts';
import type { Box, Payload } from './festival-client';

const midnight = Date.parse('2027-01-01T00:00:00+08:00');
const next = 3 * 3_600_000;
function mailbox(owner: string, read = preview) {
  const run = (body?: Payload) => read('wishes', body, body ? 'POST' : 'GET', owner) as Box;
  return {
    run,
    draw: (expectedWishId: string | null = null, locale = 'en') => run({action:'draw', expectedWishId, locale}),
    release: (expectedWishId: string) => run({action:'release', expectedWishId}),
    reply: (wishId: string) => run({action:'reply', wishId, film:'example:demo/winter'}),
  };
}

test('preview counts only new wishes, never charges for reopening, never refunds a return or reply', t => {
  let clock = midnight - 1;
  t.mock.method(Date,'now',()=>clock);
  const {run,draw,release,reply} = mailbox('one');
  assert.deepEqual(run().drawQuota, {limit:3, remaining:3, resetsAt:midnight});
  const first = draw().current!;
  assert.deepEqual(run().current, first);
  assert.throws(()=>draw(null), {code:'wish_changed'});
  assert.throws(()=>release('someone-else'), {code:'wish_changed'});
  assert.equal(run().drawQuota?.remaining,2);
  const second = draw(first.id,'zh-CN').current!;
  assert.throws(()=>draw(first.id),{code:'wish_changed'});
  assert.equal(reply(second.id).drawQuota?.remaining,1);
  const third = draw().current!;
  assert.equal(new Set([first.id,second.id,third.id]).size,3);
  assert.equal(reply(second.id).current?.id,third.id);
  assert.throws(()=>draw(third.id),{code:'draw_limit'});
  assert.deepEqual(run().current,third);
  assert.equal(release(third.id).drawQuota?.remaining,0);
  assert.throws(()=>draw(),{code:'draw_limit'});
  assert.equal(mailbox('other').run().drawQuota?.remaining,3);
  clock = midnight;
  assert.deepEqual(run().drawQuota, {limit:3, remaining:3, resetsAt:midnight+next});
  const letters = run().letters!;
  assert.deepEqual([letters.map(l => l.id), letters.map(l => l.answered)], [[third.id,second.id,first.id], [false,true,false]]);
  const fresh = draw().current!;
  const other = draw(fresh.id).current!;
  assert.notEqual(fresh.id,other.id);
  assert.ok(![fresh.id,other.id].includes(second.id));
  const empty = draw(other.id);
  assert.deepEqual(empty.current,other);
  assert.equal(empty.drawQuota?.remaining,1);
  clock += next;
  assert.deepEqual(run().current,other);
  assert.equal(run().drawQuota?.remaining,3);
});

test('a letter put back in the preview can still be answered, and the one held is kept', () => {
  const {run,draw,release,reply} = mailbox('letters');
  const old = draw().current!;
  release(old.id);
  const held = draw().current!;
  const box = reply(old.id);
  assert.deepEqual([box.current?.id, box.replies[0].wishId, box.letters?.find(l => l.id === old.id)?.answered], [held.id, old.id, true]);
  assert.equal(run().letters?.length, 2);
});

test('reloading preview restores reservations and counts without storing private wish text',async t => {
  t.mock.method(Date,'now',()=>midnight);
  const saved = new Map<string,string>();
  const localStorage = {getItem:(key:string)=>saved.get(key), setItem:(key:string,value:string)=>saved.set(key,value)};
  Object.defineProperty(globalThis,'window',{value:{localStorage},configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'window'));
  const initial = mailbox('private');
  initial.run({action:'post',text:'private wish'});
  const held = initial.draw().current!;
  const anotherWindow = mailbox('private',(await import('./sandbox.ts?reload')).preview);
  assert.equal(anotherWindow.run().drawQuota?.remaining,2);
  assert.deepEqual(anotherWindow.run().current,held);
  assert.deepEqual(anotherWindow.run().letters?.map(l => l.text),[held.text]);
  assert.ok(![...saved.values()].some(s => s.includes('private wish')));
  const changed = anotherWindow.draw(held.id);
  assert.throws(()=>initial.draw(held.id),{code:'wish_changed'});
  assert.deepEqual(initial.run().current,changed.current);
  assert.equal(initial.run().drawQuota?.remaining,1);
});

test('wish changes and running out of draws have localized recovery messages',()=>{
  assert.match(explain({code:'draw_limit'}, false), /每 3 小时/);
  assert.match(explain({code:'draw_limit'}, true), /every 3 hours/);
  assert.match(explain({code:'wish_changed'}, false), /刷新/);
  assert.match(explain({code:'wish_changed'}, true), /Refresh/);
});
