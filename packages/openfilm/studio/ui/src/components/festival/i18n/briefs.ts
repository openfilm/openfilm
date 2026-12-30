type Brief = {
  intro: string;
  action: string;
  section: string;
  instructions: [string, string][];
  answer: [question: string, answer: string];

  related: string;
};

const zh = {
  film: {
    intro: '把新年的第一部电影，\n送给老朋友、故乡，或刚刚过去的那一年。',
    action: '提交作品', section: '拍一部只属于你们的电影', related: 'ideas',
    instructions: [
      ['选一个想送给的对象', '把「送给」后面的空白留给你在意的人、地方或一段时光。实拍、动画、旧影像重剪都可以，时长不限。你可以从一段旧录音、一张车票开始，也可以完全从头创作。'],
      ['私人放映', '为短片写下称呼和寄语，通过私密链接送出。对方无需登录即可播放，也可以回赠一部。回赠只沿用放映页样式，不复制原片、照片和寄语。'],
      ['投稿与赠片分开', '每人提交一部原创短片，附片名、署名和创作说明。你可以提前拍好送给对方，元旦开赛后再单独投稿。私下赠片不会自动参评。'],
      ['评委如何看片', '评委关注你怎样表达这份心意，也看视听创意和成片完成度。播放量和点赞数不计分。参评作品默认仅供评委审阅，公开展映需另行授权。'],
    ],
    answer: ['收片人需要注册吗？', '不需要。参评以你提交的短片为准，无需提供收片人的账号、联系方式或观看记录。'],

  },
  whale: {
    intro: '门的另一边，藏着怎样的世界？用五秒钟给出你的答案。',
    action: '提交作品', section: '五秒，一个世界', related: 'film',
    instructions: [
      ['形式自由', '实拍、手绘、三维、AI 或混合创作都可以。所有作品同场评选，镜头、动作和结尾由你决定。'],
      ['交片规格', '横屏 16∶9，1080p 至 4K。时长 5 秒，24 fps，共 120 帧。以 MP4 格式提交，H.264 编码，无音轨，文件小于 100 MB。'],
      ['每人一部原创作品', '提交成片、片名、署名和一张创作过程图，无需交工程。评委看创意、画面、节奏和完成度。公开展映单独授权，入选合辑保留署名。'],
    ],
    answer: ['一定要拍开门和关门吗？', '不用。只要围绕「门后的世界」展开，哪一刻揭晓、如何收尾都由你决定。'],

  },
  contribute: {
    intro: '把你拍的冬日空镜、设计的角色，或每天都在用的小工具，分享给下一位创作者。',
    answer: ['怎样让别人也能用起来？', '资产附一张效果图，说明如何添加到自己的项目。工具提供示例输入和预期结果，注明安装和授权步骤。在空白项目里跟着说明试一遍，确认他人无需你的个人资料也能复现。'],
    action: '提交贡献', section: '把你的创作分享给更多人', related: 'share',
    instructions: [
      ['资产与工具共享一个奖池', '资产可以是原创素材包、自建角色、道具或场景。工具可以是技能、插件或连接器。你也可以用自然语言向 OpenFilm 描述一种剪辑方法，请它帮你做成技能。'],
      ['在社区公开发布', '1 月 1 日至 10 日，在 OpenFilm 社区发布原创资产或工具，附上使用步骤和效果示例。提交社区链接参评，评审期间请保持链接可用。'],
      ['评委如何试用', '评委会按你的说明，在新项目里试用。实用性占 40%，上手与复用占 35%，完成度占 25%。下载量、粉丝数和上传数量不计分。'],
      ['保留署名和使用说明', '注明来源、许可范围和必要的依赖。请勿上传未获授权的内容或密钥。同一内容的改名、拆包和更新只计一次。'],
    ],
  },
  invite: {
    intro: '每邀请一位新用户注册，你得 100 积分。\n对方在 7 天内首订，你再得 100 积分。',
    answer: ['1 月 10 日才注册，首订和创作还算吗？', '算。假设朋友在 1 月 10 日 18:00 注册，1 月 15 日完成首次创作和首订，在两项积分均未达上限时，你会获得 200 永久积分，推荐榜计入 1 人。'],
    action: '邀请好友', section: '邀请朋友拍出第一部片', related: 'free',
    instructions: [
      ['通过专属链接邀请', '新用户需在活动期内通过你的链接注册，每人仅绑定一位邀请人。自邀、重复注册和虚假账号不计入。'],
      ['两笔积分分开计算', '每位有效新用户注册后，你得 100 积分。对方在注册后 7 天内首次订阅，你再得 100 积分。两项各上限 10,000 活动积分，永久有效，与排名奖励另计。'],
      ['帮朋友完成第一次创作', '截至 1 月 10 日 23:59，新朋友可登录领取 100 永久积分，用内置 DeepSeek 免费写剧本。和朋友一起把第一个想法做成可以预览的作品。'],
      ['按完成首次创作的人数排名', '受邀人注册后 7 天内保存首个项目并生成预览，计入推荐榜。每人只计一次，无需订阅或公开发布。同分先看有效注册人数，再看谁更早达到该成绩。'],
      ['最佳推荐官徽章', '固定奖项获奖者可获得专属永久徽章。所有人都能查看，只有获奖者本人可以下载模型和高清原图。'],
    ],
  },
  free: {
    intro: '剧本写到第三稿，分镜推翻了五次？接着试。零积分也能用内置 DeepSeek 继续创作。',
    answer: ['写完分镜再生成视频，哪些免费？', '用内置 DeepSeek 反复修改脚本、对白和分镜文字都免费。用其他服务将分镜生成图片或视频时，按所选服务单独计费。'],
    action: '切换到内置 DeepSeek', section: '免费范围', related: 'ideas',
    instructions: [
      ['选择内置 DeepSeek', '登录桌面版，在对话中选择 DeepSeek。写脚本、拆分镜、润色对白都免费，账户余额为零也能使用。'],
      ['其他服务独立计费', '免费范围限内置 DeepSeek 对话。其他模型、付费图片、视频生成与配音仍按各自规则收费。1 月 11 日零点（北京时间）起，新的对话请求恢复正常计费。'],
      ['使用规则', '日常创作不限次数。短时间大量并发、持续高消耗或反复异常中断可能触发限流。请稍后重试，受限时不会自动改为付费。'],
    ],
  },
  red: {
    intro: '打开新年的第一份礼物，领取 100 活动积分。今天拍一部短片，也可以留到下一次。',
    answer: ['换台设备还能再领吗？', '同一账号只能领一次。右上角礼盒和活动详情是同一份礼包，领取后可以核对活动积分明细。'],
    action: '领取新年礼包', section: '领取方式', related: 'free',
    instructions: [
      ['登录后打开礼盒', '新老用户都可以参加。在这里或桌面右上角领取，每个账号限一次。'],
      ['永久有效', '到账后，积分明细会单独标记为「活动积分」。即使创作节结束，积分也不会过期。'],
    ],
  },
  sale: {
    intro: '2027 全年保价。同一订阅档位、同一付费周期，全年不会再有更低价。',
    answer: ['如何核对付款金额？', '按所选周期的原价计算。原价为 100 时，月付实付 88，年付实付 75。若升级涉及剩余时长折算，以付款页列出的金额为准。'],
    action: '查看订阅优惠', section: '2027 年度最低价，全年保价', related: 'thanks',
    instructions: [
      ['全档订阅适用', '活动期内新订、续费或升级，月付享 88 折，年付享 75 折。请在截止前完成付款，并在付款页核对所选周期和本期实付金额。'],
      ['年度价格承诺', '同一订阅档位、同一付费周期，2027 年全年不会推出低于本次活动的价格。'],
      ['内测老会员可叠加', '内测付费老会员在活动期内升级或续费，额外获赠 1,000 永久活动积分，每个账号一次。'],
    ],
  },
  thanks: {
    intro: '谢谢你陪 OpenFilm 从内测走到正式版。活动期内升级或续费，再送 1,000 永久活动积分。',
    answer: ['年费还在有效期内，可以参加吗？', '可以。符合资格的年费老会员在活动期内完成一次升级或续费即可。先升级再续费也只加赠一次。'],
    action: '查看订阅优惠', section: '送给内测老会员', related: 'beta',
    instructions: [
      ['适用账号', 'OpenFilm 正式版发布前已有付费订阅记录的老会员可参加。'],
      ['以支付成功为准', '用原订阅账号在活动期间完成升级或续费，支付成功后加赠 1,000 永久活动积分，每个账号一次。仅持有有效订阅不会自动获赠。'],
      ['可与订阅折扣叠加', '月付 88 折，年付 75 折。老会员在享受折扣后仍可获得感恩礼。'],
    ],
  },
  share: {
    intro: '把你的原创影片带到社区。每部过审得 100 积分，优质作品额外奖励 100 至 10,000 积分。',
    action: '发表作品', section: '按过审顺序结算', related: 'debut',
    instructions: [
      ['首次公开发表', '1 月 1 日零点起，用 OpenFilm 制作原创影片，填写片名、封面和介绍，在截止前提交至社区公开发表。私下赠片不计入。'],
      ['按通过审核的先后结算', '每个账号的前三部不同作品，每部过审即得 100 积分。退回修改不占名额，同一作品只结算一次。分享奖励单独结算，可与独立评选奖励叠加。'],
      ['优质作品加奖', '按创意、表达、完成度和复用价值评选。入选作品每部再获 100、500、1,000、3,000、5,000 或 10,000 积分中的一档。所有活动积分永久有效。'],
    ],
    answer: ['三部都过审，其中一部获加奖，怎么算？', '三部基础奖励共 300 积分。若其中一部获 1,000 积分加奖，合计 1,300 永久积分。按作品核对即可，无需等待评选名单。'],

  },
  promo: {
    intro: '用一段教程、一次真实测评或一部幕后短片，让更多人看到你如何用 OpenFilm 拍电影。',
    action: '提交作品', section: '分享你的创作过程', related: 'share',
    instructions: [
      ['社区与站外各发布一次', '1 月 1 日零点起，把可修改的工程发布到 OpenFilm 社区。在社交平台公开发布对应视频，带上 #OpenFilm 并注明参赛。提交工程与帖子链接，每人一份，截稿前可替换。'],
      ['评审标准', '讲清楚你做了什么、怎么做、遇到了哪些问题。评委关注讲解、真实体验和创意，粉丝数量不计分。'],
      ['共 30,000 永久活动积分', '一等奖 1 人，获 10,000 积分。二等奖 2 人，每人 5,000 积分。三等奖 5 人，每人 2,000 积分。'],
    ],
    answer: ['提交前怎么检查链接？', '确认社区工程可以打开，再用未登录的浏览窗口检查站外帖子能否观看。评审期间保持两条链接公开可用。'],

  },
  joint: {
    intro: '跨年这几天，你看见了什么？留给我们两秒钟，和其他创作者一起拍一部一分钟的电影。',
    action: '提交镜头', section: '把你的两秒留在片中', related: 'film',
    instructions: [
      ['一个原创横屏镜头', '一班刚启动的列车、一扇亮灯的窗，或一个回头的笑。每人提供一个两秒镜头。'],
      ['附上署名与镜头说明', '写明希望片尾显示的名字，并简短介绍画面。确认素材使用权，单独授权联剪、署名和公开放映。'],
      ['最多 27 位创作者入选', '编辑会根据镜头与新年主题的关系及前后镜头的衔接选片。入选作者将获得片尾署名、出场时间与纪念海报。'],
    ],
    answer: ['入选后怎样找到自己的镜头？', '活动页公示入选名单后，可按署名核对入选结果。放映时按出场时间找到自己的两秒。本活动单独选片，不参与礼品卡评选。'],

  },
  ideas: {
    intro: '你想在新年看见什么？把愿望放进盲盒，也可以抽一封陌生人的心愿，用一部短片回信。',
    action: '打开盲盒', section: '一封心愿，一部回信', related: 'share',
    instructions: [
      ['放进一封心愿', '用 4 至 140 个字写下你想看到的画面。每人一封，审核通过后匿名放入盲盒。请勿填写联系方式或他人的隐私。'],
      ['抽到一封，拍给对方', '可以换一封，或把心愿带到创作区。将原创成片公开发表到社区，再回到盲盒里选中影片寄出。一部影片只能回信一次。'],
      ['回来收信', '回信通过审核后，许愿人就能在收件箱看到影片。同一个心愿也许会收到几部不同的电影。'],
    ],
    answer: ['换一封会占用机会吗？', '不会。抽取和放回都不扣积分，放回后不再保留上一封。暂时没有合适的心愿时，可以抽到编辑部的来信。'],
  },
  beta: {
    intro: '第一次开机时，你就在场。灯塔照亮第一片海，也记下 OpenFilm 正式发布前的相遇。',
    answer: ['和内测感恩礼有什么区别？', '内测用户自动获得永久徽章。感恩礼的 1,000 积分仅发给活动期间升级或续费的内测付费会员。两份纪念可以同时获得。'],
    action: '欣赏徽章', section: '内测永久徽章', related: 'debut',
    instructions: [
      ['按内测账号发放', '2027 年 1 月 1 日，OpenFilm 正式版发布前已加入的内测用户自动获得，每个账号一枚。无需付费、投稿或手动领取。'],
      ['永久收藏', '徽章永久归获得它的内测账号所有。其他用户可欣赏徽章，只有获得者本人可下载模型与高清图片。'],
    ],
  },
  debut: {
    intro: '幕布拉开，银幕上有了你的名字。用一部原创影片，留下新年的第一场放映。',
    answer: ['同一部影片能同时获得分享奖励吗？', '符合「创作分享有奖」规则即可。徽章纪念首部过审作品，分享积分按前三部不同过审作品分别结算。'],
    action: '欣赏徽章', section: '新年发表纪念徽章', related: 'share',
    instructions: [
      ['向社区公开发表', '新老作者均可参加。活动期内提交原创影片并选择公开发表，私下赠片或只保存草稿不计入。'],
      ['第一部过审即获得', '以公开作品审核通过为准。截止前提交、活动结束后过审也有效。每个账号只发一枚，后续作品不会重复发放。'],
      ['永久收藏', '可以与内测永久徽章同时获得。其他用户可欣赏徽章，只有获得者本人可下载模型与高清图片。'],
    ],
  },
} satisfies Record<string, Brief>;

