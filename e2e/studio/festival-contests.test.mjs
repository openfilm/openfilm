/** Exercise the real contest and signed-out result dialogs in an isolated desktop shell.
 * Build in memory, without the user's Studio files, sign-in, local clock or any network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const shell = `
  import {createRoot} from 'react-dom/client';
  import {ContestPanel} from './ContestPanel';
  import GuestCatalog from './GuestCatalog';
  import {showFestival, useGuestPage, useFestival} from './campaign';
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  function Shell({id}) {
    const guest = useGuestPage();
    const {phase} = useFestival();
    if (guest) return <GuestCatalog page={guest} en/>;
    if (!id) return null;
    return <ContestPanel id={id} title={id} en open={phase === 'open'} close={() => window.view(null)}/>;
  }
  window.owner = 'fixture';
  window.navigate = showFestival;
  window.view = id => root.render(<Shell key={id} id={id}/>);
  window.fetch = async (url,init) => {
    const body = init.body && JSON.parse(init.body);
    window.calls.push({url,method:init.method,body});
    if (url.endsWith('/results')) return Response.json({winners:[{event:'promo',prize:0,name:'Festival Author'}]});
    if (url.endsWith('/perks')) return Response.json({registrations:10,creations:3,subscriptions:1,signupCredits:1000,subscriptionCredits:100,inviteUrl:null});
    if (url.endsWith('/media')) {
      const next = Number(body.offset) + atob(body.data).length;
      return Response.json({next,ref:next===Number(body.total)?'private:mp4:123:fixture':undefined});
    }
    if (body && window.state.entries.length === 0) window.state.entries.push({id:'new',state:'pending',credits:0,tier:null});
    if (body) Object.assign(window.state.entries[0],body);
    return Response.json(window.state);
  };
  window.calls = [];
`;

test('referrers can share the exact personal link, copy by hand and check signups until the cutoff', async () => {
  const script = await bundleFestival(`
    import {createRoot} from 'react-dom/client';
    import {FestivalDetail} from './FestivalDetail';
    window.owner = 'fixture';
    window.fetch = async url => {
      if (url.endsWith('/perks')) return Response.json({registrations:window.signups ?? 10,creations:3,
        subscriptions:1,signupCredits:1000,subscriptionCredits:100,inviteUrl:window.inviteUrl});
      if (url.endsWith('/contests/invite')) return Response.json({open:true,entries:[],works:[]});
      throw new Error('Unexpected request');
    };
    createRoot(document.body.appendChild(document.createElement('main'))).render(<FestivalDetail id="invite"/>);
  `, {
    '@/i18n': 'export const useLanguage=()=>window.lang;',
    '@/lib/sign-in-gate': 'export const requireAccount=()=>true, askedToSignIn=()=>false;',
    './FestivalPerks': 'export const useGiftOpened=()=>false, openGift=()=>{};',
    './WishBox': 'export const WishBox=()=>null;',
    '../Tooltip': 'export const Tooltip=({children})=>children;',
    './GuestCatalog': 'export default ()=>null;',
    './FestivalBadge': 'export const FestivalBadge=()=>null;',
    './FestivalFilm': 'export const FestivalFilm=()=>null;',
  });
  const browser = await chromium.launch({headless:true});
  try {
    for (const en of [true,false]) {
      const page = await browser.newPage({offline:true,viewport:{width:375,height:720}});
      page.setDefaultTimeout(4500);
      await page.clock.setFixedTime(new Date('2027-01-10T23:59:00+08:00'));
      const url = 'https://example.invalid/api/ny27/invite/11111111-2222-3333-4444-555555555555';
      await page.evaluate(({en,url}) => {
        window.lang = en ? 'en' : 'zh-CN';
        window.inviteUrl = url;
        Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text => {
          if (window.blocked) throw new Error('Clipboard unavailable');
          window.clip = text;
        }}});
      },{en,url});
      await page.addScriptTag({content:script});
      const button = name => page.getByRole('button',{name,exact:true});
      await button(en ? 'Invite friends' : '邀请好友').click();
      const full = button(en ? 'Copy message and link' : '复制邀请语和链接');
      const link = button(en ? 'Copy link only' : '仅复制链接');
      await full.click();
      await page.getByText(en ? /Message and personal link copied/ : /邀请语和专属链接已复制/).waitFor();
      const invite = await page.evaluate(() => window.clip);
      const [draft, ...links] = invite.split('\n');
      assert.deepEqual(links,[url]);
      assert.match(draft, en ? /primary email/ : /主邮箱/);
      assert.equal(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth),true);
      await link.click();
      assert.equal(await page.evaluate(() => window.clip),url);
      await page.evaluate(() => { window.blocked = true; });
      await full.click();
      await page.getByText(/Ctrl\+C/).waitFor();
      assert.equal(await page.evaluate(() => window.getSelection().toString()),invite);
      await link.click();
      assert.equal(await page.evaluate(() => window.getSelection().toString()),url);
      await page.evaluate(() => { window.signups = 11; });
      await button(en ? 'Refresh' : '刷新').click();
      await page.getByText('11',{exact:true}).waitFor();
      await page.clock.setFixedTime(new Date('2027-01-11T00:00:00+08:00'));
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.getByText(en ? /Invitations are closed/ : /邀请已结束/).waitFor();
      assert.equal(await full.count(),0);
      assert.equal(await link.count(),0);
      assert.equal(await page.getByText(url,{exact:true}).count(),0);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('guests see every festival card and can open public community events from All', async t => {
  const script = await bundleFestival(shell, {
    './FestivalDetail': 'export const FestivalDetail=()=>null;',
    './FestivalPerks': 'export const useGiftOpened=()=>false;',
    '@/lib/activities': `
      export const useActivities = () => ['on', 'judging', 'over', 'ny27-film'].map(id => ({
        id, title:{en:id}, text:{}, reward:{}, running:id==='on'||id==='ny27-film', state:id==='ny27-film'?'on':id,
      }));
      export const inLanguage = words => words.en || '', activityPicture = null, withoutPicture = null;
      export const openActivity = (id, fromHome) => { window.opened = {id, fromHome}; };
    `,
  });
  const browser = await chromium.launch({headless:true});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true});
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2027-01-03T12:00:00+08:00'));
  await page.addScriptTag({content:script});
  await page.evaluate(() => {
    window.owner = null;
    window.view(null);
    window.navigate('hub');
  });
  const hub = page.locator('dialog [data-festival-phase="open"]');
  await hub.waitFor();
  assert.equal(await hub.locator('[data-event]').count(), 14);
  assert.deepEqual(await hub.locator('[data-activity-open]').evaluateAll(cards => cards.map(card => card.dataset.activityOpen)), ['on', 'judging', 'over']);
  await hub.locator('[data-activity-open="on"]').click();
  await page.locator('dialog').waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(() => window.opened), {id:'on', fromHome:true});
  assert.deepEqual(await page.evaluate(() => window.calls), []);
});

test('festival contribution, cutoff, closed referrals and guest result navigation', async () => {
  const script = await bundleFestival(shell, {
    './FestivalDetail': 'export const FestivalDetail=()=>null;',
    './FestivalPerks': 'export const useGiftOpened=()=>false;',
  });
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({offline:true});
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.clock.setFixedTime(new Date('2027-01-10T23:58:00+08:00'));
    await page.addScriptTag({content:script});
    const button = name => page.getByRole('button',{name,exact:true});
    const list = button('Published asset or tool');
    const options = page.getByRole('listbox', {name:'Published asset or tool'});
    await page.evaluate(() => {
      window.state = {open:true,entries:[{id:'match',title:'January',work:'pack:snow',author:'Editor',description:'A view',state:'returned',tier:null,credits:0}],
        works:[{id:'pack:snow',kind:'pack',title:'Snow'},{id:'skill:frames',kind:'skill',title:'Frames'}]};
      window.view('contribute');
    });
    await button('Edit entry').click();
    assert.ok(await list.isDisabled());
    assert.equal(await button('Publish to Community').count(), 0);
    assert.equal(await list.getAttribute('data-value'), 'pack:snow');
    assert.equal(await list.innerText(), 'Asset pack · Snow');
    await page.locator('input[name=rights]').check();
    await button('Replace and resubmit').click();
    await button('Add another').click();
    assert.equal(await page.evaluate(() => window.calls.find(c=>c.method==='POST').body.work), 'pack:snow');
    assert.ok(await button('Submit for review').isDisabled());
    await list.click();
    await options.waitFor();
    assert.deepEqual(await options.getByRole('option').allTextContents(), ['Choose an asset or tool','Skill · Frames']);
    await page.keyboard.press('Escape');
    await options.waitFor({state:'detached'});
    await page.locator('[name=description]').fill('Draft for Frames');
    const backToDraft = async () => {
      await page.locator('dialog').waitFor({state:'detached'});
      await page.evaluate(() => window.view('contribute'));
      await button('Add another').click();
      await button('Publish to Community').click();
    };
    await button('Publish to Community').click();
    await button('Publish a subject').click();
    assert.deepEqual(await page.evaluate(() => [window.libraryPlace,window.subjectType]), [{page:'library',place:'role',at:''},'']);
    for (const place of ['skill','plugin','connector']) {
      await backToDraft();
      await button('Publish a ' + place).click();
      assert.deepEqual(await page.evaluate(() => window.libraryPlace), {page:'library', place, at:'publish'});
    }
    await backToDraft();
    await button('Publish an asset pack').click();
    assert.deepEqual(await page.evaluate(() => window.publish), ['pack']);
    await backToDraft();
    await button('Publish an asset').click();
    await page.getByRole('option', {name:/Image, video or audio/}).click();
    assert.deepEqual(await page.evaluate(() => window.publish), ['pack','media']);
    for (const [kind,name] of Object.entries({
      template:'Template', music:'Music', sound:'Sound effect', text:'Text', sticker:'Sticker',
      effect:'Effect', transition:'Transition', filter:'Filter',
    })) {
      await backToDraft();
      await button('Publish an asset').click();
      await page.getByRole('option',{name,exact:true}).click();
      assert.deepEqual(await page.evaluate(() => [window.libraryPlace,window.materialKind]), [{page:'library',place:kind,at:''},kind]);
    }
    await backToDraft();
    assert.equal(await page.locator('[name=description]').inputValue(), 'Draft for Frames');
    await page.evaluate(() => window.state.works.push({id:'skill:cuts',kind:'workbench',title:'Cuts'},
      {id:'skill:cloud',kind:'connector',title:'Cloud'}, {id:'asset:media/ink',kind:'asset',title:'Ink'}));
    await button('Refresh list').click();
    await list.click();
    await options.getByRole('option',{name:'Connector · Cloud',exact:true}).waitFor();
    await options.getByRole('option',{name:'Asset · Ink',exact:true}).waitFor();
    await options.getByRole('option',{name:'Plugin · Cuts',exact:true}).click();
    assert.equal(await list.getAttribute('data-value'), 'skill:cuts');
    assert.equal(await page.locator('input[name=work]').inputValue(), 'skill:cuts');
    assert.equal(await page.locator('[name=title]').inputValue(), 'Cuts');
    await page.clock.setFixedTime(new Date('2027-01-11T00:00:00+08:00'));
    await page.evaluate(() => {
      window.state.open = false;
      window.state.entries[0].title = 'After cutoff';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByText('After cutoff').waitFor();
    assert.equal(await page.locator('form').count(), 0);
    await page.evaluate(() => window.view('invite'));
    await page.getByText(/Invitations are closed/).waitFor();
    await page.clock.setFixedTime(new Date('2027-01-18T00:00:00+08:00'));
    await page.evaluate(() => {
      window.owner = null;
      window.navigate('hub','promo');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByText('Festival Author').waitFor();
    await page.getByRole('heading',{name:'New Year Film Festival 2027'}).waitFor();
    await page.getByText('OpenFilm 1.0',{exact:true}).waitFor();
    await button('View festival calendar').click();
    const calendar = page.getByRole('dialog',{name:'Festival calendar'});
    await calendar.getByText(/without updating to 1.0/).waitFor();
    await calendar.getByRole('button',{name:/Before the Premiere/}).click();
    await calendar.waitFor({state:'detached'});
    await page.getByText('Before the Premiere',{exact:true}).waitFor();
    assert.equal(await button('New Year Film Festival').isEnabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('joint private upload previews locally, waits for both consents, splits the movie and allows metadata-only edits',async()=>{
  const script=await bundleFestival(shell,{
    './FestivalDetail':'export const FestivalDetail=()=>null;',
    './FestivalPerks':'export const useGiftOpened=()=>false;',
  });
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage({offline:true});
    page.setDefaultTimeout(4500);
    await page.clock.setFixedTime(new Date('2027-01-02T23:58:00+08:00'));
    await page.route('http://localhost/**',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
    await page.goto('http://localhost/');
    await page.addScriptTag({content:script});
    await page.evaluate(()=>{window.state={open:true,entries:[],works:[]};window.view('joint')});
    const button=name=>page.getByRole('button',{name,exact:true});
    await button('Private upload').waitFor();
    assert.equal(await page.locator('input[type=url]').count(),0);
    await page.getByText('MP4 · H.264 · ≤ 4 GB', {exact:true}).waitFor();
    // Exercise the picker at the exact boundary without allocating a multi-gigabyte movie in the browser.
    const chooseLarge = size => page.locator('input[type=file]').evaluate((input, bytes) => {
      const file = new File(['movie'], 'Feature.mp4', {type:'video/mp4'});
      Object.defineProperty(file, 'size', {value:bytes});
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.nextElementSibling.dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer:transfer}));
    }, size);
    await chooseLarge(4_294_967_297);
    await page.getByRole('alert').filter({hasText:'H.264 MP4 up to 4 GB'}).waitFor();
    await chooseLarge(4_294_967_296);
    await page.getByText('4.00 GB', {exact:true}).waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);
    await page.locator('input[type=file]').setInputFiles({name:'Local.mp4',mimeType:'video/mp4',buffer:Buffer.alloc(3145734)});
    await page.locator('video[src^=blob]').waitFor();
    await page.locator('[name=title]').fill('Two seconds');
    await page.locator('[name=author]').fill('R');
    await page.locator('[name=description]').fill('The first shot');
    await page.locator('[name=rights]').check();
    await button('Submit for review').click();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),0);
    await page.locator('[name=showcase]').check();
    await button('Submit for review').click();
    await button('Edit entry').click();
    assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').map(c=>c.body.offset??c.body.work)),
      ['0','786432','2359296','private:mp4:123:fixture']);
    await page.locator('[name=rights]').check();
    await page.locator('[name=title]').fill('Final shot');
    await button('Replace and resubmit').click();
    await page.getByText('Final shot',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.url.endsWith('/media')).length),3);
  } finally { await browser.close(); }
});

test('an upload outlasts a broken line and a closed form, and the button goes on with it',async()=>{
  // A server that keeps parts, and a line the test can cut. Waits are a thousandth of the real ones.
  const script=await bundleFestival(shell+`
    const later=window.setTimeout;
    window.setTimeout=(run,ms,...rest)=>later(run,ms>=1000&&ms<=60000?ms/1000:ms,...rest);
    const answer=window.fetch;
    let held=new Map();
    window.fetch=async(url,init)=>{
      if (!url.endsWith('/media')) return answer(url,init);
      const body=JSON.parse(init.body),offset=Number(body.offset),bytes=atob(body.data).length;
      window.calls.push({url,method:'POST',body});
      window.tries=(window.tries??0)+1;
      if (window.line==='down') throw new TypeError('Failed to fetch');
      if (window.line==='busy') return Response.json({code:'network'},{status:502});
      if (window.line==='full') return Response.json({code:'upload_storage_limit'},{status:409});
      const size=held.get(body.upload)??0;
      if (offset>size) return Response.json({code:'upload_retry'},{status:400});
      const next=Math.max(size,offset+bytes);
      held.set(body.upload,next);
      window.held=held.size;
      if (window.cutAt&&next>=window.cutAt) { window.line='down'; window.cutAt=0; }
      return Response.json({next,ref:next===Number(body.total)?'private:mp4:123:fixture':undefined});
    };
  `,{
    './FestivalDetail':'export const FestivalDetail=()=>null;',
    './FestivalPerks':'export const useGiftOpened=()=>false;',
  });
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.clock.setFixedTime(new Date('2027-01-02T12:00:00+08:00'));
    await page.route('http://localhost/**',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
    await page.goto('http://localhost/');
    await page.addScriptTag({content:script});
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.evaluate(()=>{window.state={open:true,entries:[],works:[]};window.view('film')});
    const film=Buffer.alloc(9_000_000);
    await page.locator('input[type=file]').setInputFiles({name:'Local.mp4',mimeType:'video/mp4',buffer:film});
    await page.locator('[name=title]').fill('A long film');
    await page.locator('[name=author]').fill('R');
    await page.locator('[name=description]').fill('Over a bad line');
    await page.locator('[name=rights]').check();
    await page.evaluate(()=>{window.cutAt=2_000_000;});
    await button('Submit for review').click();
    await page.getByRole('alert').getByText(/upload is paused/).waitFor();
    assert.equal(await page.evaluate(()=>window.tries),11,'two parts, then nine tries of the third');
    // What was typed and agreed to is still there. The same button goes on, through a server in trouble.
    assert.equal(await page.locator('[name=title]').inputValue(),'A long film');
    assert.equal(await page.locator('[name=rights]').isChecked(),true);
    await page.evaluate(()=>{window.line='busy'; window.calls.length=0;});
    await button('Continue upload').click();
    await page.getByRole('alert').getByText(/upload is paused/).waitFor();
    assert.ok(await page.evaluate(()=>window.calls.every(call=>call.body.offset==='2359296')));
    // Closed and opened again in this window: the film is still chosen, with what was sent of it.
    await page.evaluate(()=>window.view(null));
    await page.locator('dialog').waitFor({state:'detached'});
    await page.evaluate(()=>window.view('film'));
    await page.getByText('Local.mp4').waitFor();
    await page.getByText('9.00 MB · 26% sent').waitFor();
    assert.equal(await page.locator('[name=title]').inputValue(),'A long film');
    assert.equal(await page.locator('[name=rights]').isChecked(),false,'consent is asked for again');
    await page.locator('[name=rights]').check();
    await page.evaluate(()=>{window.line='';window.calls.length=0;});
    await button('Submit for review').click();
    await button('Edit entry').waitFor();
    assert.equal(await page.evaluate(()=>window.calls.find(call=>call.url.endsWith('/media')).body.offset),'2359296');
    assert.equal(await page.evaluate(()=>window.held),1,'one upload from first to last');
    assert.equal(await page.evaluate(()=>window.state.entries[0].work),'private:mp4:123:fixture');
    // Sent: nothing of it is chosen for the next change. A refusal is said at once, with nothing to go on with.
    await button('Edit entry').click();
    await page.getByText('Keep current file').waitFor();
    await page.locator('input[type=file]').setInputFiles({name:'Other.mp4',mimeType:'video/mp4',buffer:film});
    await page.locator('[name=rights]').check();
    await page.evaluate(()=>{window.line='full';window.calls.length=0;});
    await button('Replace and resubmit').click();
    await page.getByRole('alert').getByText(/private storage is full/).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.length),1);
    assert.equal(await button('Continue upload').count(),0);
  } finally { await browser.close(); }
});

test('after closing, only someone whose work was sent in on time still gets a form, with that work alone', async () => {
  const script = await bundleFestival(shell, {
    './FestivalDetail': 'export const FestivalDetail=()=>null;',
    './FestivalPerks': 'export const useGiftOpened=()=>false;',
  });
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({offline:true});
    page.setDefaultTimeout(4500);
    await page.clock.setFixedTime(new Date('2027-01-13T12:00:00+08:00'));
    await page.addScriptTag({content:script});
    const button = name => page.getByRole('button',{name,exact:true});
    const early = {id:'early',title:'January',work:'pack:snow',author:'Editor',description:'A view',state:'pending',tier:null,credits:0};
    await page.evaluate(entry => { window.state = {open:false,late:false,entries:[entry],works:[]}; window.view('contribute'); }, early);
    await page.getByText('January').waitFor();
    assert.equal(await page.locator('form').count(), 0);
    assert.equal(await button('Edit entry').count(), 0);
    assert.equal(await button('Add another').count(), 0);

    await page.evaluate(entry => {
      window.view(null);
      window.state = {open:true,late:true,entries:[entry],works:[{id:'asset:mika/beat',kind:'asset',title:'Beat'}]};
    }, early);
    await page.evaluate(() => window.view('contribute'));
    await button('Add another').click();
    // The entry made in time stays as it is.
    assert.equal(await button('Edit entry').count(), 0);
    await page.getByText(/You sent this work in on time/).waitFor();
    assert.equal(await button('Publish to Community').count(), 0);
    await button('Published asset or tool').click();
    const options = page.getByRole('listbox',{name:'Published asset or tool'});
    assert.deepEqual(await options.getByRole('option').allTextContents(), ['Choose an asset or tool','Asset · Beat']);
    await options.getByRole('option',{name:'Asset · Beat'}).click();
    await page.locator('[name=author]').fill('Mika');
    await page.locator('[name=description]').fill('A beat for the new year');
    await page.locator('input[name=rights]').check();
    await button('Submit for review').click();
    await page.getByRole('status').filter({hasText:'before Jan 18'}).waitFor();
    assert.equal(await page.evaluate(() => window.calls.find(c=>c.method==='POST').body.work), 'asset:mika/beat');
  } finally { await browser.close(); }
});

test('a selection and a returned entry are told by the activity, with the reason and no credits', async () => {
  const words = new URL('../../packages/openfilm/studio/ui/src/i18n/index.ts', import.meta.url).pathname;
  const review = new URL('../../packages/openfilm/studio/ui/src/lib/community-review.ts', import.meta.url).pathname;
  const contest = (id, outcome, note) => ({id,kind:'contest',actor:{handle:'openfilm',name:'openfilm',avatar:null},
    contest:{activity:'ny27-joint',title:{en:'2027 New Year Film','zh-CN':'2027 新年联合电影'},outcome,...(note ? {note} : {})},
    createdAt:'2027-01-18T00:00:00.000Z',read:false});
  const script = await bundleFestival(`
    import {createRoot} from 'react-dom/client';
    import {NotificationsButton} from '../Notifications';
    createRoot(document.body.appendChild(document.createElement('main'))).render(<div style={{marginTop:600}}><NotificationsButton/></div>);
  `, {
    '@/i18n': `export * from ${JSON.stringify(words)};`,
    '@/i18n/social': 'export const socialWords=()=>key=>key;',
    '@/lib/community-review': `export * from ${JSON.stringify(review)};`,
    '@/lib/relative-time': 'export const ago=()=>"now";',
    '@/lib/host': 'export const studioHost=undefined;',
    '@/lib/activities': `export const inLanguage=(words,language)=>words[language]??words.en??'',openActivity=id=>window.opened.push(id),activityPicture=null,withoutPicture=null;`,
    '@/lib/community-notifications': `
      const told = {list:window.list,unread:window.list.length,signedIn:true};
      export const useNotifications=()=>told, loadNotifications=async()=>{}, markNotificationsRead=async()=>{},
        isActivity=()=>true, noticesOf=()=>({all:window.list,unread:window.list.length});
    `,
    '@/lib/community-service': 'export const useCommunityService=()=>"ready";',
    '@/lib/plugins-window': 'export const openPlugins=()=>{},openExample=()=>{},showPluginsLine=()=>{};',
    './library/social/store': 'export const extended=()=>false,useOwner=()=>"local";',
  });
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({offline:true,locale:'en-US'});
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.evaluate(list => { window.list = list; window.opened = []; },
      [contest('n1','selected'), contest('n2','returned','Longer than two seconds.')]);
    await page.addScriptTag({content:script});
    await page.locator('[data-notifications-bell]').click();
    const panel = page.locator('[data-notifications-panel]');
    const told = await panel.innerText();
    assert.match(told, /Your entry was selected for 2027 New Year Film/);
    assert.match(told, /Your entry in 2027 New Year Film was returned/);
    assert.match(told, /Longer than two seconds\./);
    assert.doesNotMatch(told, /credit|undefined|notifications\./i);
    await panel.getByText(/was returned/).click();
    assert.deepEqual(await page.evaluate(() => window.opened), ['ny27-joint']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
