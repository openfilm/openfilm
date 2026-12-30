import type { Language } from './index';
import type { ToolsStyle } from '../components/ToolsIcon';

export const toolsIconLabels: Record<Language, Record<ToolsStyle | 'hint', string>> = {
  'zh-CN': { hint: '右键更换工具图标', classic: '默认', kit: '工具盒', ruler: '铅笔与尺子', aperture: '光圈', orbit: '轨道', case: '手提箱', layers: '图层', shapes: '几何组合', sliders: '调节杆', wand: '魔法棒' },
  en: { hint: 'Right-click to change the Tools icon', classic: 'Default', kit: 'Tool kit', ruler: 'Pencil and ruler', aperture: 'Aperture', orbit: 'Orbit', case: 'Briefcase', layers: 'Layers', shapes: 'Shapes', sliders: 'Sliders', wand: 'Magic wand' },
  ja: { hint: '右クリックでツールのアイコンを変更', classic: 'デフォルト', kit: '道具箱', ruler: '鉛筆と定規', aperture: '絞り', orbit: '軌道', case: 'ブリーフケース', layers: 'レイヤー', shapes: '図形', sliders: 'スライダー', wand: '魔法の杖' },
  ko: { hint: '우클릭하여 도구 아이콘 변경', classic: '기본값', kit: '도구 상자', ruler: '연필과 자', aperture: '조리개', orbit: '궤도', case: '서류 가방', layers: '레이어', shapes: '도형', sliders: '슬라이더', wand: '마법 지팡이' },
  es: { hint: 'Clic derecho para cambiar el icono de Herramientas', classic: 'Predeterminado', kit: 'Caja de herramientas', ruler: 'Lápiz y regla', aperture: 'Diafragma', orbit: 'Órbita', case: 'Maletín', layers: 'Capas', shapes: 'Formas', sliders: 'Controles', wand: 'Varita mágica' },
};
