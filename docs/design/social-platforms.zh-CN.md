# 从 OpenFilm 发到社媒 · 平台接入与统计调研

核验于 2026-12-23，服务 [#736](https://github.com/openfilm/openfilm/issues/736)。首批对象是剪好一条片子、自己运营国内多个账号的创作者。另见[入口、交互与验收方案](social-publishing.zh-CN.md)和[桌面实测、五站网页协议与数据边界](social-browser.zh-CN.md)。

**先让创作者在一处准备五站的成片和发布信息。** 国内优先验证 B 站投稿与数据回传，抖音走获批的扫码投稿。其余账号保留本地发布包和官方工作台入口。海外优先验证 YouTube 的原生定时和单片留存，再考虑 Instagram 专业账号及 TikTok。多站覆盖可以通过合作服务加速，授权、确认和发布记录仍由 OpenFilm 管理。

这里核对了平台一手文档、官方工作台公开页面、产品操作说明和仓库。未用生产应用申请权限、绑定账号或实发。以下用「可申请」表示有文档的接入路径，用「待验」表示未能据此确认当前应用、账号或场景可用。产品宣传只证明厂商这样描述其产品。表中未见定时字段，指所查第三方发布路径，原生客户端可能另有功能。

## 一、国内个人创作者第一屏

| 目标 | 没有特殊资质时的可交付动作 | 值得验证的升级 | 统计第一步 |
| --- | --- | --- | --- |
| 哔哩哔哩 | 准备视频、封面、分区和投稿信息，去创作中心 | 开发主体获批后由 UP 主授权，直接提交审核 | 先留稿件链接，另获授权后按单稿 ID 取数 |
| 抖音 | 打开创作者中心，复制最终描述和话题 | 创作工具获批后，符合场景的小文件可扫码到手机确认 | 有回调则关联作品，分析权另验 |
| 小红书 | 选笔记封面，分开复制标题和正文，打开创作服务平台 | 关注账号开放平台内测 | 先在原站查看，核定导出文件使用范围 |
| 微信视频号 | 备好描述、封面、成片，在视频号助手发表 | 优先验证原生下载的作品明细 | 用户导入，账号与作品分开 |
| 快手 | 备好视频、封面、标题，在官方工作台完成 | 仅向满足条件的内部或签约场景提供代发试点 | 个人默认手动，获批场景单独核对数据权限 |
| 微博（扩展） | 去微博发布，保留链接 | 验证认证、套餐和原生视频命令 | 博文互动和视频播放分别核对 |

三种不同的授权要逐个判断。开发者能否提供这项服务，创作者有没有把特定账号的特定权限给应用，本次作品是否符合场景。界面只展示三者交集。账号可登录、可发视频、可读已发状态、可取作品数据、可读粉丝走势是五个不同结论。

### 哔哩哔哩优先跑通投稿到复盘

- [入驻说明](https://openhome.bilibili.com/doc/4/cbdcee3b-f57e-5c7b-cf27-83892fb811c4)目前不向个人开发者开放入驻，应用备案主体要符合要求。这里说的是开发主体。独立 UP 主能否授权还要按实际应用类型和获批范围验证。不能把开源安装本身当作已有应用资格。
- [稿件提交](https://openhome.bilibili.com/doc/4/f7fc57dd-55a1-5cb1-cba4-61fb2994bf0f)需要 `ARC_BASE` 和用户授权。视频上传完成后还要交稿件，分区、标题、标签、原创或转载声明进入校验，转载必须填来源。该接口未列预约参数。[封面接口](https://openhome.bilibili.com/doc/4/8243399e-50e3-4058-7f01-1ebe4c632cf8)接受 JPEG/PNG，最大 5 MB，最小 960 × 600，建议至少 1146 × 717。导出的 16:9 视频与投稿封面的裁切应独立预览。
- [稿件查询](https://openhome.bilibili.com/doc/4/d9554788-dcef-f139-6217-b487d41c3826)可凭 `resource_id` 查审核、驳回原因和链接。提交成功先显示「已投稿」，审核通过后再显示平台确认的状态。保留资源 ID 与平台作品标识的映射。
- `ARC_DATA` 的[单稿统计](https://openhome.bilibili.com/doc/4/3f46ac2e-1318-3aa0-5548-0d9fd624d520)可见播放、弹幕、评论、收藏、投币、分享、点赞和发布时间。[整体数据](https://openhome.bilibili.com/doc/4/708a4ce5-5a6e-d8ce-b2e8-ff8a26a83b05)是近 30 天增量汇总，不能分配给某个视频。`USER_DATA` 的[用户统计](https://openhome.bilibili.com/doc/4/90936ab5-7c06-e24f-2ad0-0fd6e10c7386)单独提供粉丝、关注和过审稿件数。验证手动发出的旧稿能否查询，不假设可任意读历史作品。
- [开发者协议](https://openhome.bilibili.com/agreement/developer-service)约束授权用途、向其他服务提供数据、用户删除要求与退出清理。关联 UP 主须有完整账号使用权或合法运营授权并取得同意。还需核对[首次关联及撤权说明](https://openhome.bilibili.com/agreement/privacy-policy)。先用获批应用验证投稿、封面、查稿和读数四项。数据能力未获批仍可独立提供前两项。

### 抖音的扫码投稿与代发要做成两条路径

- [投稿场景与门槛](https://developer.open-douyin.com/docs/resource/zh-CN/dop/operation-standard/platform-capabilities/useclue)允许符合条件的网站应用申请 H5 投稿，限定应用类型、主体和创作分享场景，企业主体有注册资本及年限门槛，企业宣传、商品介绍等营销内容不走此路。[权限合并公告](https://developer.open-douyin.com/forum/bulletin/post/675f95553f2e23fe30f6bf7a)说明控制台已有调整。先验证 OpenFilm 是否能以正式网站应用承接桌面端场景。
- [H5 投稿](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/sdk/web-app/h5/share-to-h5)需要线上可取的 MP4/MOV，单个不超过 128M。可带标题和话题，未见独立视频封面字段。用户确认把成片交给指定中转服务后才生成二维码，扫码后在抖音完成。超限给「生成较小副本」和「直接去创作者中心」，拒绝中转照常可用本地文件。
- [分享结果](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/video-management/douyin/search-video/video-share-result/)需要 `need_callback` 和有效期一小时的 `share_id`，正确关联后才可能得到投稿事件及作品标识。[字段下线公告](https://developer.open-douyin.com/forum/bulletin/post/6736c38048f043667b75f70a)已移除部分接口的审核、可见性字段。扫码、收到投稿事件和公开可见要分开。没有有效回调时请用户关联作品。
- [使用规范](https://developer.open-douyin.com/docs/resource/zh-CN/dop/operation-standard/platform-capabilities/usage-spec)限制代发为企业内部或签约账号，要用户亲自操作、明示账号并提供勾选，限制个人数据商业化统计与同质化多发。[服务端创建视频](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/video-management/douyin/create-video/video-create)的历史说明列出 `video.create.bind`、按秒选帧或图片、创建后审核。静态说明可读，但未登录浏览器载入后曾显示页面不存在，当前接口、封面字段和新增申请都要再向平台核实。[视频互动数据](https://developer.open-douyin.com/capacity-center-page/capacity-detail/7448483112163590181)描述了播放、平均播放时长、赞评分享等能力。须另核应用、账号、用途和字段授权，扫码用户不自动获得这些数据。[授权说明](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/sdk/mobile-app/permission/overall-permission)中的数据经营能力还需电脑端授权。

### 小红书与视频号宜先做手动发布体验

- 小红书有两套容易混淆的入口。[分享开放平台](https://agora.xiaohongshu.com/)标示暂停接入，[JS 分享规范](https://agora.xiaohongshu.com/doc/js)限制自动填充标题、文案和话题。[账号开放平台](https://openaccount.xiaohongshu.com/docs/scope)的 `write_notes` 需特定场景人工审核，和 `read_notes`、含粉丝与笔记数的 `user_profile` 都在内测。通用 `basic_info` 不含这些能力。[API 参考](https://openaccount.xiaohongshu.com/docs/api-reference)未核实普通视频笔记直发、定时和逐篇表现。提供本地文案、单字段复制、封面裁切及[打开创作服务平台](https://creator.xiaohongshu.com/login)，由作者选择粘贴和发布。
- [微信视频号助手](https://channels.weixin.qq.com/login.html)公开说明支持发表、获取视频链接、查看视频和粉丝数据、下载作品明细。普通创作者第三方视频投稿和数据接口待验。[微信移动应用分享](https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Share_and_Favorites/Android.html)、公众号发布与视频号小店商品管理不能证明视频号投稿可用。首个导入试点选作品明细，拿到现版脱敏样表再确定格式、作品标识和时间窗。

### 快手与微博

- [快手管理规范](https://open.kuaishou.com/platformDocs/newGuide/applicationManagementSpecifica.html)同样限定内部或签约账号，并要求前台操作与确认同步勾选，限制数据公开、商业使用，合作终止须清理相关数据。[视频发布](https://open.kuaishou.com/platformDocs/openAbility/contentManagement/createAVideo.html)用 `user_video_publish` 上传、提交标题和封面，保留 `photo_id`，未见定时字段。[作品查询](https://open.kuaishou.com/platformDocs/openAbility/contentManagement/searchForVideos.html)另需 `user_video_info`，有处理中标志、播放、赞、评、作品数。[用户信息](https://open.kuaishou.com/platformDocs/openAbility/userInformation/publicInformation.html)的关注与粉丝再看 `user_info`。不能用授权登录二维码替代投稿。
- [微博官方 CLI](https://open.weibo.com/cli/quickstart)要求开发者认证、授权、体验服务或充值额度。体验服务不含统计与趋势，按实际账号检查可用命令和套餐。[产品说明](https://open.weibo.com/cli)的博文发布、互动和趋势分析尚不足以确认普通账号的原生视频、封面、预约和单视频完播。

### 五站官方工作台和手机接力

以下工作台在未登录状态能到达官方页面或登录页。上线前分别用新登录、已有登录态和切换账号验证落点，深链失效要能回到工作台。显示「请核对平台当前账号」，不能凭本地别名推断浏览器正登录谁。

| 站点 | 稳定入口 | 投稿深链候选，登录后待验 |
| --- | --- | --- |
| 哔哩哔哩 | [创作中心](https://member.bilibili.com/) | [视频投稿](https://member.bilibili.com/platform/upload/video/frame) |
| 抖音 | [创作者中心](https://creator.douyin.com/) | [上传视频](https://creator.douyin.com/creator-micro/content/upload) |
| 小红书 | [创作服务平台](https://creator.xiaohongshu.com/) | [发布笔记](https://creator.xiaohongshu.com/publish/publish) |
| 微信视频号 | [视频号助手](https://channels.weixin.qq.com/) | [发表视频](https://channels.weixin.qq.com/platform/post/create) |
| 快手 | [创作者服务平台](https://cp.kuaishou.com/) | [发布视频](https://cp.kuaishou.com/article/publish/video) |

- B 站还有[唤端准备](https://openhome.bilibili.com/doc/4/58749206-f792-f442-9824-1d5f941633c3)及[唤起投稿](https://openhome.bilibili.com/doc/4/8b825dee-e49e-5843-7e80-f289b878076a)。标准授权、`ARC_BASE`、运营报备和 `biz_code` 就绪后，可获取手机浏览器使用的 `link_url`。把它做成桌面二维码是待验证方案。手机读不到桌面的本地路径，需解决素材安全传递。[授权机制](https://openhome.bilibili.com/doc/4/7702bf71-673f-8085-e93f-2014917e0da7)涉及应用已申请通过的全套权限，[新增权限](https://openhome.bilibili.com/doc/4/eaf0e2b5-bde9-b9a0-9be1-019bb455701c)要重新授权。按应用最小化申请，在 OpenFilm 内允许关掉同步，不向用户许诺授权页能逐项取消。
- [B 站客服答疑](https://www.bilibili.com/opus/1106096748969852979)说明原生普通稿件可定时，改期有额外窗口约束，分区提交后不能随意修改。列表和播放页有 4:3、16:9 两种封面展示。故即使使用原生投稿，也要在本地核分区、看双裁切。接口的图片尺寸与前台显示比例分别处理。
- 快手[网页授权](https://open.kuaishou.com/platformDocs/develop/web-app)与[移动端发视频](https://open.kuaishou.com/platformDocs/develop/mobile-app/ios)是两种能力。尚未核实与抖音 H5 等价的跨设备成片接力。[创作者服务平台](https://cp.kuaishou.com/profile)支持电脑上传、状态查看和内容及粉丝分析。

## 二、海外视频主渠道

### YouTube 与 Shorts

**值得先做原生接入。** 桌面上传、定时、作品 ID、封面和作者留存都有相对清楚的公开文档。能用它验证从「发布记录」回到「具体镜头」的价值。

- [桌面 OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)走系统浏览器、回环回调和 PKCE。用[可恢复上传](https://developers.google.com/youtube/data/guides/using_resumable_upload_protocol)保留会话。[配额说明](https://developers.google.com/youtube/data/determine_quota_cost)当前默认每 API 项目每日 100 次 `videos.insert`，按太平洋时间日界刷新。面向所有安装包用户前需验证应用审核与扩容。
- [2026 年 11 月更新](https://developers.google.com/youtube/data/revision_history)已取消未审项目上传一律私密的旧规则，省略可见性可能公开。强制用户选择并明确发送。[最低交互要求](https://developers.google.com/youtube/terms/required-minimum-functionality)包含可增删发布目标、可编辑标题和说明、三种可见性。[条款第 9.1 节](https://developers.google.com/youtube/terms/api-services-terms-of-service)要求在执行上传的同屏显示本地化警示和条款链接。儿童受众及[逼真合成内容](https://support.google.com/youtube/answer/14328491?hl=en)逐项确认。AI 辅助写标题或缩略图本身不能决定成片的声明。
- [视频资源](https://developers.google.com/youtube/data/reference/rest/v3/videos)的 `status.publishAt` 只适用于从未公开的私密视频，时间已过会立即公开。临提交复验，不能在断网恢复时补发。普通视频和 Shorts 均可走[自定义缩略图](https://developers.google.com/youtube/data/reference/rest/v3/thumbnails/set)，Shorts 等处理成功再设。若用户要求封面先于公开，先取得「私密上传 → 设封面 → 转公开/预约」整套明确授权，任一步失败就停在私密，单独处理封面。
- [频道报表](https://developers.google.com/youtube/analytics/channel_reports)可按视频筛选。上传与[读取分析](https://developers.google.com/youtube/analytics/reference/reports/query)分别核对授权，报告预检 `youtube.readonly`、`yt-analytics.readonly`。把播放、有效观看、观看时长、订阅和[留存](https://developers.google.com/youtube/analytics/metrics#audienceWatchRatio)分开，留存可能因重看超过 100%。[时间维度](https://developers.google.com/youtube/analytics/dimensions#elapsedVideoTimeRatio)按全片 100 等份返回，日表采用太平洋时间。
- [合规说明](https://developers.google.com/youtube/terms/developer-policies-guide)与[开发者政策](https://developers.google.com/youtube/terms/developer-policies)要求清楚标注来源并限制汇总。首版按来源分栏，避开跨平台总播放、总互动、综合评分和跨账号排名。[额外衍生指标政策](https://developers.google.com/youtube/terms/derived-metrics-policy)有单独接受修订条款的前提。获授权可长期留存的统计仍需每 30 天复核授权与作品存在，其他相应元数据按规定刷新或删除。应用内撤权立即吊销令牌并尽快删除获权数据，最长 7 天，Google 侧撤权按相应的 30 天期限处理。

### TikTok

- [直发交互规范](https://developers.tiktok.com/docs/en/content-sharing-guidelines)要求进入编辑页时读取最新创作者资料，显示昵称、动态限长、允许的可见性，隐私不预选，评论/合拍/拼接默认不勾。包含商业披露与音乐确认、预览、可编辑文本和用户明确同意，不能给作品叠加工具推广或水印。未审应用仅限私密账号、仅自己可见，24 小时最多 5 位用户，面向公众前要通过审核。
- [直发](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post)需 `video.publish`，可传毫秒封面帧和 AI 标识。未见独立封面图和原生定时。[收件箱](https://developers.tiktok.com/docs/en/content-posting-api-reference-upload-video)用 `video.upload`，只传视频，文案留给作者复制。[状态查询](https://developers.tiktok.com/docs/en/content-posting-api-reference-get-video-status)的 `SEND_TO_USER_INBOX` 表示还要操作，`PUBLISH_COMPLETE` 也不能直接宣称公开。一个任务可以关联多个公开作品，任务 ID 与作品 ID 分开存。
- [作品查询](https://developers.tiktok.com/docs/en/tiktok-api-v2-video-query)另需 `video.list`，可取播放、赞、评、分享。[账号统计](https://developers.tiktok.com/docs/en/tiktok-api-v2-get-user-info/)需 `user.info.stats`，提供粉丝、总赞和公开作品数。[商业账号](https://business-api.tiktok.com/portal/docs/accounts-api-faqs/v1.3)深度分析另行评估，不能向普通账号承诺留存曲线。

### Instagram Reels 与 Facebook Page Reels

| 维度 | Instagram | Facebook |
| --- | --- | --- |
| 接入 | [Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login)可接专业账号，无需绑定 Page。面向第三方需高级访问，`instagram_business_content_publish` 和 `instagram_business_manage_insights` 分开 | [Page 发布](https://developers.facebook.com/docs/video-api/guides/reels-publishing/)需 Page 令牌、内容创建任务和相应权限，核对 `pages_show_list`、`pages_read_engagement`、`pages_manage_posts`。不推广到个人主页 |
| 交付 | [创建容器](https://developers.facebook.com/docs/instagram-platform/content-publishing/)后等待 FINISHED，再发布并保存媒体 ID。容器 24 小时过期，所查接口未列原生定时。URL 模式需可抓取地址 | 可存草稿、立即公开、平台预约。预约需距现在超过 10 分钟且在 29 天内。分别跟踪上传、处理与发布 |
| 封面 | [封面参数](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media/)支持毫秒帧或公网图片，两者同时给时图片优先 | [视频缩略图](https://developers.facebook.com/docs/graph-api/reference/video/thumbnails/)在 Reels 各展示位的效果待验 |
| 单条 | [媒体洞察](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights)有播放、收藏、分享、平均观看、前 3 秒跳过率估计值。可延迟 48 小时，空集与 0 不同。区分自然 `views` 与可能含推广的 `total_views`，后者对 Instagram Login 不可用 | [视频洞察](https://developers.facebook.com/docs/graph-api/reference/video/video_insights)按权限核对首播、重播、含重播播放、观看时长与留存。分别检查分析角色及 `read_insights` 等权限 |
| 账号 | [账号数据](https://developers.facebook.com/docs/instagram-platform/insights/)常见窗口 90 天，部分指标有粉丝门槛，媒体数据最多两年，不能套用同一时间窗 | [Page 洞察](https://developers.facebook.com/docs/graph-api/reference/insights)按版本和 Page 权限另验。两个产品均需设计[数据删除入口](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback/) |

### 其他可扩展渠道

| 渠道 | 发视频和排期 | 读数与产品影响 |
| --- | --- | --- |
| X | [媒体上传](https://docs.x.com/x-api/media/quickstart/best-practices)完成处理后[创建帖文](https://docs.x.com/x-api/posts/manage-tweets/quickstart)。[按量计费](https://docs.x.com/x-api/getting-started/pricing)，普通发帖路径的原生定时待验 | [指标](https://docs.x.com/x-api/fundamentals/metrics)分帖文展示和视频播放。同一媒体被多帖引用时播放可能跨帖汇总，按媒体键去重。非公开、自然及推广数据限近 30 天，可有 25/50/75/100% 进度计数 |
| LinkedIn | [视频接口](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api)可带字幕和缩略图，取得视频 URN 后[创建帖子](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api)。个人与组织分别需写入权限，组织还需相应角色 | [组织视频分析](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/video-analytics-api)的播放有 3 秒门槛，相关视频指标通常有 6 个月窗口，病毒式传播观看另核例外。[个人帖子统计](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics)另需 `r_member_postAnalytics`，其中的曝光与触达不能当作视频播放 |
| Threads | [视频容器再发布](https://developers.facebook.com/docs/threads/posts/)，需可抓取视频地址和 `threads_content_publish`。不假定有原生预约 | [洞察](https://developers.facebook.com/docs/threads/insights)里帖子 views 含展示或播放，账号 views 为主页浏览，用户层级另有粉丝。相同字段名不能直接复用标签 |
| Pinterest | [先登记并上传视频，确认就绪后指定画板创建 Pin](https://developers.pinterest.com/docs/work-with-organic-content-and-users/create-boards-and-pins/)，可带封面图 URL | [自然数据](https://developers.pinterest.com/docs/analytics-and-reports/organic-reporting/)分 Pin 和账号，部分限商业账号。[视频播放](https://developers.pinterest.com/docs/analytics-and-reports/metrics-glossary/)有可见面积 50%、至少 2 秒的条件，另列保存与站外点击 |
| Mastodon | [异步媒体处理](https://docs.joinmastodon.org/methods/media/)可附缩略图，[发布](https://docs.joinmastodon.org/methods/statuses/)支持至少 5 分钟后的预约，先返回预约对象。实例版本与限额要探测 | [状态对象](https://docs.joinmastodon.org/entities/Status/)有转嘟、收藏式点赞、回复计数，不承诺播放、独立触达或留存 |
| Vimeo | [上传资格](https://help.vimeo.com/hc/en-us/articles/12427803706001-How-to-request-API-upload-access)按方案确认，[上传](https://help.vimeo.com/hc/en-us/articles/12427702539665-How-to-upload-videos-from-a-server)可用 tus 或远程拉取 | [Analytics API](https://help.vimeo.com/hc/en-us/articles/21426264125969-How-to-access-the-Analytics-API)需企业方案，可查观看、看完、独立观众与时长。下表的分段数据另走导出 |

## 三、能否靠一家服务把发布与分析都做完

### 国内优先评估与蚁小二合作

[开放平台](https://open.yxiaoer.cn/)列出账号授权、内容发布、数据回收及商务审核流程。[企业接入](https://www.yixiaoer.cn/customized)区分自研界面的灵径 API、嵌入式 APASS 和渠道合作。自有编辑器更适合第一种。个人 [CLI](https://www.yixiaoer.cn/cli) 是验证候选，不能据此推定可转售、打包或向所有桌面用户共享凭据，需核对[用户协议](https://www.yixiaoer.cn/user-agreement)和合作授权。

| 对照厂商公开实现 | 决策 |
| --- | --- |
| [视频字段表](https://github.com/yixiaoer888/yixiaoer-skill/tree/a2722c6095f57abf2e345dca637bdded44fa34df/skills/yixiaoer/references/platforms/video)将 B 站、快手普通通道与开放通道分开。小红书有标题和可见性，视频号有短标题，抖音有横封面与话题 | 同一平台按接入通道选校验规则。其 `scheduledTime` 仅证明服务接受时间，不能作为平台原生定时的依据。厂商字数上限不能套用到原生工作台 |
| [通道说明](https://github.com/yixiaoer888/yixiaoer-skill/blob/a2722c6095f57abf2e345dca637bdded44fa34df/skills/yixiaoer/references/cli/publish-channels.md)默认云端，本机通道需在线客户端和标识。预检不保证运行时在线 | 首次外传前明确中转方、费用和留存。优先本地校验。若服务端预检需先上传，单独征得「仅上传用于检查」同意，不能由此执行发布 |
| [作品字段](https://github.com/yixiaoer888/yixiaoer-skill/blob/a2722c6095f57abf2e345dca637bdded44fa34df/skills/yixiaoer/references/get-content-overviews.md)、[账号字段](https://github.com/yixiaoer888/yixiaoer-skill/blob/a2722c6095f57abf2e345dca637bdded44fa34df/skills/yixiaoer/references/get-account-overviews.md)和[查询源码](https://github.com/yixiaoer888/yixiaoer-skill/blob/a2722c6095f57abf2e345dca637bdded44fa34df/cmd/query.go)对独立命令的描述有出入 | 按发行版本做五站逐项试验，保留更新时间、空值、作品 ID 样例。只取发布与分析所需字段，忽略私信和团队管理字段 |

**决定是否接入的测试**是拿一位真实同意的个人创作者、一个通过审核的接入方和一个测试作品，逐站核对代发依据、账号归属、审核中与公开回执、撤回排期、重复请求、数据获取许可和删除能力。先查许可再试发。在合作方不能证明某站用途获准时，那个站仍走原生后台。比较每次发布流量和账号成本、迁移导出能力、停服后已排期稿件的处置。

### 海外可选 Buffer，统计需独立路径

- OpenFilm 已有 [Buffer MCP](../../plugins/buffer/mcp.json) 和[连接说明](../../plugins/buffer/plugin.json)。[官方 MCP](https://developers.buffer.com/guides/integrations/mcp.html)可查频道、草稿与状态，按频道建帖和排期，工具表也列出读指标。MCP 本地文件上传路径上限 100 MB。[独立上传服务](https://developers.buffer.com/guides/hosting-media.html)的单请求上限同为 100 MB，视频经 tus 分片可到 1 GB，仍受目标平台限制。
- [应用接入](https://developers.buffer.com/guides/building-apps.html)支持桌面公开客户端与 PKCE。[排期](https://developers.buffer.com/guides/posts-and-scheduling.html)有自动和提醒两种，Instagram 个人资料、Facebook 群组只支持提醒。提醒要求有效移动设备，发送通知后就可能是 sent。
- **关键限制**是 [Post Metrics](https://developers.buffer.com/guides/post-metrics.html) 明确第三方 App Client 无法通过 OAuth 获取 `insightsRead`。个人 API Key 的统计不能视为应用能力，MCP 工具存在也不能据此向全体用户承诺。其可用场景下每日刷新，未报告也可能填 0，通常 30 天后停止更新，X 为 20 天，YouTube 为 90 天。不要拿这种零值触发「播放异常」。
- 连接器可作为用户已有工作流的选项。OpenFilm 自己的发布确认、逐项任务和平台身份不能依赖一段自然语言指令。通过服务发布的同一作品，若原平台也授权读数，只保留一条作品记录，按来源切换，禁止重复相加。

## 四、没有分析 API 时怎么补数

| 用户可做的动作 | 公开证据到哪里为止 |
| --- | --- |
| 视频号助手下载作品明细 | [视频号助手](https://channels.weixin.qq.com/login.html)明确支持，格式、ID、日界、累计口径待样表验证 |
| B 站数据中心导出 | [官方旧版教程](https://www.bilibili.com/opus/640637304779571202)有概览导出，[稿件留存](https://www.bilibili.com/blackboard/activity-0ONDyIXVCl.html)可以查看。现版是否能导出逐稿或曲线待验 |
| 抖音、小红书、快手查看后台 | [抖音](https://creator.douyin.com/)、[小红书](https://creator.xiaohongshu.com/login)、[快手](https://cp.kuaishou.com/profile)均提供分析能力。[小红书协议 §4](https://agree.xiaohongshu.com/h5/terms/ZXXY20260422001/-1)允许本人按约定导出并限制使用范围，未确认前只看原站。其他站另验手填和导入 |
| YouTube 高级模式导出 | [当前视图上限 500 行](https://support.google.com/youtube/answer/9717005?hl=en)。[Reporting API](https://developers.google.com/youtube/reporting/v1/reports/channel_reports)提供带日期、频道、视频维度的日报，不能把它当作 Studio 导出表头 |
| TikTok 商业账号、Meta、LinkedIn | [TikTok](https://ads.tiktok.com/resources/help/article/navigate-web-business-suite?lang=en)概览和受众可下载，单视频文件待验。[Meta Business Suite](https://en-gb.facebook.com/business/learn/lessons/meta-business-suite-inbox-insights)可导出洞察。[LinkedIn](https://www.linkedin.com/help/linkedin/answer/a701208)成员可导出 XLSX。后台区间热门帖与按发布时间筛选的累计表现是不同口径，具体导出列待验 |
| Vimeo 下载分段观看 | [互动分析 CSV](https://help.vimeo.com/hc/en-us/articles/44934439084561-About-engagement-analytics)有 1%、25%、50%、75%、100% 处播放次数，只显示这五个观测点 |

## 五、竞品中最值得借用的操作

| 来源 | 观察 | OpenFilm 取舍 |
| --- | --- | --- |
| [CapCut](https://www.capcut.com/resource/how-to-post-on-capcut-export-and-share)、[Premiere](https://helpx.adobe.com/uk/premiere/desktop/render-and-export/export-files/export-videos-for-social-media-channels.html) | 前者在导出后提供可用渠道，后者在导出时选目标并随导出发布 | 保留完成后的动作。导出设置可以提前准备，但完成导出不能触发投稿 |
| [OpusClip](https://www.opus.pro/tools/post-to-all-social-media-at-once)及[排期版本](https://www.opus.pro/tools/ai-social-media-manager) | 结果页和日历共用编辑入口，排期后继续剪辑不替换待发版本 | 共用一份草稿。每个目标都能追溯到最终文件 |
| [蚁小二](https://xueyuan.yixiaoer.cn/article/43260)、[Metricool](https://help.metricool.com/multiposting-edit-per-social-network-85out)、[Buffer](https://support.buffer.com/en-us/articles/scheduling-posts-4Qdld7giAZ) | 快速填写、通用模板和分渠道编辑各有侧重，同平台多账号可能共用编辑框 | 改动精确到账号和字段，恢复跟随时给差异预览 |
| [Postiz](https://docs.postiz.com/general/posts/actions-and-stats)、[Hootsuite](https://help.hootsuite.com/s/article/troubleshoot-failure) | 丢失回执可补链接，明确失败可修复重试 | 未知时先核实，每次只重试失败目标 |
| [Postiz 分析](https://docs.postiz.com/general/analytics)、[Hootsuite 作品表现](https://help.hootsuite.com/s/article/post-performance) | 作品表现与账号分析分层，同站作品可比较和复用 | 将复用扩展到原片版本、封面、时间段和新剪辑 |

**资料维护。** 每项能力记录文档、适用应用和账号、接入通道、版本、验证日期及最近一次实测。平台公告、实际返回和现行协议有变化时先关闭有争议的动作，保留草稿与原生入口。国内 AI 内容按[《人工智能生成合成内容标识办法》](https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm)第十条等要求提醒作者主动声明并使用平台标识功能。保留已有标识，转码后检查，具体服务主体义务上线前单独核查。
