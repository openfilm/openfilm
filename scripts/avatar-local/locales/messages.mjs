const en = {
  modelName: 'Kokoro v1.1 · Mandarin',
  unknown: 'Unknown local avatar model.',
  output: 'Invalid output name.',
  script: 'Choose shuyan, aheng or xiaolu and enter a script of up to 1,000 characters.',
  inputs: 'Ditto needs a front-facing portrait and a recording.',
  busy: 'This device is generating another avatar video. Try again shortly.',
  invalid: 'The generated file is missing a required track or a valid duration.',
  failed: model => model + ' generation failed',
};

const zh = {
  modelName: 'Kokoro v1.1 · 中文',
  unknown: '未知的本地数字人模型。',
  output: '输出文件名无效。',
  script: 'Kokoro 支持 shuyan、aheng、xiaolu 三种音色，文案限 1000 字。',
  inputs: 'Ditto 需要一张正面照和一段录音。',
  busy: '本机正在生成数字人视频，请稍后重试。',
  invalid: '本地生成的文件缺少音轨、画面或有效时长。',
  failed: model => model + ' 生成失败',
};

const system = Intl.DateTimeFormat().resolvedOptions().locale;
export const messagesFor = (locale = system) => /^zh(?:[-_]|$)/i.test(locale) ? zh : en;
