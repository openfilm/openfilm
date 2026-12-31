export const calendar = [
  ['12.30', '跨年福利开放', '抽取创作盲盒、寄出心愿，或提前拍好参赛短片。公开投稿可获新年首映徽章，元旦起提交的作品才计分享积分。'],
  ['01.01', 'OpenFilm 1.0 正式发布', '零点起，新年短片、Vibe 创意大赛、社区共创计划开放投稿，最佳推荐官开始统计邀请。开门红包、联合电影、创作分享有奖和新年宣传官第二期同步开放。无需升级至 1.0 即可参与。'],
  ['01.10', '活动截止', '当天 23:59 截止投稿、邀请注册、礼包领取及优惠购买。受邀人注册后的 7 天奖励期完整保留。'],
  ['01.11 – 17', '评审与核验', '评委审阅影片、试用社区资产和工具，核验有效邀请。'],
  ['01.18 – 24', '结果公示与发奖', '1 月 18 日起在活动页公示名单，礼品卡和永久积分在这一周内陆续发放。'],
];
export const calendarEn = [
  ['Dec 30', 'New Year perks open', 'Draw a wish, send one of your own or start a film. Public submissions can earn the debut badge. Sharing credits apply to submissions from Jan 1.'],
  ['Jan 1', 'OpenFilm 1.0 launches', 'At midnight, entries open for New Year short films, the Vibe challenge and Community Makers. Referrals start counting. Claim your New Year gift, submit a shot for the New Year Film or join Share Your Work and Ambassador II. You can enter without updating to 1.0.'],
  ['Jan 10', 'Last day to take part', 'Enter, refer friends, claim your gift or subscribe by 11:59 PM. Friends who join on the last day still have seven days to subscribe.'],
  ['Jan 11–17', 'Judging and verification', 'The judges review films, try out community tools and assets, and verify referrals.'],
  ['Jan 18–24', 'Results and rewards', 'Look for the winners here on Jan 18. We’ll send Apple Gift Cards and permanent credits throughout the week.'],
];

export const timeline = {
  before: ['12 月 30 日福利开放 · 元旦开赛', 'Perks Dec 30 · Contests Jan 1'],
  early: ['跨年福利进行中 · 元旦零点开赛', 'Perks are live · Contests open Jan 1'],
  open: ['四项评选进行中', 'All four contests are open'],
  review: ['评审中 · 1 月 18 日公示', 'Judging · Results Jan 18'],
  payout: ['结果公示中 · 1 月 18 至 24 日发奖', 'Results and rewards · Jan 18–24'],
  ended: ['活动已结束 · 查看获奖名单', 'Festival closed · See results'],
};

export const statusLabels = (en: boolean) => en ? {
  issueDate: 'Issued in batches from Jan 1 (UTC+8)',
  live: 'Live',
  contests: 'Opens Jan 1 (UTC+8)',
  perks: 'Opens Dec 30 (UTC+8)',
  ended: 'Ended',
  review: 'In review',
  payout: 'Results & rewards',
  results: 'Results',
} : {
  issueDate: '1 月 1 日起分批发放',
  live: '进行中',
  contests: '1 月 1 日 00:00 开始',
  perks: '12 月 30 日开放',
  ended: '已结束',
  review: '评审中',
  payout: '结果公示 · 陆续发奖',
  results: '结果公示',
};

export const guideLabels = (en: boolean) => en ? {
  words: { back: 'Back', when: 'Dates', all: 'All events', pick: 'Daily pick', dates: 'Festival dates (UTC+8)' },
  zone: ' (UTC+8)',
  offer: 'Offer',
  reward: 'Reward',
  sale: null,
  eventPool: 'Event pool',
  contestTotal: 'All 4 contests',
  joint: 'A screen credit and poster for selected filmmakers',
  ideas: 'A chance to receive a short film made for you',
  share: 'Publish an original film made with OpenFilm in the Community.',
  free: 'Sign in and ask built-in DeepSeek to write a script, cut footage or edit captions. Image, video and voice generation cost extra.',
  red: 'Open the gift on the home page once per account.',
} : {
  words: { back: '返回', when: '时间', all: '全部活动', pick: '当日推荐', dates: '活动日期（北京时间）' },
  zone: '（北京时间）',
  offer: '优惠',
  reward: '奖励',
  sale: '新订、升级，或续费日在活动期内，均可享受优惠。\n同一订阅档位和付费周期，2027 年全年保价。',
  eventPool: '本项总奖励',
  contestTotal: '四项合计',
  joint: '入选作者获片尾署名和纪念海报',
  ideas: '有机会收到陌生人为你拍的短片',
  share: '把用 OpenFilm 制作的原创影片公开发表到社区。',
  free: '登录后，让内置 DeepSeek 帮你写剧本、剪片、改字幕。\n图片生成、视频生成和配音另行计费。',
  red: '在首页右上角打开礼盒，每个账号限领一次。',
};
