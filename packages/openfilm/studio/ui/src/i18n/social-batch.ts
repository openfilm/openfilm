const labels = {
  prepare: ['Prepare drafts', '批量备稿', '下書きを一括作成', '초안 일괄 준비', 'Preparar borradores'],
  start: ['Review batch', '查看备稿清单', '内容を確認', '일괄 확인', 'Revisar lote'],
  consent: [
    'Confirm once to upload and fill signed-in sites. You publish on each site.',
    '确认一次，按账号上传并填稿。登录和发布由你在原站完成。',
    '一度の確認でログイン済みの投稿先にアップロードし、原稿を入力します。公開は各サイトで行ってください。',
    '한 번 확인하면 로그인한 사이트에 업로드하고 초안을 채웁니다. 게시는 각 사이트에서 직접 하세요.',
    'Confirma una vez para subir los vídeos y rellenar los campos donde hayas iniciado sesión. Tú publicas en cada sitio.',
  ],
  external: [
    'YouTube Studio opens in your browser for manual upload.',
    'YouTube 会打开系统浏览器，需手动上传。',
    'YouTube Studio はブラウザで開きます。手動でアップロードしてください。',
    'YouTube Studio는 브라우저에서 열리며 직접 업로드해야 합니다.',
    'YouTube Studio se abre en el navegador para subir el vídeo manualmente.',
  ],
  confirming: ['Review the batch in the confirmation window.', '请在确认窗口核对本批稿件。', '確認画面で内容をご確認ください。', '확인 창에서 초안을 검토하세요.', 'Revisa el lote en la ventana de confirmación.'],
  interrupted: ['Could not confirm this batch. Check the draft and try again.', '本批稿件未能确认，请核对后再试。', '確認できませんでした。内容を見直し、再度お試しください。', '확인하지 못했습니다. 초안을 확인한 후 다시 시도하세요.', 'No se pudo confirmar el lote. Revisa el borrador e inténtalo de nuevo.'],
  progress: ['Preparing', '正在备稿', '準備中', '준비 중', 'Preparando'],
  processing: [
    'If a site needs your attention, the queue continues. Stopping cannot undo uploads.',
    '遇到需要手动处理的账号，会继续准备下一站。停止不会撤回已上传内容。',
    '操作が必要な場合は次へ進みます。停止してもアップロード済みの内容は残ります。',
    '직접 처리해야 하는 계정은 건너뜁니다. 중지해도 업로드한 파일은 유지됩니다.',
    'Si un sitio requiere tu atención, la cola continúa. Detenerla no deshace las subidas.',
  ],
  opening: ['Opening Studio', '正在打开 Studio', 'Studio を開いています', 'Studio 여는 중', 'Abriendo Studio'],
  prepared: ['Form filled', '已填稿', '入力済み', '입력 완료', 'Formulario completado'],
  manual: ['Manual upload', '待手动上传', '手動アップロード', '직접 업로드', 'Subida manual'],
  needs: ['Needs attention', '需处理', '要確認', '확인 필요', 'Revisar'],
  busy: ['Existing task', '已有任务', '進行中の作業あり', '기존 작업 있음', 'Tarea en curso'],
  unverified: ['Check sign-in or verification', '检查登录或验证状态', 'ログインまたは認証を確認', '로그인 또는 인증 확인', 'Revisa el acceso o la verificación'],
  unavailable: ['Check the file or editor', '检查文件或原站编辑页', 'ファイルまたは投稿画面を確認', '파일 또는 편집 화면 확인', 'Revisa el archivo o editor'],
  partial: ['Check upload and fields', '核对上传和填写结果', 'アップロードと入力内容を確認', '업로드 및 입력 내용 확인', 'Comprueba la subida y los campos'],
  changed: ['Draft changed', '稿件有变化', '原稿に変更あり', '초안 변경됨', 'Borrador modificado'],
  siteCheck: ['Site checks pending', '原站检测未完成', '投稿先でのチェック待ち', '사이트 검사 대기 중', 'Comprobación pendiente'],
  finish: ['Check upload progress and publish on each site. No posts were submitted by OpenFilm.', '请在各站核对上传进度并亲自发布。OpenFilm 没有代你提交。', 'アップロード状況を確認し、各サイトで公開してください。自動投稿は行っていません。', '각 사이트에서 업로드를 확인하고 직접 게시하세요. 자동으로 게시되지 않습니다.', 'Revisa las subidas y publica en cada sitio. OpenFilm no ha enviado ninguna publicación.'],
  review: ['Open editor', '打开投稿页', '投稿画面へ', '편집기 열기', 'Abrir editor'],
  details: ['Details', '查看明细', '詳細', '상세', 'Detalles'],
  materials: ['View materials', '查看素材', 'アップロード素材', '업로드할 자료', 'Material para subir'],
  studio: ['Open YouTube Studio', '打开 YouTube Studio', 'YouTube Studio を開く', 'YouTube Studio 열기', 'Abrir YouTube Studio'],
  handoff: [
    'Check the channel in your browser, then drag in the video, copy the text and choose a thumbnail if available. Record the result here after publishing.',
    '在 Studio 核对频道，拖入视频并复制文案。若频道支持自定义缩略图，可选用下方封面。发布后回来点「我已提交」。',
    'ブラウザでチャンネルを確認し、動画とサムネイルをドラッグして原稿をコピーします。公開後、ここで提出を記録してください。',
    '브라우저에서 채널을 확인하고 동영상과 표지를 끌어 놓은 뒤 문구를 복사하세요. 게시 후 여기서 제출을 기록하세요.',
    'Verifica el canal en el navegador, arrastra el vídeo y la miniatura y copia los textos. Vuelve aquí para registrar el envío después de publicar.',
  ],
  tooLong: ['Over the Studio limit. Shorten before publishing.', '超过 Studio 字数限制，请在发布前精简。', '文字数の上限を超えています。公開前に短くしてください。', '글자 수 제한을 초과했습니다. 게시 전에 줄여 주세요.', 'Supera el límite de Studio. Acorta el texto antes de publicar.'],
} as const;

export function batchWords(language: string) {
  const index = ['en', 'zh-CN', 'ja', 'ko', 'es'].indexOf(language);
  return (key: keyof typeof labels) => labels[key][index] ?? labels[key][0];
}
