/** Runs only inside the isolated profile reader. The current-account controls
 * are separate from the names, authors and recommendations in the feed. */
export function globalBadge(route, { one, visible, label, photo, forbidden }) {
  const usable = el => visible(el) && !forbidden(el) &&
    !el.closest('[inert],[aria-hidden=true],[role=dialog],[role=menu],[role=listbox],[data-testid=tweet],[data-test-id=pin]');
  const pathOf = link => {
    if (!usable(link) || link.origin !== location.origin || link.username || link.password) return '';
    return link.pathname.replace(/\/$/, '');
  };
  const anchor = node => node?.closest('a[href]') ?? one(node, 'a[href]');
  const unique = nodes => nodes.length === 1 ? nodes[0] : undefined;
  const result = (name, image) => name ? { name, rect: photo(image) } : null;

  if (route === 'x') {
    const banner = one(document, 'header[role=banner], header:has([data-testid=SideNav_AccountSwitcher_Button])');
    if (!usable(banner)) return null;
    const switches = [...banner.querySelectorAll('[data-testid=SideNav_AccountSwitcher_Button], button[aria-label], [role=button][aria-label]')]
      .filter(el => usable(el) && (el.dataset.testid === 'SideNav_AccountSwitcher_Button' ||
        /^(Account menu|账号菜单|帳號選單|アカウントメニュー|계정 메뉴|Menú de cuenta)$/i.test(el.ariaLabel)));
    const account = unique(switches);
    if (!account) return null;
    const links = [...banner.querySelectorAll('a[href]')].filter(a => usable(a) &&
      (a.dataset.testid === 'AppTabBar_Profile_Link' || /^(Profile|个人资料|個人資料|プロフィール|프로필|Perfil)$/i.test(a.ariaLabel)));
    const handle = /^\/(\w{1,15})$/.exec(pathOf(unique(links)))?.[1];
    if (!handle || /^(home|explore|settings|notifications|messages|i)$/i.test(handle)) return null;
    const spans = [...account.querySelectorAll('span:not(:has(span))')].filter(usable).map(label).filter(Boolean);
    const handles = spans.filter(s => /^@\w{1,15}$/.test(s));
    if (handles.some(s => s.toLowerCase() !== '@' + handle.toLowerCase())) return null;
    const name = handles.length && unique(spans.filter(s => !s.startsWith('@')));
    const image = one(account, '[data-testid^="UserAvatar-Container-"] img') ??
      unique([...account.querySelectorAll('img')].filter(img => usable(img) && img.getBoundingClientRect().width >= 24));
    return result(name || '@' + handle, image);
  }

  if (route === 'tiktok' || route === 'pinterest') {
    // Only use the handle from the site's own profile shortcut, never an
    // arbitrary /@name link, a suggested user or a pin's attribution.
    const tik = route === 'tiktok';
    const selector = tik
      ? '[data-e2e="nav-profile"], [data-e2e="profile-icon"], [data-e2e="nav-profile-avatar"]'
      : '[data-test-id="header-profile"]';
    const entries = [...document.querySelectorAll(selector)].filter(el => usable(el) &&
      !el.closest('[data-e2e="recommend-list-item-container"],[data-e2e="feed-item"],[data-test-id="pinWrapper"]'));
    const links = [...new Set(entries.map(anchor).filter(usable))];
    const link = unique(links);
    const path = pathOf(link);
    const handle = tik ? /^\/@([\w.]{1,24})$/.exec(path)?.[1] :
      /^\/([a-zA-Z0-9_]{3,30})(?:\/_(?:saved|created))?$/.exec(path)?.[1];
    if (!handle || handle.endsWith('.') || (!tik && /^(business|settings|pin|ideas|today|explore|search|login|home|_saved|_created)$/i.test(handle))) return null;
    const image = one(link, 'img');
    const rect = photo(image);
    const text = label(one(link, tik ? '[data-e2e="profile-name"]' : '[data-test-id="header-profile-name"]'));
    if (!text && !rect) return null;
    if (text?.startsWith('@') && text.toLowerCase() !== '@' + handle.toLowerCase()) return null;
    return { name: text || '@' + handle, rect };
  }

  if (route === 'linkedin') {
    // Feed identity cards have two links to the same member. In the newer
    // layout, also match the image against the signed-in "Me" navigation.
    const own = one(document, '.scaffold-layout__sidebar .feed-identity-module__actor-meta, .scaffold-layout__sidebar .profile-card-member-details');
    const nav = one(document, 'header img.global-nav__me-photo, nav img.global-nav__me-photo');
    const menus = [...document.querySelectorAll('header button, header [role=button], nav button, nav [role=button], [role=navigation] [role=button]')].filter(el =>
      usable(el) && /^(Me|我|自分|나|Yo)$/i.test(el.innerText.trim() || el.ariaLabel));
    const me = nav ?? one(unique(menus), 'img');
    if (!own && !me) return null;
    const links = [...document.querySelectorAll('a[href*="/in/"]')].filter(a =>
      usable(a) && !a.closest('[role=main] article, .feed-shared-update-v2, [data-view-name*="recommendation"]') &&
      /^\/in\/[^/]+$/.test(pathOf(a)));
    const candidates = [];
    for (const link of links) {
      const img = one(link, 'img');
      if (!img || !usable(img)) continue;
      const width = img.getBoundingClientRect().width;
      if (width < 56 || width > 112) continue;
      const known = own?.contains(img);
      if (!known && !(me?.currentSrc && me.currentSrc === img.currentSrc)) continue;
      let card = known ? own : link.parentElement;
      // Find the smallest compact card containing both the photo and name.
      for (let depth = 0; card && depth < 4; depth++, card = card.parentElement) {
        const box = card.getBoundingClientRect();
        if (box.width > 390 || box.height > 400) break;
        const related = links.filter(a => card.contains(a));
        if (related.some(a => pathOf(a) !== pathOf(link))) break;
        const title = unique(related.filter(a => a !== link)) ?? (known ? link : null);
        const name = label(one(title, 'p:first-of-type > span:only-child, h3, .profile-card-name, .t-bold')) ??
          label(one(title, 'p:first-of-type')) ?? (known ? label(title) : undefined);
        if (name) { candidates.push({ name, img }); break; }
        if (known) break;
      }
    }
    const candidate = unique(candidates);
    return candidate ? result(candidate.name, candidate.img) : null;
  }
  return null;
}
