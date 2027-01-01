// Community entries retain their public ids. The server resolves tool subtypes from the catalog.
const zh = {
  asset: '素材', subject: '主体', skill: '技能', workbench: '插件', connector: '连接器', pack: '素材包',
};
const en = {
  asset: 'Asset', subject: 'Subject', skill: 'Skill', workbench: 'Plugin', connector: 'Connector', pack: 'Asset pack',
};
export function makerLabel(kind: string | undefined, english: boolean) {
  const labels = english ? en : zh;
  return kind && Object.hasOwn(labels, kind) ? labels[kind as keyof typeof labels] : '';
}

export const makerExamples = [
  { kind: 'asset', zh: '荒漠日落空镜', en: 'Desert sunset footage' },
  { kind: 'subject', zh: '栗色马的多角度参考', en: 'Chestnut horse reference set' },
  { kind: 'skill', zh: '西部片调色预设与匹配流程', en: 'Western color matching' },
  { kind: 'workbench', zh: '多轨剪辑面板', en: 'Multitrack editing panel' },
  { kind: 'connector', zh: '从 Dropbox 导入素材', en: 'Import from Dropbox' },
] as const;

export function makerTitle(item: {kind?: string; title: string}, english: boolean) {
  const type = makerLabel(item.kind, english);
  return type ? type + ' · ' + item.title : item.title;
}

// The shorthand below the thumbnails is illustrative. Only the published item's
// kind controls judging. A pack and a single asset share the asset rubric.
export const makerCategories = {
  asset: {
    zh: ['图像、音频、模板等', '图片、视频、音频、贴纸、音乐、音效、滤镜、文字、模板、特效和转场。可提交单项素材或已上架的素材包。', '附可编辑源文件', '在不同项目中复用成功'],
    en: ['Images, audio, templates', 'Images, videos, audio, stickers, music, sound effects, filters, text, templates, effects and transitions. Submit a single asset or a published pack.', 'Includes editable sources', 'Works in different projects'],
  },
  subject: {
    zh: ['角色、场景、风格等', '角色、数字人、场景、道具、商品、风格、品牌和其他主体。附上能体现主体特征的参考资料。', '多角度或多状态参考', '跨场景特征一致'],
    en: ['Characters, places, styles', 'Characters, digital humans, scenes, props, products, styles, brands and other subjects. Include references that show the defining features.', 'Multiple views or states', 'Consistent across scenes'],
  },
  skill: {
    zh: ['素材制作、剪辑、声音等', '制作素材、剪辑、画面与风格、声音、成片做法等各类技能都可以。附上示例输入和预期输出，方便他人复现。', '提供可调参数', '不同输入均能稳定复现'],
    en: ['Creation, editing, sound', 'Any skill for creating assets, editing, styling images, working with sound or making films. Include sample input and expected output.', 'Adjustable parameters', 'Repeatable across inputs'],
  },
  workbench: {
    zh: ['剪辑、调色、字幕等', '制作素材、剪辑、画面与风格、声音、成片做法等各类插件都可以。说明安装步骤、运行条件和权限。', '提供操作示例', '异常可恢复并保留工作'],
    en: ['Editing, color, subtitles', 'All plugins are welcome, including tools for assets, editing, image styles, sound and filmmaking. List setup steps, requirements and permissions.', 'Includes a usage example', 'Recovers without losing work'],
  },
  connector: {
    zh: ['素材库、创作软件、发布等', '可连接素材库、脚本和资料、创作软件、发布与交接服务等。说明授权和测试步骤，不要附上私人密钥。', '仅申请必要权限', '断连重试不丢失或重复写入'],
    en: ['Libraries, apps, publishing', 'Connect asset libraries, scripts and notes, creative apps, publishing or handoff services. Describe authorization and testing without sharing private keys.', 'Only necessary permissions', 'Retries without lost or duplicate writes'],
  },
} as const;

export const makerLabels = (english: boolean) => english ? {
  base: ['Usefulness', 'Ease of reuse', 'Polish'],
  judging: 'How judging works',
  maximum: '110 points possible',
  points: 'pts',
  quality: 'Quality bonus',
  qualityRule: 'A base score of 80–89 earns 3 extra points. A score of 90–100 earns 5. Scores below 80 receive no quality bonus.',
  category: 'Category bonus',
  categoryRule: 'Judges test your resource under its published category. Each check is worth the points shown. Meet both to earn all 5, in addition to the quality bonus.',
  checks: 'Category checks',
  resource: 'Resource',
  twoPoints: '+2 pts',
  threePoints: '+3 pts',
  assets: 'Assets & packs',
  note: 'Scores help the jury select winners. They do not convert to account credits.',
  share: 'What to share',
  subcategories: 'All subcategories welcome, including asset packs',
  example: 'Example · ',
  closeExample: 'Close example',
  edition: 'New Year Film Festival 2027',
  numbered: '17 numbered editions',
} : {
  base: ['实用性', '易用与复用', '完成度'],
  judging: '评审标准',
  maximum: '满分 110 分',
  points: '分',
  quality: '质量加分',
  qualityRule: '基础分 80–89 分加 3 分，90–100 分加 5 分，低于 80 分不加分。',
  category: '类别加分',
  categoryRule: '评委按资源上架时的类别实测。每项单独计分，两项都满足加 5 分，可与质量加分叠加。',
  checks: '各类别实测加分项',
  resource: '资源',
  twoPoints: '+2 分',
  threePoints: '+3 分',
  assets: '素材及素材包',
  note: '评审得分用于评选，不直接兑换为账户积分。',
  share: '征集类别',
  subcategories: '所有子类均可投稿，也欢迎素材包',
  example: '示例 · ',
  closeExample: '收起示例',
  edition: '2027 新年创作节',
  numbered: '限量 17 枚 · 永久编号',
};
