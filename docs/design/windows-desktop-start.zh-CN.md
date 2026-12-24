# Windows 桌面启动与安装文件实测

2026-12-25，在 Windows 11 26200 x64、Ryzen 9 9900X、Node 24.14.1、Electron 45.4.1、FFmpeg 9.0.2 上对比 `3f66f73d` 和本分支。每版各 9 次，同一阶段按 A/B、B/A 交替执行。每次都启动新进程，使用独立临时目录和空项目库。表中给出中位数，见[逐轮数据](windows-desktop-start.results.json)。

## 启动阶段

| 计时区间 | 基线 | 本分支 | 减少 |
| --- | ---: | ---: | ---: |
| Electron 进程启动至主窗口调用 `show()` 前 | 422 ms | 216 ms | 206 ms |
| 主进程静态依赖加载 | 227 ms | 78 ms | 149 ms |
| Studio 子进程入口至服务发出 ready | 691 ms | 434 ms | 257 ms |
| ready 后的 FFmpeg、FFprobe 可用性检查 | 64 ms | 37 ms | 27 ms |

Electron 实测用源码版和独立临时配置，创建真实隐藏的 `BaseWindow`，在首次调用 `win.show()` 前读取 `performance.now()` 并退出。中位数缩短 48.8%。首轮分别为 2,073 和 544 ms，也计入中位数。夹具禁用外部联网、托盘、协议注册、Windows 应用与环境扫描和代理更新，两版使用同一路径下的 FFmpeg。没有显示窗口、创建渲染页面或启动用户项目，因而未测首屏绘制。此组在加入工具探测超时保护前采集，下面两组 Node 测量在加入保护后重新执行。

主进程静态依赖测试用 Node 加载 `main.mjs` 的静态模块，去掉 Electron 原生导入，在调用窗口或操作系统接口前停止。模块加载次数从 498 降到 163，进程 RSS 增量从 43.5 降到 22.8 MiB。

Studio 测试用 Node 运行真实的 `studio-process.mjs`，用内存消息通道模拟父进程。服务在本机临时端口监听，报告 ready 时的模块加载次数从 749 降到 343，RSS 增量从 150.5 降到 90.7 MiB。随后验证两个工具的退出状态，在首次 Chromium 探测前结束。

上述计时有各自的起点。模块数统计 Node 加载钩子的调用次数，RSS 是各阶段结束时的内存增量。进程启动、系统文件缓存、后台负载和安全软件都可能影响结果。测试期间同机有其他性能测试，未清空系统缓存。各阶段不能相加推算首帧耗时，RSS 变化也不能推算长期内存节省。

## 延迟加载及兼容性

- 更新器在首次检查时加载。定时、手动和频道切换仍共享同一次检查，保留禁止降级、下载超时、退出安装及安装失败提示。开发版和无更新源的安装不加载更新器。
- 代理登录或创建会话时才载入 ACP SDK。连接器和浏览器在首次使用时读取插件清单，浏览器每次操作前仍检查开关。
- Studio 启动时先设置浏览器安装等待机制，首次启动浏览器时才载入 Playwright。首次调用仍需承担这部分工作。两个工具的启动检查改为异步并发，运行期间服务可继续处理请求。每个工具探测最多等待 5 秒，安装失败后的同步修复检查同样设有超时。

## Windows 安装文件

以本机 0.5.7 已安装的 `resources/app.asar.unpacked/node_modules` 文件清单为样本，用 electron-builder 26.15.3 实际依赖匹配器只读重算。

| 指标 | 筛选前 | 筛选后 | 减少 |
| --- | ---: | ---: | ---: |
| 依赖文件数 | 15,106 | 9,536 | 5,570 |
| 解压后字节数 | 402,452,752 | 341,087,162 | 61,365,590 |

Windows 打包时略去第三方依赖的 JS 源映射、类型声明映射和 `.d.mts`、`.d.cts` 声明。OpenFilm 自带的插件及声明、可执行文件和运行文件均保留。调试这些第三方依赖时，打包版无法通过被移除的映射还原源位置。打包完成后仍由安装器校验实际文件数与压缩方法。该对照只统计现有样本的解压文件，未构建或运行新安装包，未测压缩体积和安装耗时。

## 复现

在两个已安装依赖的工作树中使用同版本的 Node 和 FFmpeg。从新版仓库根目录运行，`$base` 指向 `3f66f73d` 工作树根目录，`$bin` 是含两个工具的目录，`$unpacked` 是含 `resources` 的 Windows 应用目录。

```powershell
node apps/desktop/bench/startup.mjs --base $base --runs 9 --ffmpeg $bin
node apps/desktop/bench/startup.mjs --window --base $base --runs 9 --ffmpeg $bin
node apps/desktop/bench/windows-package.mjs $unpacked
```

使用以下命令检查更新、登录、浏览器门禁、安装打包和工具运行状态。Windows 上共 187 项，184 项通过，3 项按平台跳过。

```powershell
Set-Location apps/desktop
node --test --test-concurrency=2 src/agents.test.mjs src/browser-door.test.mjs src/connectors.test.mjs src/agent-skills.test.mjs src/skills-ipc.test.mjs src/startup.test.mjs src/ffmpeg-runtime.test.mjs src/studio-browser.test.mjs src/update*.test.mjs scripts/installer-files.test.mjs scripts/node-programs.test.mjs
```
