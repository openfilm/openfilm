// @ts-check
/** Bilingual instructions shipped with editing projects, independent of the app's display language. */
export const blenderNotes = [
  'Blender on macOS: double-click "Open in Blender.command" in Finder. Requires Blender with native OpenTimelineIO import.',
  'Blender creates a new Blender Project folder. Open its .blend directly after moving the entire delivery.',
  'macOS 剪辑交付：安装支持 OpenTimelineIO 导入的 Blender 后，在访达双击 Open in Blender.command。',
  '首次打开将生成 Blender Project 文件夹。整个交付包搬家后，直接打开其中的 .blend 即可。',
];

export const timedAudioNotes = [
  'Subframe audio in this Jianying draft', '',
  'The timed WAV clips carry the selected source samples and silence up to their frame boundaries.',
  'Each remains independently editable. To extend a cut beyond its rendered audio, use the original sound in the OpenFilm project.', '',
  '剪映草稿中的亚帧音频', '带 timed audio 的 WAV 包含所选音频及对齐画面帧边界的静音。',
  '每个声音片段都能独立编辑。如需取用剪口以外的声音，请在 OpenFilm 工程中调整原素材。', '',
];

export const cutOnlyXmlNotes = [
  'If an XML importer skips the nested picture, run "Prepare cut-only XML.command". Its XML keeps the visible cuts and guides on one timeline with the original media.',
  '如果导入后嵌套画面缺失，运行 Prepare cut-only XML.command。生成的 XML 会在一条时间线上保留原素材剪口与可见标记。',
];
