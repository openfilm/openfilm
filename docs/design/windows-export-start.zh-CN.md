# Windows 视频导出启动与恢复

2026-12-25。在 Windows 11 26200、Ryzen 9 9900X、RTX 5060 Ti 8 GB 和 AMD Radeon 核显上，用 Node 24.14.1、FFmpeg 9.0.2 比较基线 A（`3f66f73d`）和本分支 B。见[各轮耗时、文件和帧摘要](windows-export-start.results.json)。

## 改动边界

* Windows 文件导出在主时间线通过校验并冻结后，就能取得画布尺寸。默认 MP4 的编码试跑和单纯视频时间线的解码像素比对，与 Chromium 启动重叠。正式选型仍按浏览器实测尺寸、输出格式、用户硬编开关及设备状态决定。主进程已指定格式时不会再猜测编码器。驱动繁忙、质量模式失败和软件回退仍由原有选择器处理。
* 导出面板的 HLG 条件需要 CUDA 合成及 HEVC NVENC。单独检查这个条件时，NVIDIA 不可用就结束，避免为 HLG 打开 QSV、AMF 或 Media Foundation 会话。普通 HEVC 仍保留这些候选和软件编码。
* 恢复分段时照常逐文件计包，分段调色输出照常检查流参数、时间戳和关键帧。Windows 按磁盘、核心数和可用内存限制 ffprobe 并发，最多三路。每批开始前和全部校验结束后都检查分段是否可复用。期间遇到外部素材访问或色彩转换失败，会放弃本次复用。浏览器崩溃或用户取消会停止校验，等待已启动的子进程关闭后再释放文件。量化参数、分辨率、帧率与色彩转换保持原值。

## 实测

片源为 FFmpeg `testsrc2` 合成的 1920×1080、30 fps、BT.709 有限范围 H.264 视频。单轨、无声、单 worker。测量 `render()`，不含制备片源、校验或完整桌面 UI。冷启动指独立 Node 进程，操作系统文件缓存可能已热。

3 秒短片在两版都采用原先的 Playwright 导入顺序时测量，每种模式按 A、B、B、A、A、B 独立运行，表中为各三轮中位数。每种模式的 6 份 MP4 文件 SHA-256 均一致，核实了 90 个解码帧、逐帧显示时间戳和色彩标签。

| 编码器 | A，ms | B，ms | 耗时减少 |
| --- | ---: | ---: | ---: |
| NVIDIA NVENC | 2397 | 2051 | 14.4% |
| AMD AMF | 5354 | 4495 | 16.0% |
| CPU libx264 | 2319 | 2146 | 7.5% |

三种模式均允许 CUDA 解码。`no-nvenc` 仅从当前进程候选中移除 NVIDIA H.264 编码器。此机的 Intel QSV 因缺少设备返回 MFX -9，实际编码使用 AMD AMF。AMD 数字仅适用于这台双显卡设备。Intel 成功路径用模拟的 QSV 驱动检查过尺寸与缓存复用，没有 Intel 实机吞吐数据。另用十帧合成片试过 AMD H.264、HEVC 的质量和码率模式，均可用，此机 AMF AV1 不可用。

随后 B 的 Playwright 改为在启动浏览器时加载。以下首轮数字用 `importMs + ms` 包含渲染模块导入，以免把延迟加载误算成收益。切换硬件候选的脚本准备时间在两版中都单独排除。

* 18 秒 NVENC 首轮 4720 → 4401 ms。热进程两轮 A 为 3328、3363 ms，B 为 3417、3375 ms。热进程从准备完成到封装前的每帧耗时均约 5.3 ms，未观察到持续吞吐提升。6 份输出各 540 帧且整文件 SHA-256 相同。
* 12 秒 AMF 首轮 10966 → 10100 ms，两份输出各 360 帧且整文件 SHA-256 相同。12 秒 x264 首轮 4454 → 4296 ms，帧数、帧率、尺寸及色彩标签相同，文件摘要不同。这两组各只有一对样本。
* 为排查 x264 差异，隔离 GPU 后用完全相同的片源、同一进程重跑基线两遍。基线自身两份输出的第 209 帧（B 帧）不同，其余 359 帧的解码像素相同。两片平均 PSNR 为 85.77 dB，最差帧为 60.20 dB、SSIM 为 0.999937。B 的两份文件与基线第二份逐字节相同。此诊断说明 x264 的文件摘要有时会随运行变化，无法据此确定先前那对输出的具体差异。
* 再次用 CUDA 解码、x264 编码，每版各两次，记录片源、成片、逐帧哈希和时间戳。4 份片源摘要一致，4 份成片和解码帧摘要也全部相同，每份均为 360 帧。含模块导入的首轮 A 为 4233 ms、B 为 4063 ms，热进程 A 为 3101 ms、B 为 3107 ms。
* 独立测试 16 个分块，每块 90 帧，全部计包。按 1、3、3、1、1、3 路交错执行，单路中位数 598 ms，三路 249 ms，减少 58.4%。仅计恢复时的计包阶段。机械盘或资源不足时并发会降低。

## 复测

在两份已安装依赖的工作树上运行同一脚本。把基线目录赋给 PowerShell 的 `$base`，当前目录为 B，确保 FFmpeg、ffprobe 在 PATH 且已安装项目所需 Chromium。

```powershell
$bench = 'plugins/film/scripts/bench-windows-export.mjs'
foreach ($rev in @($base, '.', '.', $base, $base, '.')) {
  foreach ($mode in @('auto', 'no-nvenc', 'cpu')) {
    node $bench $rev $mode 3 1
  }
}
foreach ($rev in @($base, '.')) {
  node $bench $rev auto 18 3
  node $bench $rev no-nvenc 12 1
  node $bench $rev cpu 12 2
  node $bench $rev software 12 2
}
node plugins/film/scripts/bench-windows-checkpoints.mjs
node --test plugins/film/lib/render-windows-start.test.mjs plugins/film/lib/render-resume.test.mjs plugins/film/lib/surface-check.test.mjs plugins/film/server/exports-windows.test.mjs
```

两个数字参数依次为片长秒数、同进程运行次数。`cpu` 关闭硬件编码，`software` 另外屏蔽 FFmpeg 加速列表并让 Chromium 使用 SwiftShader。`amd` 和 `intel` 可进一步限制候选，最终以 `encoder` 字段为准。`decoderAttempts` 记录 FFmpeg 命令行申请过的设备，驱动可能自行回落。脚本在计时结束后检查帧、显示时间戳及 BT.709 标签，输出片源、文件与解码帧摘要。设置 `$env:OPENFILM_BENCH_KEEP='1'` 可保留临时目录做逐帧复核。不同类型素材、音频、HDR、重特效、多 worker 和其他显卡需另测。
