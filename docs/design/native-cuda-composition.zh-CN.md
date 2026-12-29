# Windows 原生多轨合成实测

本页记录 AVC 与 BT.709 阶段。原生 HEVC Main 10、HLG 输出和编辑器无缓存预览见[六轨 HDR 工程实测](native-hlg-composition.zh-CN.md)。

本次在 Windows x64、RTX 5060 Ti 8 GiB、Ryzen 9 9900X 上验证。项目依赖中使用的原生程序由仓库的 Windows 构建脚本生成。详细数值、素材指纹和输出哈希保存在[原始结果](native-cuda-composition.results.json)。

## 实拍三轨工程

从原工程的八段手机实拍 HEVC 10 位 HLG 素材取景，分别拼接为三条 4K 视频。一次性校正方向、转换为 BT.709 限幅 H.264、统一到 30 fps，并将各路首帧时间对齐到零。两组共用这三份输入，计时不含素材准备。原文件保持原样。

[工程模板](fixtures/cuda-4k/film.html)使用 2160 × 3840 竖屏，三路画面全程重叠 11 秒，共 330 帧。顶层为圆形裁切、椭圆渐变蒙版、滤色混合、色相和饱和度调整。中层为四边形裁切、褐色滤镜、亮度和对比度调整，叠加往返缩放和透明度动画。底层做亮度、对比度和饱和度调整。保留顶层音轨。未使用预览代理进行 4K 导出。

| 测量口径 | WebGPU 基线 | 原生 CUDA | 比值 |
| --- | ---: | ---: | ---: |
| 每次新开 Node 进程，三次中位数 | 15.102 s | 6.223 s | 2.43× |
| 同一进程交替运行，三次中位数 | 14.479 s | 5.447 s | 2.66× |
| 独立进程端到端吞吐 | 21.85 fps | 53.03 fps | 2.43× |
| 720 × 1280 无声预览缓存，一次对照 | 4.480 s | 2.849 s | 1.57× |
| 整卡显存采样峰值，独立进程三次中位数 | 1,310 MiB | 999 MiB | 降低 23.7% |

计时从调用正式渲染入口开始，到文件封装完成结束。显存来自每 500 ms 一次的 nvidia-smi 整卡采样，受其他程序影响，可能漏掉瞬时峰值。独立进程的每次输出都与对应路径的复用进程输出哈希相同。端到端平均吞吐包含初始化耗时，不能据此推断交互帧间隔。

## 画质和时序

使用相同 NVENC P5 高质量预设、B 帧结构、目标帧率和码率约束。新旧输出均为 High Profile、8 位 4:2:0、BT.709 限幅、330 帧、11 秒。压缩音轨 SHA-256 完全相同。视频码率从 55.89 Mb/s 变为 55.32 Mb/s。

逐帧对齐两份输出后，全分辨率 SSIM 均值 0.997477，最低 0.996548。PSNR 均值 53.31 dB，最低 51.95 dB。FFmpeg libvmaf 使用 vmaf_4k_v0.6.1，以旧版成片为参考，330 帧均达到模型上限 100。模型封顶无法证明无损。重采样、舍入、关键帧位置和有损编码都会影响像素。该对照验证与原导出的接近程度，未衡量手机 HDR 到 SDR 的转换损失。

另将原来的六轨项目副本按 2160 × 3840、30 fps 重新导出。该工程保留手机 HEVC、图片、变速、停帧、网页叠层和音频，全长 34.516 秒、1,035 帧。走原兼容路径，用时从先前单次 28.005 秒变为 29.069 秒，两份 MP4 文件 SHA-256 相同。这组结果没有显示提速。

## 预览交互

以完整 4K 视口驱动编辑器的 watch 入口，按 requestAnimationFrame 记录约 10.84 秒的帧间隔。用同一个已生成的 4K 预览文件覆盖时间线时，原始测试 P95 为 33.9 ms，修改后两次为 18.4 和 18.2 ms，最长间隔分别为 50.6 和 34.5 ms。覆盖稳定时暂停底层静音视频，离开覆盖区前分批恢复。缓存播放仍偶有长帧。纯实时、无缓存播放 P95 从 34.1 ms 到 34.3 ms，未显示改善。这些数字描述预览调度，不代表显示器实际呈现的独立视频帧数。

