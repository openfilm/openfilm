import test from 'node:test';
import assert from 'node:assert/strict';
import { registerLibrarySites, SITES } from './library-sites.mjs';
import { siteNameIn } from './browser-policy.mjs';

const MOST = 4;
/** The app's browser as far as the sites need it: its tabs as it keeps them, and what is asked of it. */
function rig({ marks, about = async () => ({ name: 'Site', icon: null }) } = {}) {
  const asked = [];
  let tabs = [], active = null, n = 0;
  const contents = { isDestroyed: () => false, setAudioMuted: (on) => asked.push(['muted', on]) };
  const page = (address) => ({ title: '', icon: null, address: { text: address ?? '', host: address ? new URL(address).host : '' }, loading: Boolean(address), crashed: false, failed: null, back: false, forward: false, keepable: false, keeping: null });
  const browser = {
    state: (of) => { assert.equal(of, SITES); return { projectId: of, active, tabs }; },
    open: (of, address, { front = true } = {}) => {
      asked.push(['open', of, address, front]);
      const fresh = front && address && tabs.find((tab) => tab.id === active && !tab.address.text);
      if (fresh) { Object.assign(fresh, page(address)); return fresh.id; }
      if (tabs.length >= MOST) return null;
      const id = `t${n += 1}`;
      tabs = [...tabs, { id, ...page(address) }];
      if (front || !active) active = id;
      return id;
    },
    go: (_of, id, text) => { asked.push(['go', id, text]); },
    select: (_of, id) => { asked.push(['select', id]); active = id; },
    close: (_of, id) => { asked.push(['close', id]); tabs = tabs.filter((tab) => tab.id !== id); if (active === id) active = tabs.at(-1)?.id ?? null; },
    back: (_of, id) => asked.push(['back', id]), forward: (_of, id) => asked.push(['forward', id]), reload: (_of, id) => asked.push(['reload', id]), stop: (_of, id) => asked.push(['stop', id]),
    keep: (_of, id) => asked.push(['keep', id]), pageOf: () => contents, about,
  };
  const handlers = new Map();
  const told = [];
  const main = { isDestroyed: () => false, send: (channel, value) => told.push([channel, value]), focus: () => asked.push(['focused']) };
  const outside = [];
  let placed = 0;
  const sites = registerLibrarySites({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, fromPage: (event) => event.sender === main, browser: () => browser, tabOf: () => 'home', placeAgain: () => { placed += 1; }, openOutside: (address) => outside.push(address), marks });
  return { sites, asked, told, outside, main, placed: () => placed, change: (id, what) => Object.assign(tabs.find((tab) => tab.id === id), what), call: (name, value, sender = main) => handlers.get(`desktop:sites:${name}`)({ sender }, value) };
}

test('sites open with no project, in tabs; only addresses of the web, only for the app\'s own page', () => {
  const { call, asked, told } = rig();
  assert.deepEqual(call('state'), { active: null, tabs: [] });
  assert.equal(call('open', { address: 'https://site.example/' }), true);
  assert.deepEqual(asked, [['open', SITES, 'https://site.example/', true]]);
  assert.equal(told.at(-1)[0], 'desktop:sites');
  assert.deepEqual([told.at(-1)[1].active, told.at(-1)[1].tabs.map(({ host, blank }) => [host, blank])], ['t1', [['site.example', false]]]);
  /* another beside it, and one behind them */
  call('open', { address: 'https://two.example/' });
  call('open', { address: 'https://three.example/', behind: true });
  assert.deepEqual([call('state').active, call('state').tabs.length], ['t2', 3]);
  assert.equal(call('open', { address: 'https://four.example/' }), true);
  assert.equal(call('open', { address: 'https://five.example/' }), false, 'as many as there may be');
  const before = asked.length;
  for (const address of ['file:///etc/passwd', 'javascript:alert(1)', '', null, 7]) assert.equal(call('open', { address }), false);
  assert.equal(call('open', null), false);
  assert.equal(asked.length, before);
  assert.throws(() => call('open', { address: 'https://site.example/' }, { isDestroyed: () => false, send() {} }), /not a page/);
});

test('a new tab has been nowhere: what is opened next is opened in it, and what is typed goes to the one in front', () => {
  const { call, asked, change } = rig();
  call('do', { what: 'new' });
  assert.deepEqual(call('state').tabs.map(({ id, blank }) => [id, blank]), [['t1', true]]);
  call('open', { address: 'https://site.example/' });
  assert.deepEqual(call('state').tabs.map(({ id, blank }) => [id, blank]), [['t1', false]]);
  call('go', 'warm light');
  assert.deepEqual(asked.at(-1), ['go', null, 'warm light']);
  const before = asked.length;
  call('go', '  '); call('go', { address: 'x' });
  assert.equal(asked.length, before);
  /* one that could not be reached is not a new one, and is told as such */
  change('t1', { failed: { code: 'offline' }, loading: false });
  assert.deepEqual([call('state').tabs[0].failed, call('state').tabs[0].blank], [true, false]);
});

