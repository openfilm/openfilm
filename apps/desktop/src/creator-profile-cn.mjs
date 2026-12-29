// Shared by the isolated profile and management readers. The underlying
// dashboard can still be visible while the operator is choosing a channel.
export const channelGates = {
  choose: '.choose-finder-wrap, .changeAccount-dialog .finder-list-wrap',
  login: '.login-panel, .login-container, .login-dialog, .login-wrap, .login-page, .login-box, ' +
    'iframe[src*="//open.weixin.qq.com/"], iframe[src*="//captcha.qq.com/"], ' +
    '[class*="captcha" i], [class*="qrcode" i], [class*="qr-code" i], [class*="qr_code" i]',
};

// Serialized into the isolated world on the two creator dashboards. Never use
// the operator shown in a role/account picker as the posting identity.
export function domesticBadge(route, { one, visible, label, photo, forbidden }) {
  const shown = selector => [...document.querySelectorAll(selector)].filter(visible);
  if (route === 'weixin') {
    const cards = shown('.finder-card.finder-info > .finder-info-container');
    const menus = shown('#side-bar .side-bar-footer .common-menu-item > .left-part > .account-info');
    if (cards.length > 1 || menus.length > 1) return null;
    const [card] = cards;
    const [menu] = menus;
    const id = one(card, ':scope > div > .finder-uniq-id-wrap');
    const name = label(one(card, ':scope > div > h2.finder-nickname'));
    const side = one(menu, ':scope > span.name');
    const other = label(side);
    // The sidebar may collapse to an icon. Prefer the larger homepage image.
    if ((card && (!name || !id || forbidden(id))) || (card && side && other !== name)) return null;
    if (!name && !other) return null;
    const rect = photo(one(card, ':scope > img.avatar[alt="视频号头像"]')) ??
      (other ? photo(one(menu, ':scope > img.avatar')) : undefined);
    return { name: name || other, rect };
  }
  if (route === 'kuaishou') {
    if (shown('.role-selector .user, .role-selector .role, #app > .banned-mode').length) return null;
    const badge = one(document, '#app > .complete > .el-header .header-bar .user-info .user-info-dpd');
    const name = label(one(badge, ':scope > .user-info-name'));
    if (!name || name === 'TA') return null;
    // The older homepage includes a second display name. Do not combine a
    // different managed account's card with the signed-in header photo.
    const cards = shown('.head-card > .info-wrap > .info > .info-top');
    if (cards.length > 1 || (cards.length && label(one(cards[0], ':scope > .info-top-name')) !== name)) return null;
    return { name, rect: photo(one(badge, ':scope > .user-info-avatar > img')) };
  }
  return null;
}
