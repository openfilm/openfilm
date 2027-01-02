/** Exercise the real home deck, Events tab and activity cache without a Studio instance or network access. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const source = fileURLToPath(new URL('../../packages/openfilm/studio/ui/src/lib/', import.meta.url));
const real = file => 'export * from ' + JSON.stringify(source + file + '.ts');
const start = Date.parse('2027-01-02T10:00:00+08:00');
const review = Date.parse('2027-01-11T00:00:00+08:00');
const item = (id, state = 'on', extra = {}) => ({
  id, title:{en:id}, text:{}, reward:{}, body:{}, from:'2026-12-29', until:null, closes:null,
  prizes:[{credits:10,places:1}], winners:[], picture:false, judging:3, state, running:state === 'on', ...extra,
});
let browser, script;
before(async () => {
  script = await bundleFestival(`
    import { createRoot } from 'react-dom/client';
    import { Starters } from '../chat-home/Starters';
    import { ActivityTab } from '../chat-home/ActivityTab';
    import { ActivitiesPage } from '../library/ActivitiesPage';
    import { ActivityPage } from '../library/ActivityPage';
    import GuestCatalog from './GuestCatalog';
    import { showFestival, useGuestPage } from './campaign';
    import { usePluginsWindow, closePlugins } from '@/lib/plugins-window';
    import { listsGrew } from '../../lib/community-live';
    window.openCatalog = () => showFestival('hub');
    window.closeActivity = closePlugins;
    window.unexpected = [];
    function Route() {
      const guest = useGuestPage(), { open, line } = usePluginsWindow();
      if (guest) return <GuestCatalog page={guest} en={false}/>;
      return open && line.startsWith('activity:') ? <ActivityPage id={line.slice('activity:'.length)}/> : null;
    }
    window.reloadList = listsGrew;
    window.reads = 0;
    window.fetch = async (url, init) => {
      if (url !== '/api/activities' || init.cache !== 'no-store') {window.unexpected.push(url); throw Error(url);}
      window.reads++;
      const items = window.items;
      if (items === 'pending') return new Promise(done => window.late = list => done(Response.json({activities:list})));
      if (items === 'offline') throw Error('offline');
      if (items === 'error') return new Response(null,{status:503});
      return Response.json({activities:items});
    };
    const root = createRoot(document.body.appendChild(document.createElement('main')));
    root.render(<><Starters things={{of:()=>({ name:'Tool' })}} hints={[]} hides={[]} sheets={{}} using={[]}/>
      <aside><ActivityTab/></aside><article><ActivitiesPage/></article><Route/></>);
  `, {
    '@/i18n':'export const useLanguage=()=>"zh-CN", useT=()=>key=>key;',
    '../i18n/index.ts':'export const lookup=key=>key;',
    '@/lib/activities':real('activities'),
    '@/lib/activity-cover':real('activity-cover'),
    '@/lib/activity-words':real('activity-words'),
    '@/lib/host':'export const studioHost={festivalStatus:async()=>window.statusReply};',
    '@/lib/plugins-window':real('plugins-window'),
    './host':'export const studioHost={};',
    './side-history':'export const sideHistory={};',
    './library-kinds':'export const COMMUNITY="",communityPlace=null,packPlace=null,spotNamed=null;',
    './sign-in-gate.ts':'export const requireAccount=()=>window.unexpected.push("sign-in");',
    './sign-in-gate':'export const requireAccount=()=>false,askedToSignIn=()=>{};',
    '@/lib/models':'export const CREDITS="credits";',
    '@/lib/home-cards':'export const useHomeCards=()=>({tools:[{id:"tool"}],models:[],activities:window.order}), offersFirst=(_,c)=>c, cardPicture=()=>"", offerNow=()=>null;',
    './use-thing':'export const runs=()=>null;',
    './ToolRail':'export const ToolRail=()=>null;',
    './FestivalPerks':'export const useGiftOpened=()=>false;',
    './festival-client':'export const useOwner=()=>null,useRecord=()=>({data:{winners:[]}});',
    './FestivalDetail':'export const FestivalDetail=()=>null;',
    '@/lib/film-pages':'export const useFilms=()=>window.activityFilms ?? [],filmEntry=film=>film.id;',
    '../chat-home/tools/PickList':'export const PickList=()=>null;',
    './ExamplePage':'export const useRemix=()=>({});',
    './FilmCard':'export const FilmCard=({film})=>film.title;',
    './MyWorks':'export const useMyWorks=()=>[];',
    '../festival/FestivalArt':'export const FestivalSlide=({id})=>id;',
    '../MenuSelect':'export const MenuSelect=()=>null;',
  });
  browser = await chromium.launch();
});
after(async () => browser?.close());

async function open(t, items, now=start, festival=false) {
  const page = await browser.newPage({ offline:true, timezoneId:'Asia/Shanghai', reducedMotion:'reduce' });
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  await page.clock.install({ time:now - 60_000 });
  await page.clock.pauseAt(now);
  await page.evaluate(({items, now, festival, start}) => {
    window.items = items;
    window.statusReply = festival === null ? null : {enabled:festival, freeChat:true, sale:true, startsAt:start, now};
    window.order = ['contest-1'];
  }, {items, now, festival, start});
  await page.addScriptTag({content:script});
  await page.waitForFunction(() => window.reads > 0);
  return {
    page, deck:page.locator('[data-home-activity]'),
    tile:id=>page.locator('aside [data-activity-open="' + id + '"]'),
    update:items=>page.evaluate(items=>{window.items=items; window.reloadList();},items),
    ids:()=>page.locator('aside [data-activity-open]').evaluateAll(els=>els.map(el=>el.dataset.activityOpen)),
  };
}

test('one startup request feeds both surfaces, retries unavailable Studio and ignores a superseded list', async t => {
  const {page,deck,update,tile} = await open(t, 'error');
  assert.equal(await page.evaluate(()=>window.reads),1);
  await page.evaluate(item=>window.items=[item],item('back'));
  await page.clock.runFor(2100);
  await tile('back').waitFor();
  assert.equal(await deck.getAttribute('data-home-activity'),'back');
  await update('offline');
  assert.equal(await deck.getAttribute('data-home-activity'),'back');
  await update([{}]);
  assert.equal(await deck.getAttribute('data-home-activity'),'back');
  await update('pending');
  await page.waitForFunction(()=>!!window.late);
  await page.evaluate(item=>{window.items=[item];window.dispatchEvent(new Event('online'));},item('new'));
  await tile('new').waitFor();
  await page.evaluate(old=>window.late([old]),item('old'));
  assert.equal(await deck.getAttribute('data-home-activity'),'new');
  await update([]);
  await deck.waitFor({state:'detached'});
  assert.equal(await tile('new').count(),0);
});

test('an empty startup index is rechecked while Home stays open, then the console order follows the latest edition', async t => {
  const {page,deck,tile} = await open(t, []);
  await page.evaluate(list=>window.items=list,[item('other'),item('contest-2'),item('contest-1','judging')]);
  await page.clock.runFor(6100);
  await tile('contest-1').waitFor();
  assert.equal(await deck.getAttribute('data-home-activity'),'contest-2');
  assert.equal(await page.locator('[data-activity-turn]').count(),0);
});

test('offline startup gives a retry in both lists without fabricating an event, then accepts recovery and explicit shutdown', async t => {
  const {page,deck,tile} = await open(t,[item('contest-1','judging')],start,null);
  const retry = page.getByRole('button',{name:'重试'});
  await tile('contest-1').waitFor();
  assert.equal(await retry.count(),2);
  assert.match(await page.locator('aside [role="status"]').innerText(),/无法连接新年创作节/);
  assert.equal(await deck.count(),0);
  assert.equal(await page.locator('[data-event]').count(),0);
  await page.evaluate(now=>{window.statusReply={enabled:true,startsAt:now,now,freeChat:false,sale:false};},start);
  await retry.first().evaluate(el=>el.click());
  await page.locator('aside [data-festival-phase="open"]').waitFor();
  assert.equal(await retry.count(),0);
  assert.equal(await deck.getAttribute('data-home-activity'),'film');
  assert.equal(await page.locator('[data-event="free"],[data-event="sale"]').count(),0);
  assert.equal(await page.locator('article [data-activities="judging"] [data-activity-open="contest-1"]').count(),1);
  await page.evaluate(()=>{window.statusReply={enabled:false};window.dispatchEvent(new Event('online'));});
  await deck.waitFor({state:'detached'});
  await page.evaluate(()=>{window.statusReply=null;window.dispatchEvent(new Event('offline'));});
  assert.equal(await retry.count(),0);
  assert.equal(await tile('contest-1').count(),1);
});

test('judging remains in the tab beyond two rows, never in the deck or its past-events fallback', async t => {
  const judged = item('contest-1','judging');
  const {page,deck,ids,tile,update} = await open(t,[item('one'),item('two'),judged,item('past','over')]);
  await tile('contest-1').waitFor();
  assert.deepEqual(await ids(),['one','two','contest-1','past']);
  await update([judged,item('past','over')]);
  await tile('past').waitFor();
  assert.equal(await deck.getAttribute('data-home-activity'),'past');
  assert.equal(await page.locator('[data-activity-turn]').count(),0);
  await update([judged]);
  await deck.waitFor({state:'detached'});
  assert.equal(await page.locator('[data-home-starters][data-alone]').count(),1);
  await tile('contest-1').evaluate(el=>el.click());
  await page.locator('[data-activity-page="contest-1"]').waitFor();
});

test('every past result and both judging editions open read-only from the tab and the signed-out festival catalog', async t => {
  const dates = {from:'2026-12-25',closes:'2027-01-01T00:00:00.000Z',judging:3};
  const judged = [
    item('2026-12-25-film-of-the-week-1','judging',{...dates,tag:'每周好片1',join:{by:'film',label:{}}}),
    item('2026-12-25-ambassador-1','judging',{...dates,tag:'宣传官1',join:{by:'post',label:{}},
      winners:[{prize:0,name:'Unpublished draft',film:null,link:null}]}),
  ];
  const past = Array.from({length:12},(_,i)=>item('past-'+i,'over',{winners:[{prize:0,name:'Winner '+i}]}));
  const {page,ids,tile,update} = await open(t,[...judged,...past],start,true);
  // The first contest has a listed entry, the second has none. Neither may leak through the judging page.
  const film = {id:'example:test/short',tags:[judged[0].tag],title:'Festival short'};
  await page.evaluate(film=>{window.activityFilms=[film];},film);
  const current = page.locator('[data-activity-page] [data-activity-schedule] [aria-current="step"]');
  const judgingSteps = new Map();
  await page.locator('aside [data-activities="over"]').waitFor();
  assert.deepEqual(await ids(),[...judged,...past].map(item=>item.id));
  for (const {id,state} of [...judged,past.at(-1)]) {
    for (const source of ['aside','dialog']) {
      if (source === 'dialog') await page.evaluate(()=>window.openCatalog());
      await page.locator(source+' [data-activity-open="'+id+'"]').evaluate(el=>el.click());
      await page.locator('[data-activity-page="'+id+'"][data-activity-state="'+state+'"]').waitFor();
      assert.equal(await page.locator('dialog[open],[data-activity-join],[data-activity-link]').count(),0);
      if (state === 'over') assert.match(await page.locator('[data-activity-winners]').innerText(),/Winner 11/);
      else {
        assert.equal(await current.count(),1);
        judgingSteps.set(id,await current.innerText());
        assert.equal(await page.locator('[data-activity-films],[data-activity-winners]').count(),0);
        assert.doesNotMatch(await page.locator('[data-activity-page]').innerText(),/activity\.noFilms|Festival short|Unpublished draft/);
      }
      await page.evaluate(()=>window.closeActivity());
    }
  }
  const published = judged.map((event,i)=>({...event,state:'over',
    winners:[{prize:0,name:'Winner '+i,film:i===0?film.id:null,link:null}]}));
  await update([...published,...past]);
  for (const {id,winners} of published) {
    await page.locator('aside [data-activities="over"] [data-activity-open="'+id+'"]').waitFor();
    await tile(id).evaluate(el=>el.click());
    const detail = page.locator('[data-activity-page="'+id+'"][data-activity-state="over"]');
    await detail.waitFor();
    assert.equal(await current.count(),1);
    assert.notEqual(await current.innerText(),judgingSteps.get(id));
    const winner = detail.locator('[data-activity-winners] [data-activity-winner="0"]');
    assert.ok((await winner.innerText()).includes(winners[0].film ? film.title : winners[0].name));
    await page.evaluate(()=>window.closeActivity());
  }
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[]);
});

test('offline expiry closes timed entries and local calendar days without reopening stale entries', async t => {
  const list = [item('timed','on',{closes:new Date(review - 1500).toISOString()}),item('day','on',{until:'2027-01-10'})];
  const {page,deck,tile,update} = await open(t,list,review - 3000);
  await tile('timed').waitFor();
  await page.evaluate(()=>window.items='offline');
  await page.clock.runFor(1600);
  assert.equal(await deck.getAttribute('data-home-activity'),'day');
  await page.clock.runFor(1500);
  await deck.waitFor({state:'detached'});
  await update(list);
  assert.equal(await deck.count(),0);
  assert.match(await tile('timed').textContent(),/activity.judging/);
  assert.match(await tile('day').textContent(),/activity.judging/);
});

test('festival review at Beijing midnight leaves the tab intact, live community cards stay, then results return', async t => {
  const judged = item('contest-1','judging');
  const {page,deck,tile,update} = await open(t,[item('other'),judged,item('ny27-film','judging')],review-1000,true);
  await page.locator('aside [data-festival-phase="open"]').waitFor();
  assert.equal(await deck.getAttribute('data-home-activity'),'film');
  await page.locator('aside [data-activities="judging"] [data-activity-open="contest-1"]').waitFor();
  assert.equal(await tile('ny27-film').count(),0);
  await page.evaluate(()=>window.statusReply=null);
  await page.clock.runFor(1100);
  await page.locator('aside [data-festival-phase="review"]').waitFor();
  assert.equal(await deck.getAttribute('data-home-activity'),'other');
  assert.equal(await page.locator('[data-activity-turn]').count(),0);
  await update([judged]);
  await deck.waitFor({state:'detached'});
  assert.equal(await page.locator('aside [data-event="film"]').count(),1);
  assert.equal(await tile('contest-1').count(),1);
  await page.evaluate(({now,start})=>{
    window.statusReply={enabled:true,startsAt:start,now};
    window.dispatchEvent(new Event('online'));
  },{now:review+7*86400000,start});
  await page.locator('aside [data-festival-phase="payout"]').waitFor();
  assert.equal(await deck.getAttribute('data-home-activity'),'film');
});
