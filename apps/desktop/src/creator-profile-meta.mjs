// Runs only in the isolated document. Do not read post authors, suggested
// accounts, cookies, forms or application state. An unproven identity is skipped.
export function metaBadge(route, { one, visible, label, photo, forbidden }) {
  const onScreen = el => {
    if (!visible(el) || forbidden(el) || el.closest('[inert],[aria-hidden=true],[role=dialog],[role=menu],[role=listbox]')) return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  };
  if ([...document.querySelectorAll('[role=dialog],[role=menu],[role=listbox]')].some(visible)) return null;

  if (route === 'facebook') {
    // Business Suite can show the administrator, the Page, other assets and an
    // Instagram account together. Only the Page tied to the selected asset
    // qualifies. Keep the numeric comparison inside this document.
    const ids = new URL(location.href).searchParams.getAll('asset_id');
    if (location.origin !== 'https://business.facebook.com' || ids.length !== 1 || !/^\d{5,22}$/.test(ids[0])) return null;
    const main = one(document, 'main,[role=main]');
    if (!main) return null;
    const links = [...main.querySelectorAll('a[href]')].filter(link => {
      if (!['https://www.facebook.com', 'https://facebook.com'].includes(link.origin) ||
          link.username || link.password || !onScreen(link)) return false;
      const id = new URL(link.href).searchParams.getAll('id');
      return link.pathname.replace(/\/$/, '') === '/' + ids[0] ||
        (link.pathname === '/profile.php' && id.length === 1 && id[0] === ids[0]);
    });
    const titles = links.filter(link => link.closest('h1,h2,[role=heading]') || one(link, 'h1,h2,[role=heading]'));
    if (titles.length !== 1) return null;
    const title = titles[0];
    const name = label(one(title, 'h1,h2,[role=heading]') ?? title);
    if (!name) return null;
    const images = links.map(link => one(link, 'img')).filter(Boolean);
    return { name, rect: photo(images.length === 1 ? images[0] : undefined) };
  }

  // Instagram and Threads identify the signed-in profile in their navigation.
  // Narrow layouts often collapse the control to a picture or a labelled SVG.
  const threads = route === 'threads';
  if (threads ? location.origin !== 'https://www.threads.com' :
    route !== 'instagram' || location.origin !== 'https://www.instagram.com') return null;
  const profile = /^(?:(?:my|your) profile|profile|个人主页|个人资料|個人檔案|個人主頁|プロフィール|프로필|perfil|mi perfil)$/i;
  const handleOf = link => {
    if (link.origin !== location.origin || link.username || link.password) return;
    const value = link.pathname.match(threads ? /^\/@([\w.]{1,30})\/?$/ : /^\/([\w.]{1,30})\/?$/)?.[1];
    if (!value || /^\.|\.$|\.\./.test(value)) return;
    if (!threads && /^(accounts|about|direct|explore|notifications|p|reel|reels|stories|settings|threads|tv|create)$/i.test(value)) return;
    return value;
  };
  const inNavigation = link => {
    if (link.closest('main,[role=main],footer')) return false;
    if (link.closest('nav,[role=navigation]')) return true;
    // Some desktop layouts render the sidebar with plain divs. Require a
    // shared rail with both Home and a second platform-specific destination.
    const other = threads ? 'a[href="/activity"],a[href="/search"]' : 'a[href^="/direct/"],a[href^="/explore/"]';
    for (let box = link.parentElement; box && box !== document.body; box = box.parentElement) {
      if (box.querySelector('main,[role=main],article,[role=feed]')) break;
      if (one(box, 'a[href="/"]') && box.querySelector(other)) return true;
    }
    return false;
  };
  const matches = [...document.querySelectorAll('a[href]')].filter(link => {
    const handle = handleOf(link);
    if (!handle || !inNavigation(link) || !onScreen(link)) return false;
    const alt = one(link, 'img')?.alt || '';
    return [link.getAttribute('aria-label'), link.querySelector('svg[aria-label]')?.getAttribute('aria-label'), label(link)]
      .some(text => text && profile.test(text.trim())) ||
      (/profile picture|头像|大頭貼|プロフィール写真|프로필 사진|foto del perfil/i.test(alt) &&
        alt.toLowerCase().split(/[^\w.]+/).includes(handle.toLowerCase()));
  });
  if (matches.length !== 1) return null;
  const own = matches[0];
  const handle = handleOf(own);
  const path = location.pathname.replace(/\/$/, '');
  if (path && (threads || path !== '/accounts/edit') && path.toLowerCase() !== own.pathname.replace(/\/$/, '').toLowerCase()) return null;
  let name = '@' + handle;
  let image = one(own, 'img');
  if (path && path !== '/accounts/edit') {
    const header = one(document, 'main header,[role=main] header');
    const edit = header && [...header.querySelectorAll('a[href="/accounts/edit/"],button,[role=button]')].some(button =>
      /^(?:Edit profile|编辑个人资料|编辑主页|編輯個人檔案|プロフィールを編集|프로필 편집|Editar perfil)$/i.test(label(button)));
    if (edit) {
      const heading = label(one(header, 'h1,[role=heading][aria-level="1"]'));
      if (heading && heading.toLowerCase() !== handle.toLowerCase()) name = heading;
      image = one(header, 'img') ?? image;
    }
  }
  // A Threads sidebar may have only a Profile icon. Pair it with the exact
  // same visible self-link in the composer, never the first picture in a feed.
  if (!image && threads) {
    const same = [...document.querySelectorAll('a[href]:has(img)')].filter(link =>
      handleOf(link) === handle && onScreen(link) && !link.closest('[data-pressable-container],article,[role=feed]'));
    if (same.length === 1) image = one(same[0], 'img');
  }
  return { name, rect: photo(image) };
}
