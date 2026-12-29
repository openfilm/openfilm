# 长片实测

从 `apps/desktop` 运行。预先用 `node bench/agent-loop.mjs sign-in` 登录隔离的评测应用。每次试验通过桌面聊天提交一次委托，调用真实模型，产生模型费用。每轮都复制原素材到新项目，不把前一轮的作品或检查结果喂给下一轮。

准备一份 `brief.json`，同级 `assets/` 只放可授权使用的普通文件，包括可选的素材说明。每个任务要求在项目根目录导出 `master.mp4`，保留 `film.html`。比如

```json
{
  "prompt": "只用 assets 中的原片和环境声，剪一条 120 秒的中文纪录片。让一个声音细节在前后呼应。保留可编辑时间线。检查并导出项目根目录的 master.mp4，1280×720、24 fps、带声音。",
  "width": 1280, "height": 720, "fps": 24, "duration": 120
}
```

```sh
node bench/film-trials.mjs /path/to/brief.json --rounds 2 --minutes 30 --effort high > before.jsonl
node bench/film-evidence.mjs /project/film.html /project/master.mp4 --width 1280 --height 720 --fps 24 --duration 120
```

两版固定素材、提示、模型（可用 `--model` 指定）、推理档位和时间预算。建议同一机器串行，记录并发、外部负载、重试和缓存。先核对实际模型和档位。超时保留已计量的调用，标记未返回用量的请求。限时内未交付的试验保留在分母中。若单独渲染遗留工程看剪辑，记录为补充审片，不能计为自主交付。

可以用 `--min-duration` 和 `--max-duration` 替代 `--duration`。动态页面未写明时长时，单独验收可信项目可加 `--load-pages`，会打开离线播放器执行项目中的页面。真实试验会在检查时加载这些页面。

## 怎么判断

逐次看 `usage.repeatedInputs`（和此前请求中工具名称及参数完全相同的调用）、`imagesToModel`（各次请求携带的工具结果图片数之和，含重复历史）和 `maxContext`（单次最大输入，含缓存）。命令不同也可能在重复找同一个信息。修改后的原样复验也会被计入，需结合改动判断。

`usage.ok` 只表示本轮正常结束。达到输出上限的次数记在 `usage.lengthHits`。自动续写后仍以 `max_tokens` 结束的试验算中断。`technicalPass` 只检查正常结束、模型与档位、文件和媒体规格。看 `evidence.review.timelineNewerThanMovie` 识别导出后改过时间线的可能，复制文件也可能改变时间。验收前核对版本，并另行判断简报和创作质量。

1. 核对成片规格、时钟、缺失素材和画面空档。响度按交付规格判断。黑场、静默、冻结和剪点匹配是复核线索。叠化、片尾留白和暗部换镜会影响检测。
2. 隐去组别和消耗后，按同一简报逐条审看。记录叙事是否成立、剪点与节奏、构图和字卡可读性、声音的层次与衔接。每项保留时间码和理由。片源数、切点数和视频可解码都不能代替审片。
3. 先比较交付率与质量，再比较总耗时、模型请求、缓存读写、非缓存输入和输出。技术验收和主观评审分列。样本很少或结果分歧时保留逐次数据。
