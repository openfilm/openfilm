/** The words of the column beside the subjects and the materials (components/library-page SubjectColumn, MaterialColumn). */
import { useLanguage, type Language } from './index';

const words = {
  all_connector: ['All connectors', '全部连接器', 'すべてのコネクター', '모든 커넥터', 'Todos los conectores'],
  all_plugin: ['All plugins', '全部插件', 'すべてのプラグイン', '모든 플러그인', 'Todos los plugins'],
  all_models: ['All models', '全部模型', 'すべてのモデル', '모든 모델', 'Todos los modelos'],
  clear_filters: ['Reset filters', '重置筛选', '絞り込みを解除', '필터 초기화', 'Borrar filtros'],
  by_gender: ['Gender', '性别', '性別', '성별', 'Género'],
  by_source: ['Source', '来源', '提供元', '출처', 'Origen'],
  search_voice: ['Search voices', '搜索配音', '音声を検索', '음성 검색', 'Buscar voces'],
  all_voice: ['All voices', '全部配音', 'すべての音声', '모든 음성', 'Todas las voces'],
  enabled: ['Enabled', '已启用', '有効', '사용 중', 'Activadas'],
  disabled: ['Disabled', '已停用', '無効', '사용 안 함', 'Desactivadas'],
  enable: ['Enable', '启用', '有効にする', '사용', 'Activar'],
  disable: ['Disable', '停用', '無効にする', '사용 중지', 'Desactivar'],
  added: ['My skills', '我的技能', '自分のスキル', '내 스킬', 'Mis habilidades'],
  other_plugin: ['Other plugins', '其他插件', 'その他のプラグイン', '기타 플러그인', 'Otros plugins'],
  /* what the parts of each material are parts by */
  by_template: ['Occasion', '场合', '場面', '상황', 'Ocasión'],
  by_text: ['Use', '用途', '用途', '용도', 'Uso'],
  by_music: ['Mood and style', '心情和风格', '気分とスタイル', '분위기와 스타일', 'Ambiente y estilo'],
  by_sound: ['Use', '用途', '用途', '용도', 'Uso'],
  by_sticker: ['Subject', '题材', '題材', '소재', 'Tema'],
  by_effect: ['Effect', '效果', '効果', '효과', 'Efecto'],
  by_transition: ['Movement', '方式', '動き', '방식', 'Movimiento'],
  by_filter: ['Tone', '色调', '色調', '색감', 'Tono'],
  packs: ['Packs', '素材包', 'パック', '팩', 'Paquetes'],
  /* at the foot of every one of these columns */
  community: ['Community', '社区', 'コミュニティ', '커뮤니티', 'Comunidad'],
  /* its first row, over one's own by name */
  mine_all: ['My subjects', '我的主体', '自分の素材', '내 주제', 'Mis sujetos'],
  mine_person: ['My characters', '我的角色', '自分のキャラクター', '내 캐릭터', 'Mis personajes'],
  mine_avatar: ['My digital humans', '我的数字人', '自分のデジタルヒューマン', '내 디지털 휴먼', 'Mis humanos digitales'],
  mine_place: ['My scenes', '我的场景', '自分のシーン', '내 장면', 'Mis escenas'],
  mine_object: ['My props', '我的道具', '自分の小道具', '내 소품', 'Mis objetos'],
  mine_product: ['My products', '我的商品', '自分の商品', '내 상품', 'Mis productos'],
  mine_brand: ['My brands', '我的品牌', '自分のブランド', '내 브랜드', 'Mis marcas'],
  mine_style: ['My styles', '我的风格', '自分のスタイル', '내 스타일', 'Mis estilos'],
  mine_other: ['My other subjects', '我的其他主体', '自分のその他', '내 기타', 'Mis otros sujetos'],
  /* those of the Community that are of no sort OpenFilm's own come in */
  shared: ['Shared by others', '大家分享的', 'みんなの共有', '다른 사람들이 공유한 것', 'Compartidos por otros'],
  /* under it while there are none: a face to drop pictures on, a brand to begin */
  noneSubject: ['Press Add below, or drag photos in here.', '点下面的「添加」，或者直接把照片拖进来。', '下の「追加」を押すか、写真をここにドラッグします。', '아래의 ‘추가’를 누르거나 사진을 끌어다 놓으세요.', 'Pulsa Añadir abajo o arrastra fotos aquí.'],
  noneBrand: ['Press Add below, or drag a logo in here.', '点下面的「添加」，或者直接把标志拖进来。', '下の「追加」を押すか、ロゴをここにドラッグします。', '아래의 ‘추가’를 누르거나 로고를 끌어다 놓으세요.', 'Pulsa Añadir abajo o arrastra un logotipo aquí.'],
} as const;
const index: Record<Language, number> = { en: 0, 'zh-CN': 1, ja: 2, ko: 3, es: 4 };
export type ColumnWord = keyof typeof words;
export function useColumnText() {
  const lang = useLanguage();
  return (key: ColumnWord): string => words[key][index[lang]]!;
}
