/** Real desktop actions in a browser with a fixed clock, a fake account, and no network. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { participationLabels } from '../../packages/openfilm/studio/ui/src/components/festival/i18n/participation.ts';
import { bundleFestival } from './festival-shell.mjs';

const main = fileURLToPath(new URL('../../apps/desktop/shell/main.tsx', import.meta.url));
const shell = `
  import ${JSON.stringify(main)};
  import { createRoot } from 'react-dom/client';
  import { FestivalDetail } from './FestivalDetail';
  import { FestivalPerks } from './FestivalPerks';
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  window.owner = 'fixture';
  window.actions = [];
  window.calls = [];
  window.view = id => root.render(id === 'corner'
    ? <FestivalPerks dressed={{tone:'dark'}}/> : <FestivalDetail key={id} id={id}/>);
`;

// Import the desktop's actual chooseFestivalChat. A never-ready bridge prevents it
// from starting Studio or the chat runtime; every preference change is observable.
const stubs = {
  './bridge': 'export const ready = new Promise(()=>{}), ownWindow = false, host = window.bridge = { festivalStatus:async()=>({enabled:true,freeChat:true,sale:true,startsAt:Date.parse("2026-12-30T00:00:00+08:00"),now:Date.now()}) };',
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

let browser, script;
before(async () => {
  script = await bundleFestival(shell, stubs);
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function desktop(t, id, responses, lang = 'en') {
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(7000);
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
    window.fetch = async (url, { method, headers, body }) => {
      const key = method + ' ' + url.replace(/^\/api\/festival\//, '');
      const call = [key, ...(body ? [JSON.parse(body)] : [])];
      window.calls.push(call);
      const queue = responses[key];
      if (headers['x-openfilm-account'] !== window.owner || !queue?.length) {
        window.unexpected.push(call);
        throw new Error('Unexpected request ' + key);
      }
      const result = queue.shift();
      return Response.json(result, { status: result.code ? 409 : 200 });
    };
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async url => { window.copied = url; } },
    });
  }, { responses: { 'GET perks': [{ giftClaimed: false }], ...responses }, lang });
  await page.addScriptTag({ content: script });
  await page.evaluate(id => window.view(id), id);
  const button = name => page.getByRole('button', { name, exact: true });
  const writes = () => page.evaluate(() => window.calls.filter(([key]) => key.startsWith('POST ')));
  const actions = () => page.evaluate(() => window.actions);
  return { page, button, writes, actions };
}

test('mailbox retries the returned film without releasing or replacing the next wish', async t => {
  const wishId = 'original', film = 'example:fixture/revised';
  const previous = { wishId, film: 'example:fixture/first', text: 'The last lighthouse',
    state: 'rejected', note: 'Please revise the cut', canRetry: true, credits: 0 };
  const box = {
    open: true, mine: null, current: { id: 'another', text: 'Before the snow' },
    replies: [previous], rewards: { creator: 100, recipient: 50, limit: 3 },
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
  await page.getByRole('combobox').selectOption({ label: 'Lighthouse recut' });
  await submit.click();
  await page.getByRole('dialog').getByText('In review', { exact: true }).waitFor();
  assert.equal(await button('Choose a revised film').count(), 0);
  await button('Draw').click();
  assert.equal(await page.locator('blockquote').innerText(), box.current.text);
  assert.deepEqual(await writes(), [['POST wishes', { action: 'reply', wishId, film }]]);
});

test('private screening validates, creates, copies and revokes a link separately from entries', async t => {
  const to = '那座海边小城', note = '给冬天的你', video = 'https://media.invalid/film.webm';
  const ticket = { id: 'one', to, note, createdAt: '2027-01-04T00:00:00Z', url: 'https://watch.invalid/#private' };
  const { page, button, writes } = await desktop(t, 'film', {
    'GET screenings': [{ items: [] }],
    'POST screenings': [{ items: [ticket] }, { items: [] }],
  }, 'zh-CN');
  await button(new RegExp('^' + participationLabels(false).sendScreening)).click();
  const recipient = page.getByLabel('送给', { exact: true });
  assert.equal(await recipient.inputValue(), '');
  await recipient.fill(' ' + to);
  await page.getByLabel('寄语').fill(note + ' ');
  const url = page.getByLabel(/^影片直链/);
  await url.fill('http://media.invalid/film.mp4');
  await page.getByRole('alert').waitFor();
  assert.ok(await button('生成放映链接').isDisabled());
  await url.fill(video);
  await button('生成放映链接').click();
  await page.getByText('送给 ' + to, { exact: true }).waitFor();
  await button('复制链接').click();
  await button('已复制').waitFor();
  assert.equal(await page.evaluate(() => window.copied), ticket.url);
  await button('撤销').click();
  await button('取消').click();
  assert.deepEqual(await writes(), [['POST screenings', { action: 'create', to, note, video, locale: 'zh-CN' }]]);
  await button('撤销').click();
  await button('确认撤销').click();
  await page.getByText('还没有可用的放映链接。').waitFor();
  assert.equal(await button('复制链接').count(), 0);
  assert.deepEqual((await writes()).slice(1), [['POST screenings', { action: 'revoke', id: ticket.id }]]);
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

test('the festival waits for public status, filters paused offers and recovers after going offline', async t => {
  const bundle = await bundleFestival(`
    import {createRoot} from 'react-dom/client';
    import {useFestival, listedOffer} from './campaign';
    import {opening} from './locale';
    function Gate() {
      const state = useFestival();
      return <output>{state.visible ? [state.phase, opening('free',state.startsAt,false).time,
        ...['free', 'sale', 'film'].filter(id=>listedOffer(id,state))].join(' ') : 'hidden'}</output>;
    }
    createRoot(document.body.appendChild(document.createElement('main'))).render(<Gate/>);
  `, {
    '@/lib/host': 'export const studioHost={festivalStatus:async()=>window.availability};',
  });
  const page = await browser.newPage({offline:true});
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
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
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await status('hidden');
  await set({...response,now:Date.parse('2027-01-11T00:00:00+08:00'),sale:true,freeChat:true});
  await status('review 10:17 film');
  await set({...response,enabled:false});
  await status('hidden');
});
