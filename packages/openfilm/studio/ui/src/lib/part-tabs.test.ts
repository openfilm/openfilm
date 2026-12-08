import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerPartTabs, askChat, connectPartTabs, partTabs, partsSwapped, setPartAim, setPartTabs, setRunningTurns, type PartTab, type PartTabsAsk, type PartTurn, type PartWrite } from './part-tabs.ts';

/* what the record watches and says with, as Studio's page would give them: here written down */
const changes = new Map<string, (writes: readonly PartWrite[]) => void>();
const said: string[] = [];
const shown: string[] = [];
connectPartTabs({
  watch: (owner, changed) => { changes.set(owner, changed); return () => { changes.delete(owner); }; },
  say: (text, action) => { said.push(`${text} | ${action.label}`); },
  show: async (id) => { shown.push(id); },
});
const words = { group: 'Timelines', all: 'All timelines', madeNew: 'This is the new {name}; {from} is unchanged', back: 'Back to {from}' };
const tab = (id: string, label: string, file: string): PartTab => ({ id, label, file });
/** a turn as the chat tells it: in conversation `conversation`, by `agent` */
const turn = (id: string, conversation = 'c1', agent = 'Claude Code'): PartTurn => ({ turn: id, conversation, title: `Conversation ${conversation}`, agent, at: Number(id.replace(/\D/g, '')) || 0 });
/** Studio's journal telling the project's writes, each by its turns */
const wrote = (owner: string, ...writes: Array<[string, ...string[]]>) => changes.get(owner)!(writes.map(([path, ...turns]) => ({ path, turns })));
const settle = () => new Promise((done) => setTimeout(done, 0));

test("a part a turn writes turns while it runs, and is marked unseen after, until it is shown; the one in front never is", () => {
  const page = {};
  const tabs = [tab('p1', 'Timeline 01', 'cut.html'), tab('p1-v', 'Vertical', 'versions/Vertical/cut.html'), tab('p1-s', 'Short', 'versions/Short/cut.html')];
  setPartTabs({ owner: 'p1', shown: 'p1', tabs, words }, page);
  setRunningTurns('p1', [turn('t1')]);
  assert.equal(partTabs.get()?.working, true);
  /* the turn's writes as Studio's journal tells them: a timeline's film, the one in front's, a media file; one the
     person wrote is not told */
  wrote('p1', ['versions/Vertical/cut.html', 't1'], ['cut.html', 't1'], ['assets/a.mp4', 't1']);
  const now = partTabs.get()!;
  assert.deepEqual(now.tabs.map((x) => x.state), ['writing', 'writing', undefined]);
  assert.deepEqual(now.tabs[1]!.writers?.map((x) => x.turn), ['t1']);
  setRunningTurns('p1', []);
  assert.deepEqual(partTabs.get()!.tabs.map((x) => x.state), [undefined, 'unseen', undefined], 'the one in front was seen as it changed');
  assert.equal(partTabs.get()!.tabs[1]!.changed?.turn.turn, 't1', 'which turn changed it');
  assert.equal(partTabs.get()!.tabs[1]!.changed?.latest, true, 'its conversation\'s last turn: it can be undone');
  /* the conversation goes on: that change is no longer its last turn's, and is not undone from the tab */
  setRunningTurns('p1', [turn('t1b')]);
  setRunningTurns('p1', []);
  assert.equal(partTabs.get()!.tabs[1]!.changed?.latest, false);
  /* shown, it was seen */
  setPartTabs({ owner: 'p1', shown: 'p1-v', tabs, words }, page);
  setPartTabs({ owner: 'p1', shown: 'p1', tabs, words }, page);
  assert.deepEqual(partTabs.get()!.tabs.map((x) => x.state), [undefined, undefined, undefined]);
  /* a write told after the chat said the turn ended (Studio keeps the turn after it): marked as that turn's */
  wrote('p1', ['versions/Short/cut.html', 't1']);
  assert.equal(partTabs.get()!.tabs[2]!.changed?.turn.turn, 't1');
  setPartTabs({ owner: 'p1', shown: 'p1-s', tabs, words }, page);
  setPartTabs({ owner: 'p1', shown: 'p1', tabs, words }, page);
  /* a page going away clears only what it said */
  setPartTabs(null, {});
  assert.notEqual(partTabs.get(), null);
  setPartTabs(null, page);
  assert.equal(partTabs.get(), null);
});

