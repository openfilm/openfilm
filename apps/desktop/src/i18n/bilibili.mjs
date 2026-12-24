const messages = {
  verify: ['Check submissions and drafts before retrying. No file has been re-sent.', '请核对已投稿件和草稿箱。没有重新发送文件。', '投稿と下書きを確認してください。ファイルは再送していません。', '게시물과 초안을 확인하세요. 파일은 다시 보내지 않았습니다.', 'Revisa envíos y borradores. No se ha reenviado el archivo.'],
  verifyFirst: ['Complete verification on Bilibili before uploading.', '请先在 B 站完成验证，再上传。', 'Bilibili で認証を済ませてからアップロードしてください。', '빌리빌리에서 인증한 다음 업로드하세요.', 'Completa la verificación en Bilibili antes de subir el vídeo.'],
  verifyAccount: ['Complete verification on Bilibili, then continue without sending the video again.', '已暂停填稿。请在 B 站完成验证后继续，不会重新发送视频。', '入力を一時停止。Bilibili で認証後に再開してください。動画は再送しません。', '입력을 멈췄습니다. 빌리빌리에서 인증 후 계속하세요. 파일은 다시 보내지 않습니다.', 'Completa la verificación en Bilibili y continúa sin reenviar el vídeo.'],
  resume: ['Continue filling', '继续填稿', '入力を再開', '계속 입력', 'Continuar'],
  signIn: ['Sign in on Bilibili to continue. No file will be sent during login.', '请在 B 站完成登录。登录期间不会发送文件。','Bilibili にログインしてください。ログイン中にファイルは送信されません。','빌리빌리에 로그인하세요. 로그인 중에는 파일을 보내지 않습니다.','Inicia sesión en Bilibili. No se enviarán archivos al iniciar sesión.'],
  wrongPage: ['Return to the requested page, then confirm the action separately.', '请先返回目标页面，再单独确认操作。','目的のページに戻ってから操作を確認してください。','해당 페이지로 돌아가 작업을 확인하세요.','Vuelve a la página indicada y confirma la acción por separado.'],
  goUpload: ['Go to video upload', '进入视频投稿', '動画投稿に移動', '동영상 업로드로 이동', 'Ir a subir vídeo'],
  goReport: ['Go to submissions', '进入稿件管理', '投稿管理に移動', '게시물 관리로 이동', 'Ir a envíos'],
  loading: ['Opening Creator Center…','正在打开创作中心…','クリエイターセンターを開いています…','크리에이터 센터 여는 중…','Abriendo el centro de creación…'],
  prepare: ['Check the account. This sends files to Bilibili. You publish manually.','请核对账号。点击后会上传文件到 B 站，最后由你投稿。','アカウントを確認。ファイルを送信後、投稿はご自身で行います。','계정을 확인하세요. 파일 전송 후 직접 게시하세요.','Verifica la cuenta. Se enviarán los archivos. Tú publicas.'],
  upload: ['Upload & fill','上传并填稿','アップロードして入力','업로드 및 입력','Subir y rellenar'],
  checking: ['Checking the page…','正在核对页面…','ページを確認中…','페이지 확인 중…','Comprobando la página…'],
  filling: ['Video selected. Filling in the post…','已选择视频，正在填写文案…','動画を選択。原稿を入力中…','동영상 선택 완료. 내용 입력 중…','Vídeo seleccionado. Rellenando el envío…'],
  cover: ['Setting the cover…','正在设置封面…','カバーを設定中…','표지 설정 중…','Aplicando portada…'],
  prepared: ['Review the upload, covers, category and rights. Only you can submit.','已填稿。核对上传进度、双封面、分区与声明后，请亲自投稿。','アップロード、カバー、カテゴリと権利を確認し、ご自身で投稿してください。','업로드, 표지, 분류와 권리를 확인하고 직접 게시하세요.','Verifica la subida, portadas, categoría y derechos. Publica tú.'],
  partial: ['Check the upload and finish any missing fields by hand. Nothing submitted.','请核对视频是否上传，手动补全缺项。尚未投稿。','アップロードを確認し、不足分を入力してください。未投稿です。','업로드를 확인하고 빈칸을 채우세요. 아직 게시되지 않았습니다.','Comprueba la subida y completa los campos pendientes. Sin publicar.'],
  occupied: ['Open a blank video form. Your existing work is unchanged.','检测到已有内容，请先打开空白视频投稿页。','空の動画投稿画面を開いてください。原稿は変更していません。','빈 동영상 게시 화면을 여세요. 기존 내용은 유지됩니다.','Abre un formulario de vídeo vacío. Se conserva tu trabajo.'],
  unavailable: ['Sign in and open a blank video upload page, then try again.','请登录并打开空白视频投稿页，再试一次。','ログインして空の動画投稿画面で再試行してください。','로그인하고 빈 업로드 페이지에서 다시 시도하세요.','Inicia sesión y abre un formulario de vídeo vacío para reintentar.'],
  changed: ['The file or draft changed. Return to Studio.','文件或备稿已变更，请返回创作者中心查看。','ファイルまたは原稿が変更されました。スタジオに戻ってください。','파일 또는 초안이 변경되었습니다. 스튜디오로 돌아가세요.','Cambió el archivo o el borrador. Vuelve al estudio.'],
  report: ['Find this video in your submissions. Read only the counts shown for this BV.','请找到这条投稿，仅读取该 BV 的可见数据。','この動画を表示してください。この BV の表示中の数値だけを読みます。','이 게시물을 찾으세요. 해당 BV에 표시된 수치만 읽습니다.','Busca este vídeo. Solo se leen los recuentos visibles de este BV.'],
  reportUnavailable: ['Could not read submissions. Return to Studio and try again.', '无法读取稿件，请回创作者中心重试。', '投稿を読み取れません。スタジオに戻って再度お試しください。', '게시물을 읽지 못했습니다. 스튜디오에서 다시 시도하세요.', 'No se pudieron leer los envíos. Vuelve al estudio e inténtalo de nuevo.'],
  list: ['Check the account. Read only the titles and BV IDs on this page.', '请核对账号。仅读取当前页的作品标题和 BV 号。', 'アカウントを確認してください。このページのタイトルと BV 番号のみを読み取ります。', '계정을 확인하세요. 현재 페이지의 제목과 BV 번호만 읽습니다.', 'Verifica la cuenta. Solo se leen los títulos e identificadores BV de esta página.'],
  listAction: ['Read video list', '读取作品列表', '動画一覧を読み取る', '동영상 목록 읽기', 'Leer lista de vídeos'],
  noPosts: ['No videos identified. Scroll or switch pages and try again.', '未识别到作品，请滚动或翻页后重试。', '動画を確認できません。スクロールするかページを切り替えて再度お試しください。', '동영상을 찾을 수 없습니다. 스크롤하거나 페이지를 바꾼 후 다시 시도하세요.', 'No se encontraron vídeos. Desplázate o cambia de página e inténtalo de nuevo.'],
  choosePost: ['Choose a video in Studio to read its metrics.', '请回创作者中心选择一条作品，再读取数据。', 'スタジオに戻り、数値を読み取る動画を選んでください。', '스튜디오로 돌아가 지표를 읽을 동영상을 선택하세요.', 'Vuelve al estudio y elige un vídeo para leer sus métricas.'],
  read: ['Read metrics','读取当前作品','数値を読む','지표 읽기','Leer métricas'],
  noMatch: ['No verified data. Bring the matching video and its counts into view.','未能核对，请将对应作品和数据滚动到可见区域再试。','確認できません。該当する動画と数値を表示してください。','확인하지 못했습니다. 해당 동영상과 수치를 화면에 표시하세요.','Sin datos verificados. Muestra el vídeo y sus recuentos.'],
  preview: ['Review metrics in Studio before saving.','请回创作者中心核对并保存数据。','スタジオで数値を確認し保存してください。','스튜디오에서 지표를 확인하고 저장하세요.','Revisa y guarda las métricas en el estudio.'],
};
export function wordsFor(language) {
  const index = ['en', 'zh-CN', 'ja', 'ko', 'es'].indexOf(language);
  return Object.fromEntries(Object.entries(messages).map(([key, values]) => [key, values[index] ?? values[0]]));
}
