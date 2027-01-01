export const PAGE_FAILURE_WORDS = {
  en: ['The page could not open', 'If you still see the editor or Projects, you can select the project again.', 'Try Again', 'OK'],
  'zh-CN': ['无法打开页面', '如果编辑器或项目列表仍可用，可以重新选择项目。', '重试', '确定'],
  es: ['No se pudo abrir la página', 'Si aún ves el editor o la lista de proyectos, puedes volver a elegir el proyecto.', 'Reintentar', 'Aceptar'],
  ja: ['ページを開けませんでした', 'エディターまたはプロジェクト一覧が表示されていれば、プロジェクトを選び直せます。', '再試行', 'OK'],
  ko: ['페이지를 열 수 없습니다', '편집기나 프로젝트 목록이 보이면 프로젝트를 다시 선택할 수 있습니다.', '다시 시도', '확인'],
};

export const RECOVERY_WORDS = {
  en: {
    oom: 'This page ran out of memory', repeated: 'This page stopped unexpectedly several times',
    failedWithoutPreview: 'The project still could not open with preview off. Try again later from Projects.',
    detail: 'Automatic reloads are paused.', safe: 'Open without preview', projects: 'Back to Projects', close: 'Close window',
  },
  'zh-CN': {
    oom: '页面内存不足', repeated: '页面连续异常退出',
    failedWithoutPreview: '已跳过预览，项目仍未打开。请稍后从项目列表重试。',
    detail: '已暂停自动重载。', safe: '跳过预览打开', projects: '返回项目列表', close: '关闭窗口',
  },
  ja: {
    oom: 'ページのメモリが不足しています', repeated: 'ページが繰り返し異常終了しました',
    failedWithoutPreview: 'プレビューをスキップしてもプロジェクトを開けませんでした。しばらくしてからプロジェクト一覧で再試行してください。',
    detail: '自動再読み込みを一時停止しました。', safe: 'プレビューなしで開く', projects: 'プロジェクト一覧に戻る', close: 'ウィンドウを閉じる',
  },
  ko: {
    oom: '페이지 메모리가 부족합니다', repeated: '페이지가 여러 번 예기치 않게 종료되었습니다',
    failedWithoutPreview: '미리보기를 건너뛰어도 프로젝트를 열 수 없습니다. 잠시 후 프로젝트 목록에서 다시 시도하세요.',
    detail: '자동 새로고침을 일시 중지했습니다.', safe: '미리보기 없이 열기', projects: '프로젝트 목록으로 돌아가기', close: '창 닫기',
  },
  es: {
    oom: 'La página se quedó sin memoria', repeated: 'La página se cerró inesperadamente varias veces',
    failedWithoutPreview: 'El proyecto tampoco se pudo abrir sin vista previa. Vuelve a intentarlo más tarde desde Proyectos.',
    detail: 'Se ha pausado la recarga automática.', safe: 'Abrir sin vista previa', projects: 'Volver a Proyectos', close: 'Cerrar ventana',
  },
};