test('two conversations at once: each part shows the one writing it, both when both do; each marks what it changed as it ends', () => {
  const page = {};
  const tabs = [tab('p5', 'Timeline 01', 'cut.html'), tab('p5-v', 'Vertical', 'versions/Vertical/cut.html'), tab('p5-s', 'Short', 'versions/Short/cut.html')];
  setPartTabs({ owner: 'p5', shown: 'p5', tabs, words }, page);
  setRunningTurns('p5', [turn('t51', 'c1'), turn('t52', 'c2', 'Codex')]);
  wrote('p5', ['versions/Vertical/cut.html', 't51'], ['versions/Short/cut.html', 't52']);
  wrote('p5', ['versions/Vertical/cut.html', 't52']);
  const writers = () => partTabs.get()!.tabs.map((x) => (x.writers ?? []).map((w) => w.agent));
  assert.deepEqual(writers(), [[], ['Claude Code', 'Codex'], ['Codex']]);
  /* the first ends: the one it wrote is still being written by the other, so it turns on */
  setRunningTurns('p5', [turn('t52', 'c2', 'Codex')]);
  assert.deepEqual(writers(), [[], ['Codex'], ['Codex']]);
  assert.equal(partTabs.get()!.working, true);
  setRunningTurns('p5', []);
  assert.deepEqual(partTabs.get()!.tabs.map((x) => x.changed?.turn.turn), [undefined, 't52', 't52'], 'the last to change each');
  setPartTabs(null, page);
});

test('a conversation with none on record holds what its last turn changed, from the chat\'s history; a record wins', () => {
  const page = {};
  const tabs = [tab('ph', 'Timeline 01', 'cut.html'), tab('ph-v', 'Vertical', 'versions/Vertical/cut.html')];
  setPartTabs({ owner: 'ph', shown: 'ph-v', tabs, words }, page);
  const aims = () => partTabs.get()!.tabs.map((x) => x.aim);
  /* an old conversation, its turns run before the record was kept: the timeline they changed, not the one in front */
  setPartAim({ owner: 'ph', named: [], by: { conversation: 'old', agent: 'Codex' }, last: ['ph'] });
  assert.deepEqual(aims(), ['held', undefined]);
  /* a conversation on record keeps its record, whatever its history says */
  setRunningTurns('ph', [{ ...turn('th1', 'kept'), parts: ['ph-v'] }]);
  setRunningTurns('ph', []);
  setPartAim({ owner: 'ph', named: [], by: { conversation: 'kept', agent: 'Codex' }, last: ['ph'] });
  assert.deepEqual(aims(), [undefined, 'held']);
  /* one with no history holds none: the one in front */
  setPartAim({ owner: 'ph', named: [], by: { conversation: 'new', agent: 'Codex' } });
  assert.deepEqual(aims(), [undefined, 'loose']);
  setPartAim(null);
  setPartTabs(null, page);
});

test("the chat's conversation holds its parts whatever is looked at: in front until it holds one, those a message names while it is written", () => {
  const page = {};
  const tabs = [tab('p6', 'Timeline 01', 'cut.html'), tab('p6-v', 'Vertical', 'versions/Vertical/cut.html'), tab('p6-s', 'Short', 'versions/Short/cut.html')];
  setPartTabs({ owner: 'p6', shown: 'p6', tabs, words }, page);
  const aims = () => partTabs.get()!.tabs.map((x) => x.aim);
  const by = { conversation: 'c6', agent: 'Claude Code' };
  assert.deepEqual(aims(), [undefined, undefined, undefined]);
  /* a new conversation holds none: the one in front, as the person moves */
  setPartAim({ owner: 'p6', named: [], by });
  assert.deepEqual(aims(), ['loose', undefined, undefined]);
  assert.deepEqual(partTabs.get()!.aimBy, by);
  setPartTabs({ owner: 'p6', shown: 'p6-v', tabs, words }, page);
  assert.deepEqual(aims(), [undefined, 'loose', undefined]);
  /* its first message, for the one in front: held from then on, wherever the person looks */
  setRunningTurns('p6', [{ ...turn('t61', 'c6'), parts: ['p6-v'] }]);
  setRunningTurns('p6', []);
  setPartTabs({ owner: 'p6', shown: 'p6-s', tabs, words }, page);
  assert.deepEqual(aims(), [undefined, 'held', undefined], 'looking at another is not asking');
  /* a message being written names another: that one, for this message */
  setPartAim({ owner: 'p6', named: ['p6-s'], by });
  assert.deepEqual(aims(), [undefined, undefined, 'named']);
  setPartAim({ owner: 'p6', named: [], by });
  assert.deepEqual(aims(), [undefined, 'held', undefined]);
  /* another conversation holds its own */
  setPartAim({ owner: 'p6', named: [], by: { conversation: 'c7', agent: 'Codex' } });
  assert.deepEqual(aims(), [undefined, undefined, 'loose']);
  setPartAim({ owner: 'other', named: [], by });
  assert.deepEqual(aims(), [undefined, undefined, undefined], 'another project\'s chat');
  setPartAim(null);
  assert.deepEqual(aims(), [undefined, undefined, undefined]);
  setPartTabs(null, page);
});

