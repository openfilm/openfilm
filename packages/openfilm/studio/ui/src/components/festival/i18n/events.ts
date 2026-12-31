const categories = {
  creative: { zh: '创作活动', en: 'Creative' },
  perks: { zh: '福利活动', en: 'Perks' },
  special: { zh: '特别活动', en: 'Special' },
};
export type Category = keyof typeof categories;
export const categoryLabel = (category: Category, en: boolean) => categories[category][en ? 'en' : 'zh'];

const zh = {
  film: ['送给「 」的一部影片', '新年最佳创作官'],
  whale: ['门后的世界', '首届 Vibe 创意大赛'],
  contribute: ['社区共创计划', '分享资产与工具'],
  invite: ['最佳推荐官', '邀请好友有奖'],
  free: ['DeepSeek 畅享创作', '活动期间，尽情对话免费不限量'],
  sale: ['2027 年度最低价', '月付 88 折，年付 75 折'],
  red: ['新年开门红包', '登录领取 100 永久积分'],
  thanks: ['内测感恩礼', '续费或升级送 1,000 积分'],
  share: ['创作分享有奖', '每部过审得 100 积分，最多 3 部'],
  promo: ['新年宣传官 · 第二期', '8 个获奖名额，共 3 万积分'],
  joint: ['2027 新年联合电影', '贡献两秒镜头，入选获片尾署名'],
  ideas: ['新年创作盲盒', '寄出心愿，收一部电影'],
  beta: ['开场之前', '内测永久徽章'],
  debut: ['新年首映', '新年发表纪念徽章'],
} as const;

const en: Record<keyof typeof zh, readonly [title: string, subtitle: string]> = {
  film: ['A Film for ⌜ ⌟', 'New Year Filmmaker Award'],
  whale: ['Beyond the Door', 'Vibe Creative Challenge'],
  contribute: ['Community Makers', 'Share assets and tools'],
  invite: ['Top Referrer', 'Invite friends to create'],
  free: ['Create Freely with DeepSeek', 'Unlimited free chat during the festival'],
  sale: ['Lowest Prices of 2027', '12% off monthly · 25% off annual'],
  red: ['New Year Gift', 'Sign in for 100 permanent credits'],
  thanks: ['Beta Member Bonus', 'Renew or upgrade for 1,000 credits'],
  share: ['Share Your Work', '100 credits per approved film, up to 3'],
  promo: ['OpenFilm Ambassador II', '8 winners · 30,000 credits'],
  joint: ['2027 New Year Film', 'Get a screen credit for a 2-second shot'],
  ideas: ['New Year Wish Box', 'Send a wish. Get a film back.'],
  beta: ['Before the Premiere', 'Permanent beta badge'],
  debut: ['New Year Debut', 'Festival publication badge'],
};

export const eventNames = { zh, en };