const english: Record<keyof typeof zh, Omit<Brief, 'related'>> = {
  film: {
    intro: 'Make your first film of the year for an old friend, your hometown, or the year you just left behind.',
    action: 'Submit your entry', section: 'Make it personal',
    instructions: [
      ['Choose a dedication', 'Who or what belongs in the blank? You can shoot new footage, animate a scene, or recut old home movies. Any length works. Even a train ticket or an old voice note can be your starting point.'],
      ['Share a private screening', 'Add a name and a personal note, then send a private link. Your recipient can watch without signing in and send a film back. A reply reuses the screening page design only. The film, photos, and note stay private.'],
      ['Enter separately', 'Send your gift whenever you like. To enter, submit one original film per person with a title, credits, and a short note about your process. Sending a gift does not enter the competition.'],
      ['What the judges look for', 'Judges consider how your dedication comes through, your use of image and sound, and the finished film. Views and likes do not count. Only judges see your entry by default. Public screenings require separate permission.'],
    ],
    answer: ['Does my recipient need an account?', 'No. We judge the film you submit. You don’t need to share the recipient’s account, contact details, or viewing history.'],

  },
  whale: {
    intro: 'What’s on the other side of the door? You have five seconds to show us.',
    action: 'Submit your film', section: 'One world in five seconds',
    instructions: [
      ['Choose your medium', 'Live action, hand drawing, 3D, AI, and mixed media all compete together. You decide how the camera moves, what happens, and how the shot ends.'],
      ['Export settings', 'Use a 16∶9 landscape frame at 1080p to 4K. Export exactly 5 seconds at 24 fps (120 frames) as an H.264 MP4 under 100 MB, with no audio track.'],
      ['One original entry per person', 'Include your title, credit, and one image showing how you made the piece. Keep the project files. Judges consider the concept, visuals, pacing, and execution. Public screenings require separate permission, and the compilation credits each creator.'],
    ],
    answer: ['Do I have to show a door opening and closing?', 'No. The theme is the world beyond the door. Choose when to reveal it and what the audience sees in the final frame.'],

  },
  contribute: {
    intro: 'Give the next filmmaker something to work with. Share winter street footage, a character you designed, or a tool you use every day.',
    action: 'Submit a contribution', section: 'Share something others can use',
    instructions: [
      ['One prize pool for assets and tools', 'Contribute an original asset pack, character, prop, scene, skill, plugin, or connector. You can also describe your editing technique to OpenFilm and ask it to build a skill.'],
      ['Publish in the Community', 'From Jan 1 to Jan 10 (UTC+8), publish your original asset or tool in the OpenFilm Community. Include instructions and an example. Submit the Community link and keep it available throughout judging.'],
      ['How judges test entries', 'Judges follow your instructions in a new project. Usefulness counts for 40%, ease of setup and reuse for 35%, and quality of execution for 25%. Download counts, follower counts, and upload volume do not affect scoring.'],
      ['Give credit and explain permissions', 'List sources, license terms, and dependencies. Remove private keys and any material you lack permission to share. Renamed copies, split packs, and updates to the same contribution count once.'],
    ],
    answer: ['How can I make my contribution easy to try?', 'For an asset, show it in use and explain how to add it to a project. For a tool, include sample input, expected output, setup steps, and required permissions. Test the steps in an empty project without your personal data.'],
  },
  invite: {
    intro: 'Earn 100 credits for each new signup and another 100 if your friend starts a first subscription within 7 days.',
    action: 'Invite friends', section: 'Help a friend make a first film',
    instructions: [
      ['Use your personal link', 'New users must sign up through your link during the event. Each person can have only one referrer. Self-referrals, duplicate registrations, and fake accounts do not count.'],
      ['Earn two separate bonuses', 'Each valid signup earns you 100 credits. A first subscription within 7 days of signup earns another 100. Each bonus has its own 10,000-credit cap. These credits never expire and are separate from ranking prizes.'],
      ['Get your friend started', 'Through Jan 10 at 23:59 (UTC+8), friends can sign in to claim 100 credits that never expire and use built-in DeepSeek for free. Help them turn an idea into a project they can preview.'],
      ['How rankings work', 'Each friend who saves a first project and generates a preview within 7 days of signup counts once. No subscription or public post is required. Ties go to the referrer with more valid signups, then to the one who reached the score first.'],
      ['An exclusive badge', 'Winners of the four ranked prize tiers get a permanent Top Referrer badge. Anyone can view it. Only the recipient can download the model and high-resolution image.'],
    ],
    answer: ['Does a Jan 10 signup still get seven days?', 'Yes. If a friend signs up at 18:00 on Jan 10 and completes a first project preview and a first subscription on Jan 15 (UTC+8), you earn 200 credits and one person counts toward your ranking, assuming neither cap has been reached.'],
  },
  free: {
    intro: 'Third draft of the script? Fifth pass at the storyboard? Keep going with built-in DeepSeek, even with a zero balance.',
    action: 'Switch to built-in DeepSeek', section: 'What’s included',
    instructions: [
      ['Choose DeepSeek in Chat', 'Sign in to the desktop app and select the built-in DeepSeek model. Write scripts, plan shots, and polish dialogue for free, even if you have no credits left.'],
      ['Other services have separate prices', 'The offer covers built-in DeepSeek chat only. Other models and paid image, video, and voice services keep their usual rates. Standard rates resume for new chat requests on Jan 11 at 00:00 (UTC+8).'],
      ['Fair use', 'No request quota for normal creative use. Heavy concurrency, sustained high costs or repeated interruptions may cause a temporary pause. We won’t switch you to paid use during the pause.'],
    ],
    answer: ['What if I turn a storyboard into a video?', 'Revising the script, dialogue, and written shot descriptions with built-in DeepSeek is free. Generating images or video with another service costs that service’s usual rate.'],
  },
  red: {
    intro: 'Unwrap 100 credits for your next film. Use them today or keep them for another idea.',
    action: 'Claim your gift', section: 'How to claim',
    instructions: [
      ['Sign in and open the gift', 'New and returning users can claim once per account, here or from the gift icon at the top right of the desktop app.'],
      ['Keep the credits', 'Your balance history lists these separately as event credits. They never expire, even after the festival ends.'],
    ],
    answer: ['Can I claim again on another device?', 'Each account gets one gift. The gift icon and this page open the same offer. Check your event credits in your balance history.'],
  },
  sale: {
    intro: 'Our lowest price of 2027, guaranteed for the same subscription tier and billing cycle.',
    action: 'View offer', section: 'The 2027 price guarantee',
    instructions: [
      ['All subscription tiers qualify', 'Save 12% on monthly plans or 25% on annual plans when you subscribe, renew, or upgrade. Check the billing cycle and amount due, then complete payment before the deadline.'],
      ['Our promise for the year', 'We won’t offer a lower price at any point in 2027 for the same subscription tier and billing cycle.'],
      ['An extra bonus for beta subscribers', 'Paid beta subscribers who renew or upgrade during the event also get 1,000 credits that never expire, once per account.'],
    ],
    answer: ['How do I check the price?', 'Use the regular price for your billing cycle. A monthly plan priced at $100 comes to $88. An annual plan priced at $100 comes to $75. For upgrades that include prorated time, check the final amount at checkout.'],
  },
  thanks: {
    intro: 'Thank you for supporting OpenFilm before its official release. Renew or upgrade during the festival to get 1,000 extra credits.',
    action: 'See subscription offer', section: 'For paid beta subscribers',
    instructions: [
      ['Who qualifies', 'Use an account that had a paid subscription before OpenFilm’s official release.'],
      ['Complete payment', 'Renew or upgrade on that account during the offer. A successful payment earns 1,000 credits once per account. They never expire. An active subscription alone does not trigger the bonus.'],
      ['Combine the offers', 'You can still claim this bonus when you use the 12% monthly or 25% annual discount.'],
    ],
    answer: ['What if my annual plan is still active?', 'Eligible annual subscribers can renew or upgrade during the event. If you do both, the bonus applies once.'],
  },
  share: {
    intro: 'Share an original film with the Community. Earn 100 credits on approval, plus 100 to 10,000 more for standout work.',
    action: 'Publish a film', section: 'How approvals earn credits',
    instructions: [
      ['Publish for the first time', 'Starting January 1 (UTC+8), make an original film with OpenFilm. Add a title, cover, and description and submit it for public release in the Community before the deadline. Private gifts don’t count.'],
      ['Your first three approvals', 'Earn 100 credits for each of the first three distinct films approved per account, in approval order. Revisions don’t take a slot. Each film counts once. You can also earn a separate contest prize.'],
      ['Extra credit for standout films', 'Reviewers consider creativity, storytelling, execution, and what others can reuse. Each selected film earns one bonus of 100, 500, 1,000, 3,000, 5,000, or 10,000 credits. All event credits are permanent.'],
    ],
    answer: ['What if one of my three films gets a bonus?', 'Three approvals earn 300 credits. A 1,000-credit bonus on one film brings you to 1,300. Credits are calculated film by film, so you don’t need to wait for contest results.'],

  },
  promo: {
    intro: 'Show how you make films with OpenFilm in a tutorial, an honest review, or a behind-the-scenes short.',
    action: 'Submit your entry', section: 'Share your process',
    instructions: [
      ['Publish in two places', 'Starting January 1 (UTC+8), share your editable project in the OpenFilm Community. Post the matching video publicly on social media with #OpenFilm and say it’s a contest entry. Submit both links. One entry per person, editable before the deadline.'],
      ['How judges choose', 'Explain what you made, how you made it, and what got in the way. Judges look for clarity, an honest account of your experience, and creativity. Follower counts do not affect scoring.'],
      ['30,000 credits that never expire', 'One first prize earns 10,000 credits. Two second prizes earn 5,000 each. Five third prizes earn 2,000 each.'],
    ],
    answer: ['How can I check the links?', 'Open your Community project and try watching your social post in a signed-out browser. Keep both links public through judging.'],

  },
  joint: {
    intro: 'What caught your eye over New Year? Share two seconds of it and make a one-minute film with other creators.',
    action: 'Submit a shot', section: 'Your two seconds on screen',
    instructions: [
      ['One original landscape shot', 'A train pulling away, a light coming on, a smile over a shoulder. Send one two-second shot per person.'],
      ['Add a credit and caption', 'Tell us the name you’d like in the credits and briefly describe the shot. Confirm you have the necessary rights and separately authorize editing, attribution, and public screening.'],
      ['Up to 27 creators', 'Editors consider how each shot captures the New Year and cuts together with nearby shots. Selected creators get an end credit, the timestamp of their shot, and a commemorative poster.'],
    ],
    answer: ['Where can I find my shot?', 'Look for your credit on the published selection list. Use your timestamp to find your two seconds in the film. This selection is separate from the gift card contests.'],

  },
  ideas: {
    intro: 'What would you love to see this year? Send an anonymous wish or draw someone else’s and reply with a short film.',
    action: 'Open the box', section: 'A letter in, a film back',
    instructions: [
      ['Write one wish', 'Describe a scene in 4–140 characters. One wish per account. Approved wishes are anonymous. Leave out contact information and personal details.'],
      ['Answer with a film', 'Draw another wish or take this one to your workspace. Publish an original film in the Community, then select it here. Each film may be used once.'],
      ['Check your mailbox', 'After review, each approved reply appears in the recipient’s mailbox. The same wish can inspire several films.'],
    ],
    answer: ['Does drawing again cost anything?', 'No. Drawing or returning a wish is free. Returning a letter gives it up. When there are no other matches, you may get a letter from the editors.'],
  },
  beta: {
    intro: 'You were here before opening night. The lighthouse marks our first stretch of open water together.',
    action: 'View badge', section: 'A permanent beta badge',
    instructions: [
      ['One per beta account', 'Everyone who joined the beta before OpenFilm’s official release receives this badge automatically on Jan 1, 2027 (UTC+8). No payment, entry, or claim is required.'],
      ['Yours to keep', 'The badge stays with the original beta account. Anyone can view it. Only the recipient can download the model and high-resolution image.'],
    ],
    answer: ['How does this differ from the Beta Member Bonus?', 'Every beta user receives the badge. The extra 1,000 credits go to paid beta subscribers who renew or upgrade during the event. You can receive both.'],
  },
  debut: {
    intro: 'The curtain rises and your name appears on screen. Mark your first public release of the new year.',
    action: 'View badge', section: 'A badge for your first release',
    instructions: [
      ['Publish in the Community', 'New and returning creators can submit an original film for public release during the event. Private gifts and saved drafts don’t count.'],
      ['First approval', 'The first approved film earns the badge. Entries submitted before the deadline still qualify if approved later. Each account gets one badge.'],
      ['Keep both badges', 'You can keep this badge alongside the beta badge. Anyone can view it. Only the recipient can download the model and high-resolution image.'],
    ],
    answer: ['Can the same film earn sharing credits?', 'Yes, if it qualifies for Share Your Work. The badge marks your first approval. Credits are calculated separately for your first three distinct approved films.'],
  },
};

export function briefFor(id: string, en: boolean): Brief {
  const key = id as keyof typeof zh;
  return en ? { ...english[key], related: zh[key].related } : zh[key];
}
