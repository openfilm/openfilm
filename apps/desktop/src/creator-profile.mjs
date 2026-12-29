import { channelGates } from './creator-profile-cn.mjs';

// This predicate runs in both the main process and the page's isolated world.
// Only explicitly supported pages qualify. On social home feeds the reader is
// limited to the signed-in person's navigation or their own profile card.
export function profileRoute(address) {
  const url = new URL(address);
  // A plain traffic source is common after sign-in. Other login, callback
  // and challenge URLs remain off limits, including for manual selections.
  const query = url.search.replace(/([?&])(?:from|source)=login(?=&|$)/g, '$1');
  if (url.username || url.password || /login|signin|passport|oauth|captcha|verify|verification|checkpoint|challenge|password|qrcode|token|callback|authorize/i.test(url.pathname + url.hash + query)) return 'blocked';
  const path = url.pathname.replace(/\/$/, '');
  if (url.origin === 'https://creator.douyin.com' && path === '/creator-micro/home') return 'douyin';
  if (url.origin === 'https://creator.xiaohongshu.com' && path === '/new/home') return 'xiaohongshu';
  if (url.origin === 'https://member.bilibili.com' && (!path || path === '/platform/home')) return 'bilibili';
  switch (url.origin) {
    case 'https://channels.weixin.qq.com':
      if (['', '/platform', '/platform/home', '/platform/index', '/index'].includes(path)) return 'weixin';
      break;
    case 'https://cp.kuaishou.com':
      if (path === '/profile') return 'kuaishou';
      break;
    case 'https://www.tiktok.com':
      if (['', '/foryou', '/following', '/tiktokstudio', '/tiktokstudio/home'].includes(path)) return 'tiktok';
      break;
    case 'https://www.instagram.com':
      if (!path || path === '/accounts/edit' || /^\/[\w.]{1,30}$/.test(path)) return 'instagram';
      break;
    case 'https://business.facebook.com':
      if (!path || path === '/latest/home') return 'facebook';
      break;
    case 'https://www.threads.com':
      if (!path || /^\/@[\w.]{1,30}$/.test(path)) return 'threads';
      break;
    case 'https://x.com':
      if (!path || path === '/home') return 'x';
      break;
    case 'https://www.linkedin.com':
      if (!path || path === '/feed') return 'linkedin';
      break;
    case 'https://www.pinterest.com':
      if (!path || path === '/business/hub') return 'pinterest';
      break;
  }
  if (/^https:\/\/space\.bilibili\.com\/[1-9]\d{0,19}\/?$/.test(address)) return 'space';
}

// Only bundled selectors, code and a route identifier enter the isolated
// world. Re-evaluate the route there to catch a navigation during dispatch.
export function profileScript(reader, route, x, y) {
  const gates = route === 'weixin' ? channelGates : null;
  return '(' + profileBadge + ').bind(null, ' + reader + ', ' + JSON.stringify(route) +
    ', (' + profileRoute + ')(location.href), ' + JSON.stringify(gates) + ')(' + (x === undefined ? '' : x + ',' + y) + ')';
}

