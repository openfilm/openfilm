const labels = {
  timeline: ['Timeline', '剪辑时间线', 'タイムライン', '타임라인', 'Línea de tiempo'],
  main: ['Main timeline', '主时间线', 'メイン', '기본 타임라인', 'Principal'],
  source: ['Exports use the entire saved timeline, even if the original was trimmed. Copies leave your edits intact.', '按已保存的完整时间线另存新文件，不沿用原片的导出区间，不修改工程。', '保存済みタイムライン全体を別ファイルに書き出します。元動画の書き出し範囲や編集内容は変更されません。', '저장된 전체 타임라인을 새 파일로 내보냅니다. 원본의 내보내기 구간은 적용되지 않으며 편집 내용은 유지됩니다.', 'Se exporta toda la línea de tiempo guardada en archivos nuevos, sin reutilizar el tramo del original ni modificar la edición.'],
  size: ['Short edge', '短边', '短辺', '짧은 쪽', 'Lado corto'],
  destination: ['Save to', '保存到', '保存先', '저장 위치', 'Destino'],
  keep: ['Keep current video', '沿用当前视频', '現在の動画を保持', '현재 영상 유지', 'Conservar el vídeo actual'],
  choose: ['Select an account to export a new cut for it.', '勾选需要从时间线重新导出的账号。', '書き出し先のアカウントを選択してください。', '새로 내보낼 계정을 선택하세요.', 'Selecciona una cuenta para exportar una versión nueva.'],
  export: ['Export versions', '导出版本', '書き出す', '버전 내보내기', 'Exportar versiones'],
  retry: ['Refresh', '刷新', '更新', '새로고침', 'Actualizar'],
  offline: ['Unable to read this timeline. Open the project and check the edit.', '无法读取时间线，请打开工程检查剪辑。', 'タイムラインを読めません。編集内容を確認してください。', '타임라인을 읽을 수 없습니다. 프로젝트를 확인하세요.', 'No se puede leer la línea de tiempo. Abre el proyecto y revisa la edición.'],
  codec: ['H.264 export is unavailable.', '本机暂不支持 H.264 导出。', 'H.264 で書き出せません。', 'H.264 내보내기를 사용할 수 없습니다.', 'No se puede exportar en H.264.'],
  starting: ['Preparing exports…', '正在准备导出…', '書き出しを準備中…', '내보내기 준비 중…', 'Preparando exportaciones…'],
  interrupted: ['Cannot read export status. Refresh to check the same jobs.', '暂时无法获取进度，刷新可查看本次任务，不会重新导出。', '進行状況を確認できません。更新すると同じ処理を確認できます。', '진행 상태를 가져올 수 없습니다. 새로고침하면 같은 작업을 확인합니다.', 'No se puede leer el progreso. Actualiza para consultar las mismas tareas.'],
  startError: ['Could not confirm the export. Check the project queue before trying again.', '无法确认导出任务，请先核对工程的导出队列再重试。', '書き出しを確認できません。再試行前にキューを確認してください。', '내보내기를 확인할 수 없습니다. 다시 시도하기 전에 대기열을 확인하세요.', 'No se pudo confirmar la exportación. Comprueba la cola antes de volver a intentarlo.'],
  waiting: ['Queued', '排队中', '待機中', '대기 중', 'En cola'],
  done: ['Exported', '已导出', '完了', '완료', 'Exportado'],
  failed: ['Export failed', '导出失败', '失敗', '실패', 'Error al exportar'],
  cancelled: ['Cancelled', '已取消', 'キャンセル済み', '취소됨', 'Cancelado'],
  back: ['Back to settings', '返回设置', '設定に戻る', '설정으로 돌아가기', 'Volver a los ajustes'],
  show: ['Show file', '显示文件', 'ファイルを表示', '파일 표시', 'Ver archivo'],
  verify: ['Review the exports before applying. Pay special attention to cropping and captions.', '应用前请核对成片，尤其是裁切范围和字幕。', '適用前に切り抜きと字幕を確認してください。', '적용하기 전에 잘린 화면과 자막을 확인하세요.', 'Revisa los vídeos antes de aplicarlos, en especial el recorte y los subtítulos.'],
  unchanged: ['No videos changed. Finished files stay in your export folder.', '未更改视频分配。已导出的文件会保留在导出目录。', '動画の割り当ては変わりません。書き出したファイルは保存先に残ります。', '영상 배정은 바뀌지 않았습니다. 완료된 파일은 내보내기 폴더에 남습니다.', 'La asignación no cambió. Los vídeos terminados siguen en la carpeta de destino.'],
} as const;

export function projectVersionWords(language: string) {
  const index = ['en', 'zh-CN', 'ja', 'ko', 'es'].indexOf(language);
  return (key: keyof typeof labels) => labels[key][index] ?? labels[key][0];
}
