# 画面清单与通用合成引擎

导出一段影片时，规划器先读真实页面，算出每一帧由哪些东西组成，写成一份清单。引擎只管照单作画，不再理解网页。Mac 引擎（Swift + Metal）和通用引擎（Rust + wgpu，Windows 上走 Vulkan 或 D3D12）读的是同一份清单，用同一套测试和浏览器逐像素比对。清单里说不清的画面，一律交回浏览器。

## 谁写，谁读

| 环节 | 位置 |
| --- | --- |
| 清单的定义与检查 | [draw-list.mjs](../../plugins/film/lib/draw-list.mjs) |
| 规划：哪些帧归引擎，哪些归浏览器 | [metal-timeline.mjs](../../plugins/film/lib/metal-timeline.mjs)、[metal-layers.mjs](../../plugins/film/lib/metal-layers.mjs) |
| 从页面样式算出每一层的数字 | [metal-look.mjs](../../plugins/film/lib/metal-look.mjs)、[metal.mjs](../../plugins/film/lib/metal.mjs) |
| 通用引擎 | [rust/compose](../../packages/openfilm/rust/compose)，入口 [compose.mjs](../../packages/openfilm/src/compose.mjs)，交给编码器 [draw-encode.mjs](../../plugins/film/lib/draw-encode.mjs) |
| Mac 引擎 | [metal-render.swift](../../packages/openfilm/src/metal-render.swift) |
| 比对测试 | [metal-looks.test.mjs](../../plugins/film/lib/metal-looks.test.mjs)、[metal-colors.test.mjs](../../plugins/film/lib/metal-colors.test.mjs)、[draw-list.test.mjs](../../plugins/film/lib/draw-list.test.mjs)、[draw-delivery.test.mjs](../../plugins/film/lib/draw-delivery.test.mjs) |

## 清单里有什么

- `width`、`height`：成片尺寸，最大 4096。`raster`：页面一个像素等于成片几个像素。
- `movies`：要读的视频，每个带一串时刻（微秒，用文件自己的时钟，只增不减）。每有一层用到它，就取走下一个时刻。
- `stills`：照片和摆正后的尺寸。`grades`：调色表，一组最多四张，依次套用。
- `looks`：每个 176 个数，写明一层的位置、旋转、裁切、圆角、描边、阴影、滤镜、遮罩、不透明度和混合方式。静止不动的片段，所有帧共用一个。
- `frames`：每帧的图层，从下往上，最多 17 层。普通铺满的视频用 56 个数的 `params`，其余指向一个 `look`。`behind` 是片段背后的模糊底或纯色底。文件没说明颜色时，`matrix` 说明按哪种矩阵换算。
- `overlay`，或 `overlays` 加 `overlayIndices`：浏览器画好的网页图层，盖在最上面。

`drawListFault()` 说出清单的第一处毛病。`encodeMetal()` 在交给任何引擎之前都先查一遍，有毛病就由浏览器来画。引擎会画得和以前不一样时，把 `DRAW_LIST` 加一，Rust 一侧的 `VERSION` 同步改。

## 通用引擎怎样工作

一个独立小程序，从标准输入读一行 JSON（清单，加上每个视频怎样编码、成片交给哪个编码器），自己启动 FFmpeg 解码和编码，画面不经过 Node。标准错误每画完一帧打一个点。`--about` 报告用的是哪块显卡，没有可用显卡就报错退出，导出照旧走原来的路。

- 每帧先核对尺寸、取值范围和颜色矩阵。拼接文件中途变了样，立刻停手，这一段改由浏览器画。
- 1080p 及以下由处理器解码，更大的才用显卡解码：画面反正要回到内存，小画面用处理器更快。
- 成片是常规的 BT.709 4:2:0 时，由显卡直接算出 NV12，省去 FFmpeg 的颜色换算。
- HEIC 照片、HDR、10 位 H.264、隔行素材、分片 MP4，在 Windows 上仍归浏览器。

## 两个系统的浏览器画得不完全一样

引擎在两个系统上画出的画面相同，以 Mac 的浏览器为准。Windows 的浏览器用的是另一套画图代码，差别只有这些：

- 视频画面晚于声音开始的素材：Mac 上先露出下面的图层，其余系统从头就显示它的第一帧。清单按各自系统的样子写。
- 圆角、描边和转动素材的边缘，过渡像素略硬或略软。
- 模糊底图和阴影：颜色极鲜艳的细节旁最多差十几级（满分 255），整幅平均不到 1 级。

在 Windows 上跑对比测试，边缘像素只要落在周围九个像素的范围内就算一致，模糊另给上限，规则写在 [metal-looks.test.mjs](../../plugins/film/lib/metal-looks.test.mjs) 的 `drawnAlike()`。

## 在 Windows 上试用

默认关闭，等真实显卡上有了数据再决定是否打开。程序已在仓库里（`packages/openfilm/src/native-compose/`），不用自己编译。

- 测速：`node plugins/film/scripts/bench-compose.mjs`，轮流用两种办法导出同一条片，比较用时和画面。后面可以加工程目录和次数。结果写进 `results.json`，不含工程内容。`faster` 大于 1 是新引擎更快；`apart` 是两条片每 16×16 像素的平均值差几级（满分 255）：最多 10 级以内、平均 1 级上下都正常，画错了通常差几十级，去看 `atFrame` 那一帧。
- 平时导出也用它：设 `OPENFILM_COMPOSE=1`。装好的应用在 PowerShell 里运行 `setx OPENFILM_COMPOSE 1`，完全退出应用再打开，导出按钮就会用它；关掉用 `setx OPENFILM_COMPOSE 0`，同样要重开。

| 变量 | 作用 |
| --- | --- |
| `OPENFILM_COMPOSE=1` | 导出时能用就用 |
| `OPENFILM_COMPOSE_EXE` | 指定另一个引擎程序 |
| `OPENFILM_COMPOSE_BACKEND` | 只用 `vulkan` 或 `dx12` |
| `OPENFILM_COMPOSE_SOFTWARE=1` | 没有显卡时让处理器来画，只给测试机用 |

这几项测试在 GitHub 的 Windows 机器上自动跑，并自己设好：打开引擎、允许处理器来画，浏览器走 Direct3D 11。自己的电脑上，浏览器用那台电脑的显卡画，结果各有出入，所以要先设 `OPENFILM_COMPOSE=1` 才跑。

导出路线依次是：NVIDIA 全程硬件路线、浏览器内 WebGPU 路线、通用引擎、FFmpeg、浏览器。前两条要求整片都能画，通用引擎可以和浏览器各画一部分。

## 改了引擎之后

`rust/compose` 里的任何改动都要在 Windows x64 上重新编译（需要 Rust 和 Visual Studio Build Tools）：

```powershell
pnpm --filter openfilm build:native-compose
```

它写出程序、所用开源库的声明，和记着「由哪份源码编成」的 `rust/compose/built.json`，三样一起提交。源码改了而程序没有重新编译，`compose-source.test.mjs` 会报错。

## 还没有做的

- 真实 Windows 显卡上的速度：NVIDIA、AMD、Intel 各测一台。
- 解码和编码留在显存里不出来（D3D11 共享）。现在 4K 的瓶颈在编码器和内存搬运。
- Mac 是否也换成通用引擎，等 Windows 跑稳之后再定。