## 生效边界和异常处理

- 当前针对 Windows x64 的 NVIDIA 设备、可验证的渐进式 8 位 BT.709 限幅 AVC MP4、最多三路并发视频和标准高质量或标准质量 H.264 NVENC 导出。复用现有项目的时间线、MP4 索引、源文件版本检查、CSS 逐帧采样和音频混合。
- 以显示时间排序，按解码顺序送入 NVDEC。重复画面复用映射，裁切、缩放、蒙版、混合、调色与 2×2 色度平均在 CUDA 核中一次完成。输出直接写入已注册给 NVENC 的 NV12 缓冲区。纯视频按最多 10 秒分段，避免为浏览器读回预算重复预卷解码。
- 在这条路径上，应用不把解码视频或成品未压缩视频帧下载到 CPU 再上传。对本工程而言，原先通过浏览器回读的 NV12 数据量为 4,105,728,000 字节。该数值是按分辨率和帧数计算的逻辑大小。CPU 仍负责压缩包、参数、音频和封装。HTML 标题和字幕由浏览器生成 PNG，在内容变化时经 WIC 解码并上传一张图层。没有使用硬件总线分析器测量驱动内部搬运。
- [NVIDIA 解码接口说明](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.0/nvdec-video-decoder-api-prog-guide/index.html)描述了映射时的设备内处理和复制。[NVIDIA 编码接口说明](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.0/nvenc-video-encoder-api-prog-guide/index.html)描述了外部资源注册。这里的零拷贝限定为原始视频帧不往返主机内存。
- 对于默认 BT.709 交付，不支持的滤镜及脚本、自定义编码参数、不同平台或不支持的驱动使用已有路径。遇到解码错误、改源、时钟异常、编码参数不一致或码率超限，整次原生合成退出并从原素材重新渲染。取消操作会直接终止。复用已完成片段也要验证编码配置、每帧的显示时间和解码时间。显式选择 HLG 后，无法保留 HDR 时会报错。
- 运行结果中的 drawing.cudaCompositeFrames 记录原生合成帧数。drawing.cudaCompositeFallbacks 记录整片重试。环境变量 OPENFILM_CUDA_COMPOSITE=0 关掉整个原生程序，单镜头调色和播放副本也不再用它。安装版用 `setx OPENFILM_CUDA_COMPOSITE 0`，完全退出后重开。

## 复测

按[原生程序构建说明](../../packages/openfilm/scripts/native-grade.md)准备运行环境。复制工程模板到单独目录，在同目录放入至少 11 秒、起始时间为零的三条 BT.709 限幅 AVC MP4，依次命名为 cam1.mp4、cam2.mp4、cam3.mp4。提供其他实拍素材可验证同类工作负载。原始私人素材未随仓库分发。

```powershell
$project = 'D:\test\cuda-4k'
node plugins/film/scripts/bench-cuda-compositor.mjs $project 3
node plugins/film/scripts/bench-cuda-compositor.mjs $project 1 720
node plugins/film/scripts/bench-cuda-preview.mjs $project
```

第一条命令在新临时目录写入各组输出、逐帧 SSIM、PSNR 和汇总。将其中的 cuda-0.mp4 复制到测试工程并命名为 preview.mp4，再运行下列命令可测缓存覆盖下的播放。

```powershell
node plugins/film/scripts/bench-cuda-preview.mjs $project preview.mp4
```

保留各帧统计时，可以在第一条命令的输出目录补跑 4K VMAF。

```powershell
ffmpeg -v error -i cuda-0.mp4 -i webgpu-0.mp4 -filter_complex "[0:v]settb=1/30000[a];[1:v]settb=1/30000[b];[a][b]libvmaf=model=version=vmaf_4k_v0.6.1:log_fmt=json:log_path=vmaf-4k.json:n_threads=10" -f null -
```
