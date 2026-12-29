// Synthetic dashboard fragments with a decoy author and no remote resources.
const photo = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='orange'/%3E%3C/svg%3E";
const decoy = '<article><img class="avatar" width="32" height="32" src="' + photo.replace('orange', 'green') + '"><span class="nickname">其他作者</span></article>';

function fixture(platform, name, body) {
  const [origin, path] = platform === 'weixin'
    ? ['https://channels.weixin.qq.com', '/platform'] : ['https://cp.kuaishou.com', '/profile'];
  const html = `<!doctype html><meta charset="utf-8"><body data-fixture="${path}">
    <script>history.replaceState(null, "", "${path}")</script>${decoy}${body}`;
  return { platform, origin, path, name, pages: { '/': html, [path]: html } };
}

const channel = (sidebar = '远山') => `
  <div id="side-bar"><div class="side-bar-footer">
    <div class="common-menu-item account-info"><div class="left-part"><div class="account-info">
      <img class="avatar" src="${photo}" width="32" height="32"><span class="name">${sidebar}</span>
    </div></div></div>
  </div></div>
  <div class="finder-card finder-info"><div class="finder-info-container">
    <img class="avatar" alt="视频号头像" src="${photo}" width="64" height="64">
    <div><h2 class="finder-nickname">远山</h2><div class="finder-uniq-id-wrap">视频号ID</div></div>
  </div></div>`;

// The sign-in overlay can disappear on the original home page without navigating to /platform.
export const channelHome = `<!doctype html><meta charset="utf-8"><body>${decoy}${channel()}`;

const creator = (card = '微光') => `
  <div id="app"><div class="complete"><header class="el-header">
    <section class="header-bar"><div class="user-info"><div class="user-info-dpd">
      <div class="user-info-avatar"><img width="30" height="30" src="${photo}"></div>
      <div class="user-info-name">微光</div><img class="tri" width="6" height="6" src="${photo.replace('orange', 'green')}">
    </div></div></section>
  </header><div class="head-card"><div class="info-wrap"><div class="info"><div class="info-top">
    <div class="info-top-name">${card}</div><div class="info-top-number">快手号</div>
  </div></div></div></div></div></div>`;

export const domesticCases = [
  fixture('weixin', '远山', channel()),
  fixture('kuaishou', '微光', creator()),
];

export const domesticRejections = [
  fixture('weixin', '切换视频号', channel() + '<div class="choose-finder-wrap">选择视频号</div>'),
  fixture('kuaishou', '选择角色', creator() + '<div class="role-selector"><div class="user">选择角色</div></div>'),
];
