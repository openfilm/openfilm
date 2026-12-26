const photo = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='orange'/%3E%3C/svg%3E";
const image = (size, src = photo) => '<img width="' + size + '" height="' + size + '" src="' + src + '">';
const decoy = '<article><a href="/in/other/">' + image(74, photo.replace('orange', 'green')) + '<span class="nickname">Another author</span></a></article>';
const paths = {
  x: ['https://x.com', '/home'],
  tiktok: ['https://www.tiktok.com', '/foryou'],
  linkedin: ['https://www.linkedin.com', '/feed/'],
  pinterest: ['https://www.pinterest.com', '/'],
};
function fixture(platform, badge, name) {
  const [origin, path] = paths[platform];
  const page = '<!doctype html><meta charset="utf-8"><body data-fixture="' + path + '">' +
    '<script>history.replaceState(null, "", "' + path + '")</script>' + decoy + badge;
  return { platform, origin, path, pages: { '/': page }, name };
}

const xHeader = handle => '<header role="banner"><nav><a data-testid="AppTabBar_Profile_Link" href="/riverfilms">Profile</a></nav>' +
  '<button data-testid="SideNav_AccountSwitcher_Button"><div data-testid="UserAvatar-Container-riverfilms">' + image(40) +
  '</div><span>River Films</span><span>@' + handle + '</span></button></header>';
const tikNav = '<nav><a href="/@river.demo" data-e2e="nav-profile">' + image(32) + 'Profile</a></nav>';
const linkedCard = href => '<header><nav><button>' + image(28) + 'Me</button></nav></header>' +
  '<aside style="width:216px"><a href="/in/studio-owner/">' + image(76) + '</a>' +
  '<a href="/in/' + href + '/"><p><span>Studio Owner</span></p><p>Director</p></a></aside>';
const pinNav = href => '<header><div data-test-id="header-profile"><a href="' + href + '">' + image(30) + '</a></div></header>';

export const globalCases = [
  fixture('x', xHeader('riverfilms'), 'River Films'),
  fixture('tiktok', tikNav, '@river.demo'),
  fixture('linkedin', linkedCard('studio-owner'), 'Studio Owner'),
  fixture('pinterest', pinNav('/riverboards/_saved/'), '@riverboards'),
];

export const globalRejections = [
  fixture('x', xHeader('different')),
  fixture('tiktok', '<article>' + tikNav + '</article>'),
  fixture('linkedin', linkedCard('another-member')),
  fixture('pinterest', pinNav('https://example.org/other/')),
];
