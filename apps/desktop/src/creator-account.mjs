import { ACCOUNT_PREVIEW, ADD_ACCOUNT, BILIBILI_SIGN_IN, CHANNELS_SIGN_IN, UPDATE_ACCOUNT } from './i18n/creator-browser.mjs';
import { profileRoute, profileScript } from './creator-profile.mjs';
import { domesticBadge } from './creator-profile-cn.mjs';
import { metaBadge } from './creator-profile-meta.mjs';
import { globalBadge } from './creator-profile-global.mjs';

const member = 'https://member.bilibili.com/';
const space = 'https://space.bilibili.com/';
const readers = new Map([
  ['weixin', domesticBadge], ['kuaishou', domesticBadge],
  ['instagram', metaBadge], ['facebook', metaBadge], ['threads', metaBadge],
  ['x', globalBadge], ['linkedin', globalBadge], ['tiktok', globalBadge], ['pinterest', globalBadge],
]);

function eligible(site, page) {
  if (page.isDestroyed() || page.isLoadingMainFrame?.() || page.isCrashed?.()) return false;
  const address = page.getURL();
  if (!address || !URL.canParse(address) || site.login(address)) return false;
  const route = profileRoute(address);
  if (route === 'blocked') return false;
  if (site.homeUrl === member && route === 'space') return true;
  return new URL(address).origin === new URL(site.homeUrl).origin;
}

export async function selectProfile(site, page, x, y, live) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0) return;
  return readProfile(site, page, live, x, y);
}

async function readProfile(site, page, live, x, y, previous) {
  if (!live() || !eligible(site, page)) return;
  const address = page.getURL();
  const route = profileRoute(address);
  const automatic = x === undefined;
  if (automatic && (!route || (site.platform && site.platform !== (route === 'space' ? 'bilibili' : route)))) return;
  const valid = () => live() && eligible(site, page) && page.getURL() === address && page.getZoomFactor() === 1;
  if (!valid()) return;
  const code = profileScript(readers.get(route) ?? null, route, x, y);
  const read = () => page.executeJavaScriptInIsolatedWorld(1249, [{ code }]);
  const { name, rect, ownSpace, sameImage, waiting, choosing } = await read() ?? {};
  if (!valid()) return;
  if (automatic && waiting === true) return { waiting: true, choosing: choosing === true };
  if (automatic && route === 'bilibili') return ownSpace === true ? { ownSpace: true } : undefined;
  const selected = {};
  if (typeof name === 'string' && name.trim() && name.length <= 48 && !/[\p{Cc}\p{Cf}]/u.test(name)) selected.name = name.trim();
  if (automatic && !selected.name) return;
  if (rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) &&
      rect.x >= 0 && rect.y >= 0 && rect.width >= 16 && rect.width <= 128 && rect.height >= 16 && rect.height <= 128 && Math.abs(rect.height - rect.width) <= 2) {
    if (previous?.avatar && sameImage && previous.name === selected.name) return previous;
    // Crop just the visible thumbnail. Recheck the badge after the asynchronous
    // capture to discard a navigation, overlay, layout shift or account switch.
    const photo = await page.capturePage(rect).catch(() => null);
    if (!valid()) return;
    const checked = await read();
    if (!valid() || (automatic && checked?.sameImage === false) || checked?.name !== name || JSON.stringify(checked?.rect) !== JSON.stringify(rect)) return;
    if (photo && !photo.isEmpty()) {
      const png = photo.resize({ width: 64, height: 64 }).toPNG();
      if (png.length && png.length <= 32 * 1024) selected.avatar = 'data:image/png;base64,' + png.toString('base64');
    }
  }
  if (selected.name || selected.avatar) return selected;
}

