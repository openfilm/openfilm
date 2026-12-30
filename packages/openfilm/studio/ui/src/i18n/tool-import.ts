import type { Language } from './index';

const words = {
  plugin: ['Import a plugin', '导入插件', 'プラグインを読み込む', '플러그인 가져오기', 'Importar un plugin'],
  pickPlugin: ['Choose a plugin to publish', '选择要发布的插件', '公開するプラグインを選択', '게시할 플러그인 선택', 'Elige un plugin para publicar'],
  drop: ['Drop a plugin folder or .zip here', '把插件文件夹或 .zip 拖到这里', 'プラグインのフォルダまたは .zip をここにドロップ', '플러그인 폴더 또는 .zip 파일을 여기에 놓으세요', 'Arrastra aquí una carpeta de plugin o un archivo .zip'],
  many: ['Imported {n} items', '已导入 {n} 项', '{n} 件を読み込みました', '{n}개를 가져왔습니다', 'Se han importado {n} elementos'],
} as const;
const index: Record<Language, number> = { en: 0, 'zh-CN': 1, ja: 2, ko: 3, es: 4 };
export const importWord = (lang: Language, key: keyof typeof words): string => words[key][index[lang]]!;