test('a conversation holds what its turn writes, as it writes it; one it made taken back leaves it where it was', () => {
  const page = {};
  const one = [tab('p9', 'Timeline 01', 'cut.html'), tab('p9-v', 'Vertical', 'versions/Vertical/cut.html')];
  setPartTabs({ owner: 'p9', shown: 'p9', tabs: one, words }, page);
  const by = { conversation: 'c9', agent: 'Claude Code' };
  setPartAim({ owner: 'p9', named: [], by });
  const aims = () => partTabs.get()!.tabs.map((x) => x.aim);
  setRunningTurns('p9', [turn('t91', 'c9')]);
  assert.deepEqual(aims(), ['held', undefined], 'the one in front as the message was sent');
  /* it makes a third and writes it: held as it is written, the person elsewhere */
  const two = [...one, tab('p9-s', 'Short', 'versions/Short/cut.html')];
  setPartTabs({ owner: 'p9', shown: 'p9-v', tabs: two, words }, page);
  wrote('p9', ['versions/Short/cut.html', 't91']);
  assert.deepEqual(aims(), [undefined, undefined, 'held']);
  setRunningTurns('p9', []);
  assert.deepEqual(aims(), [undefined, undefined, 'held']);
  /* a write told late, after the turn ended: held too */
  wrote('p9', ['cut.html', 't91']);
  assert.deepEqual(aims(), ['held', undefined, 'held']);
  /* taken back: the one it made gone, the other still held */
  setPartTabs({ owner: 'p9', shown: 'p9-v', tabs: one, words }, page);
  assert.deepEqual(aims(), ['held', undefined]);
  /* its next message, for what it holds (the chat says so), the person on Vertical; it writes a media file, no part:
     still the same */
  setRunningTurns('p9', [{ ...turn('t92', 'c9'), parts: ['p9'] }]);
  wrote('p9', ['assets/a.mp4', 't92']);
  setRunningTurns('p9', []);
  assert.deepEqual(aims(), ['held', undefined]);
  setPartTabs(null, page);
});

test('a part a turn made is held once it is listed, though written before (a real turn did so); also listed after the turn', () => {
  const page = {};
  const one = [tab('pa', 'Timeline 01', 'cut.html'), tab('pa-c', 'Copy', 'versions/Copy/cut.html')];
  setPartTabs({ owner: 'pa', shown: 'pa', tabs: one, words }, page);
  setPartAim({ owner: 'pa', named: [], by: { conversation: 'ca', agent: 'Codex' } });
  const aims = () => partTabs.get()!.tabs.map((x) => x.aim);
  setRunningTurns('pa', [{ ...turn('ta1', 'ca'), parts: ['pa'] }]);
  /* its new part written before Studio lists it: held as soon as it is */
  wrote('pa', ['versions/竖版/cut.html', 'ta1']);
  assert.deepEqual(aims(), ['held', undefined], 'not listed yet: still the one before');
  setPartTabs({ owner: 'pa', shown: 'pa', tabs: [...one, tab('pa-v', '竖版', 'versions/竖版/cut.html')], words }, page);
  assert.deepEqual(aims(), [undefined, undefined, 'held']);
  setRunningTurns('pa', []);
  assert.deepEqual(aims(), [undefined, undefined, 'held']);
  /* the next makes one listed only after it ended: held then; the one held before is let go */
  setRunningTurns('pa', [{ ...turn('ta2', 'ca'), parts: ['pa-v'] }]);
  wrote('pa', ['versions/横版/cut.html', 'ta2']);
  setRunningTurns('pa', []);
  assert.deepEqual(aims(), [undefined, undefined, 'held']);
  setPartTabs({ owner: 'pa', shown: 'pa', tabs: [...one, tab('pa-v', '竖版', 'versions/竖版/cut.html'), tab('pa-h', '横版', 'versions/横版/cut.html')], words }, page);
  assert.deepEqual(aims(), [undefined, undefined, undefined, 'held']);
  /* a part listed later that its last turn did not write: nothing moves */
  setPartTabs({ owner: 'pa', shown: 'pa', tabs: [...one, tab('pa-v', '竖版', 'versions/竖版/cut.html'), tab('pa-h', '横版', 'versions/横版/cut.html'), tab('pa-x', 'Other', 'versions/Other/cut.html')], words }, page);
  assert.deepEqual(aims(), [undefined, undefined, undefined, 'held', undefined]);
  /* each new one was shown as its turn ended, the person waiting there (as ever) */
  assert.deepEqual(shown.splice(0), ['pa-v', 'pa-h']);
  said.length = 0;
  setPartTabs(null, page);
});

