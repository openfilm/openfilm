# 六轨原片的 Rust 连续解码和 D3D11 特效预览

2026-12-22，Windows x64，RTX 5060 Ti 8 GB，Electron 桌面端，Chromium 156.0.8078.100。改动前为 `1be3b3cfe0a8`。本次使用同一台机器、同一批六个不同的 HEVC Main 10 MOV 和同一条 4.6 秒时间线。[各轮读数和质量校验](native-timeline-gpu.results.json)不包含原片和截图。

**还不能认定实现了稳定 30 FPS。** 默认开启 Rust 连续解码，沿用六路 P010 画面和浏览器特效。单张原生合成画面的平均实显速度超过 30 FPS，但精确跟手变慢，帧间隔和颜色仍不符合替换条件。启动 Windows 桌面进程前设置 `OPENFILM_GPU_EFFECTS=1` 才允许这条路径。关闭后重新启动即可恢复默认。没有改变网页的导出、代理或 SDR 转换设置。

## 实测

六路 3840×2160、30 FPS、BT.2020 HLG 源在整个测试中同时可见，带旋转、裁切、滤镜、渐变蒙版、几何裁剪、透明度、滤色混合和独立 SVG 标签。验证六份文件摘要、实际原片请求、硬件解码和渲染缓存状态。每次拖动按独立的 60 Hz 输入发送 180 个时间点，含反向和变速，未使用预渲染文件。拖动取每种配置三轮的中位数，时间越小越好。

| 指标 | 改动前 | 默认 P010 | 开启原生特效 |
| --- | ---: | ---: | ---: |
| 匀速实显 FPS | 19.26 | 20.67 | 34.24 |
| 匀速精确目标 FPS | 11.45 | 10.50 | 5.60 |
| 匀速实显帧间隔 P95，ms | 133.4 | 100.0 | 95.7 |
| 匀速松手至精确显示，ms | 63.1 | 46.6 | 43.0 |
| 变速实显 FPS | 17.32 | 19.31 | 24.81 |
| 变速精确目标 FPS | 9.42 | 10.13 | 5.82 |
| 变速实显帧间隔 P95，ms | 133.4 | 100.0 | 158.6 |
| 变速松手至精确显示，ms | 239.9 | 232.7 | 264.7 |
| 20 次随机定位总时间，ms | 1871 | 1884 | 2436 |
| 64 次逐帧操作总时间，ms | 4474 | 3960 | 3740 |
| 24 次中断后精确定位 P95，ms | 184.8 | 158.8 | 202.8 |

- 实显按视频呈现回调统计，去除连续重复时间戳。途中显示的每一帧都必须来自六路源的共同时间戳，位于已跨过的区间。精确目标只统计编辑器实际完成且命中当次输入的不同目标。合成模式按一个物理输出计数，同一个画面只采样一次，再对照六份时间索引。两种 FPS 均包含冷启动和末次拖动排空，不把松手后的补帧计入。
- 原生特效的匀速三轮实显分别为 38.47、34.24、34.23 FPS。对应精确目标为 6.58、5.54、5.60 FPS。更大的批次能多显示途中画面，也会增加等待下一次精确目标的时间。30 FPS 每帧预算约 33.3 ms，间隔 P95 仍明显超出预算。
- 改动前随机定位、逐帧和中断取三次中位数，最终两条路径各跑一次这些非拖动测试。默认匀速精确目标回退约 8.3%，随机定位没有明确提速。各轮最后一次松手定位均命中原片时间戳。结果文件中 `baseline`、`planar`、`composite` 对应表格。保留了调参前的 `initialPlanar` 和 `initialComposite` 供核对，未混入最终读数。

## 连续播放

每轮含 4 次短播放和 3 次从不同时间点开始、每次约 4 秒的持续播放。按编辑器时钟抽样，同步记录浏览器丢帧计数、时间误差、可见帧和采样间隔。基线持续播放跑了两轮，下表列第一轮和两种最终配置各一轮。第二轮基线同样观察到 2304 个源时间点，误差 P95 为 33.2 ms。

| 持续播放 | 改动前 | 默认 P010 | 开启原生特效 |
| --- | ---: | ---: | ---: |
| 可见源时间点，合计 2322 个 | 2304 | 2304 | 2304 |
| 时钟绝对误差 P95，ms | 33.87 | 33.30 | 37.77 |
| 最长连续重复观测，ms | 16.9 | 16.8 | 33.7 |
| 开播预备时间中位数，ms | 107 | 139 | 163 |
| 浏览器报告丢帧 / 混时刻采样 / 倒序 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |

默认短播放预备时间中位数从基线的 137 ms 降到 78 ms，持续播放预备时间增加。三个输出组合的最终持续播放均有 18 个源时间点未被动画刷新回调采到。片段端点和采样时机都会影响覆盖率。浏览器零丢帧无法证明整段播放绝无卡顿，这个短工程也不能代表长时间剪辑。

默认第三轮变速测试控制台出现一次 `net::ERR_NO_BUFFER_SPACE`，未查明对应资源。该轮仍保留，六路原片请求、时间戳、格式和松手检查均通过。独立重跑 `repeat` 未再出现，匀速实显 21.35 FPS，变速 18.20 FPS。部分基线与新版进程在输出最后一项数据后都出现 Chromium 的 `GPU state invalid after WaitForGetOffsetInRange` 日志，未确认原因。

