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
    if (body) Object.assign(window.state.entries[0],body);
    return Response.json(window.state);
  };
  window.calls = [];
`;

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
    const list = page.locator('select[name=work]');
    await page.evaluate(() => {
      window.state = {open:true,entries:[{id:'match',title:'January',work:'pack:snow',author:'Editor',description:'A view',state:'returned',tier:null,credits:0}],
        works:[{id:'pack:snow',title:'Snow'},{id:'skill:frames',title:'Frames'}]};
      window.view('contribute');
    });
    await button('Edit entry').click();
    assert.ok(await list.isDisabled());
    assert.equal(await list.inputValue(), 'pack:snow');
    await page.locator('input[name=rights]').check();
    await button('Replace and resubmit').click();
    await button('Add another').click();
    assert.equal(await page.evaluate(() => window.calls.find(c=>c.method==='POST').body.work), 'pack:snow');
    assert.deepEqual(await list.locator('option').allTextContents(), ['Choose a work','Frames']);
    await page.locator('[name=description]').fill('Draft for Frames');
    await button('Publish a skill').click();
    await page.locator('dialog').waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(() => window.publish), ['code','skill']);
    await page.evaluate(() => window.view('contribute'));
    await button('Add another').click();
    assert.equal(await page.locator('[name=description]').inputValue(), 'Draft for Frames');
    await page.evaluate(() => window.state.works.push({id:'plugin:cuts',title:'Cuts'}));
    await button('Refresh works').click();
    await list.selectOption('plugin:cuts');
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
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
