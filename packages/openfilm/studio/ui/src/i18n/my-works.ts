import { useLanguage, type Language } from './index';

const words = {
  assets: ['Assets', '资产', 'アセット', '에셋', 'Recursos'],
  allAssets: ['All assets', '全部资产', 'すべてのアセット', '모든 에셋', 'Todos los recursos'],
  pack: ['File packs', '文件包', 'ファイルパック', '파일 팩', 'Paquetes de archivos'],
  filePack: ['File pack', '文件包', 'ファイルパック', '파일 팩', 'Paquete de archivos'],
  subject: ['Subjects', '主体', '被写体', '피사체', 'Sujetos'],
  material: ['Materials', '素材', '素材', '소재', 'Materiales'],
  tools: ['Tools', '工具', 'ツール', '도구', 'Herramientas'],
  fileLibrary: ['From the file library', '来自文件库', 'ファイルライブラリから', '파일 라이브러리에서', 'De la biblioteca de archivos'],
  empty: ['No submissions yet', '暂时没有投稿', 'まだ投稿がありません', '아직 제출 내역이 없습니다', 'Aún no hay envíos'],
  first: ['What would you like to share?', '你想分享什么？', '何を投稿しますか？', '무엇을 공유하시겠어요?', '¿Qué quieres compartir?'],
  assetNote: ['File packs, subjects and materials', '文件包、主体和素材', 'ファイルパック、被写体、素材', '파일 팩, 피사체, 소재', 'Paquetes de archivos, sujetos y materiales'],
  allTools: ['All tools', '全部工具', 'すべてのツール', '모든 도구', 'Todas las herramientas'],
  allTypes: ['All types', '全部类型', 'すべての種類', '모든 유형', 'Todos los tipos'],
  allStates: ['All statuses', '全部状态', 'すべての状態', '모든 상태', 'Todos los estados'],
  subjectShort: ['Characters, scenes and props', '角色、场景和道具', 'キャラクター、シーン、小道具', '캐릭터, 장면, 소품', 'Personajes, escenas y objetos'],
  materialShort: ['Templates, stickers and sound effects', '模板、贴纸和音效', 'テンプレート、ステッカー、効果音', '템플릿, 스티커, 효과음', 'Plantillas, pegatinas y efectos de sonido'],
  toolsShort: ['Plugins, skills and connectors', '插件、技能和连接器', 'プラグイン、スキル、コネクタ', '플러그인, 스킬, 커넥터', 'Plugins, habilidades y conectores'],
  openSubject: ['Browse subjects', '前往主体库', '被写体を開く', '피사체 보기', 'Ver sujetos'],
  emptyType: ['No submissions in {type} yet', '还没有「{type}」投稿', '「{type}」の投稿はまだありません', '아직 {type}에 제출한 항목이 없습니다', 'Aún no hay envíos en {type}'],
  pickSubject: ['Choose from {type}', '选择要分享的{type}', '「{type}」から選ぶ', '{type}에서 선택', 'Elegir entre {type}'],
  subjectPick: ['Choose a subject you created to share with the community.', '从主体库中选择自己创建的主体，分享给社区。', '自分で作った被写体を選んで共有できます。', '직접 만든 피사체를 선택해 공유하세요.', 'Elige un sujeto que hayas creado para compartirlo.'],
  subjectNote: ['Share a character, scene, prop or brand you created.', '从主体库选择自己创建的角色、场景、道具或品牌，分享给社区。', '自作のキャラクター、シーン、小道具、ブランドを共有できます。', '직접 만든 캐릭터, 장면, 소품 또는 브랜드를 공유하세요.', 'Comparte un personaje, una escena, un objeto o una marca de tu creación.'],
  materialNote: ['Choose a type above to share a material from your library.', '选择上方的素材类型，就可以从素材库投稿。', '上で種類を選ぶと素材を投稿できます。', '위에서 유형을 선택하고 라이브러리의 소재를 공유하세요.', 'Elige un tipo arriba para compartir un material de tu biblioteca.'],
  materialPick: ['Choose your own work from the library and check it before submitting.', '从素材库选择自己的作品，核对内容后提交审核。', 'ライブラリから自作の素材を選び、内容を確認して投稿します。', '라이브러리에서 직접 만든 작품을 선택하고 검토한 후 제출하세요.', 'Elige tu trabajo en la biblioteca y revísalo antes de enviarlo.'],
  clear: ['Clear filters', '清除筛选', '絞り込みを解除', '필터 지우기', 'Borrar filtros'],
  retry: ['Try again', '重试', '再試行', '다시 시도', 'Reintentar'],
  search: ['Search submissions', '搜索投稿', '投稿を検索', '제출 내역 검색', 'Buscar envíos'],
} as const;

const index: Record<Language, number> = { en: 0, 'zh-CN': 1, ja: 2, ko: 3, es: 4 };
export function useWorkText() {
  const lang = useLanguage();
  return (key: keyof typeof words) => words[key][index[lang]]!;
}
