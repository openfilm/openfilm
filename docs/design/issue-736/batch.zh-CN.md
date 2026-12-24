# 一次确认备稿，在原站发布

[Issue #736](https://github.com/openfilm/openfilm/issues/736) · [各渠道验证范围](../social-desktop.zh-CN.md) · [多版本视频和封面](variants.zh-CN.md)

## 创作者怎样操作

1. 从「创作者中心 → 发布 → 多平台发布」或剪辑导出结果的「更多 → 多平台发布」进入。选账号、写通用稿。只给需要的账号换视频、封面或文案。
2. 进入「分发核对」，点「查看备稿清单」。按账号查看目标网站、实际视频文件、封面选择情况和标题，展开可看全文。账号备注只用于区分本机会话，上传实际使用原站当前登录身份。如不确定，先到「平台账号」核对。
3. 点一次「确认上传并填稿」。支持辅助上传的站点依次在后台准备。账号登录、验证或表单不匹配只影响本站。可以跳过或停止，平台可能已经收到文件并保留草稿。
4. 在结果列表点「打开投稿页」，回到对应的实际窗口。核对视频上传进度、封面、发布位置、可见性、声明和平台必填项，再本人发布或定时。「已填稿」只表示已核对表单。页面关闭后只打开管理后台，避免重复上传。
5. 发布后回到本机点「我已提交」，再从「数据复盘」关联作品。原有数据读取、预览和历史保存仍独立操作。批量上传确认不授予读取权限。

![一次确认三个账号，展开可核对文案](39-batch-consent.png)

![三个后台准备完毕，点对应账号打开投稿页](40-batch-ready.png)

## 成熟产品中值得采用的部分

| 创作者的动作 | 官方产品资料 | 在 OpenFilm 中的取舍 |
| --- | --- | --- |
| 选择多个账号，改一两个版本 | [Buffer 多渠道编辑](https://support.buffer.com/articles/how-do-i-schedule-posts-for-multiple-social-channels-at-the-same-time-XNPoSegb1W)、[Metricool 分站编辑](https://help.metricool.com/multiposting-edit-per-social-network-85out) | 复用同一条成片的通用稿和独立版本。清单显示每个账号最终使用的内容 |
| 一次审阅整组稿件 | [Planable 分组审批](https://help.planable.io/hc/en-us/articles/21715469772188-Approve-a-post) | 独立创作者只确认本批上传，省去每站重复同意。保留每个站点的最终发布控制 |
| 某个平台只能手动完成 | [Buffer 的通知发布](https://support.buffer.com/articles/using-notification-publishing-gvZQiMxVa2)、[Metricool 手动发布](https://help.metricool.com/how-to-set-up-notifications-for-manual-publishing-ybhgw) | 用同一队列区分已填稿、需处理和待手动上传。桌面上直接提供文件和可复制的文案，无需手机转发 |

对标基于公开说明。桌面端自行完成清单、调度、版本选择和交接。没有引入这些服务的 SDK、账号或接口。

## YouTube 为什么单列上传方式

[YouTube 使用条款](https://www.youtube.com/static?template=terms)限制未经许可的自动访问，[Google 登录说明](https://support.google.com/accounts/answer/7675428?hl=en)提示嵌入式或由软件控制的浏览器可能无法登录。[批量文件上传工具](https://support.google.com/youtube/answer/3077589?hl=en-GB)面向使用 Studio 内容管理器的合作伙伴。[官方上传接口](https://developers.google.com/youtube/v3/docs/videos/insert)需要应用授权，创建的是实际视频资源，设为私密也不同于仅填好网页表单。当前设计不调用外部发布 API。

混合队列最后从系统浏览器打开固定的 YouTube Studio 上传入口。点「查看素材」即可拖入对应版本的视频、复制标题、正文和话题，选择已备封面。标题和正文按[官方说明](https://support.google.com/youtube/answer/57407?hl=en)提示 100 和 5,000 字符限制，不自动截断。频道能否设置自定义缩略图以[原站权限](https://support.google.com/youtube/answer/72431?hl=en)为准。固定的分类、语言等可利用 [Studio 上传默认设置](https://support.google.com/youtube/answer/2660027?hl=en)减少重复填写。数据沿用 Studio 按单作品导出日报 CSV 后本地导入。

![确认前区分自动填稿与手动上传，逐项显示渠道、文件和文案](42-batch-mixed.png)

![同批次中两张表单已填好，YouTube 仍待手动上传](41-batch-youtube.png)

## 中断、重试和验证

- 桌面主进程从本机已保存稿件生成清单。确认仅属于当前窗口、身份、稿件和所列账号，绑定文案、封面、发布位置及文件凭据。确认窗口五分钟超时。每个账号最多尝试一次，批次一小时后不再启动新任务。取消、退出、切换身份或清除对应会话会撤销剩余许可。
- 视频交给网页前先保存交接记录。发生中断或结果不明时保留「待核实」，用户须核实后才能重新投递。仍在编辑或尚未登记的旧稿件不会被后续批次替换。已提交且原站已回到可识别后台时才复用该窗口。单独从账号卡片发起的辅助操作仍可在原站工具栏确认。
- [桌面端联测](../../../apps/desktop/bench/social.test.mjs)使用真实剪辑工程、导出、取帧、分辨率适配、本地存储和 Electron 窗口。抖音、小红书、B 站使用隔离的上传和封面接收页。TikTok、Instagram 检查文件内容及文案，YouTube 只检查系统浏览器交接请求、本机素材与报表关联。发布事件由测试页面记录。全程未访问个人账号，未向真实站点发送文件。
- 新队列未做线上批量联调。各站可能有多步编辑、登录验证、账号权限和地区限制。对页面结构无法确定的站点保留手动处理。登录身份不能由本机备注证明。
