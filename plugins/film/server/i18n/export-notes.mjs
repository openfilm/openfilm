// @ts-check
/** Instructions shipped with editing projects, independent of the app's display language. */
export const capCutMoveNotes = [
  'Move the entire CapCut draft folder, including its media subfolder. If any files appear offline, manually relink them to the copies in media.', '',
  '移动 CapCut 草稿时，请保留整个文件夹，包括里面的 media 子文件夹。如果提示素材丢失，请在 CapCut 中手动重新链接到 media 里的副本。', '',
  'Mueve toda la carpeta del borrador de CapCut, incluida la subcarpeta media. Si faltan archivos, vuelve a vincularlos manualmente a las copias de media.', '',
  'CapCut の下書きは media サブフォルダを含めてフォルダごと移動してください。素材が見つからない場合は、media 内のコピーに手動で再リンクしてください。', '',
  'CapCut 초안을 옮길 때는 media 하위 폴더를 포함한 전체 폴더를 옮기세요. 파일을 찾을 수 없다고 표시되면 media 폴더의 복사본에 수동으로 다시 연결하세요.', '',
];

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
