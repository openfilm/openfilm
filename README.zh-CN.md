<p align="center">
  <img src="docs/logo-light.svg#gh-light-mode-only" alt="OpenFilm" height="48">
  <img src="docs/logo-dark.svg#gh-dark-mode-only" alt="OpenFilm" height="48">
</p>
<p align="center">开源 AI 视频智能体。用对话做出初剪，在时间线上打磨每个镜头。</p>
<p align="center">
  <a href="https://www.npmjs.com/package/openfilm"><img alt="npm" src="https://img.shields.io/npm/v/openfilm?style=flat-square" /></a>
  <a href="https://github.com/openfilm/openfilm/actions/workflows/ci.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/openfilm/openfilm/ci.yml?style=flat-square&branch=main&label=build" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/openfilm/openfilm?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://openfilm.dev"><strong>下载桌面版</strong></a> ·
  <a href="#安装">接入智能体</a> ·
  <a href="#原理">影片格式</a> ·
  <a href="#社区">社区</a> ·
  <a href="README.md">English</a> ·
  <a href="#语言">全部语言</a>
</p>

[![OpenFilm 动画，一匹奔跑的阿拉伯马](docs/openfilm-motion.webp)](https://openfilm.dev)

## 简介

把几段素材交给 OpenFilm，告诉它想留下哪些瞬间。智能体剪出第一版后，你可以指着画面说哪里要改，也可以自己动手。

> 用这三段视频剪一条 15 秒的周末短片。开头打出「周六」，保留现场声音，最后一个镜头留三秒。

**0.6.0 预览** · 桌面版将加入 **Chat** 和 **Studio** 两种模式，当前稳定版还没有这个切换开关。新用户会从 Chat 开始，已有用户升级后仍进入 Studio，随时可以切换。

1. **在 Chat 里开始。** 新建项目，把视频拖进输入框，发出上面这句话。也可以只发素材。
2. **边看边改。** 点击缩略图条上方的标记栏指定一个时刻，拖动选择一段时间，或直接在画面上圈出标题，说「把这个标题移到左上角」。满意后就能导出 MP4。
3. **切到 Studio 精剪。** 在侧栏顶部切换，让最后一个镜头正好落在鼓点上，或单独改一句字幕。项目、时间线和对话都保留着。切回 Chat 就能接着看刚才改好的版本。

## 安装

**桌面版** · [下载 OpenFilm](https://openfilm.dev/)。支持 Apple 芯片 Mac、Windows 和 Linux。Intel Mac 的最后一个可用版本是 0.5.6。桌面版自带剪辑和导出所需的工具，在本地手动编辑、导出都免费，无需登录 OpenFilm。

使用内置的 OpenFilm 智能体需要登录。也可以在**设置 → 智能体**中连接已有的 Claude Code 或 Codex。云端模型和素材生成可能消耗积分。自己接入的服务按相应服务商的方案计费。

**使用已有的编程智能体** · 准备好 Node.js 22.2 或更高版本及 FFmpeg，运行以下命令安装 OpenFilm 技能。

```bash
npx skills add openfilm/openfilm
```

在项目文件夹里打开智能体，把素材和要求发给它。如果智能体不支持技能，请让它运行 `npx openfilm`，按照输出的[智能体手册](plugins/film/skills/film/SKILL.md)制作影片。

在包含 `film.html` 的目录里，可以分别运行以下命令。

| 命令 | 用途 |
| --- | --- |
| `npx openfilm open` | 在浏览器里打开本地 Studio。模式切换仅在桌面应用中提供。 |
| `npx openfilm film look 4.5` | 检查影片并画出第 4.5 秒的画面。 |
| `npx openfilm film render` | 导出 MP4，保存在 `film.html` 旁边。 |

更多渲染参数和素材命令见[命令行参考](https://openfilm.dev/zh/docs/cli/)。

## 安装智能体插件

使用 [Codex](.agents/plugins/marketplace.json) 时，先添加插件市场，再安装插件。

```bash
codex plugin marketplace add openfilm/openfilm
codex plugin add openfilm@openfilm
```

使用 [Claude Code](.claude-plugin/marketplace.json) 时，依次运行 `/plugin marketplace add openfilm/openfilm` 和 `/plugin install openfilm`。

## 编辑器

- **画布**可以把笔记、参考图、视频和声音放在一起排分镜。确定镜头顺序后，把选好的素材送到时间线。
- **剪辑**支持多轨修剪和排序、变速、淡入淡出、标题和字幕编辑、混音与调色。关联素材文件夹后，可以直接使用原文件。

可以导出整部影片，也可以只导出选定区间。要在其他软件里接着剪，可以导出供 Final Cut Pro、Premiere Pro 或 DaVinci Resolve 导入的时间线、剪映或 CapCut 草稿，以及 OpenTimelineIO 工程。部分效果需要预先渲染，移动工程后可能需要重新关联素材。

## 原理

剪辑结果保存在可以直接阅读、比较差异和管理版本的 `film.html` 文件里。以这条 15 秒的短片为例，每个 `<section>` 是一条轨道，最上面的轨道在开头两秒叠加标题。

```html
<section>
  <iframe src="title.html#t=0,2" overrides='[{"at":"#title","text":"周六"}]'></iframe>
</section>
<section>
  <video src="assets/morning.mp4#t=4,9"></video>
  <video src="assets/market.mp4#t=0,7" at="5"></video>
  <video src="assets/train.mp4#t=2,5" at="12"></video>
</section>
```

`#t=4,9` 从第一段素材里取出五秒，第二个镜头从时间线的第 5 秒开始。标题页面 `title.html` 可以用 CSS、SVG、Canvas 或 WebGL 绘制。页面的 `frame(t)` 函数接收以秒为单位的时间，每次传入相同的 `t`，都应画出相同的画面。

```js
window.film = {
  frame(t) {
    document.querySelector("#title").style.opacity = Math.min(1, t / 0.4);
  },
};
```

在 Studio 里修改标题后，`film.html` 中对应片段的 `overrides` 会记录这次修改。以后请智能体改写页面时，保留 `#title` 选择器，之前的调整就能继续生效。详见[影片格式规范](plugins/film/SPEC.md)。

## 社区

在[社区](https://openfilm.dev/zh/community/)打开完整工程，学习别人的剪法、改编可复用的影片，或添加模板、音乐、音效和转场。[插件](plugins/README.md)可以扩展编辑器、连接外部服务，[技能](https://openfilm.dev/zh/docs/community/skills/)可以教智能体新的创作方法。发布自己的作品前，请阅读[分享指南](https://openfilm.dev/zh/docs/community/)。

<p align="center">
  <a href="https://openfilm.dev"><img alt="访问官网" src="docs/buttons/website.zh-CN.svg" /></a>
  <a href="https://discord.gg/dgk4MtNWFZ"><img alt="Discord 中文社区" src="docs/buttons/discord.zh-CN.svg" /></a>
  <img alt="微信 riverisbuilding，加好友进群" src="docs/buttons/wechat.zh-CN.svg" />
  <a href="https://space.bilibili.com/1229893183"><img alt="B 站" src="docs/buttons/bilibili.zh-CN.svg" /></a>
  <a href="https://www.douyin.com/user/MS4wLjABAAAALPQoqnSDKNMQsR5GNnnx_nwq-rI1MsAyqcZRNuOzKjs"><img alt="抖音" src="docs/buttons/douyin.zh-CN.svg" /></a>
  <a href="https://www.xiaohongshu.com/user/profile/695bfa62000000003700029d"><img alt="小红书" src="docs/buttons/xiaohongshu.zh-CN.svg" /></a>
</p>

## 参与贡献

想从源码运行 OpenFilm 或提交 PR，请阅读[贡献指南](CONTRIBUTING.md)。使用问题可以在 [Discussions](https://github.com/openfilm/openfilm/discussions) 讨论。报告 Bug 请提交 [Issue](https://github.com/openfilm/openfilm/issues)，从**设置 → 开发者 → 复制报告**获取诊断信息，检查并移除私人信息后再附上。安全问题请按 [SECURITY.md](SECURITY.md) 的说明私下报告。

## 语言

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh-CN.md">简体中文</a> |
  <a href="README.zh-TW.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.pt-BR.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.el.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

## Star History

<a href="https://www.star-history.com/#openfilm/openfilm&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=openfilm/openfilm&type=Date&theme=dark">
    <img alt="Star History of openfilm/openfilm" src="https://api.star-history.com/svg?repos=openfilm/openfilm&type=Date">
  </picture>
</a>

---

“Arabian Horse” by [vinish.dev](https://vinish.dev/free-3d-models/horses), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Rendering, color and timing by OpenFilm.
