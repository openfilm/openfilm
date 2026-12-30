type OfferCopy = {
  titles: Record<string, string>;
  expired: string;
  billing: string;
  closed: string;
  retryAt: string;
  ready: string;
  later: string;
  saved: string;
  feedback: string;
  confirm: string;
  rates: string;
  resume: string;
  cancel: string;
};

export const deepSeekOffer: Record<'en' | 'zh-CN', OfferCopy> = {
  'zh-CN': {
    titles: {
      concurrency: 'DeepSeek 正在处理另一条请求',
      rate: 'DeepSeek 请求过于频繁',
      hourly: 'DeepSeek 已达到每小时免费用量上限',
      daily: 'DeepSeek 已达到 24 小时免费用量上限',
      cooldown: 'DeepSeek 免费服务暂时受限',
      unavailable: 'DeepSeek 免费服务暂不可用',
    },
    expired: 'DeepSeek 免费活动已结束',
    billing: '继续将按正常价格计费。',
    closed: '活动结束前无法恢复免费使用。活动结束后继续将按正常价格计费。',
    retryAt: '请在当地时间 {time} 后手动继续。',
    ready: '现在可以手动继续。',
    later: '请稍后手动继续。',
    saved: '本次请求未扣积分，对话已保留。',
    feedback: '反馈问题',
    confirm: '按正常价格继续？',
    rates: 'DeepSeek 免费活动已结束。继续会按当前模型的价格计费。',
    resume: '确认继续',
    cancel: '取消',
  },
  en: {
    titles: {
      concurrency: 'Another DeepSeek request is running',
      rate: 'Too many DeepSeek requests',
      hourly: 'Hourly free DeepSeek limit reached',
      daily: '24-hour free DeepSeek limit reached',
      cooldown: 'Free DeepSeek access is temporarily limited',
      unavailable: 'Free DeepSeek is temporarily unavailable',
    },
    expired: 'The free DeepSeek offer has ended',
    billing: 'Continuing now uses standard rates.',
    closed: 'Free access cannot resume before the offer ends. Standard rates apply after the offer.',
    retryAt: 'Try again after {time} local time.',
    ready: 'You can try again now.',
    later: 'Try again later.',
    saved: 'This request cost no credits. Your chat is saved. ',
    feedback: 'Report an issue',
    confirm: 'Continue at standard rates?',
    rates: 'The free DeepSeek offer has ended. Continuing uses the current model’s standard rates.',
    resume: 'Continue',
    cancel: 'Cancel',
  },
};
