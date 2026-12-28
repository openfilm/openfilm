/** The editable line Cut can place over the start of a single video. */
export interface OpeningTitle {
  text: string;
  style: 'classic' | 'bold' | 'label';
}

/** The preview and Cut's library text clip use the same box, in canvas pixels. */
export function openingTitleBox(stage: { w: number; h: number }) {
  const w = Math.max(1, Math.round(stage.w * 0.88));
  const h = Math.max(1, Math.round(Math.min(stage.w * 0.14, stage.h * 0.17)));
  return { x: Math.round((stage.w - w) / 2), y: Math.round(stage.h * 0.72 - h / 2), w, h };
}

/** Variables of the library's text.html. The viewport here is the text box itself. */
export function openingTitleVars(style: OpeningTitle['style']): Record<string, string> {
  const base = { '--size': '53vh', '--spacing': '0.02em', '--weight': '700', '--font': "'Microsoft YaHei', 'PingFang SC', sans-serif" };
  if (style === 'bold') return {
    ...base, '--weight': '900', '--color': '#ffe356', '--stroke': '0.09em', '--stroke-color': '#17130d',
    '--shadow': '0 0.075em 0.1em #000b',
  };
  if (style === 'label') return {
    ...base, '--color': '#fff', '--box': '#000d', '--box-pad': '0.13em 0.34em', '--box-radius': '0.16em',
  };
  return {
    ...base, '--font': "'Songti SC', SimSun, serif", '--color': '#fff2cf',
    '--shadow': '0 0.04em 0.09em #000, 0 0.08em 0.22em #000b',
  };
}
