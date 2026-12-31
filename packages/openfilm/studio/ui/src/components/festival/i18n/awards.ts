export const tierNames = {
  zh: ['年度大奖', '一等奖', '二等奖', '三等奖', '参与 / 优秀奖'] as const,
  en: ['Grand Prize', 'First Prize', 'Second Prize', 'Third Prize', 'Recognition Awards'] as const,
};

export function poolCredits(points: number, en = false): string {
  if (en) return points === 1_000_000 ? '1 million credits' : points.toLocaleString('en-US') + ' credits';
  return points === 1_000_000 ? '百万积分' : points / 10_000 + ' 万积分';
}

export const awardText = {
  en: {
    terms: () => `Each winner receives an Apple Gift Card and credits. Recognition Awards and bonuses for referrals and first subscriptions are separate.`,
    total: (count: number) => `Four independently judged contests with ${count} prizes in total. Festival credits never expire.`,
    recognition: (criteria: string) => `Amounts are per winner. Recognition Awards are extra credits based on ${criteria}. They come from a separate pool with no limit on winners. Festival credits never expire.`,
    criteria: (id: string) => id === 'invite' ? 'valid referrals and how many new users start creating'
      : id === 'contribute' ? 'how useful and reusable your contribution is' : 'creativity and quality of execution',
  },
  zh: {
    terms: (cny: string) => `每位获奖者任选一种礼品卡，另获相应积分。总额按全选 Apple 礼品卡计算。若全选京东 E 卡，合计 ¥${cny}。参与 / 优秀奖、邀请注册及首订奖励均另计。`,
    total: (count: number) => `四项独立评选，共 ${count} 个固定名额。所有活动积分永久有效。`,
    recognition: (criteria: string) => `以上为每位获奖者的奖励。固定奖项可任选一种礼品卡，并获得同档积分。参与 / 优秀奖按${criteria}评定，名额不限，仅发积分，不计入固定奖池。所有活动积分永久有效。`,
    criteria: (id: string) => id === 'invite' ? '有效邀请与新用户创作情况' : id === 'contribute' ? '实用性与复用效果' : '创意与完成度',
  },
};