test('a conversation whose parts are all gone goes back to those before, then to the one in front; two films swapped, it goes with its film', () => {
  const page = {};
  const tabs = [tab('pa', 'Timeline 01', 'cut.html'), tab('pa-v', 'Vertical', 'versions/Vertical/cut.html'), tab('pa-s', 'Short', 'versions/Short/cut.html')];
  setPartTabs({ owner: 'pa', shown: 'pa', tabs, words }, page);
  setPartAim({ owner: 'pa', named: [], by: { conversation: 'ca', agent: 'Codex' } });
  const aims = () => partTabs.get()!.tabs.map((x) => [x.id, x.aim]);
  setRunningTurns('pa', [{ ...turn('ta1', 'ca'), parts: ['pa-v'] }]);
  setRunningTurns('pa', [{ ...turn('ta2', 'ca'), parts: ['pa-s'] }]);
  setRunningTurns('pa', []);
  /* Vertical made the project's own: the films swapped, the conversation's Short untouched */
  partsSwapped('pa', 'pa-v', 'pa');
  assert.deepEqual(aims(), [['pa', undefined], ['pa-v', undefined], ['pa-s', 'held']]);
  /* Short deleted: back to the one before, Vertical's film, now the project's own */
  setPartTabs({ owner: 'pa', shown: 'pa', tabs: tabs.slice(0, 2), words }, page);
  assert.deepEqual(aims(), [['pa', 'held'], ['pa-v', undefined]]);
  /* that gone too: the one in front */
  setPartTabs({ owner: 'pa', shown: 'pa-v', tabs: tabs.slice(1, 2), words }, page);
  assert.deepEqual(aims(), [['pa-v', 'loose']]);
  setPartAim(null);
  setPartTabs(null, page);
});

test('a turn is shown on the parts its message was for until it writes one, then on those it writes', () => {
  const page = {};
  const tabs = [tab('p8', 'Timeline 01', 'cut.html'), tab('p8-v', 'Vertical', 'versions/Vertical/cut.html'), tab('p8-s', 'Short', 'versions/Short/cut.html')];
  setPartTabs({ owner: 'p8', shown: 'p8', tabs, words }, page);
  const writers = () => partTabs.get()!.tabs.map((x) => (x.writers ?? []).map((w) => w.turn));
  setRunningTurns('p8', [turn('t81', 'c1'), { ...turn('t82', 'c2'), parts: ['p8-s'] }]);
  assert.deepEqual(writers(), [['t81'], [], ['t82']], 'the one in front as it began; the one named');
  /* the person moves: the turn is still at the one it began on */
  setPartTabs({ owner: 'p8', shown: 'p8-v', tabs, words }, page);
  assert.deepEqual(writers(), [['t81'], [], ['t82']]);
  /* a media file is not a part; a part written is where it is from then on */
  wrote('p8', ['assets/a.mp4', 't81']);
  assert.deepEqual(writers(), [['t81'], [], ['t82']]);
  wrote('p8', ['versions/Vertical/cut.html', 't81']);
  assert.deepEqual(writers(), [[], ['t81'], ['t82']]);
  setRunningTurns('p8', []);
  assert.deepEqual(partTabs.get()!.tabs.map((x) => x.changed?.turn.turn), [undefined, undefined, undefined], 'only what it wrote is changed; Vertical is in front');
  setPartTabs(null, page);
});

