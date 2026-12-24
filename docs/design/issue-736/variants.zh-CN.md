# 一条作品，多种画幅，逐站确认

[Issue #736](https://github.com/openfilm/openfilm/issues/736) · 设计提案 · [现有桌面版验收范围](../social-desktop.zh-CN.md)

独立创作者先选发布位置，OpenFilm 根据已有成片、平台能力和常用设置给出最少的适用版本。创作者只改例外。没有异常时，一次授权准备本批草稿，之后只在各站完成最后的发布确认。这是设计目标，现有桌面版仍需逐站确认上传。

## 用谁做样板

| 关键决定 | 一手资料 | OpenFilm 采用的设计 |
| --- | --- | --- |
| 通用稿能否给不同站换视频 | [Vista Social 的分站素材](https://support.vistasocial.com/hc/en-us/articles/19420931529499-How-can-I-attach-different-media-when-cross-posting-across-social-profiles)允许在预览里替换单个网络的媒体，修改后该站媒体独立。缩略图和声音可另存副本 | 以此为主交互。分开保存视频、封面、文案的变更。只改小红书封面，正文仍跟随通用稿。每项可恢复跟随 |
| 哪些编辑要在分发页做 | [Metricool 共用模板和分站编辑](https://help.metricool.com/multiposting-edit-per-social-network-85out)、[视频裁切](https://help.metricool.com/edit-images-and-videos-while-scheduling-your-content-wputz)、[封面能力表](https://help.metricool.com/how-to-add-a-cover-thumbnail-to-your-posts-jabtw) | 分发页只做选择和预览。用现有工具调构图、做封面。封面能力按发布位置与授权方式判断，自定义图片、选帧、原站处理分开显示 |
| 如何少做重复工作 | [Repurpose.io 的工作流模板](https://support.repurpose.io/en/article/how-to-create-custom-video-templates-in-repurpose-d8bk3z/)复用画幅、布局和字幕规则，[Premiere 的自动重构图](https://helpx.adobe.com/premiere/desktop/add-video-effects/commonly-used-effects/add-auto-reframe-effect-to-a-sequence.html)派生新序列 | 复用同一份适配方案。复杂剪辑从时间线另存变体，保留原片。当前居中裁切不能代替运动主体追踪 |
| 何时打断创作者 | [Planable 视频校验](https://help.planable.io/hc/en-us/articles/21715457579932-Scheduling-Video-Posts-Across-Multiple-Platforms-in-Planable)区分尺寸、时长等校验与建议，[蚁小二浏览器发布](https://xueyuan.yixiaoer.cn/article/42169)保留原站补充入口 | 可以直接用的默认复用，仅展示真正要决定的事项。限制只阻塞相关目标，建议比例不会强迫用户重剪 |
| 最后如何对比 | [Vista Social 的作品表现报告](https://support.vistasocial.com/hc/en-us/articles/6162339586715-Post-Performance-Report)支持按网络筛选和查看作品表现 | 保持以作品为入口。回看每站实际发送的版本、封面、发布时间与读数来源。各站统计定义不同，不能因站点间播放差异认定某个封面更有效 |

## 最短路径

1. 从「导出完成 → 多平台发布」或「创作者中心 → 发布」进入现有备稿页。先展示通用文案、封面和目标。一个账号可有多个发布位置，例如 YouTube 长视频和 Shorts，默认只选一个，不为同账号意外重复发稿。
2. 目标行直接显示「视频版本」「封面」「需要处理」。正常行默认收起。点某行右侧预览即可换成片、换封面或单独改文案。可把更改应用于同一组，先显示受影响的目标数。已经交接的稿件不接受静默覆盖。
3. 已有导出按文件身份、内容版本和交付参数匹配。复用成立时直接选择。项目源可派生画幅，独立成片可选已有文件。有人物、字幕、画面边缘风险时提示预览。没有可靠检测结果时标为未核对。修改构图回现有画幅工具，修改时长或节奏回剪辑副本。
4. 本批准备前列出账号、实际文件、将上传到的站点及可能的第三方中转，说明可能留存草稿。「准备草稿」明确授权这组上传，不授权发布。账号、文件或内容变化使相应授权失效。首次登录、身份无法核实、验证码、平台必填声明和特殊授权只在相关目标暂停。
5. 汇总页分「待你发布」「需补充」「待核实」。有可靠回读且必填项齐全才显示待发布，按钮打开对应账号的原站编辑页。无原站草稿的渠道明确列出手动动作。停在预检、传输完成、服务商草稿、跳转手机都不能标为原站待发布。提交结果未知不自动重复上传。
6. 有明确回执再绑定作品 ID。无回执优先从原站作品列表选择，标题仅辅助定位。按站点、账号和作品 ID 去重。复盘显示当时发出的版本，切回原项目后再剪不会改写历史。

### 例子

下表是创作者选定的交付方案，比例为示例偏好。假定原片和竖版都符合对应目标的实际要求。

| 目标 | 视频 | 封面 | 新的视频处理 |
| --- | --- | --- | --- |
| B 站、YouTube 长视频 | 已有 42 秒横版 16:9 | 横版，各站按需派生 | 无 |
| 抖音、TikTok、Instagram Reels | 42 秒竖版 9:16 | 竖版图或平台允许的帧 | 同规格竖版生成一次 |
| 小红书视频笔记 | 同一竖版 | 另外排版 3:4 封面 | 只处理封面 |

六个目标共用两份视频。改成 TikTok 专用的 15 秒精剪版才出现第三份视频。仅换封面或改文案不会重新编码。相同比例但内容、画面位置、烧录字幕、帧率或编码不同的交付不能误合并。上传到不同网站仍有各自的传输开销。

## 直接复用和采购边界

- **复用本地。** 现有[画幅预设](../../../plugins/film/src/lib/export-spec.ts#L56)、[同批次导出去重](../../../plugins/film/server/exports.mjs#L4418)、[封面尺寸派生](../../../plugins/film/src/lib/cover-sizes.ts#L12)和[封面裁切](../../../plugins/cut/src/components/cover/CoverCrop.tsx#L44)可用。现在[一份草稿只有一个源文件](../../../packages/openfilm/studio/ui/src/components/library/social/model.ts#L37)，[封面比例切换只改预览](../../../packages/openfilm/studio/ui/src/components/library/social/Cover.tsx#L53)。新增的关键是发布位置与实际交付文件的绑定。旧稿默认继续引用原视频，恢复时不能自动生成或外传。
- **国内先验证供应商。** [蚁小二开放平台](https://open.yxiaoer.cn/)列出账号授权、内容发布和数据回收，需申请审核。[企业合作](https://www.yixiaoer.cn/customized)可选灵径 API 或嵌入 APASS。为共用现有剪辑交互，先验证 API。其[浏览器渠道与命令行预演](https://xueyuan.yixiaoer.cn/article/47199)分属不同操作路径，不能据此承诺都能停在原站最后一步。
- **海外按能力选用。** [Upload-Post 的视频接口](https://docs.upload-post.com/api/upload-video)和[按原站作品 ID 读数](https://docs.upload-post.com/api/get-analytics/)值得验证。其 TikTok 收件箱路线不带视频文案，[TikTok 官方说明](https://developers.tiktok.com/docs/en/content-posting-api-reference-upload-video)也要求在应用内完成编辑发布。[Buffer 草稿](https://developers.buffer.com/examples/create-draft-post.html)可供已有用户选择，服务商草稿仍需后续处理。不能为了省一步换成直接发布。
- **只接满足条件的能力。** 逐站验证能否交付指定视频和封面、可靠区分账号、停止且可重开原站草稿、回传稳定作品 ID 和明确口径的读数。另查授权范围、桌面集成许可、成本、媒体存储和删除。发布不满足条件而读数满足时，只复用读数。未经用户选择不把本地成片送往第三方。

本轮依据公开帮助和项目代码判断。未进行竞品付费后台操作、采购、上传或发帖。
