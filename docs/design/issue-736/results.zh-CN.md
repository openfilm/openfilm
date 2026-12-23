# 内置浏览器实验原始记录

2026-12-23 · [实验条件、截图与结论](../social-browser.zh-CN.md)

## 公开入口导航

由未登录的桌面浏览器模块打开五个官方网站首页，只记录主导航的落点和标题。未读取私有数据。子资源的连接问题不体现在主页面的 error 字段中。

```json
{
  "engine": "45.4.1",
  "rows": [
    {
      "requested": "creator.douyin.com",
      "landing": "https://creator.douyin.com/",
      "title": "抖音创作者中心",
      "loading": false,
      "crashed": false,
      "error": null
    },
    {
      "requested": "creator.xiaohongshu.com",
      "landing": "https://creator.xiaohongshu.com/login",
      "title": "小红书创作服务平台",
      "loading": false,
      "crashed": false,
      "error": null
    },
    {
      "requested": "member.bilibili.com",
      "landing": "https://passport.bilibili.com/login",
      "title": "Rsbuild App",
      "loading": false,
      "crashed": false,
      "error": null
    },
    {
      "requested": "channels.weixin.qq.com",
      "landing": "https://channels.weixin.qq.com/login.html",
      "title": "视频号助手",
      "loading": false,
      "crashed": false,
      "error": null
    },
    {
      "requested": "cp.kuaishou.com",
      "landing": "https://cp.kuaishou.com/profile",
      "title": "快手创作者服务平台",
      "loading": false,
      "crashed": false,
      "error": null
    }
  ]
}
```

## 本机测试页

隔离实验使用同源模拟账号和本机接收端。submission.networkPosts 统计到发布地址的请求，上传地址另有两次请求，分别属于视频和封面。

```json
{
  "electron": "45.4.1",
  "chrome": "156.0.8078.100",
  "revision": "b1d487a7034a7ce842931a19d39a729575f70907",
  "sandboxNoNode": true,
  "separateCookieAndStorageAfterReload": true,
  "generated": {
    "mime": "video/mp4;codecs=avc1.42001e",
    "dimensions": [
      320,
      180
    ]
  },
  "unknownFieldStoppedBeforeTransfer": true,
  "state": "manual-review",
  "bytesVerified": {
    "video": 3109,
    "cover": 1982
  },
  "filledTitleAndContentEditable": true,
  "localTable": [
    "本机样本",
    "1234",
    "56"
  ],
  "submission": {
    "clicks": 0,
    "submits": 0,
    "buttonReady": true,
    "networkPosts": 0
  },
  "filteredNonFixtureRequests": 0,
  "passed": true
}
```
