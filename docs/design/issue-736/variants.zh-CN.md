# 一条作品，多种画幅，一次确认备稿

[Issue #736](https://github.com/openfilm/openfilm/issues/736) · 桌面版设计与实现 · [现有桌面版验收范围](../social-desktop.zh-CN.md)

独立创作者只需准备一份通用稿，选择要发布的账号，再按需调整视频、封面和文案。所有适配、封面裁切和版本管理都在本机完成。没有接入分发供应商、外部转码服务或社媒 API。在[同一张清单](batch.zh-CN.md)核对账号和素材，最终发布和定时由本人在原站完成。

## 用谁做样板

| 关键决定 | 一手资料 | OpenFilm 采用的设计 |
| --- | --- | --- |
| 通用稿能否给不同站换视频 | [Vista Social 的分站素材](https://support.vistasocial.com/hc/en-us/articles/19420931529499-How-can-I-attach-different-media-when-cross-posting-across-social-profiles)允许在预览里替换单个网络的媒体，修改后该站媒体独立。缩略图和声音可另存副本 | 以此为主交互。分开保存视频、封面、文案的变更。只改小红书封面，正文仍跟随通用稿。每项可恢复跟随 |
| 哪些编辑要在分发页做 | [Metricool 共用模板和分站编辑](https://help.metricool.com/multiposting-edit-per-social-network-85out)、[视频裁切](https://help.metricool.com/edit-images-and-videos-while-scheduling-your-content-wputz)、[封面能力表](https://help.metricool.com/how-to-add-a-cover-thumbnail-to-your-posts-jabtw) | 在备稿页换素材、取帧和裁封面。复杂调整回现有剪辑工具。核对页保留需在原站完成的操作 |
| 如何少做重复工作 | [Repurpose.io 的工作流模板](https://support.repurpose.io/en/article/how-to-create-custom-video-templates-in-repurpose-d8bk3z/)复用画幅、布局和字幕规则，[Premiere 的自动重构图](https://helpx.adobe.com/premiere/desktop/add-video-effects/commonly-used-effects/add-auto-reframe-effect-to-a-sequence.html)派生新序列 | 复用同一份适配方案。复杂剪辑从时间线另存变体，保留原片。当前居中裁切不能代替运动主体追踪 |
| 何时打断创作者 | [Planable 视频校验](https://help.planable.io/hc/en-us/articles/21715457579932-Scheduling-Video-Posts-Across-Multiple-Platforms-in-Planable)按发布位置检查尺寸、时长等条件，[蚁小二浏览器发布](https://xueyuan.yixiaoer.cn/article/46278)从制作页直达发布队列 | 优先复用已适配的成片。文件失效只阻塞相关账号，建议比例不强制重剪。原站限制和必填项在各站核对 |
| 最后如何对比 | [Vista Social 的作品表现报告](https://support.vistasocial.com/hc/en-us/articles/6162339586715-Post-Performance-Report)支持按网络筛选和查看作品表现 | 保持以作品为入口。回看交接时的版本、封面、记录时间与读数来源。各站统计定义不同，不能因站点间播放差异认定某个封面更有效 |

资料来自公开帮助与产品说明，没有登录竞品付费后台。对标的要点是让用户从剪辑结果直接进入一份可复用的多账号稿件。平台支持范围、限制与账号身份以原站为准。

## 实际操作

1. 从「导出结果 → 更多 → 多平台发布」或「创作者中心 → 发布 → 多平台发布」进入。填一次标题、正文、话题和封面，勾选发布账号。一个账号在一份稿件中对应一个位置。YouTube 常规视频与 Shorts、Instagram Reels 与动态会影响画幅建议，发布类型在原站核对。
2. 在通用稿点「适配视频」。每行可沿用原片、选已有剪辑、从同一项目导出记录选取，或从原片生成新画幅。点账号名预览该站视频与封面，拖动取样条检查任意时刻。只想改一站时进入该账号点「更换视频」。「恢复原片」不改变独立封面和文案。
3. 从原片适配支持 16:9、9:16、1:1、3:4、4:5。默认补黑边保留全画面。居中裁切只改当前行，可同步给其他同画幅账号。裁切不跟踪主体，尤其要核对字幕和画面边缘。相同原片、画幅和取景方式共用一次编码。选择「记住画幅」后，下一条作品可显式套用相同账号和发布位置的设置，不会复用旧素材或替换已指定的剪辑。
4. 要改变节奏、字幕或构图，回到剪辑制作时间线副本。在「从时间线导出」选同项目已保存的剪辑、短边尺寸和取景方式。一批从一条完整时间线导出，可能比原先裁短的成片更长。查看实际导出结果后点「应用版本」。需多条剪辑时可分批应用。取消不会改写原剪辑。
5. 封面可选项目已保存的设计、从该账号实际成片选帧或导入本机图片。比例按钮只预览，「调整封面」支持拖动、方向键与缩放，确认后生成 JPEG。通用封面和各账号独立封面可分别编辑。原站可能再次裁切或仅允许选帧。
6. 「分发核对」列出每站实际交接文件。点「查看备稿清单」后一次确认上传，遇到验证或控件不明确时由本人处理。上传可能在原站留存草稿。YouTube 走系统浏览器手动交接。任何路径都不会点击发布。已交接的任务锁定，结果不明不自动重传。
7. 本人提交后登记结果，从作品列表、作品链接或报表关联作品。数据复盘保留交接时的视频名称、比例、时长和封面，并按作品保存历史。原站如有二次修改，本地快照不代表最终上线画面。

[同画幅共用竖版](34-video-versions.png) · [从工程导出并核对独立封面](35-timeline-versions.png) · [调整封面构图](36-cover-versions.png) · [分发前核对文件](37-review-versions.png) · [复盘与历史](38-version-history.png)

### 例子

下表是创作者选定的交付方案，比例为示例偏好。假定原片和竖版都符合对应目标的实际要求。

| 目标 | 视频 | 封面 | 新的视频处理 |
| --- | --- | --- | --- |
| B 站、YouTube 长视频 | 已有 42 秒横版 16:9 | 横版，各站按需派生 | 无 |
| 抖音、TikTok、Instagram Reels | 42 秒竖版 9:16 | 竖版图或平台允许的帧 | 同规格竖版生成一次 |
| 小红书视频笔记 | 同一竖版 | 另外排版 3:4 封面 | 只处理封面 |

六个目标共用两份视频。改成 TikTok 专用的 15 秒精剪版才出现第三份视频。仅换封面或改文案不会重新编码。相同比例但内容、画面位置、烧录字幕、帧率或编码不同的交付不能误合并。上传到不同网站仍有各自的传输开销。

## 实现与验证

- [工程导出](../../../packages/openfilm/studio/ui/src/components/library/social/projectDeliveries.ts)复用 [Film 画幅预设](../../../plugins/film/src/lib/export-spec.ts)和[现有导出队列](../../../plugins/film/server/exports.mjs)，跟踪本批任务 ID、工程与版本，核对输出尺寸及原生文件授权。全部校验成功后才一次性应用。已有成片和时间线不被覆盖。
- [本机适配](../../../apps/desktop/src/social-variants.mjs)只处理明确选择或已授权的文件，使用本机 FFmpeg 生成 H.264 MP4，短边 1080 像素。按文件身份和转换参数复用，处理中检查空间，取消或失败清理未完成副本。已成功的副本保留在应用数据目录供草稿继续使用，当前不自动清理。时间线导出保存在项目导出设置指定的目录。
- [封面裁切](../../../packages/openfilm/src/cover-crop.mjs)与剪辑页共用构图计算。选择项目设计时通过本机 Film 插件渲染，发布页只保存 JPEG，不改原设计。抖音和小红书沿用原有的[原站上传适配](../../../apps/desktop/src/douyin-cover.mjs)。
- [账号绑定](../../../packages/openfilm/studio/ui/src/components/library/social/versions.ts)兼容没有视频字段的旧稿。显式损坏的版本不能自动换成原片。备稿、手动拖拽、交接前和平台取文件时会复核文件。某个版本失效只影响引用它的账号。压缩包的视频清单只附文件名、比例和时长，不含本机目录或视频本体。
- [隔离桌面测试](../../../apps/desktop/bench/social.test.mjs)实际创建工程、导出、选项目封面、移动取景框、从竖版取帧，验证恢复视频与恢复封面互不影响。另用两个模拟站点验证失效稿件隔离、共用一份竖版、单站恢复横版、接收文件摘要比对、没有发布点击、读数保存及重开对比。网页来自离线测试页面，无真实平台登录或发帖。各渠道既有验证范围见[桌面验收记录](../social-desktop.zh-CN.md)。