// Serialized into an isolated world. Only the name and bounds of a visible
// thumbnail can leave the page. The Bilibili entry returns a boolean hint only.
export function profileBadge(reader, expected, route, gates, x, y) {
  if (route === 'blocked' || route !== expected) return null;
  const manual = x !== undefined;
  const visible = node => node instanceof HTMLElement && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  if (route === 'weixin') {
    if (manual || !gates) return null;
    if ([...document.querySelectorAll(gates.login)].some(visible)) return { waiting: true };
    if ([...document.querySelectorAll(gates.choose)].some(visible)) return { waiting: true, choosing: true };
  }
  const blocked = 'input,textarea,select,form,[contenteditable],[role=textbox],iframe,canvas,video,[class*="captcha" i],[class*="qrcode" i],[class*="qr-code" i],[class*="login" i],[class*="verify" i]';
  const challenge = 'input[type=password],input[autocomplete="one-time-code"],[class*="captcha" i],[class*="qrcode" i],[class*="qr-code" i]';
  const unrelated = 'article,[role=article],[role=feed],main li,[class*="comment" i],[class*="reply" i]';
  // Bilibili labels the entire dashboard body "risk-captcha-adapt" even
  // without a challenge. Keep checking every child, including real dialogs.
  const shell = route === 'bilibili' ? document.querySelector('body.cc-layout-v2.risk-captcha-adapt') : null;
  const biliGate = '.geetest_panel, .bili-mini-login, .bili-login, .login-panel, .sms-verify, .base-verify, iframe[src*="passport.bilibili.com/login"]';
  if ([...document.querySelectorAll(route === 'bilibili' ? challenge + ',' + biliGate : challenge)]
    .some(el => el !== shell && visible(el))) return manual ? null : { waiting: true };
  const forbidden = el => {
    const match = el.closest(blocked + ',' + unrelated);
    return match && match !== shell;
  };
  const one = (node, selector) => {
    if (!node) return;
    const items = [...node.querySelectorAll(selector)].filter(visible);
    return items.length === 1 ? items[0] : undefined;
  };
  const label = node => {
    if (!visible(node) || forbidden(node) || node.querySelector(blocked)) return;
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (!hit || !node.contains(hit)) return;
    const value = node.innerText.trim();
    if (value && value.length <= 48 && !/[\p{Cc}\p{Cf}]/u.test(value)) return value;
  };
  let sameImage = false;
  const photo = img => {
    if (!(img instanceof HTMLImageElement) || forbidden(img) ||
        !img.complete || !img.naturalWidth || !visible(img)) return;
    const box = img.getBoundingClientRect();
    const rect = { x: Math.ceil(box.left), y: Math.ceil(box.top), width: Math.floor(box.width), height: Math.floor(box.height) };
    if (rect.x < 0 || rect.y < 0 || box.right > innerWidth || box.bottom > innerHeight ||
        rect.width < 16 || rect.width > 128 || rect.height < 16 || rect.height > 128 || Math.abs(rect.width - rect.height) > 2) return;
    for (const u of [0.2, 0.5, 0.8]) for (const v of [0.2, 0.5, 0.8]) {
      const top = document.elementFromPoint(rect.x + rect.width * u, rect.y + rect.height * v);
      if (top === img) continue;
      // Bilibili puts a transparent edit link over the owner's avatar.
      if (route === 'space' && top?.matches('.space-avatar > a.change-btn') &&
          top.parentElement === img.closest('.space-avatar') && getComputedStyle(top).opacity === '0') continue;
      return;
    }
    // Compare image sources only in this document's isolated world. Animated
    // images and decorations may change pixels between preview and confirmation.
    if (!manual && img.currentSrc) {
      sameImage = globalThis.openFilmPreviewImage === img.currentSrc;
      globalThis.openFilmPreviewImage = img.currentSrc;
    }
    return rect;
  };

  if (!manual && reader) {
    const result = reader(route, { one, visible, label, photo, forbidden });
    return result && { name: result.name, rect: result.rect, sameImage };
  }

  if (route === 'space') {
    // A public space alone is never proof of ownership. Check the signed-in
    // header link(s) and owner-only controls without exporting an ID or URL.
    const links = [...document.querySelectorAll('.header-avatar-wrap a[href]')]
      .filter(a => a.origin === location.origin);
    const main = one(document, '.header-upinfo .upinfo__main');
    if (!links.length || !links.every(a => a.pathname.replace(/\/$/, '') === location.pathname.replace(/\/$/, '')) ||
        !one(document, '.header-upinfo .toutu-editor-trigger') || !one(main, '.header-sign .editable')) return null;
    const text = one(main, '.upinfo-detail__top > .nickname');
    const img = one(main, '.upinfo-avatar .b-avatar__layer.center img');
    if (manual && ![text, img?.closest('.space-avatar')].some(el => el?.contains(document.elementFromPoint(x, y)))) return null;
    return { name: label(text), rect: photo(img), sameImage };
  }
  if (!manual) {
    if (route === 'bilibili') {
      const link = one(document, '.cc-header-v2 .cc-header-v2__user a.cc-header-v2__avatar, .header .right-block a.avatar:not(.header-hidden)');
      const img = one(link, 'img');
      // The avatar can point directly at a numeric space. Only use it as a hint. Always go
      // through the fixed self-space address and verify ownership there, even if images are off.
      if (img && /^https:\/\/space\.bilibili\.com\/(?:[1-9]\d{0,19}\/?)?(?:\?spm_id_from=[\w.-]+)?$/.test(link.href)) return { ownSpace: true };
    }
    if (route === 'douyin') {
      const stats = one(document, '#guide_home_fans')?.parentElement;
      if (!stats || one(document, '#guide_home_following')?.parentElement !== stats) return null;
      const content = stats.parentElement;
      const header = one(content, ':scope > [class^="header-"]');
      const id = one(header, ':scope > [class^="unique_id-"]');
      if (!/^抖音号\s*[:：]/.test(id?.innerText.trim())) return null;
      const left = one(header, ':scope > [class^="left-"]');
      const text = one(left, ':scope > [class^="name-"], button[class^="account-trigger-"] > [class^="name-"]');
      const img = one(content.parentElement, ':scope > [class^="avatar-"] > img');
      return { name: label(text), rect: photo(img), sameImage };
    }
    if (route === 'xiaohongshu') {
      const top = one(document, '#header-area .user-info');
      const base = one(document, '.home-card-wrapper .personal > .base');
      if (document.querySelectorAll('#header-area .user-info, .home-card-wrapper .personal > .base').length > 2) return null;
      const title = label(one(top, ':scope > span.name-box'));
      const card = label(one(base, ':scope > .text .account-name'));
      if (top && base && (!title || title !== card)) return null;
      const rect = photo(one(base, ':scope > .avatar > img')) ?? photo(one(top, ':scope > img.user_avatar'));
      return { name: card || title, rect, sameImage };
    }
    return null;
  }

  // Manual fallback is point-based, not a search for authors anywhere on the page.
  const hit = document.elementFromPoint(x, y);
  if (!visible(hit) || forbidden(hit)) return null;
  // Some navigation badges have no avatar class (e.g. an unlabelled image
  // inside the profile link). Allow the person to pick that exact image.
  if (reader && hit instanceof HTMLImageElement && hit.closest(
    '[data-testid=SideNav_AccountSwitcher_Button], [data-test-id=header-profile], [data-e2e=nav-profile], ' +
    'nav a[href], [role=navigation] a[href], .profile-card-member-details, .feed-identity-module__actor-meta'
  )) return { rect: photo(hit) };
  const badge = hit.closest('[class*="user-info" i],[class*="userinfo" i],[class*="account" i],[class*="profile" i],[data-testid="SideNav_AccountSwitcher_Button"],[data-e2e="profile-icon"],header,nav,aside,[role=navigation],[role=banner],.cc-header-v2__user,.finder-info-container,.home-card-wrapper .personal > .base,[class^="container-"]:has(#guide_home_fans)');
  if (!badge || !visible(badge)) return null;
  const names = '[class*="nickname" i],[class*="user-name" i],[class*="username" i],[class*="account-name" i],[class*="profile-name" i],[data-e2e="profile-name"],.finder-nickname,#side-bar .side-bar-footer .account-info > .name,.user-info-name,.name-box,[class^="left-"] [class^="name-"]';
  const faces = 'img[class*="avatar" i],[class*="avatar" i] img,img[class*="head-img" i],[data-e2e="profile-icon"] img,img[alt*="头像"],img[alt*="profile photo" i],img[alt*="profile picture" i],img.global-nav__me-photo';
  const image = hit.closest(faces) ?? hit.closest('[class*="avatar" i]')?.querySelector(faces);
  const text = hit.closest(names);
  if (!image && !text) return null;
  const box = badge.getBoundingClientRect();
  const homeCard = (route === 'douyin' && badge.matches('[class^="container-"]:has(#guide_home_fans)')) ||
    (route === 'xiaohongshu' && badge.matches('.home-card-wrapper .personal > .base'));
  const adjacent = selector => homeCard || (box.width <= 360 && box.height <= 180) ? one(badge, selector) : undefined;
  return { name: label(text ?? adjacent(names)), rect: photo(image ?? adjacent(faces)) };
}
