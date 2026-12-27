import { currentLanguage, type Language } from './index';
import type { SubjectType } from '@/lib/library-roles';

const en = {
  all: 'All subjects',
  create: 'New subject', settings: 'Subject settings', empty: 'No subjects yet', note: 'Reuse a subject across shots to keep its appearance consistent.',
  name: 'Name', enterName: 'Enter a name', type: 'Type', refs: 'Reference images', local: 'From computer', assets: 'From assets',
  hint: 'Drop images here. The first one becomes the cover.', look: 'Description', describe: 'Describe distinguishing details',
  search: 'Search images', close: 'Close', remove: 'Remove', sort: 'Sort by', newest: 'Newest first', oldest: 'Oldest first',
  source: 'Source', imported: 'Uploaded', drawn: 'Generated', none: 'No matching subjects', reset: 'Reset filters',
  product: 'Product', style: 'Style', other: 'Other', avatar: 'Digital human',
};
const all: Record<Language, typeof en> = {
  en,
  'zh-CN': {
    all: '全部主体',
    create: '新建主体', settings: '设置主体', empty: '暂无主体', note: '在不同镜头中重复使用，保持主体外观一致。',
    name: '名称', enterName: '请输入名称', type: '类型', refs: '参考主体', local: '从本地添加', assets: '从资产添加',
    hint: '拖入参考图，第一张将作为封面', look: '描述', describe: '请输入主体的外观特征',
    search: '搜索图片', close: '关闭', remove: '移除', sort: '排序', newest: '最新创建', oldest: '最早创建',
    source: '来源', imported: '上传', drawn: '生成', none: '没有匹配的主体', reset: '重置筛选',
    product: '商品', style: '风格', other: '其他', avatar: '数字人',
  },
  ja: {
    all: 'すべての被写体',
    create: '被写体を追加', settings: '被写体の設定', empty: '被写体がありません', note: '複数のショットで同じ被写体を使い、見た目を統一できます。',
    name: '名前', enterName: '名前を入力', type: '種類', refs: '参照画像', local: 'パソコンから', assets: 'アセットから',
    hint: '画像をドロップします。最初の画像が表紙になります。', look: '説明', describe: '見た目の特徴を入力',
    search: '画像を検索', close: '閉じる', remove: '削除', sort: '並べ替え', newest: '新しい順', oldest: '古い順',
    source: 'ソース', imported: 'アップロード', drawn: '生成', none: '一致する被写体がありません', reset: '絞り込みを解除',
    product: '商品', style: 'スタイル', other: 'その他', avatar: 'デジタルヒューマン',
  },
  ko: {
    all: '모든 피사체',
    create: '새 피사체', settings: '피사체 설정', empty: '피사체가 없습니다', note: '여러 장면에서 같은 피사체를 다시 사용해 일관성을 유지하세요.',
    name: '이름', enterName: '이름 입력', type: '유형', refs: '참조 이미지', local: '컴퓨터에서 추가', assets: '에셋에서 추가',
    hint: '이미지를 끌어다 놓으세요. 첫 번째 이미지가 표지가 됩니다.', look: '설명', describe: '외형의 특징 입력',
    search: '이미지 검색', close: '닫기', remove: '제거', sort: '정렬', newest: '최신순', oldest: '오래된순',
    source: '출처', imported: '업로드', drawn: '생성', none: '일치하는 피사체가 없습니다', reset: '필터 초기화',
    product: '상품', style: '스타일', other: '기타', avatar: '디지털 휴먼',
  },
  es: {
    all: 'Todos los sujetos',
    create: 'Nuevo sujeto', settings: 'Ajustes del sujeto', empty: 'Aún no hay sujetos', note: 'Reutiliza el sujeto en varios planos para mantener su apariencia.',
    name: 'Nombre', enterName: 'Escribe un nombre', type: 'Tipo', refs: 'Imágenes de referencia', local: 'Desde el equipo', assets: 'Desde recursos',
    hint: 'Arrastra imágenes aquí. La primera será la portada.', look: 'Descripción', describe: 'Describe sus rasgos distintivos',
    search: 'Buscar imágenes', close: 'Cerrar', remove: 'Quitar', sort: 'Ordenar', newest: 'Más recientes', oldest: 'Más antiguos',
    source: 'Origen', imported: 'Subidos', drawn: 'Generados', none: 'No hay sujetos que coincidan', reset: 'Restablecer filtros',
    product: 'Producto', style: 'Estilo', other: 'Otro', avatar: 'Humano digital',
  },
};

export const subjectWords = (lang = currentLanguage()) => all[lang];
export const typeLabel = (type: SubjectType, t: (key: string) => string, lang = currentLanguage()) => (
  type === 'person' || type === 'object' || type === 'place' ? t(`libraryPage.role_${type}`) : all[lang][type]
);