最终入库前统一了 HLSL 源文件的行尾。着色器以字节形式嵌入可执行文件，两次构建的摘要分别记录为 `timingBinarySha256` 和 `binarySha256`。统一行尾后的三项 GPU 正确性测试通过，首帧误差不变。使用入库版本单独复测的匀速和变速实显为 31.97、24.00 FPS，匀速精确目标为 6.26 FPS，帧间隔 P95 为 119 ms。此轮单列于 `normalizedShader`。

## 画质与适用范围

1. 原片硬解与 FFmpeg 软件解码对照，六路合计 180 次定位，共 4,478,976,000 字节 P010 全部一致。持久解码另对每路第 1、2、4 帧做 P010 逐字节比较，并验证跨包、重排和片尾排空。Electron 共享纹理抽查 120 帧，含 72 帧参考图，另查 24 帧实际呈现画面，未发现样本差异。
2. 默认最终版的五次拖动与五次确认共 10 张 4K 截图，PNG 摘要与基线全部一致。初版其中一张曾有 65 个像素相差一级。截图只能比较当前桌面显示，测试中 `dynamic-range: high` 为假，未测 HDR 显示器峰值亮度。
3. 原生 D3D11 合成直接读取这台机器上六路硬解的 P010 纹理，以 BT.2020 HLG 计算，输出共享 RGBA16F。没有预转 SDR。另一设备读回首帧，与 FFmpeg 软解加独立双精度公式对照。抽查 169,641 个像素，508,923 个 RGB 通道，最大误差 0.000490，全部低于 1/1023，保留 22,840 个大于 1 的通道值。这个测试衡量同一公式的实现精度。
4. 原生特效结果与原有浏览器 CSS 的最终呈现存在差异。五张拖动截图的整图 SSIM 为 0.982232 至 0.984467，最低局部 SSIM 为 0.960857。停留后可能交回原播放器，个别确认画面与基线一致。原生混合公式、取样和浏览器颜色管理的影响尚未分别量化。此模式不作为画质验收基准。

## 实现边界

- Windows 桌面主进程校验来源、原片版本、压缩范围和显示顺序。已验证的连续播放按流保留 Rust Media Foundation 解码状态。跳转、摄像机变化或不连续的 PTS 会重建游标或回退。只有确定剩余画面不依赖时才跳过起播前的 B 帧。
- Rust 按时间戳为每个输出寻找对应的摄像机纹理，拒绝缺轨、重复时间戳和错序续播。六个解码线程各自保留输出样本。原生合成最多处理八个时刻，一批只等待一次 D3D11 fence。共享句柄按输出独立归还，纹理占用达到上限时只对明确的忙状态重试一次。无法直接采样的解码纹理会走 GPU 内复制。
- 默认播放每批最多两个时间点，合成播放每批最多三个，均只允许一个进行中的请求。调度器会取消无效工作、释放没有显示的帧，并在取消开播或首帧超时后回收资源。编辑器仍负责采集时间线输入、解析样式、选择可跨过的时间点、跟随音频时钟和等待实际显示回调。没有把整个时间线迁出 JavaScript。
- 合成只接受通过校验的 3 至 6 路同时间戳 4K 静态视频栈。支持本工程所用的裁切、旋转、颜色矩阵、渐变蒙版、多边形与椭圆裁剪、滤色等。顶层 SVG 标签留在 DOM。动画、动态 LUT、未知样式、中间插层、非同步时间线及设备不支持时保留原路径。这个更改只覆盖预览。

## 复现

在仓库根目录使用 Windows x64、可用的 HEVC 解码器、D3D11、FFmpeg、Rust MSVC 和项目锁定依赖。将 `OPENFILM_SIX_HDR_PROJECT` 指向含有六份原片、`six-hdr.json` 和 `film.html` 的工程。旧版本与新版本分别运行，保持同一显示设置。每次使用新输出名，截图单独执行。

```powershell
pnpm.cmd --filter openfilm build:native-preview
$project = $env:OPENFILM_SIX_HDR_PROJECT
$dest = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $dest | Out-Null
$env:OPENFILM_P010_RESULTS = Join-Path $dest 'source.json'
cargo test --manifest-path packages/openfilm/rust/preview/Cargo.toml --locked -- --include-ignored --test-threads=1 --nocapture
$bench = 'plugins/film/scripts/bench-six-hdr.mjs'
foreach ($mode in '0', '1') {
  $env:OPENFILM_GPU_EFFECTS = $mode
  node $bench $project "$dest/$mode-1.json" --desktop --native drag60 dragVar seek step interrupt resume sustain
  node $bench $project "$dest/$mode-2.json" --desktop --native drag60 dragVar
  node $bench $project "$dest/$mode-3.json" --desktop --native drag60 dragVar
  node $bench $project "$dest/$mode-shots.json" --desktop --native shots
}
Remove-Item Env:OPENFILM_GPU_EFFECTS
node $bench $project "$dest/shared.json" --desktop --native sharedCheck surfaceCheck
node plugins/film/scripts/compare-six-hdr.mjs "$dest/0-shots.json" "$dest/1-shots.json" "$dest/display.json"
```

在旧版仅跑模式 0。跨版本画面对照时，将最后一行的两个输入改为两次运行各自的截图 JSON。报告不收录本地路径、原片、访问令牌和截图。
