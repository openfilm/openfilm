export const calendar = [
  ['12.30', '福利开放', '开门红包、订阅优惠和 DeepSeek 免费创作同步开启。可以提前拍短片，也可以去盲盒寄个心愿。'],
  ['01.01', '四项评选正式开始', '零点开放新年短片、Vibe 创意大赛与社区共创计划投稿，最佳推荐官同步开始统计邀请。创作分享有奖和新年宣传官第二期随 1.0 上线。'],
  ['01.10', '活动截止', '当天 23:59 截止投稿、邀请注册、礼包领取及优惠购买。受邀人注册后的 7 天奖励期完整保留。'],
  ['01.11 – 17', '评审与核验', '评委审阅影片、试用社区资产和工具，核验有效邀请。'],
  ['01.18 – 24', '结果公示与发奖', '1 月 18 日起在活动页公示名单，礼品卡和永久积分在这一周内陆续发放。'],
];
export const calendarEn = [
  ['Dec 30', 'Festival perks open', 'Claim your New Year gift, save on a subscription and create for free with DeepSeek. Start a film or send a wish.'],
  ['Jan 1', 'All four contests open', 'At midnight, submissions open for short films, the Vibe challenge and community tools and assets. Referrals, Share Your Work and Ambassador II start with OpenFilm 1.0.'],
  ['Jan 10', 'Last day to take part', 'Enter, refer friends, claim your gift or subscribe by 11:59 PM. Friends who join on the last day still have seven days to subscribe.'],
  ['Jan 11–17', 'Judging and verification', 'The judges review films, try out community tools and assets, and verify referrals.'],
  ['Jan 18–24', 'Results and rewards', 'Look for the winners here on Jan 18. We’ll send Apple Gift Cards and permanent credits throughout the week.'],
];

export const timeline = {
  before: ['12 月 30 日福利开放，1 月 1 日零点开赛', 'Perks start Dec 30 · Contests open Jan 1'],
  early: ['福利进行中，1 月 1 日零点开赛', 'Perks are live · Contests open Jan 1'],
  open: ['四项评选进行中 · 1 月 10 日截止', 'All four contests are open through Jan 10'],
  review: ['评审中，1 月 18 日公示结果', 'Judging in progress · Results on Jan 18'],
  payout: ['1 月 18 日起公示，18 至 24 日陆续发奖', 'Results are live · Rewards go out Jan 18–24'],
  ended: ['活动已结束，获奖结果公示中', 'Festival closed · Results published'],
};

export const statusLabels = (en: boolean) => en ? {
  issueDate: 'Issued Jan 1 (UTC+8)',
  issued: 'Issued',
  live: 'Live',
  contests: 'Opens Jan 1 (UTC+8)',
  perks: 'Opens Dec 30 (UTC+8)',
  ended: 'Ended',
  review: 'In review',
  payout: 'Results & rewards',
  results: 'Results',
} : {
  issueDate: '1 月 1 日自动发放',
  issued: '已发放',
  live: '进行中',
  contests: '1 月 1 日 00:00 开始',
  perks: '12 月 30 日开放',
  ended: '已结束',
  review: '评审中',
  payout: '结果公示 · 陆续发奖',
  results: '结果公示',
};