test('a tab asks the chat while it answers, and says whether it does', () => {
  const page = {};
  setPartTabs({ owner: 'p7', shown: 'p7', tabs: [tab('p7', 'Timeline 01', 'cut.html')], words }, page);
  assert.equal(partTabs.get()!.chat, false);
  const asked: PartTabsAsk[] = [];
  const listener = (ask: PartTabsAsk) => { asked.push(ask); };
  const release = answerPartTabs(listener);
  assert.equal(partTabs.get()!.chat, true);
  askChat({ kind: 'undo', turn: 't1', conversation: 'c1' });
  askChat({ kind: 'mention', part: 'p7' });
  assert.deepEqual(asked, [{ kind: 'undo', turn: 't1', conversation: 'c1' }, { kind: 'mention', part: 'p7' }]);
  release();
  assert.equal(partTabs.get()!.chat, false);
  askChat({ kind: 'open', turn: 't1', conversation: 'c1' });
  assert.equal(asked.length, 2);
  setPartTabs(null, page);
});

test('a part a turn made is shown when it ends while the person waited, with the way back; not once they switched', async () => {
  const page = {};
  const one = [tab('p2', 'Timeline 01', 'cut.html')];
  const two = [...one, tab('p2-s', '15 s', 'versions/15 s/cut.html')];
  setPartTabs({ owner: 'p2', shown: 'p2', tabs: one, words }, page);
  setRunningTurns('p2', [turn('t2')]);
  setRunningTurns('p2', []);
  /* the new one listed after the turn ended (the list is read once the files said so) */
  setPartTabs({ owner: 'p2', shown: 'p2', tabs: two, words }, page);
  assert.deepEqual(shown.splice(0), ['p2-s']);
  await settle();
  assert.deepEqual(said.splice(0), ['This is the new 15 s; Timeline 01 is unchanged | Back to Timeline 01']);

  /* the person went to another one while it ran: left where they are */
  const three = [...two, tab('p2-v', 'Vertical', 'versions/Vertical/cut.html')];
  setPartTabs({ owner: 'p2', shown: 'p2', tabs: two, words }, page);
  setRunningTurns('p2', [turn('t3')]);
  setPartTabs({ owner: 'p2', shown: 'p2-s', tabs: two, words }, page);
  setRunningTurns('p2', []);
  setPartTabs({ owner: 'p2', shown: 'p2-s', tabs: three, words }, page);
  await settle();
  assert.deepEqual(shown.splice(0), []);
  assert.deepEqual(said.splice(0), []);

  /* a turn that made none, the next sent at once: a part made by the next is shown when the next ends, not as it is made */
  const four = [...three, tab('p2-w', 'Wide', 'versions/Wide/cut.html')];
  setRunningTurns('p2', [turn('t4')]);
  setRunningTurns('p2', []);
  setRunningTurns('p2', [turn('t5')]);
  setPartTabs({ owner: 'p2', shown: 'p2-s', tabs: four, words }, page);
  await settle();
  assert.deepEqual(shown.splice(0), [], 'not while the turn that made it runs');
  setRunningTurns('p2', []);
  assert.deepEqual(shown.splice(0), ['p2-w']);
  await settle();
  assert.equal(said.splice(0).length, 1);
  setPartTabs(null, page);
});

test('the project opens on the part shown last, the first time its parts are listed here', async () => {
  const kept = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value); },
  };
  try {
    kept.set('openfilm.partTabs.last:p3', 'p3-v');
    const tabs = [tab('p3', 'Timeline 01', 'cut.html'), tab('p3-v', 'Vertical', 'versions/Vertical/cut.html')];
    setPartTabs({ owner: 'p3', shown: 'p3', tabs, words }, {});
    await settle();
    assert.deepEqual(shown.splice(0), ['p3-v']);
    /* listed again (the page in front changed): no more */
    setPartTabs({ owner: 'p3', shown: 'p3', tabs, words }, {});
    await settle();
    assert.deepEqual(shown.splice(0), []);
    assert.equal(kept.get('openfilm.partTabs.last:p3'), 'p3', 'the one shown now is kept');
    /* one no longer there: the project's own stays */
    kept.set('openfilm.partTabs.last:p4', 'p4-gone');
    setPartTabs({ owner: 'p4', shown: 'p4', tabs: [tab('p4', 'Timeline 01', 'cut.html')], words }, {});
    await settle();
    assert.deepEqual(shown.splice(0), []);
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
