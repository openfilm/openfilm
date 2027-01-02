/** Real desktop actions in a browser with a fixed clock, a fake account, and no network. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { participationLabels } from '../../packages/openfilm/studio/ui/src/components/festival/i18n/participation.ts';
import { bundleFestival } from './festival-shell.mjs';

const main = fileURLToPath(new URL('../../apps/desktop/shell/main.tsx', import.meta.url));
const screening = fileURLToPath(new URL('../../plugins/film/src/lib/festival-screening.ts', import.meta.url));
const shell = `
  import ${JSON.stringify(main)};
  import { createRoot } from 'react-dom/client';
  import { provideParts } from '../../studio/parts';
  import { privateScreening } from ${JSON.stringify(screening)};
  window.provideScreening = () => provideParts('film', { 'festival.screening': privateScreening });
  window.dropScreening = window.provideScreening();
  import { FestivalDetail } from './FestivalDetail';
  import { FestivalPerks, HomeWishBox } from './FestivalPerks';
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  window.owner = 'fixture';
  window.actions = [];
  window.calls = [];
  window.view = id => root.render(id === 'draw'
    ? <div style={{marginTop:80,position:'relative'}}><HomeWishBox insert={text=>window.actions.push(['insert',text])}/></div>
    : id === 'corner'
    ? <FestivalPerks dressed={{tone:'dark'}}/> : <FestivalDetail key={id} id={id}/>);
`;

// Import the desktop's actual chooseFestivalChat. A never-ready bridge prevents it
// from starting Studio or the chat runtime; every preference change is observable.
const stubs = {
  './bridge': 'export const ready = new Promise(()=>{}), ownWindow = false, firstWindow = () => {}, guideSeen = () => {}, host = window.bridge = { festivalStatus:async()=>({enabled:true,freeChat:true,sale:true,startsAt:Date.parse("2026-12-30T00:00:00+08:00"),now:Date.now()}) };',
  '@/lib/host': 'export {host as studioHost} from "./bridge";',
  'openfilm/studio-ui/App.tsx': 'export const App=null;',
  'openfilm/studio-ui/components/chat-home/ConversationTools.tsx': 'export const ConversationTools=null;',
  'openfilm/studio-ui/components/FocusNav.tsx': 'export const FocusNav=null;',
  'openfilm/studio-ui/components/SignInDialog.tsx': 'export const SignInDialog=null;',
  'openfilm/studio-ui/lib/host.ts': 'export const applyStudioHost=null;',
  'openfilm/studio-ui/lib/first-time.ts': 'export const firstTime=null;',
  '../chat/src/mount': 'export const mountChat=null;',
  '../chat/src/components/HomeComposer': 'export const HomeComposer=null;',
  '../chat/src/components/ModelPopover': 'export const CanvasModelPicker=null, canvasWritingModel=null;',
  '../chat/src/lib/writing-menu': 'export const loadWritingMenu=null,watchWritingMenu=null,writingMenu=null;',
  '../chat/src/state/local-agent-store': `
    export const currentAgent=null, useLocalAgents={getState:()=>({
      roster:window.roster,
      setPref:(...args)=>window.actions.push(['pref',...args]),
      pick:id=>window.actions.push(['pick',id]),
    })};
  `,
  './shell.css': '',
  '../chat/src/chat.css': '',
  '@/i18n': 'export const useLanguage=()=>window.lang;',
  '@/lib/keepsakes': `
    const listeners = new Set();
    export const keepsakeScope = () => window.owner, useKeepsakeScope = keepsakeScope;
    export const watchKeepsakeScope = fn => { listeners.add(fn); return () => { listeners.delete(fn); }; };
    window.switchOwner = id => { window.owner = id; for (const fn of listeners) fn(id); };
  `,
  '@/lib/sign-in-gate': 'export const requireAccount=()=>!!window.owner, askedToSignIn=()=>false;',
  '@/lib/chat-hand': 'export const handToChat=args=>window.actions.push(["chat",args]);',
  '@/lib/side-history': 'export const sideHistory={open:args=>window.actions.push(["open",args])};',
  '@/lib/plugins-window': `
    export const openPlugins=args=>window.actions.push(["plugins",args]),
      closePlugins=()=>window.actions.push(["close"]),openExample=()=>{};
  `,
  '../Tooltip': 'export const Tooltip=({children})=>children;',
  './GuestCatalog': 'export default ()=>null;',
  './FestivalBadge': 'export const FestivalBadge=()=>null;',
  './FestivalFilm': 'export const FestivalFilm=()=>null;',
};

const previewPath = '/api/festival/screenings/preview/' + 'p'.repeat(43);
let browser, script;
before(async () => {
  script = await bundleFestival(shell, stubs);
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function desktop(t, id, responses, lang = 'en') {
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(7000);
  if (id === 'film') {
    await page.route('http://localhost/**', route => route.fulfill({ contentType:'text/html', body:'<body></body>' }));
    await page.goto('http://localhost/projects/current/');
  }
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    try {
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.unexpected), []);
    } finally {
      await page.close();
    }
  });
  await page.clock.setFixedTime(new Date('2027-01-04T12:00:00+08:00'));
  await page.evaluate(({ responses, lang }) => {
    window.lang = lang;
    window.unexpected = [];
    window.fetch = async (url, { method = 'GET', headers, body }) => {
      const studio = url.startsWith('/api/plugins/film/festival/');
      const key = method + ' ' + url.replace(/^\/api\/festival\//, '');
      const call = [key, ...(body ? [JSON.parse(body)] : [])];
      window.calls.push(call);
      const queue = responses[key];
      const wrongAccount = (!studio || method === 'POST') && headers?.['x-openfilm-account'] !== window.owner;
      if (wrongAccount || !queue?.length || (studio && body !== undefined)) {
        window.unexpected.push(call);
        throw new Error('Unexpected request ' + key);
      }
      const result = queue.shift();
      return Response.json(result, { status: result.code ? 409 : 200 });
    };
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async url => { window.copied = url; } },
    });
  }, { responses: { 'GET perks': [{ giftClaimed: false }],
    'GET /api/plugins/film/festival/screening-projects': [{projects:[{id:'chosen',name:'My movie'}]}], ...responses }, lang });
  await page.addScriptTag({ content: script });
  await page.evaluate(id => window.view(id), id);
  const button = name => page.getByRole('button', { name, exact: true });
  const writes = () => page.evaluate(() => window.calls.filter(([key]) => key.startsWith('POST ')));
  const actions = () => page.evaluate(() => window.actions);
  return { page, button, writes, actions };
}

function wishBox(remaining, current = null) {
  return {
    open: true, mine: null, current, works: [], replies: [],
    drawQuota: { limit: 3, remaining, resetsAt: Date.parse('2027-01-05T00:00:00+08:00') },
    rewards: { creator: 100, recipient: 50, limit: 3 },
  };
}

test('the home shortcut draws on demand, hides its label, reopens a held wish and waits for explicit insertion', async t => {
  const start = wishBox(3);
  const held = wishBox(2, {id:'w1', text:'The first train home'});
  const {page, button, actions, writes} = await desktop(t, 'draw', {
    'GET wishes':[start, held], 'POST wishes':[held],
  });
  const draw = button('Draw a wish');
  await draw.waitFor();
  assert.match(await draw.innerText(), /Draw a wish/);
  const post = draw.locator(':scope > svg');
  const position = await post.boundingBox();
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await draw.click();
  await page.getByText(held.current.text).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'detached'});
  assert.equal((await draw.innerText()).trim(), '');
  assert.equal(await draw.getAttribute('aria-label'), 'Draw a wish');
  assert.deepEqual(await post.boundingBox(), position, 'the postbox stays put when its label disappears');
  assert.deepEqual(await actions(), []);
  await draw.click();
  await page.getByText(held.current.text).waitFor();
  await button('Start creating').click();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(await actions(), [['insert',held.current.text]]);
  assert.deepEqual(await writes(), [['POST wishes',{action:'draw',locale:'en',expectedWishId:null}]]);
});

test('the compact wish shortcut stays accessible without a label or motion', async t => {
  const { page, button } = await desktop(t, 'draw', {});
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const draw = button('Draw a wish');
  await draw.evaluate(el => {
    el.parentElement.style.container = 'composer / inline-size';
    el.parentElement.style.width = '480px';
  });
  assert.equal((await draw.innerText()).trim(), '');
  const box = await draw.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44);
  await draw.hover();
  await draw.focus();
  assert.equal(await draw.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  assert.deepEqual(await draw.boundingBox(), box);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
});

test('an empty home draw does not auto-draw on reopen and event details opens the wish activity', async t => {
  const empty = wishBox(3);
  const {page, button, actions, writes} = await desktop(t, 'draw', {
    'GET wishes': [empty, empty], 'POST wishes': [empty],
  }, 'zh-CN');
  const draw = button('抽个创作盲盒');
  const dialog = page.getByRole('dialog');
  await draw.click();
  await page.waitForFunction(() => window.calls.some(([key]) => key === 'POST wishes'));
  await dialog.locator('[data-draws-left="3"]').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  await draw.click();
  await dialog.locator('[data-draws-left="3"]').waitFor();
  await button('活动详情').click();
  await dialog.waitFor({state:'detached'});
  assert.deepEqual((await actions()).map(([kind, args]) => [kind, args.line]), [['plugins', 'activity:ny27-ideas']]);
  assert.deepEqual(await writes(), [['POST wishes', {action:'draw', locale:'zh-CN', expectedWishId:null}]]);
});

test('three new wishes exhaust draws while keeping the last wish usable for a film', async t => {
  const first = wishBox(2, {id:'w1', text:'A summer train'});
  const second = wishBox(1, {id:'w2', text:'The first snow', official:true});
  const third = wishBox(0, {id:'w3', text:'The quiet harbor'});
  const {page, button, writes} = await desktop(t, 'draw', {
    'GET wishes': [wishBox(3), third], 'POST wishes': [first, second, third],
  });
  const draw = button('Draw a wish');
  const again = button('Draw again');
  const remaining = page.getByRole('dialog').locator('[data-draws-left]');
  await draw.click();
  await page.getByText(first.current.text, {exact:true}).waitFor();
  assert.equal(await remaining.getAttribute('data-draws-left'), '2');
  await again.click();
  await page.getByText(second.current.text, {exact:true}).waitFor();
  assert.equal(await remaining.getAttribute('data-draws-left'), '1');
  await again.click();
  await page.getByText(third.current.text, {exact:true}).waitFor();
  assert.equal(await remaining.getAttribute('data-draws-left'), '0');
  assert.ok(await again.isDisabled());
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'detached'});
  await draw.click();
  await page.getByText(third.current.text, {exact:true}).waitFor();
  assert.ok(await again.isDisabled());
  for (const name of ['Start creating', 'Send a film', 'Write']) assert.ok(await button(name).isEnabled());
  assert.deepEqual(await writes(), [null, 'w1', 'w2'].map(expectedWishId =>
    ['POST wishes', {action:'draw', locale:'en', expectedWishId}]));
});

test('returning a wish needs confirmation and the next three hours restore draws without another POST', async t => {
  const held = wishBox(0, {id:'held', text:'A letter to an old friend'});
  const later = wishBox(3);
  later.drawQuota.resetsAt += 3 * 3_600_000;
  const {page, button, writes} = await desktop(t, 'draw', {
    'GET wishes': [held, later], 'POST wishes': [wishBox(0)],
  });
  await button('Draw a wish').click();
  // Its words stand in the middle of a whole button, clear of the ring drawn round it under the pointer.
  const sides = await button('Put back').evaluate(el => {
    const range = document.createRange(); range.selectNodeContents(el);
    const box = el.getBoundingClientRect(), words = range.getBoundingClientRect();
    return [words.left - box.left, box.right - words.right];
  });
  assert.ok(sides[0] >= 10 && Math.abs(sides[0] - sides[1]) < 1, 'room at both sides: ' + sides);
  await button('Put back').click();
  await button('Cancel').click();
  assert.deepEqual(await writes(), []);
  await button('Put back').click();
  await button('Return wish').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading',{name:'All 3 wishes drawn for now'}).waitFor();
  await dialog.locator('[data-draws-left="0"]').waitFor();
  await page.clock.setFixedTime(new Date('2027-01-05T00:00:00+08:00'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await dialog.locator('[data-draws-left="3"]').waitFor();
  assert.ok(await dialog.getByRole('button',{name:'Draw a wish'}).isEnabled());
  assert.deepEqual(await writes(), [['POST wishes', {action:'release',expectedWishId:'held'}]]);
});

test('a stale wish in another window refreshes the held letter instead of spending a draw', async t => {
  const {page, button, writes} = await desktop(t, 'draw', {
    'GET wishes': [wishBox(1, {id:'old', text:'First scene'}), wishBox(0, {id:'last', text:'Last scene'})],
    'POST wishes': [{code:'wish_changed'}],
  });
  await button('Draw a wish').click();
  await button('Draw again').click();
  await page.getByText('Last scene', {exact:true}).waitFor();
  assert.ok(await button('Draw again').isDisabled());
  assert.deepEqual(await writes(), [['POST wishes', {action:'draw',locale:'en',expectedWishId:'old'}]]);
});

test('an empty wish replacement preserves the original letter and its insertion action', async t => {
  const held = wishBox(1, {id:'held', text:'A postcard from the dunes'});
  const {page, button, actions, writes} = await desktop(t, 'draw', {
    'GET wishes': [held], 'POST wishes': [held],
  });
  await button('Draw a wish').click();
  await page.getByText(held.current.text).waitFor();
  await button('Draw again').click();
  await page.getByRole('dialog').locator('[data-draws-left="1"]').waitFor();
  await button('Start creating').click();
  assert.deepEqual(await actions(), [['insert', held.current.text]]);
  assert.deepEqual(await writes(), [['POST wishes', {action:'draw', locale:'en', expectedWishId:'held'}]]);
});

test('letters drawn before stay in the mailbox, to be read, created from and answered', async t => {
  const film = 'example:fixture/lighthouse', drawnAt = Date.parse('2027-01-04T09:30:00+08:00');
  const letters = ['one','two','three','four','five','six'].map((id, i) => ({
    id, text:'Letter ' + id, official:false, drawnAt:drawnAt - i * 60_000, answered:id === 'two' }));
  const box = { ...wishBox(1, {id:'one', text:'Letter one'}), letters,
    works: [{ id: film, kind: 'example', title: 'Lighthouse', state: 'listed' }] };
  const sent = { ...box, letters: letters.map(l => l.id === 'six' ? {...l, answered:true} : l), works: [],
    replies: [{ wishId:'six', film, text:'Letter six', state:'pending', credits:0 }] };
  const {page, button, actions, writes} = await desktop(t, 'draw', {
    'GET wishes': [box, box, box, sent], 'POST wishes': [sent],
  });
  await button('Draw a wish').click();
  await button('Mailbox').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading',{name:'Wishes I drew · 6'}).waitFor();
  assert.equal(await dialog.getByText('Letter six').count(), 0, 'the latest five first');
  await button('Show all').click();
  await dialog.getByRole('button',{name:/^Letter two/}).click();
  assert.equal(await dialog.locator('blockquote').innerText(), 'Letter two');
  await dialog.getByText('You sent a film for this wish.').waitFor();
  assert.equal(await button('Send a film').count(), 0);
  await button('Back to mailbox').click();
  await dialog.getByRole('button',{name:/^Letter six/}).click();
  assert.equal(await button('Put back').count(), 0);
  await button('Send a film').click();
  await button('Reply with a public film').click();
  await page.getByRole('listbox', {name:'Reply with a public film'}).getByRole('option', {name:'Lighthouse'}).click();
  await button('Send for review').click();
  await dialog.getByRole('button',{name:/^Letter six.*Film sent/}).waitFor();
  assert.deepEqual(await writes(), [['POST wishes', {action:'reply', wishId:'six', film}]]);
  await dialog.getByRole('button',{name:/^Letter three/}).click();
  await button('Start creating').click();
  assert.deepEqual(await actions(), [['insert', 'Letter three']]);
});

test('mailbox retries the returned film without releasing or replacing the next wish', async t => {
  const wishId = 'original', film = 'example:fixture/revised';
  const previous = { wishId, film: 'example:fixture/first', text: 'The last lighthouse',
    state: 'rejected', note: 'Please revise the cut', canRetry: true, credits: 0 };
  const box = {
    ...wishBox(2, { id: 'another', text: 'Before the snow' }), replies: [previous],
    works: [{ id: film, kind: 'example', title: 'Lighthouse recut', state: 'listed' }],
  };
  const pending = { ...previous, state: 'pending', film, note: '', canRetry: false };
  const { page, button, writes } = await desktop(t, 'ideas', {
    'GET wishes': [{ ...box, works: [] }, { ...box, works: [] }, box],
    'POST wishes': [{ ...box, replies: [pending, { ...previous, canRetry: false }], works: [] }],
  });
  await button('Mailbox').click();
  await page.getByText(previous.note).waitFor();
  await button('Choose a revised film').click();
  const submit = button('Send for review');
  assert.ok(await submit.isDisabled());
  const picker = button('Reply with a public film');
  await picker.click();
  await page.getByRole('listbox', {name:'Reply with a public film'}).getByRole('option', {name:'Lighthouse recut'}).click();
  assert.equal(await picker.getAttribute('data-value'), film);
  await submit.click();
  await page.getByRole('dialog').getByText('In review', { exact: true }).waitFor();
  assert.equal(await button('Choose a revised film').count(), 0);
  await button('Draw').click();
  assert.equal(await page.locator('blockquote').innerText(), box.current.text);
  assert.deepEqual(await writes(), [['POST wishes', { action: 'reply', wishId, film }]]);
});

test('after closing, a film sent in on time answers the held wish, and nothing else opens again', async t => {
  const film = 'example:fixture/late', wishId = 'held';
  const closed = { ...wishBox(2, { id: wishId, text: 'The last lighthouse' }), open: false, late: false };
  const late = { ...closed, late: true, works: [{ id: film, kind: 'example', title: 'Lighthouse', state: 'listed' }] };
  const sent = { ...closed, current: null,
    replies: [{ wishId, film, text: 'The last lighthouse', state: 'pending', note: '', canRetry: false, credits: 0 }] };
  const review = async (boxes, responses = {}) => {
    const at = await desktop(t, 'corner', { 'GET wishes': boxes, ...responses, 'GET perks': Array(6).fill({ giftClaimed: false }) });
    await at.page.clock.setFixedTime(new Date('2027-01-13T12:00:00+08:00'));
    await at.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.view('ideas'); });
    await at.button('Mailbox').waitFor();
    return at;
  };
  const others = await review([closed, closed, closed]);
  await others.button('Mailbox').click();
  await others.page.getByRole('dialog').waitFor();
  assert.equal(await others.button('Send a film').count(), 0);

  const { page, button, writes } = await review([late, sent], { 'POST wishes': [sent] });
  await button('Send a film').click();
  await page.getByText(/You sent your film in on time/).waitFor();
  for (const name of ['Return wish', 'Draw again', 'Send my wish']) assert.equal(await button(name).count(), 0, name);
  await button('Reply with a public film').click();
  await page.getByRole('listbox', {name:'Reply with a public film'}).getByRole('option', {name:'Lighthouse'}).click();
  await button('Send for review').click();
  await page.getByRole('dialog').getByText('In review', { exact: true }).waitFor();
  assert.deepEqual(await writes(), [['POST wishes', { action: 'reply', wishId, film }]]);
});

const screeningMovie = 'private:mp4:5:' + 'a'.repeat(64);
const screeningLink = 'https://watch.invalid/api/screening#fixture';
const exportCall = ['POST /api/plugins/film/festival/screening-share/chosen'];

async function chooseProject(page, title = 'My movie', label = 'Choose a project') {
  await page.getByRole('button', {name:label, exact:true}).click();
  await page.getByRole('listbox', {name:label}).getByRole('option', {name:title, exact:true}).click();
}

test('a computer that needs a fresh sign-in cannot start rendering or sending a local film', async t => {
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{code:'forbidden'}],
  });
  await button(/^Send a private screening/).click();
  await page.getByText(/Sign in again to continue/).waitFor();
  assert.ok(await button('Choose a project').isDisabled());
  assert.ok(await button('Create & copy link').isDisabled());
  assert.deepEqual(await writes(), []);
});

test('the desktop waits for the screening provider and discards its movie if the provider goes away', async t => {
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{items:[]}],
    'POST /api/plugins/film/festival/screening-share/chosen': [{ref:screeningMovie}],
  });
  await page.evaluate(() => window.dropScreening());
  await button(/^Send a private screening/).click();
  await page.getByRole('dialog').waitFor();
  assert.equal(await button('Choose a project').count(), 0);
  assert.equal(await page.evaluate(() => window.calls.some(([key]) => key.includes('screening-projects'))), false);
  await page.evaluate(() => { window.dropScreening = window.provideScreening(); });
  await chooseProject(page);
  await page.getByText('Ready to share', {exact:true}).waitFor();
  assert.ok(await button('Create & copy link').isEnabled());
  await page.evaluate(() => window.dropScreening());
  await button('Choose a project').waitFor({state:'detached'});
  assert.ok(await button('Create & copy link').isDisabled());
  assert.deepEqual(await writes(), [exportCall]);
});

test('the sender previews on demand, shares a password only with creation, and can revoke the copied link', async t => {
  const to = '那座海边小城', note = '给冬天的你 <em>新年</em>', password = 'winter26';
  const ticket = { id: 'one', to, note, passwordProtected: true, createdAt: '2027-01-04T00:00:00Z', url: screeningLink };
  const video = screeningMovie.replace('mp4','webm');
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{ items: [] }], 'POST /api/plugins/film/festival/screening-share/chosen': [{ref:video}],
    // Closing a focused iframe rechecks the home gift when the desktop regains focus.
    'GET perks': [{ giftClaimed: false }, { giftClaimed: false }],
    'POST screenings/preview': [{type:'video/webm',size:5,url:previewPath}],
    'POST screenings': [{ items: [ticket] }, { items: [] }],
  }, 'zh-CN');
  await page.getByRole('button', { name: participationLabels(false).sendScreening }).click();
  const recipient = page.getByLabel('送给', { exact: true });
  assert.equal(await recipient.inputValue(), '');
  await recipient.fill(' ' + to);
  await page.getByLabel('寄语').fill(note + ' ');
  assert.equal(await page.locator('dialog input[type=file],dialog input[type=url],dialog iframe').count(), 0);
  assert.ok(await button('生成并复制链接').isDisabled());
  assert.ok(await button('预览放映页').isDisabled());
  assert.deepEqual(await writes(), []);
  await chooseProject(page, 'My movie', '选择项目');
  await page.getByText('成片已就绪', {exact:true}).waitFor();
  assert.equal(await page.locator('dialog iframe').count(), 0);
  await page.getByRole('switch', { name:'观看密码' }).click();
  const field = page.getByLabel('观看密码', { exact:true });
  await field.fill('short');
  assert.ok(await button('生成并复制链接').isDisabled());
  await field.fill(password);
  await button('预览放映页').click();
  const preview = page.getByRole('dialog', { name:'收件页预览' });
  const frame = page.frameLocator('dialog iframe');
  await frame.getByText('送给 ' + to, { exact:true }).waitFor();
  await frame.getByText(note, { exact:true }).waitFor();
  await button('手机预览').click();
  assert.equal(await button('手机预览').getAttribute('aria-pressed'), 'true');
  await frame.getByText('送给 ' + to, { exact:true }).waitFor();
  await button('桌面预览').click();
  assert.equal(await button('桌面预览').getAttribute('aria-pressed'), 'true');
  assert.equal(await frame.locator('em, input:not([type=range]), script').count(), 0);
  assert.deepEqual(await frame.locator('input[type=range]').evaluateAll(nodes => nodes.map(n => n.id)), ['seek', 'volume']);
  assert.ok(await frame.locator('#playerBar').isHidden());
  assert.ok(!(await frame.locator('body').innerText()).includes(password));
  assert.deepEqual(await writes(), [exportCall]);
  await frame.getByRole('button', { name:'播放影片' }).click();
  await page.waitForFunction(() => window.calls.some(([key]) => key === 'POST screenings/preview'));
  await button('关闭预览').click();
  await preview.waitFor({state:'detached'});
  assert.deepEqual(await writes(), [exportCall, ['POST screenings/preview',{video}]]);
  await button('生成并复制链接').click();
  await page.getByText('放映链接已生成', { exact:true }).waitFor();
  await button('已复制').waitFor();
  assert.equal(await page.evaluate(() => window.copied), ticket.url);
  const opened = page.getByRole('dialog').getByRole('link', {name:'打开放映页'});
  assert.equal(await opened.getAttribute('href'), ticket.url);
  assert.equal(await opened.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(await page.getByRole('menuitem', {name:'撤销'}).count(), 0);
  assert.equal(await page.locator('dialog input[readonly]').inputValue(), ticket.url);
  assert.ok(!(await page.locator('dialog').innerText()).includes(password));
  await page.getByRole('img', {name:'放映二维码'}).waitFor();
  assert.equal(await button('二维码').getAttribute('aria-expanded'), 'true');
  await button('复制邀请文案').click();
  await page.getByText('邀请文案已复制', {exact:true}).waitFor();
  assert.equal(await page.evaluate(() => window.copied), ['我用 OpenFilm 做了一部影片，想请你看看。',
    '观看密码我会单独发给你。', ticket.url].join('\n'));
  assert.equal(await button('报名新年最佳创作官').count(), 0);
  await button('更多操作').click();
  await page.getByRole('menuitem', {name:'撤销'}).click();
  await button('取消').click();
  assert.deepEqual((await writes()).slice(2), [['POST screenings', { action: 'create', to, note, video, password, locale: 'zh-CN' }]]);
  await button('更多操作').click();
  await page.getByRole('menuitem', {name:'撤销'}).click();
  await button('确认撤销').click();
  await page.getByText('还没有可用的放映链接。').waitFor();
  assert.equal(await button('复制链接').count(), 0);
  assert.deepEqual((await writes()).slice(3), [['POST screenings', { action: 'revoke', id: ticket.id }]]);
});

test('a screening preview rejects external URLs and mismatched movie details before playback', async t => {
  const { page, button } = await desktop(t, 'film', {
    'GET screenings': [{items:[]}],
    'POST /api/plugins/film/festival/screening-share/chosen': [{ref:screeningMovie}],
    'POST screenings/preview': [{type:'video/mp4',size:5,url:'https://outside.invalid' + previewPath},
      {type:'video/mp4',size:6,url:previewPath}],
  });
  const requested = [];
  page.on('request', request => { if (request.resourceType() === 'media') requested.push(request.url()); });
  await button(/^Send a private screening/).click();
  await chooseProject(page);
  await button('Preview screening page').click();
  const frame = page.frameLocator('dialog iframe');
  for (const name of ['Play film','Retry']) {
    await frame.getByRole('button', {name}).click();
    await frame.getByText('Connection failed. Please try again.').waitFor();
    assert.equal(await frame.locator('video').getAttribute('src'), null);
  }
  assert.deepEqual(requested, []);
});

test('the sandbox plays a real preview with the recipient controls and stops on return to the cover', {
  skip: spawnSync('ffmpeg', ['-version'], {stdio:'ignore'}).status !== 0,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'of-screening-preview-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const file = join(dir, 'clip.webm');
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=5:d=15','-c:v','libvpx',file]);
  const bytes = await readFile(file);
  const video = 'private:webm:' + bytes.length + ':' + 'a'.repeat(64);
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{items:[]}], 'POST /api/plugins/film/festival/screening-share/chosen': [{ref:video}],
    'GET perks': [{giftClaimed:false}, {giftClaimed:false}],
    'POST screenings/preview': [{type:'video/webm',size:bytes.length,url:previewPath}],
  }, 'zh-CN');
  const ranges = [];
  await page.route('http://localhost' + previewPath, route => {
    const range = route.request().headers().range;
    ranges.push(range);
    const from = Number(/^bytes=(\d+)-/.exec(range)?.[1] ?? 0);
    return route.fulfill({ status:206, contentType:'video/webm', body:bytes.subarray(from),
      headers:{ 'accept-ranges':'bytes', 'content-range':'bytes ' + from + '-' + (bytes.length-1) + '/' + bytes.length } });
  });
  await page.getByRole('button', {name:participationLabels(false).sendScreening}).click();
  await chooseProject(page, 'My movie', '选择项目');
  await button('预览放映页').click();
  const frame = page.frameLocator('dialog iframe');
  const film = frame.locator('video');
  // Older embedded browsers discard selectors with :has(). Their footer must not cover the controls.
  await frame.locator('style').evaluate(style => {
    const sheet = style.sheet;
    for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
      if (sheet.cssRules[i].selectorText?.includes(':has(')) sheet.deleteRule(i);
    }
  });
  await frame.getByRole('button', {name:'播放影片'}).click();
  await frame.getByRole('button', {name:'暂停'}).click();
  assert.ok(await frame.locator('footer').isHidden());
  assert.ok(await film.evaluate(v => v.paused && !v.controls && v.duration === 15));
  assert.equal(ranges[0], 'bytes=0-');
  await frame.getByRole('button', {name:'快进 5 秒'}).click();
  assert.ok(await film.evaluate(v => v.currentTime >= 5));
  await frame.getByRole('button', {name:/播放速度/}).click();
  await frame.getByRole('menuitemradio', {name:'1.5×'}).click();
  assert.equal(await film.evaluate(v => v.playbackRate), 1.5);
  await button('手机预览').click();
  await frame.getByRole('button', {name:'播放',exact:true}).click();
  await frame.getByRole('button', {name:'暂停'}).waitFor();
  await page.keyboard.press('Escape');
  await frame.getByRole('button', {name:'播放影片'}).waitFor();
  assert.ok(await frame.locator('footer').isVisible());
  assert.ok(await film.evaluate(v => v.paused && !v.hasAttribute('src')));
  assert.ok(await frame.locator('#playerBar').isHidden());
  assert.deepEqual(await writes(), [exportCall, ['POST screenings/preview',{video}]]);
});

test('a saved screening shares only its original URL as a local, copyable and downloadable QR code', async t => {
  const url = 'https://watch.invalid/api/screening#' + 'm'.repeat(43);
  const item = {id:'one', to:'Recipient', note:'Private message', hosted:true, passwordProtected:true,
    createdAt:'2027-01-04T00:00:00Z', url};
  const {page, button, writes} = await desktop(t, 'film', {
    'GET screenings': [{items:[item]}, {items:[item]}],
  });
  const requests = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await button(/^Send a private screening/).click();
  await button(/^My links · 1/).click();
  const qr = page.getByRole('img', {name:'Screening QR code'});
  assert.equal(await qr.count(), 0);
  await button('QR code').click();
  await qr.waitFor();
  assert.match(await qr.getAttribute('src'), /^blob:/);

  // Sample the PNG modules. A missing URL fragment or appended personal data would change the pattern.
  const studio = createRequire(new URL('../../packages/openfilm/package.json', import.meta.url));
  const expected = studio('uqr').encode(url, {border:4, ecc:'M'}).data;
  const matrix = await qr.evaluate(async (image, size) => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0, size, size);
    const pixels = ctx.getImageData(0, 0, size, size).data;
    return Array.from({length:size}, (_, y) => Array.from({length:size}, (_, x) => pixels[4 * (y * size + x)] < 128));
  }, expected.length);
  assert.deepEqual(matrix, expected);

  await button('Copy QR code').click();
  await page.getByText('Couldn’t copy the QR code. Save it and send the image instead.').waitFor();
  await page.evaluate(() => {
    navigator.clipboard.write = async ([item]) => {
      const png = await item.getType('image/png');
      window.qrBytes = Array.from(new Uint8Array(await png.arrayBuffer()));
    };
  });
  await button('Copy invitation').click();
  await page.getByText('Invitation copied').waitFor();
  await button('Copy QR code').click();
  await button('QR code copied').waitFor();
  assert.equal(await page.getByText('Invitation copied').count(), 0);
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('link', {name:'Save QR code'}).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'OpenFilm-screening.png');
  const saved = await readFile(await download.path());
  assert.equal(saved.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual(saved, Buffer.from(await page.evaluate(() => window.qrBytes)));
  await button('QR code').click();
  assert.equal(await qr.count(), 0);
  await button('Copy link').click();
  assert.equal(await page.evaluate(() => window.copied), url);
  assert.deepEqual(requests, []);
  assert.deepEqual(await writes(), []);
});

test('editing keeps the original movie, invitation and password unless the sender explicitly changes access', async t => {
  const item = {id:'one', to:'Recipient', note:'Dedication', hosted:true, passwordProtected:true,
    createdAt:'2027-01-04T00:00:00Z', url:screeningLink};
  const other = {...item, id:'other', to:'Old', hosted:false, passwordProtected:false, url:screeningLink + '-old'};
  const updated = {...item, to:'Sam', note:'A new take'};
  const {page, button, writes} = await desktop(t, 'film', {
    'GET screenings': [{items:[item, other]}, {items:[item, other]}],
    'POST screenings': [{code:'network'}, {items:[other, updated]}, {items:[other, updated]},
      {items:[other, {...updated, passwordProtected:false}]}, {items:[other, updated]}],
  });
  await button(/^Send a private screening/).click();
  await button(/^My links · 2/).click();
  const card = page.locator('dialog article').filter({has:page.getByRole('heading', {name:/For (Recipient|Sam)/})});
  const edit = card.getByRole('button', {name:'Edit'});
  const more = card.getByRole('button', {name:'More actions'});
  const invite = page.getByRole('menuitem', {name:'Copy invitation'});
  const password = page.getByRole('switch', {name:'Viewing password'});
  const input = page.getByLabel('Viewing password', {exact:true});
  const submit = button('Save changes');
  const save = async () => {
    await submit.click();
    await page.getByText('Saved. Your link is unchanged.').waitFor();
    assert.equal(await card.getByRole('link').getAttribute('href'), screeningLink);
  };
  await more.click();
  await invite.waitFor();
  await page.keyboard.press('Escape');
  await invite.waitFor({state:'hidden'});
  await edit.click();
  assert.equal(await submit.isDisabled(), true);
  await page.keyboard.press('Escape');
  await edit.click();
  assert.equal(await password.getAttribute('aria-checked'), 'true');
  assert.equal(await input.count(), 0);
  await page.getByLabel('For', {exact:true}).fill('Sam');
  await page.getByLabel('Your dedication').fill('A new take');
  await submit.click();
  await page.locator('dialog [role=alert]').waitFor();
  assert.equal(await page.getByLabel('For', {exact:true}).inputValue(), 'Sam');
  await save();
  await card.getByText('A new take').waitFor();
  await edit.click();
  await button('Change password').click();
  await input.fill('abc');
  assert.equal(await submit.isDisabled(), true);
  await input.fill('winter27');
  await save();
  await more.click();
  await invite.click();
  await card.getByText('Invitation copied').waitFor();
  const message = await page.evaluate(() => window.copied);
  assert.ok(message.includes('OpenFilm') && message.includes('password separately') && message.endsWith(screeningLink));
  assert.doesNotMatch(message, /Sam|A new take|winter27/);
  await card.getByRole('button', {name:'Copy link'}).click();
  await card.getByRole('button', {name:'Copied', exact:true}).waitFor();
  assert.equal(await page.evaluate(() => window.copied), screeningLink);
  await edit.click();
  await password.click();
  await button('Remove password & save').waitFor();
  await button('Cancel').click();
  await edit.click();
  assert.equal(await password.getAttribute('aria-checked'), 'true');
  await password.click();
  await button('Remove password & save').click();
  await page.getByText('Saved. Your link is unchanged.').waitFor();
  assert.equal(await card.getByText('Password required').count(), 0);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied'); }; });
  await more.click();
  await invite.click();
  const fallback = await card.getByLabel('Select the invitation below to copy it manually.').inputValue();
  assert.ok(fallback.endsWith(screeningLink));
  assert.doesNotMatch(fallback, /password|Sam|A new take|winter27/);
  await edit.click();
  await password.click();
  await input.fill('spring27');
  await save();
  await page.locator('dialog article').filter({hasText:'For Old'}).getByRole('button', {name:'Edit'}).click();
  assert.equal(await password.count(), 0);
  await button('Cancel').click();
  const body = {action:'edit', id:'one', to:updated.to, note:updated.note};
  assert.deepEqual(await writes(), [body, body, {...body, password:'winter27'}, {...body, password:null},
    {...body, password:'spring27'}].map(data => ['POST screenings', data]));
});

test('a missing screening clears the editor on refresh without creating a replacement', async t => {
  const item = {id:'gone', to:'Sam', note:'', hosted:true, createdAt:'2027-01-04T00:00:00Z', url:screeningLink};
  const {page, button, writes} = await desktop(t, 'film', {
    'GET screenings': [{items:[item]}, {items:[item]}, {items:[]}],
    'POST screenings': [{code:'screening_missing'}],
  });
  await button(/^Send a private screening/).click();
  await button(/^My links · 1/).click();
  await button('Edit').click();
  await page.getByLabel('Your dedication').fill('Hi');
  await button('Save changes').click();
  const error = page.locator('dialog [role=alert]');
  await error.getByRole('button', {name:'Refresh'}).click();
  await page.getByText('No active screenings.').waitFor();
  assert.deepEqual(await writes(), [['POST screenings', {action:'edit', id:item.id, to:item.to, note:'Hi'}]]);
});

test('creating a screening needs no dedication or password and never submits a contest entry', async t => {
  const video = screeningMovie;
  const {page, button, writes} = await desktop(t, 'film', {
    'GET screenings': [{ items: [] }], 'POST /api/plugins/film/festival/screening-share/chosen': [{ref:video}],
    'POST screenings': [{ items:[{ id:'id', url:screeningLink, to:'', note:'' }] }],
    'GET contests/film': [{open:true,entries:[{id:'prior'}]}],
  });
  await button(/^Send a private screening/).click();
  await chooseProject(page);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied'); }; });
  await button('Create & copy link').click();
  await page.getByText('Select the link below to copy it manually.').waitFor();
  assert.equal(await page.getByLabel('Copy this URL manually').inputValue(), screeningLink);
  await button('Copy link').waitFor();
  assert.equal(await page.evaluate(() => window.calls.some(([key]) => key.includes('contest'))), false);
  await button('Enter the New Year Filmmaker Award').click();
  await page.getByText(/You already have an entry/).waitFor();
  assert.equal(await button('Confirm contest entry').count(), 0);
  assert.deepEqual(await writes(), [exportCall,['POST screenings',{action:'create',video,to:'',note:'',locale:'en'}]]);
});

test('only explicit consent transfers the movie for judging, without the recipient, note, link or password', async t => {
  const video = 'private:mp4:4294967296:' + 'a'.repeat(64);
  const work = 'private:mp4:4294967296:' + 'b'.repeat(64);
  const to = 'A friend', note = 'Personal message', password = 'my-secret';
  const {page, button, writes} = await desktop(t, 'film', {
    'GET screenings': [{ items: [] }], 'POST /api/plugins/film/festival/screening-share/chosen': [{ref:video}],
    'POST screenings': [{ items:[{ id:'id', url:screeningLink, to, note, passwordProtected:true }] }],
    'GET contests/film': [{open:true,entries:[],works:[]}],
    'POST screenings/contest': [{work}],
    'POST contests/film': [{open:true,entries:[{id:'one'}],works:[]}],
  },'zh-CN');
  await page.getByRole('button', { name: participationLabels(false).sendScreening }).click();
  await chooseProject(page, 'My movie', '选择项目');
  await page.getByLabel('送给', { exact: true }).fill(to);
  await page.getByLabel('寄语').fill(note);
  await page.getByRole('switch', { name:'观看密码' }).click();
  await page.getByLabel('观看密码', {exact:true}).fill(password);
  await button('生成并复制链接').click();
  await button('报名新年最佳创作官').click();
  const form = page.locator('dialog form');
  await form.getByLabel('作品名称').fill('My movie');
  await form.getByLabel('公示署名').fill('Director');
  assert.equal(await form.getByLabel('创作说明').inputValue(), '');
  await form.getByLabel('创作说明').fill('A movie');
  await button('确认参赛').click();
  assert.equal((await writes()).length, 2);
  await form.getByRole('checkbox').check();
  await button('确认参赛').click();
  await page.getByText('已收到投稿，可在截止前修改。').waitFor();
  assert.deepEqual((await writes()).slice(2), [
    ['POST screenings/contest',{video}],
    ['POST contests/film',{work, title:'My movie', author:'Director', description:'A movie', rights:true, showcase:false}],
  ]);
});

test('cancelling a pending project export ignores its late reply and never creates a link', async t => {
  const {page, button, writes} = await desktop(t, 'film', { 'GET screenings': [{items:[]}] });
  await page.evaluate(video => {
    const cloud = window.fetch;
    window.fetch = (url, init) => url.endsWith('/festival/screening-share/chosen') ? new Promise(resolve => {
      window.finish = () => resolve(Response.json({ref:video}));
    }) : cloud(url, init);
  },screeningMovie);
  await button(/^Send a private screening/).click();
  await chooseProject(page);
  await page.waitForFunction(() => !!window.finish);
  await button('Cancel').click();
  await page.evaluate(() => window.finish());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await button('Choose a project').getAttribute('data-value'), '');
  assert.ok(await button('Preview screening page').isDisabled());
  assert.ok(await button('Create & copy link').isDisabled());
  assert.deepEqual(await writes(), []);
});

test('local screening lists the current film first, polls export and upload, and ignores a superseded movie', async t => {
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{items:[]}],
    'GET /api/plugins/film/festival/screening-projects': [{projects:[
      {id:'chosen',name:'My movie'}, {id:'current',name:'Current film'}, {id:'../outside',name:'Outside'},
    ]}],
    'POST /api/plugins/film/festival/screening-share/chosen': [{code:'too_large'}, {ref:screeningMovie}],
    'POST screenings': [{items:[{id:'id',url:screeningLink,to:'',note:''}]}],
  });
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (url, init) => {
      if (url.endsWith('/screening-share/current')) return new Promise(resolve => {
        window.old = init.signal;
        window.finish = () => resolve(Response.json({ref:'private:mp4:5:' + 'c'.repeat(64)}));
      });
      if (url.endsWith('/screening-export/current')) return Promise.resolve(Response.json({progress:0.85}));
      return original(url, init);
    };
  });
  await button(/^Send a private screening/).click();
  const select = button('Choose a project');
  await select.click();
  const menu = page.getByRole('listbox', {name:'Choose a project'});
  await menu.waitFor();
  assert.deepEqual((await menu.getByRole('option').allTextContents()).slice(1), ['Current film (current)', 'My movie']);
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'detached'});
  await page.getByText(/Only the finished film|upload only the finished film/).first().waitFor();
  assert.deepEqual(await writes(), []);
  await chooseProject(page, 'Current film (current)');
  await page.getByRole('progressbar', {name:/Exporting film/}).waitFor();
  await page.getByText(/Uploading film… 85%/).waitFor();
  assert.ok(await button('Create & copy link').isDisabled());
  await chooseProject(page);
  assert.equal(await page.evaluate(() => window.old.aborted),true);
  await page.getByText(/film exceeds 4 GB/).waitFor();
  await button('Retry').click();
  await page.getByText('Ready to share',{exact:true}).waitFor();
  await page.evaluate(() => window.finish());
  await button('Create & copy link').click();
  await button('Copied').waitFor();
  assert.deepEqual(await writes(), [exportCall,exportCall,
    ['POST screenings',{action:'create',video:screeningMovie,to:'',note:'',locale:'en'}]]);
});

test('a local screening refreshes an empty list and aborts a pending share on account change', async t => {
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{items:[]},{items:[]}],
    'GET /api/plugins/film/festival/screening-projects': [
      {projects:[]},{projects:[{id:'chosen',name:'My movie'}]},{projects:[{id:'next',name:'Next movie'}]},
    ],
    'GET perks': [{giftClaimed:false},{giftClaimed:false}],
  });
  await page.evaluate(video => {
    const original = window.fetch;
    window.fetch = (url, init) => url.endsWith('/screening-share/chosen') ? new Promise(resolve => {
      window.old = init.signal;
      window.finish = () => resolve(Response.json({ref:video}));
    }) : original(url,init);
  },screeningMovie);
  await button(/^Send a private screening/).click();
  await page.getByText(/No local projects with a film/).waitFor();
  await button('Refresh').click();
  await chooseProject(page);
  await page.getByRole('progressbar').waitFor();
  await page.evaluate(() => { window.switchOwner('next-user'); window.view('film'); window.finish(); });
  assert.equal(await page.evaluate(() => window.old.aborted), true);
  await page.getByRole('dialog').waitFor({state:'detached'});
  assert.equal(await button('Create & copy link').count(),0);
  assert.equal(await button('Preview screening page').count(),0);
  assert.deepEqual(await writes(), []);
});

test('an unavailable project or an external URL can never enable preview or sharing', async t => {
  const {page, button, writes} = await desktop(t, 'film', {
    'GET screenings': [{items:[]}],
    'POST /api/plugins/film/festival/screening-share/chosen': [{code:'invalid_project'}, {ref:'https://watch.invalid/unsafe.mp4'}],
  });
  await button(/^Send a private screening/).click();
  await chooseProject(page);
  await page.getByRole('alert').getByText('Retry').click();
  await page.getByText(/The film could not be verified/).waitFor();
  assert.ok(await button('Create & copy link').isDisabled());
  assert.ok(await button('Preview screening page').isDisabled());
  assert.deepEqual(await writes(), [exportCall, exportCall]);
});

test('the film deadline closes contest entry but leaves personal projects available for sharing', async t => {
  const projectId = 'local-project';
  const {page, button, writes} = await desktop(t, 'film', {
    'GET screenings': [{items:[]}],
    'GET /api/plugins/film/festival/screening-projects': [{projects:[{id:projectId,name:'Home movie'}]}],
    'GET perks': [{giftClaimed:false},{giftClaimed:false}],
    'POST /api/plugins/film/festival/screening-share/local-project': [{ref:screeningMovie}],
    'POST screenings': [{items:[{id:'id',url:screeningLink,to:'',note:''}]}],
  });
  await button(/^Send a private screening/).click();
  await chooseProject(page, 'Home movie');
  await button('Create & copy link').click();
  await button('Enter the New Year Filmmaker Award').waitFor();
  await page.clock.setFixedTime(new Date('2027-01-11T00:00:00+08:00'));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await button('Enter the New Year Filmmaker Award').waitFor({state:'detached'});
  await button('Copied').waitFor();
  assert.equal(await page.evaluate(() => window.copied), screeningLink);
  assert.deepEqual(await writes(), [['POST /api/plugins/film/festival/screening-share/local-project'],
    ['POST screenings',{action:'create',video:screeningMovie,to:'',note:'',locale:'en'}]]);
});

test('the home gift announces Beijing midnight without checking or claiming early, then opens and closes on schedule', async t => {
  const {page,button,writes} = await desktop(t, 'draw', {}, 'zh-CN');
  await button('抽个创作盲盒').waitFor();
  const update = async at => {
    await page.clock.setFixedTime(new Date(at));
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  };
  await update('2026-12-30T00:00:00+08:00');
  await page.evaluate(() => window.view('corner'));
  const message = '新年礼包将于北京时间 1 月 1 日 00:00 开放领取';
  const gift = button(message);
  await gift.waitFor();
  assert.equal(await gift.getAttribute('aria-haspopup'), null);
  await update('2026-12-31T23:59:59.999+08:00');
  await gift.click();
  const notice = page.getByRole('status');
  assert.equal(await notice.innerText(), message);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await update('2027-01-01T00:00:00+08:00');
  await button('领取新年礼包').waitFor();
  assert.equal(await notice.count(), 0);
  await page.waitForFunction(() => window.calls.length === 1);
  assert.deepEqual(await page.evaluate(() => window.calls), [['GET perks']]);
  await update('2027-01-11T00:00:00+08:00');
  await page.getByRole('button', {name:/新年礼包/}).waitFor({state:'detached'});
  assert.deepEqual(await writes(), []);
});

test('local guest preview opens one sandbox gift and never signs in or posts to the live API', async t => {
  const page = await browser.newPage({offline:true});
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2027-01-01T00:00:00+08:00'));
  await page.evaluate(() => {
    window.lang = 'zh-CN';
    window.requests = 0;
    window.fetch = () => { window.requests++; throw Error('Live fetch'); };
  });
  const bundle = await bundleFestival(shell, stubs, true);
  await page.addScriptTag({content:bundle});
  await page.evaluate(() => { window.switchOwner(null); window.view('corner'); });
  await page.getByRole('button', {name:'领取新年礼包'}).click();
  await page.getByRole('button', {name:'收下祝福'}).click();
  assert.equal(await page.getByRole('button', {name:'查看新年礼包'}).getAttribute('data-opened'), 'true');
  assert.equal(await page.evaluate(() => window.requests), 0);
});

test('a gift stays sealed after failure, opens after confirmation and cannot be claimed twice', async t => {
  const { page, button, writes, actions } = await desktop(t, 'corner', {
    'POST gift': [{ code: 'disabled' }, { giftClaimed: false }, { giftClaimed: true }],
  }, 'zh-CN');
  const claim = button('领取新年礼包');
  for (const error of ['活动服务尚未开放。', '当前不在参与时间内。']) {
    await claim.click();
    await page.getByText(error, { exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await claim.getAttribute('data-opened'), null);
  }
  await claim.click();
  const receipt = page.getByRole('dialog');
  await receipt.waitFor();
  assert.match(await receipt.innerText(), /100\s*活动积分 · 永久有效/);
  await button('收下祝福').click();
  const opened = button('查看新年礼包');
  assert.equal(await opened.getAttribute('data-opened'), 'true');
  assert.doesNotMatch(await page.locator('body').innerText(), /100/);
  await opened.click();
  assert.equal((await actions())[0][1].line, 'activity:ny27-red');
  assert.deepEqual(await writes(), Array(3).fill(['POST gift', {}]));
});

const deepseek = 'deepseek/deepseek-v4.1-flash-1214';
for (const [freeChat, shown, error] of [
  ['sign_in', true, /sign in to OpenFilm Desktop again/],
  ['unavailable', true, /Free DeepSeek is unavailable/],
  ['available', false, /Enable built-in DeepSeek/],
  ['available', true, null],
]) {
  test('free chat ' + freeChat + (shown ? '' : ', hidden model') + ' never sends a message', async t => {
    const { page, button, actions, writes } = await desktop(t, 'free', {
      // The initial gift check is not permission to switch. Check again on click.
      'GET perks': [{ giftClaimed: false, freeChat: 'available' }, { freeChat }],
    });
    const switchModel = button('Switch to built-in DeepSeek');
    await page.waitForFunction(() => window.calls.length === 1);
    const models = [{ id: 'paid', shown: true, available: true }, { id: deepseek, shown, available: true }];
    await page.evaluate(models => {
      window.roster = ['byok', 'openfilm'].map(id => ({ id, status: 'ready', shown: true, openfilm: { models } }));
    }, models);
    assert.deepEqual(await actions(), []);
    await switchModel.click();
    if (error) {
      await page.getByRole('alert').waitFor();
      assert.match(await page.getByRole('alert').innerText(), error);
      assert.deepEqual(await actions(), []);
    } else {
      await page.waitForFunction(() => window.actions.some(([kind]) => kind === 'open'));
      assert.deepEqual(await actions(), [
        ['pref', 'openfilm', 'model', deepseek], ['pick', 'openfilm'], ['close'], ['open', { page: 'home' }],
      ]);
    }
    assert.deepEqual(await writes(), []);
    assert.deepEqual(await page.evaluate(() => window.calls), [['GET perks'], ['GET perks']]);
  });
}

test('the festival waits for public status, filters paused offers and closes on an answer, not on a broken connection', async t => {
  const bundle = await bundleFestival(`
    import {createRoot} from 'react-dom/client';
    import {useFestival, listedOffer} from './campaign';
    import {opening} from './locale';
    function Gate() {
      const state = useFestival();
      return <output>{state.visible ? [state.phase, opening('free',state.startsAt,false).time,
        ...['free', 'sale', 'film', ...(state.phase === 'review' ? ['thanks'] : [])].filter(id=>listedOffer(id,state))].join(' ') : 'hidden'}</output>;
    }
    createRoot(document.body.appendChild(document.createElement('main'))).render(<Gate/>);
  `, {
    '@/lib/host': 'export const studioHost={festivalStatus:async()=>{ if (window.availability instanceof Error) throw window.availability; return window.availability; }};',
  });
  const page = await browser.newPage({offline:true});
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  const clock = Date.parse('2026-12-31T10:17:00+08:00');
  await page.clock.setFixedTime(clock);
  await page.addScriptTag({content:bundle});
  const status = text => page.getByText(text, {exact:true}).waitFor();
  const set = data => page.evaluate(value => {
    window.availability = value;
    window.dispatchEvent(new Event('online'));
  }, data);
  await status('hidden');
  const startsAt = Date.parse('2026-12-31T10:17:00+08:00');
  const response = {enabled:true,startsAt,now:startsAt,freeChat:false,sale:false};
  await set(response);
  await status('early 10:17 film');
  await set({...response,freeChat:true});
  await status('early 10:17 free film');
  await set({...response,sale:true});
  await status('early 10:17 sale film');
  // Offline, the service in trouble, an answer that says nothing: the pages stay as they were.
  const kept = async (text, minutes) => {
    await page.clock.setFixedTime(clock + minutes * 60_000);
    for (const reply of [null, {}, {enabled:null}, {enabled:true}, 'error']) {
      await page.evaluate(async value => {
        window.availability = value === 'error' ? new Error('offline') : value;
        window.dispatchEvent(new Event('offline'));
        window.dispatchEvent(new Event('online'));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, reply);
      assert.equal(await page.locator('output').innerText(), text);
    }
  };
  await kept('early 10:17 sale film', 0);
  await kept('early 10:17 sale film', 4);
  // Offers are not promised for long on an old answer, and the pages close when none came for half an hour.
  await kept('early 10:17 film', 6);
  await kept('early 10:17 film', 29);
  await kept('hidden', 31);
  await set(response);
  await status('early 10:17 film');
  // The calendar goes on without an answer: here past the first midnight of the year.
  await page.clock.setFixedTime(clock);
  await set({...response,now:Date.parse('2026-12-31T23:59:00+08:00')});
  await status('early 10:17 film');
  await kept('open 10:17 film', 2);
  await set({...response,now:Date.parse('2027-01-11T00:00:00+08:00'),sale:true,freeChat:true});
  await status('review 10:17 film thanks');
  await set({...response,enabled:false});
  await status('hidden');
  await kept('hidden', 2);
});

test('the thank-you bonus can be looked up after the festival, and is not offered any more', async t => {
  const { page, button } = await desktop(t, 'thanks', {
    // The page itself asks before and after the deadline. Then each opening of the dialog does.
    'GET perks': [{}, {}, { thanksClaimed: true }, { thanksClaimed: false, thanksEligible: true }],
  });
  await button('See subscription offer').waitFor();
  assert.equal(await button('My activity').count(), 0);
  await page.clock.setFixedTime(new Date('2027-01-12T12:00:00+08:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await button('See subscription offer').waitFor({ state: 'detached' });
  for (const text of ['Your 1,000 permanent credits have been issued.', 'This event is not open.']) {
    await button('My activity').click();
    await page.getByRole('dialog').getByText(text, { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }
});

test('a private screening being written stays open over a failed festival status', async t => {
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{ items: [] }],
  }, 'zh-CN');
  const ticket = button(new RegExp('^送出一场私人放映'));
  await ticket.click();
  const recipient = page.getByLabel('送给', { exact: true });
  const note = page.getByLabel('寄语');
  await page.getByRole('switch', { name:'观看密码' }).click();
  const pass = page.getByLabel('观看密码', { exact:true });
  await recipient.fill('Alice');
  await note.fill('Hello');
  await pass.fill('private-pass');
  await page.evaluate(async () => {
    const status = window.bridge.festivalStatus;
    let finish;
    const called = new Promise(resolve => { finish = resolve; });
    window.bridge.festivalStatus = async () => { finish(); return null; };
    document.dispatchEvent(new Event('visibilitychange'));
    await called;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.bridge.festivalStatus = status;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.ok(await recipient.isVisible());
  assert.deepEqual(await Promise.all([recipient.inputValue(), note.inputValue(), pass.inputValue()]),
    ['Alice', 'Hello', 'private-pass']);
  assert.deepEqual(await writes(), []);
});

test('a wish draft stays private on disconnect, account changes and after the deadline', async t => {
  const box = wishBox(3);
  const { page, button, writes } = await desktop(t, 'ideas', {
    'GET wishes': Array(5).fill(box),
    'GET perks': Array(9).fill({ giftClaimed: false }),
  });
  const draft = page.getByRole('textbox');
  const reconnect = async (...accounts) => {
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    assert.equal(await button('Send my wish').count(), 1, 'the letter stays open');
    await page.evaluate(ids => {
      for (const id of ids) window.switchOwner(id);
      window.dispatchEvent(new Event('online'));
    }, accounts);
    if (!accounts.length) return;
    await page.evaluate(() => window.view('film'));
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.evaluate(() => window.view('ideas'));
    await button('Write').click();
  };
  await button('Write').click();
  await draft.fill('A quiet port in winter');
  await reconnect();
  assert.equal(await draft.inputValue(), 'A quiet port in winter');
  await reconnect('other');
  assert.equal(await draft.inputValue(), '');
  await draft.fill('Lights in the snow');
  await reconnect('fixture');
  assert.equal(await draft.inputValue(), '');
  await draft.fill('One final wish');
  await page.clock.setFixedTime(new Date('2027-01-11T00:00:01+08:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await button('Write').waitFor({ state: 'detached' });
  assert.ok(await button('Send my wish').isDisabled());
  assert.deepEqual(await writes(), []);
});

test('Makers gallery and preview entries cover five reusable resources without a film or a live submission', async t => {
  const bundle = await bundleFestival(shell, stubs, true);
  for (const lang of ['zh-CN', 'en']) {
    const page = await browser.newPage({offline:true});
    t.after(() => page.close());
    page.setDefaultTimeout(3500);
    await page.clock.setFixedTime(new Date('2027-01-01T00:00:00+08:00'));
    await page.evaluate(lang => {
      window.lang = lang;
      window.requests = 0;
      window.fetch = () => { window.requests++; throw Error('Live fetch'); };
    }, lang);
    await page.addScriptTag({content:bundle});
    await page.evaluate(() => { window.switchOwner(null); window.view('contribute'); });
    const en = lang === 'en';
    const types = en ? ['Asset','Subject','Skill','Plugin','Connector'] : ['素材','主体','技能','插件','连接器'];
    const button = name => page.getByRole('button',{name, exact:true});
    const rubric = page.getByRole('table',{name:en ? 'Category checks' : '各类别实测加分项'});
    const criteria = rubric.locator('tbody tr');
    await criteria.first().waitFor();
    assert.equal(await criteria.count(), types.length);
    assert.match(await rubric.innerText(), /\+2[\s\S]*\+3/);
    assert.match(await criteria.first().innerText(), en ? /packs/ : /素材包/);
    for (const type of types) {
      const trigger = button(type);
      assert.ok((await trigger.innerText()).includes(type));
      await trigger.click();
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
      const panel = page.locator('[aria-live=polite]').filter({hasText:type});
      assert.ok(await panel.getByText(type, {exact:true}).isVisible());
      assert.equal(await page.locator('button[aria-pressed=true]').count(), 1);
    }
    await button(en ? 'Close example' : '收起示例').click();
    assert.ok(await button(types.at(-1)).evaluate(el => el === document.activeElement));
    assert.equal(await page.locator('button[aria-pressed=true]').count(), 0);
    const awards = page.getByRole('region', {name:en ? 'Prizes' : '奖项设置'});
    await page.getByRole('button', {name:/1,100/}).click();
    assert.ok(await awards.evaluate(el => document.activeElement === el));
    if (en) assert.doesNotMatch(await awards.innerText(), /京东|JD\.com/);
    await button(en ? 'Choose an asset or tool' : '选择资产或工具').click();
    const modal = page.getByRole('dialog');
    await modal.getByRole('button',{name:en?'Published asset or tool':'已发布的资产或工具'}).click();
    const opts = page.getByRole('option');
    await opts.last().waitFor();
    assert.deepEqual((await opts.allTextContents()).slice(1).map(label => label.split(' · ')[0]), types);
    await opts.nth(4).click();
    const title = en ? 'Multitrack editing panel' : '多轨剪辑面板';
    assert.equal(await modal.locator('[name=title]').inputValue(),title);
    assert.equal(await modal.locator('[type=file]').count(),0);
    await modal.locator('[name=author]').fill('Preview');
    await modal.locator('[name=description]').fill('Select two subtitle tracks.');
    await modal.locator('[name=rights]').check();
    await modal.locator('button[type=submit]').click();
    await modal.getByText(types[3]+' · '+title,{exact:true}).waitFor();
    assert.equal(await page.evaluate(() => window.requests),0);
  }
});