test('what is asked for is asked of the tab named, else of the one in front', () => {
  const { call, asked, outside } = rig();
  call('open', { address: 'https://one.example/' });
  call('open', { address: 'https://two.example/' });
  for (const what of ['back', 'forward', 'reload', 'stop', 'keep']) { call('do', { what }); assert.deepEqual(asked.at(-1), [what, 't2']); }
  call('do', { what: 'reload', id: 't1' });
  assert.deepEqual(asked.at(-1), ['reload', 't1']);
  call('do', { what: 'select', id: 't1' });
  assert.deepEqual([call('state').active, asked.slice(-2)], ['t1', [['select', 't1'], ['muted', false]]]);
  call('do', { what: 'outside' });
  assert.deepEqual(outside, ['https://one.example/']);
  const before = asked.length;
  call('do', { what: 'back', id: 'gone' }); call('do', { what: 'destroy' }); call('do', null);
  assert.equal(asked.length, before);
  call('do', { what: 'close', id: 't1' });
  call('do', { what: 'close' });
  assert.deepEqual(call('state'), { active: null, tabs: [] });
});

test('opening an account page outside the Library leaves the challenge in its own session', () => {
  const { call, outside } = rig();
  call('open', { address: 'https://accounts.google.com/signin?continue=private' });
  call('do', { what: 'outside' });
  assert.deepEqual(outside, ['https://myaccount.google.com/']);
});

test('it goes where the page says; gone on elsewhere it is nowhere, and not heard', () => {
  const { call, sites, asked, placed } = rig();
  call('open', { address: 'https://site.example/' });
  call('place', { x: 10, y: 88, width: 600, height: 500 });
  assert.deepEqual(sites.boundsOf('home'), { x: 10, y: 88, width: 600, height: 500 });
  call('place', null);
  assert.equal(sites.boundsOf('home'), null);
  call('place', { x: 'a', y: 0, width: 1, height: 1 });
  assert.equal(sites.boundsOf('home'), null);
  call('place', { x: 10, y: 88, width: 600, height: 500 });
  call('away');
  assert.equal(sites.boundsOf('home'), null);
  assert.deepEqual(asked.at(-1), ['muted', true]);
  assert.equal(placed(), 5);
});

test('the keyboard goes to the page\'s address field', () => {
  const { call, sites, asked, told } = rig();
  sites.focusAddress();
  assert.deepEqual([asked, told], [[], []]);
  call('state');
  sites.focusAddress();
  assert.deepEqual([asked.at(-1), told.at(-1)[0]], [['focused'], 'desktop:sites:address']);
});

test('the websites\' own marks are looked for once, a few at a time, told as they are found, and kept', async () => {
  const icon = 'data:image/png;base64,AAAA', looked = [];
  let kept = JSON.stringify({ 'https://known.example/': icon, 'https://bad.example/': 'https://elsewhere.example/icon.png' });
  let now = 0, most = 0;
  const { call, told } = rig({
    marks: { read: () => kept, write: (text) => { kept = text; } },
    about: async (address) => { looked.push(address); most = Math.max(most, now += 1); await new Promise((done) => { setTimeout(done, 2); }); now -= 1; if (address.includes('17')) throw new Error('away'); return { name: 'x', icon: address.includes('16') ? null : icon }; },
  });
  const many = Array.from({ length: 20 }, (_, i) => `https://site${i}.example/`);
  assert.deepEqual(call('marks', ['https://known.example/', ...many, 'file:///x', 3]), { 'https://known.example/': icon });
  call('marks', many);
  for (const end = Date.now() + 3000; told.length < 18 && Date.now() < end;) await new Promise((done) => { setTimeout(done, 5); });
  await new Promise((done) => { setTimeout(done, 20); });
  assert.deepEqual([looked.length, new Set(looked).size, told.length, most <= 8], [20, 20, 18, true]);
  assert.ok(told.every(([channel, value]) => channel === 'desktop:sites:marks' && Object.values(value)[0] === icon));
  assert.deepEqual(Object.keys(JSON.parse(kept)).length, 19, 'those kept before that are pictures, and the new ones');
  assert.equal(Object.keys(call('marks', many)).length, 18);
});

test('a site is called what it calls itself', () => {
  assert.equal(siteNameIn('<head><meta property="og:site_name" content="Pictures &amp; Co"><title>Home | X</title></head>'), 'Pictures & Co');
  assert.equal(siteNameIn('<title>花瓣网_陪你做生活的设计师</title>'), '花瓣网');
  assert.equal(siteNameIn('<title>Shots - The place for film stills</title>'), 'Shots');
  assert.equal(siteNameIn('<title>Behance</title>'), 'Behance');
  assert.equal(siteNameIn('<p>nothing</p>'), null);
});