// Connecting records a person's choice of browser partition. A preview never
// proves login, grants API permissions or provides a platform identifier.
export async function connectCreator({ site, browser, task, language, live, update = false }) {
  const words = ADD_ACCOUNT[language] ?? ADD_ACCOUNT.en;
  const [start, add, pick, picking, cancel, retry, reset, photo, signIn] = words;
  const [intro, finish, notFound] = update ? UPDATE_ACCOUNT[language] ?? UPDATE_ACCOUNT.en : [start, add, retry];
  const [waiting, checking, opening, skip, missing, manual] = ACCOUNT_PREVIEW[language] ?? ACCOUNT_PREVIEW.en;
  const unavailable = update ? missing : skip;
  const channels = site.platform === 'weixin';
  const [scan, chooseChannel, noChannel, checkAgain] = CHANNELS_SIGN_IN[language] ?? CHANNELS_SIGN_IN.en;
  const page = await browser.open(site.homeUrl);
  if (!live()) return { status: 'cancelled' };
  const auto = site.platform !== 'youtube' && typeof page.executeJavaScriptInIsolatedWorld === 'function';
  let turn = 0;
  let timer, deadline, spaceDeadline;
  let visitedSpace = false;
  const stop = () => {
    turn++;
    clearTimeout(timer);
    clearTimeout(deadline);
    page.removeListener('before-mouse-event', point);
    page.removeListener('did-stop-loading', discover);
  };
  const begin = () => {
    stop();
    const version = turn;
    return () => version === turn && live() && !page.isDestroyed();
  };
  const detect = (current, previous) => readProfile(site, page, current, undefined, undefined, previous).catch(() => undefined);

  // The same document can show a QR code, the operator's account picker,
  // then the actual channel. Never offer a generic account or manual pick
  // in this flow. A retry stays in the existing account's window.
  function channelHint(current, text) {
    browser.toolbar({ text, action: checkAgain, async onAction() {
      if (!current()) return;
      if (!site.login(page.getURL()) || !browser.recheckWeixin) return discover();
      const active = begin();
      browser.toolbar({ text: checking });
      await browser.recheckWeixin().catch(() => false);
      if (active()) discover();
    } });
  }

  function watchChannel(current) {
    browser.toolbar({ text: checking });
    let previous, remaining = 12;
    const probe = async () => {
      const found = await detect(current);
      if (!current()) return;
      clearTimeout(deadline);
      // A visible name is enough even if the thumbnail cannot load.
      if (found?.name) return prompt(intro, found, true);
      const hint = found?.waiting ? (found.choosing ? chooseChannel : scan) : noChannel;
      if (hint !== previous) channelHint(current, hint);
      previous = hint;
      // Keep watching a known gate until dismissed. An unrecognized layout
      // gets a bounded grace period for a late SPA render, then manual retry.
      if (found?.waiting || --remaining) timer = setTimeout(probe, 1500);
    };
    deadline = setTimeout(() => { if (current()) channelHint(current, noChannel); }, 4000);
    timer = setTimeout(probe, 250);
  }

  function waitForSignIn(current, retrying = false) {
    if (site.homeUrl !== member || !site.login(page.getURL()) || !browser.recheckBilibili) return browser.toolbar({ text: waiting });
    const [hint, action, checkingLogin, retryHint] = BILIBILI_SIGN_IN[language] ?? BILIBILI_SIGN_IN.en;
    browser.toolbar({
      text: retrying ? retryHint : hint, action,
      async onAction() {
        if (!current()) return;
        const active = begin();
        browser.toolbar({ text: checkingLogin });
        const returned = await browser.recheckBilibili().catch(() => false);
        if (!active()) return;
        if (returned) discover();
        else waitForSignIn(active, true);
      },
    });
  }

  function prompt(text = intro, profile, preview = false, retryLate = false) {
    const current = begin();
    if (!current()) return;
    if (channels && !profile?.name) return channelHint(current, noChannel);
    const onPick = () => {
      if (!current()) return;
      if (channels) return discover();
      if (profile && (!preview || profile.avatar)) return prompt();
      if (!eligible(site, page)) return prompt(signIn);
      const active = begin();
      page.on('before-mouse-event', point);
      const cancelPick = () => { if (active()) prompt(text, profile, preview); };
      timer = setTimeout(cancelPick, 25_000);
      browser.toolbar({ text: picking, action: cancel, onAction: cancelPick });
    };
    // Slow SPA responses can outlive the initial wait. Keep the fallback usable
    // while the page settles, and stop as soon as the person makes a choice.
    if (retryLate) {
      let remaining = 12;
      const retry = async () => {
        const result = await detect(current);
        if (!current()) return;
        if (result?.waiting) return discover();
        if (result?.ownSpace && !visitedSpace) return openSpace();
        if (result?.name && result.avatar) return prompt(intro, result, true);
        if (--remaining) timer = setTimeout(retry, 2000);
      };
      timer = setTimeout(retry, 2000);
    }
    const choose = auto ? manual : pick;
    if (update && !profile) return browser.toolbar({ text, action: choose, onAction: onPick });
    browser.toolbar({
      text: profile?.name || (profile?.avatar ? photo : text), photo: profile?.avatar,
      pick: channels ? checkAgain : profile && (!preview || profile.avatar) ? reset : choose, onPick,
      action: finish,
      async onAction() {
        if (!current()) return;
        if (!eligible(site, page)) return prompt(signIn);
        const active = begin();
        if (!preview && auto && site.homeUrl === member && profileRoute(page.getURL()) === 'bilibili') {
          // A verification dialog can replace the underlying dashboard without a new navigation.
          deadline = setTimeout(discover, 3000);
          const latest = await detect(active);
          if (!active()) return;
          if (latest?.waiting || !eligible(site, page)) return discover();
        }
        if (preview) {
          // The SPA may have switched accounts without navigating. Only save
          // what the person actually saw, and ask again if the badge changed.
          deadline = setTimeout(() => prompt(unavailable), 3000);
          const latest = await detect(active, profile);
          if (!active()) return;
          if (latest?.waiting) return discover();
          if (!latest?.name) return prompt(unavailable);
          if (latest.name !== profile.name || latest.avatar !== profile.avatar) return prompt(intro, latest, true);
        }
        stop();
        task.resolve({ status: 'connected', ...(profile ? { profile } : {}) });
      },
    });
  }

  function point(event, mouse) {
    if (mouse.button !== 'left' || !['mouseDown', 'mouseUp'].includes(mouse.type)) return;
    event.preventDefault();
    if (mouse.type !== 'mouseUp') return;
    const current = begin();
    timer = setTimeout(() => prompt(notFound), 3000);
    void selectProfile(site, page, mouse.x, mouse.y, current).catch(() => null).then(result => {
      if (current()) prompt(notFound, result);
    });
  }

  async function openSpace() {
    const current = begin();
    visitedSpace = true;
    browser.toolbar({ text: opening });
    // A navigation can commit before its resources finish loading. Keep the
    // deadline through did-navigate until the new document is ready to inspect.
    spaceDeadline = setTimeout(returnToCenter, 12_000);
    try { await browser.openOwnSpace(); }
    catch { if (current()) returnToCenter(); }
  }

  function failed(_event, code, _description, _url, main) {
    if (main && code !== -3 && spaceDeadline) returnToCenter();
  }

  // A failed redirect or a space without proof of ownership must not leave
  // the user selecting a stranger's details. Go back once, without a loop.
  function returnToCenter() {
    clearTimeout(spaceDeadline);
    spaceDeadline = undefined;
    if (!live() || page.isDestroyed()) return;
    const current = begin();
    browser.toolbar({ text: unavailable });
    void browser.open(site.homeUrl, { force: true }).catch(() => {
      if (current()) browser.toolbar({ text: signIn });
    });
  }

  function discover() {
    if (!live() || page.isDestroyed()) return;
    if (!auto) return prompt();
    const current = begin();
    // Electron may emit did-finish-load before isLoadingMainFrame() clears,
    // especially when the site replaces the URL as it mounts its homepage.
    if (page.isLoadingMainFrame?.()) {
      page.once('did-stop-loading', discover);
      return;
    }
    clearTimeout(spaceDeadline);
    spaceDeadline = undefined;
    const address = page.getURL();
    const inSpace = address.startsWith(space);
    const route = URL.canParse(address) && profileRoute(address);
    if (channels) {
      if (route === 'weixin' && eligible(site, page)) return watchChannel(current);
      return channelHint(current, site.login(address) ? scan : noChannel);
    }
    if (!inSpace && !eligible(site, page)) return waitForSignIn(current);
    if (visitedSpace && !inSpace) return prompt(unavailable);
    if (!route && !inSpace && address !== site.homeUrl) return prompt();
    browser.toolbar({ text: inSpace ? opening : checking });
    let partial, gated = false;
    deadline = setTimeout(() => {
      if (!current()) return;
      if (inSpace && !partial) return returnToCenter();
      if (gated) {
        // Some sites keep their login dialog on the dashboard URL for the
        // entire QR sign-in. Resume when it disappears, even without a reload.
        browser.toolbar({ text: waiting });
        return;
      }
      prompt(unavailable, partial, !!partial, !!route);
    }, inSpace ? 8500 : 4000);
    const probe = async () => {
      const found = await detect(current);
      if (!current()) return;
      if (found?.waiting) {
        if (!gated) browser.toolbar({ text: waiting });
        gated = true;
        partial = undefined;
        timer = setTimeout(probe, 1500);
        return;
      }
      if (gated) return discover();
      if (found?.ownSpace && !visitedSpace) return openSpace();
      if (found?.name && found.avatar) return prompt(intro, found, true);
      partial = found?.name ? found : undefined;
      timer = setTimeout(probe, 450);
    };
    timer = setTimeout(probe, 250);
  }

  function navigate(_event, _url, main) {
    if (main !== false) discover();
  }
  function loading() {
    stop();
    if (live()) browser.toolbar({ text: visitedSpace ? opening : waiting });
  }
  page.on('did-navigate', auto ? loading : discover);
  if (auto) {
    page.on('did-finish-load', discover);
    page.on('did-fail-load', failed);
  }
  page.on('did-navigate-in-page', navigate);
  try {
    discover();
    return await task.promise;
  } finally {
    stop();
    clearTimeout(spaceDeadline);
    page.removeListener('did-fail-load', failed);
    page.removeListener('did-navigate', auto ? loading : discover);
    page.removeListener('did-finish-load', discover);
    page.removeListener('did-navigate-in-page', navigate);
  }
}
