// Synthetic signed-in layouts. Every page, including the self-space redirect,
// is served by the test's in-memory protocol handler in a fresh partition.
const photo = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='orange'/%3E%3C/svg%3E";
const decoy = '<article><img class="avatar" width="32" height="32" src="' + photo.replace('orange', 'green') + '"><span class="nickname">Another author</span></article>';
const page = (path, body, classes = '') => `<!doctype html><meta charset="utf-8"><body class="${classes}" data-fixture="${path}">${decoy}${body}`;
const home = (path, body, classes) => page(path, `<script>history.replaceState(null, "", "${path}")</script>${body}`, classes);

export function douyinProfile() {
  const path = '/creator-micro/home';
  const dashboard = home(path, `
    <div id="micro"><main class="creator-home-redesign" hidden>
      <section class="container-example">
        <div class="avatar-example"><img width="74" height="74" src="${photo}"></div>
        <div class="content-example">
          <div class="header-example">
            <div class="left-example"><span class="name-example">星河</span></div>
            <div class="unique_id-example">抖音号：123</div>
          </div>
          <div class="statics-example"><span id="guide_home_fans">粉丝</span><span id="guide_home_following">关注</span></div>
        </div>
      </section>
    </main></div>
    <script>setTimeout(() => document.querySelector("main").hidden = false, 950)</script>`);
  return { platform: 'douyin', origin: 'https://creator.douyin.com', path, pages: { '/': dashboard } };
}

export function redProfile(conflict = false) {
  const path = '/new/home';
  const dashboard = home(path, `
    <header id="header-area">
      <div class="user-info" style="width:220px">
        <img class="user_avatar" width="28" height="28" src="${photo}"><span class="name-box">山茶</span>
        <img class="arrow" width="18" height="18" src="${photo.replace('orange', 'green')}">
      </div>
    </header>
    <div class="home-card-wrapper"><div class="personal"><div class="base">
      <div class="avatar"><img width="72" height="72" src="${photo}"></div>
      <div class="text"><span class="account-name">${conflict ? '不同账号' : '山茶'}</span></div>
    </div></div></div>`);
  return { platform: 'xiaohongshu', origin: 'https://creator.xiaohongshu.com', path, pages: { '/': dashboard } };
}

export function biliProfile(mismatch = false) {
  const space = 'https://space.bilibili.com/';
  const path = space + '123';
  const dashboard = home('/platform/home', `
    <header class="cc-header-v2"><div class="cc-header-v2__user">
      <a class="cc-header-v2__avatar" href="${space}"><img class="custom-lazy-img" width="32" height="32" src="${photo}"></a>
    </div></header>
    <div class="guide-v2__mask" style="position:fixed;inset:0;background:#0008"></div>`, 'risk-captcha-adapt-pc risk-captcha-adapt cc-layout-v2');
  const profile = page(path, `
    <div class="header-avatar-wrap"><a href="${mismatch ? space + '456' : path}">我的空间</a></div>
    <header class="header-upinfo">
      <button class="toutu-editor-trigger">更换头图</button>
      <div class="upinfo__main">
        <div class="upinfo-avatar"><div class="space-avatar" style="position:relative;width:64px;height:64px">
          <div class="b-avatar__layer center"><img style="pointer-events:none" width="64" height="64" src="${photo}"></div>
          <a class="change-btn" style="position:absolute;inset:0;opacity:0">更换头像</a>
        </div></div>
        <div class="upinfo-detail__top"><span class="nickname">小舟</span></div>
        <div class="header-sign"><span class="editable">编辑签名</span></div>
      </div>
    </header>`);
  return { platform: 'bilibili', origin: 'https://member.bilibili.com', path,
    pages: { '/': dashboard, '/platform/home': dashboard, [space]: { redirect: path }, [path]: profile } };
}
