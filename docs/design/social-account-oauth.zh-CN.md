# 创作者中心 · 通过平台授权读取账号资料

**给负责平台接入的开发者和部署方。** 日常添加账号无需填写开发者配置。桌面应用默认不附带任何平台凭据，未配置的平台继续使用原有的网页或本机添加流程。

用户主动授权后，OpenFilm 读取一次平台返回的账号或频道，供用户选择和区分发布目标。昵称和头像只是当时的资料。**授权不会让内置发布窗口自动登录，也不能确定下次打开的系统浏览器会选中哪个账号。** 用户仍需在原站核对账号，尤其是 YouTube Studio 当前频道，再自行发布。清除应用内登录只影响内置窗口。如需撤销第三方授权，请在相应平台的应用权限设置中操作。

## YouTube 未配置授权时

系统浏览器和桌面应用各自管理登录。没有配置 Google 客户端时，可以将 [YouTube 频道网址](https://support.google.com/youtube/answer/6180214?hl=zh-Hans)、带频道 ID 的工作室网址或 @标识名粘贴进添加窗口，点击「预览频道」。应用只向 YouTube 请求规范化后的公开频道页，丢弃原链接参数，不携带登录信息。预览结果由用户确认，不代表拥有该频道，也不会合并同名账号。获取不到资料时仍可添加编号账号。

## 配置

在所用版本的 Electron `userData` 目录中创建 `creator-studio/oauth.json`，只保留已开通的平台，然后完全退出并重启应用。文件需为不超过 16 KiB 的普通 JSON 文件，限制为本机对应用户可写，不随项目、素材或安装包分发。下列路径以正式版为例，开发版请把 `OpenFilm` 换成 `OpenFilm Dev` 或实际使用的版本名。

- macOS 使用 `~/Library/Application Support/OpenFilm/creator-studio/oauth.json`。
- Windows 使用 `%APPDATA%\OpenFilm\creator-studio\oauth.json`。
- Linux 使用 `$XDG_CONFIG_HOME/OpenFilm/creator-studio/oauth.json`，未指定配置目录时通常为 `~/.config/OpenFilm/creator-studio/oauth.json`。

```json
{
  "youtube": {
    "client_id": "<Google 桌面应用的 client_id>"
  },
  "x": {
    "client_id": "<X Native App 的 OAuth 2.0 Client ID>",
    "port": 53781
  },
  "tiktok": {
    "client_key": "<TikTok Desktop 的 Client key>",
    "profile_origin": "https://identity.example.com"
  }
}
```

尖括号和示例域名都要替换。配置只决定是否提供授权入口，不检查线上审核或配额。配置缺失或 JSON 无法解析时不启用任何 OAuth 入口，无效的平台字段会被忽略。撤下某项配置并重启即可关闭相应入口。

| 平台 | 需要在开发者后台完成的设置 | 可取得的资料和限制 |
| --- | --- | --- |
| YouTube | 启用 YouTube Data API v3，配置同意屏幕、测试用户或完成上线所需审核，创建 **Desktop app** 类型的 OAuth 客户端。请求 `youtube.readonly`，本机回调使用 `http://127.0.0.1:随机端口/`。 | 从 `channels.list(mine=true)` 取频道 ID、标题、可用的 @标识和缩略图。每次查询最多 4 页，每页 50 条。一个 Google 身份可能对应多个频道，候选只包含本次授权可见的频道。若没有目标频道，需在平台切换身份后重新授权。参见 [Google 桌面 OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)、[频道列表](https://developers.google.com/youtube/data/reference/rest/v3/channels/list)和[频道字段](https://developers.google.com/youtube/data/reference/rest/v3/channels)。 |
| X | 启用 OAuth 2.0，选择公开客户端 **Native App**，允许读权限。将 `http://127.0.0.1:53781/callback/` 完整登记为回调地址，使用与本机配置相同的固定端口（1024–65535）。 | 申请 `tweet.read users.read`，仅调用 `GET /2/users/me` 读取本人 ID、姓名、用户名和可用的头像。端口占用、API 访问级别或额度不足会导致授权或读取失败。参见 [X OAuth 2.0 PKCE](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token)和[当前用户资料](https://docs.x.com/x-api/users/get-my-user)。 |
| TikTok | 为 Desktop 开通 Login Kit 和 `user.info.basic`，按平台要求完成测试和审核。登记 `http://127.0.0.1:*/callback/`。另需部署下方服务。 | 只取应用范围内的 `open_id`、显示名称和可用的头像。不申请账号用户名、统计或发布权限。参见 [Login Kit Desktop](https://developers.tiktok.com/docs/en/login-kit-desktop)、[服务端兑换](https://developers.tiktok.com/docs/en/oauth-get-a-user-access-token)和[用户资料](https://developers.tiktok.com/docs/en/tiktok-api-v2-get-user-info)。 |

若 Google 的桌面客户端需要随授权码提交配对的 `client_secret`，可把 Google 下载文件中的 `installed` 对象作为本机的 `youtube` 配置。只读取 `client_id` 和可选的桌面客户端 `client_secret`。不要填入 Web 服务端密钥、TikTok 密钥、访问令牌或用户密码。

## TikTok 服务端示例

`profile_origin` 只填写部署方控制的 HTTPS 源，不带末尾斜杠、路径、端口或查询参数。桌面端会将一次性授权码和 PKCE 校验串交给该服务。请向用户说明这一数据流，切勿填写第三方提供的未知网址。未部署可信服务时请省略整个 `tiktok` 配置。

以下示例可作为支持 Fetch API 的 Worker 模块。只在服务端绑定 `TIKTOK_CLIENT_KEY` 和机密变量 `TIKTOK_CLIENT_SECRET`。上线前在网关设置限流和 8 KiB 请求体上限，关闭请求体、授权头和响应体日志。服务端只向 TikTok 固定接口发请求，不转发任意 URL，不保存或返回令牌。

```js
export default {
  async fetch(request, env) {
    const headers = { 'Cache-Control': 'no-store' };
    const fail = status => new Response(null, { status, headers });
    const url = new URL(request.url);
    if (url.protocol !== 'https:' || url.pathname !== '/openfilm/tiktok/profile' ||
        url.search || request.method !== 'POST') return fail(404);
    if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) return fail(503);
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded' ||
        Number(request.headers.get('content-length')) > 8192) return fail(400);
    try {
      const body = await request.text();
      if (body.length > 8192) return fail(413);
      const params = new URLSearchParams(body);
      const { client_key, code, redirect_uri, code_verifier } = Object.fromEntries(params);
      const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/callback\/$/.exec(redirect_uri);
      if (params.size !== 4 || client_key !== env.TIKTOK_CLIENT_KEY ||
          !match || +match[1] < 1024 || +match[1] > 65535 || !code ||
          !/^[A-Za-z0-9_-]{64}$/.test(code_verifier)) return fail(400);
      const opts = { redirect: 'error', signal: AbortSignal.timeout(10000) };
      const exchange = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
        ...opts, method: 'POST', body: new URLSearchParams({
          client_key, code, redirect_uri, code_verifier,
          grant_type: 'authorization_code', client_secret: env.TIKTOK_CLIENT_SECRET,
        }),
      });
      if (!exchange.ok) return fail(502);
      const token = await exchange.json();
      if (!token.access_token || !token.open_id || token.scope !== 'user.info.basic') return fail(403);
      const profile = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url', {
        ...opts, headers: { Authorization: 'Bearer ' + token.access_token },
      });
      if (!profile.ok) return fail(502);
      const { data, error } = await profile.json();
      if (error?.code !== 'ok' || data?.user?.open_id !== token.open_id) return fail(403);
      const { open_id, display_name, avatar_url } = data.user;
      return Response.json({ open_id, display_name, avatar_url }, { headers });
    } catch {
      return fail(502);
    }
  },
};
```

## 桌面接口和验证

Studio 通过 `studioHost.social.identity` 调用主进程。三个操作都接收单个对象。

- `{ op: 'providers' }` 返回 `{ platforms: ['youtube', 'x', 'tiktok'] }` 的已配置子集，不联网。
- `{ op: 'authorize', platform, owner, requestId }` 在系统浏览器打开授权页。`owner` 为当前 OpenFilm 用户，`requestId` 为本次随机 ID。成功返回 `{ status: 'connected', profiles: [{ subject, name?, handle?, avatar? }] }`，表示取到了候选资料。`subject` 由平台、客户端 ID 和平台账号或频道 ID 计算，用于同一客户端内去重。更换客户端 ID 会改变该值。`handle` 不带前导 @。头像只取前 12 个候选，来自允许的 HTTPS 图片域名，转成 80 × 80、最多 16 KiB 的 JPEG 数据 URL。无头像不影响添加。
- `{ op: 'channel', platform: 'youtube', owner, requestId, link }` 只读取公开展示资料，返回 `{ status: 'preview', profile: { name, handle?, avatar? } }`，不返回授权标识。
- `{ op: 'cancel', owner, requestId }` 只中止同一窗口、同一用户、本次请求。用户拒绝或取消返回 `cancelled`，未配置、已有请求或无可用资料返回 `unavailable`，超时和网络错误等返回 `failed`。

每个窗口同时只允许一个授权流程。主进程在本机回环地址监听，校验路径、主机、单次随机 `state` 和回调参数，通过 PKCE 兑换授权码。授权页只提示返回应用。关闭或刷新应用窗口、主动取消或超过三分钟都会结束等待，关闭浏览器标签页本身不会通知应用。应用不向 Studio 发送授权码或令牌，不保存令牌，不在后台续期。

运行 `node --test apps/desktop/src/social-identity.test.mjs` 可验证本机回调、模拟平台响应、拒绝、超时、取消和资料过滤。测试不会打开真实浏览器或登录任何账号。上线前还需用已获批的客户端与测试账号逐项验证同意屏幕、频道切换、取消后重试、头像缺失，以及发布网页使用不同账号时的核对提示。
