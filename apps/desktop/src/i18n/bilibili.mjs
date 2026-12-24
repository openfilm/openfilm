import { networks } from '../social-sites.mjs';

const messages = {
  siteCheck: ['Form filled. The site’s video check is incomplete. Review it before publishing.', '已填稿。平台未完成作品检测，请在原站核对后再决定是否发布。', '入力済みです。作品チェックは未完了です。公開前にサイトで再確認してください。', '입력이 완료됐지만 작품 검사가 끝나지 않았습니다. 게시 전에 사이트에서 다시 확인하세요.', 'Formulario rellenado. La revisión del vídeo no ha finalizado. Compruébala antes de publicar.'],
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
  emptyList: ['The current list has no videos.', '当前列表暂无作品。', '現在の一覧には動画がありません。', '현재 목록에 동영상이 없습니다.', 'La lista actual no contiene vídeos.'],
  pendingList: ['These videos are under review. Refresh the list once review is complete.', '这些作品正在审核，请在审核完成后刷新列表。', 'これらの動画は審査中です。審査後に一覧を更新してください。', '이 영상들은 검토 중입니다. 검토가 끝나면 목록을 새로 고치세요.', 'Estos vídeos están en revisión. Actualiza la lista cuando termine la revisión.'],
  refreshList: ['The list changed. Refresh it in Studio and select your video again.', '列表已变更，请回创作者中心刷新列表并重新选择作品。', '一覧が変わりました。スタジオで一覧を更新して動画を選び直してください。', '목록이 변경되었습니다. 스튜디오에서 목록을 새로 고친 후 영상을 다시 선택하세요.', 'La lista ha cambiado. Actualízala en el estudio y vuelve a elegir el vídeo.'],
  noPosts: ['No videos identified. Scroll or switch pages and try again.', '未识别到作品，请滚动或翻页后重试。', '動画を確認できません。スクロールするかページを切り替えて再度お試しください。', '동영상을 찾을 수 없습니다. 스크롤하거나 페이지를 바꾼 후 다시 시도하세요.', 'No se encontraron vídeos. Desplázate o cambia de página e inténtalo de nuevo.'],
  choosePost: ['Choose a video in Studio to read its metrics.', '请回创作者中心选择一条作品，再读取数据。', 'スタジオに戻り、数値を読み取る動画を選んでください。', '스튜디오로 돌아가 지표를 읽을 동영상을 선택하세요.', 'Vuelve al estudio y elige un vídeo para leer sus métricas.'],
  read: ['Read metrics','读取当前作品','数値を読む','지표 읽기','Leer métricas'],
  noMatch: ['No verified data. Bring the matching video and its counts into view.','未能核对，请将对应作品和数据滚动到可见区域再试。','確認できません。該当する動画と数値を表示してください。','확인하지 못했습니다. 해당 동영상과 수치를 화면에 표시하세요.','Sin datos verificados. Muestra el vídeo y sus recuentos.'],
  preview: ['Review metrics in Studio before saving.','请回创作者中心核对并保存数据。','スタジオで数値を確認し保存してください。','스튜디오에서 지표를 확인하고 저장하세요.','Revisa y guarda las métricas en el estudio.'],
};
const video = {
  goUpload: ['Go to video upload', '进入视频上传页', '動画のアップロードへ', '동영상 업로드로 이동', 'Ir a subir vídeo'],
  partial: ['Check the upload and complete any missing fields. Nothing was published.', '请核对视频上传进度并手动补全缺项。尚未发布。', 'アップロードを確認し、不足分を入力してください。未公開です。', '업로드를 확인하고 빈칸을 채우세요. 아직 게시되지 않았습니다.', 'Comprueba la subida y completa los campos pendientes. No se ha publicado nada.'],
  occupied: ['Open a blank upload form. Your existing work is unchanged.', '检测到已有内容，请先打开空白视频上传页。', '空の動画アップロード画面を開いてください。既存の作品は変更していません。', '빈 동영상 업로드 화면을 여세요. 기존 내용은 유지됩니다.', 'Abre un formulario de subida vacío. Tu trabajo no se ha modificado.'],
};
const douyin = {
  verify: ['Check your works and drafts before retrying. No file was re-sent.', '请先检查抖音作品管理和草稿箱，未重复发送文件。', '再試行前に作品と下書きをご確認ください。ファイルの再送はしていません。', '다시 시도하기 전에 게시물과 초안을 확인하세요. 파일을 다시 보내지 않았습니다.', 'Comprueba tus publicaciones y borradores antes de reintentar. El archivo no se ha reenviado.'],
  verifyFirst: ['Complete verification on Douyin before uploading.', '请先在抖音完成验证，再上传。', 'Douyin で認証を済ませてからアップロードしてください。', '더우인에서 인증한 후 업로드하세요.', 'Completa la verificación en Douyin antes de subir el vídeo.'],
  verifyAccount: ['Complete verification on Douyin, then continue without resending the video.', '已暂停填稿。请在抖音完成验证后继续，不会重新发送视频。', '入力を一時停止しました。Douyin で認証後に再開してください。動画は再送しません。', '입력을 멈췄습니다. 더우인에서 인증 후 계속하세요. 영상을 다시 보내지 않습니다.', 'Completa la verificación en Douyin y continúa sin reenviar el vídeo.'],
  signIn: ['Sign in to Douyin to continue. No files will be sent during sign-in.', '请先登录抖音。登录期间不会发送文件。', 'Douyin にログインしてください。ログイン中はファイルを送信しません。', '더우인에 로그인하세요. 로그인 중에는 파일을 보내지 않습니다.', 'Inicia sesión en Douyin. No se enviarán archivos durante el inicio de sesión.'],
  goReport: ['Go to your videos', '进入作品管理', '作品管理へ', '게시물 관리로 이동', 'Ir a tus vídeos'],
  prepare: ['Check the account. This sends files to Douyin. Only you can publish.', '请核对账号。点击后会上传文件到抖音，最后由你发布。', 'アカウントをご確認ください。Douyin にファイルを送信し、公開はご自身で行います。', '계정을 확인하세요. 파일을 더우인에 전송한 후 직접 게시하세요.', 'Verifica la cuenta. Los archivos se enviarán a Douyin. Solo tú puedes publicar.'],
  prepared: ['Check the upload, caption, cover and visibility. Publish manually on Douyin.', '已填稿。请核对上传进度、文案、封面和可见范围，最后在抖音亲自发布。', '入力済みです。アップロード、説明文、カバー、公開範囲を確認し、Douyin でご自身で公開してください。', '업로드 상태, 설명, 표지와 공개 범위를 확인하고 더우인에서 직접 게시하세요.', 'Revisa la subida, la descripción, la portada y la visibilidad. Publica tú en Douyin.'],
  unavailable: ['Sign in and open a blank upload page before trying again.', '请登录抖音并打开空白视频上传页，再试一次。', 'Douyin にログインし、空のアップロード画面を開いて再試行してください。', '더우인에 로그인하고 빈 동영상 업로드 화면에서 다시 시도하세요.', 'Inicia sesión en Douyin y abre una página de subida vacía antes de reintentar.'],
  report: ['Find this video in your posts. Only its visible counts will be read.', '请在作品管理中找到该作品，仅读取对应作品的可见数据。', '作品管理でこの動画を表示してください。この作品に表示中の数値だけを読み取ります。', '게시물 관리에서 이 영상을 찾으세요. 해당 영상에 표시된 수치만 읽습니다.', 'Busca este vídeo entre tus publicaciones. Solo se leerán sus cifras visibles.'],
  reportUnavailable: ['Could not read your videos. Return to Studio and try again.', '无法读取作品，请回创作者中心重试。', '作品を読み取れません。スタジオに戻って再度お試しください。', '게시물을 읽지 못했습니다. 스튜디오에서 다시 시도하세요.', 'No se pudieron leer los vídeos. Vuelve al estudio e inténtalo de nuevo.'],
  list: ['Check the account. Read visible video titles, publication times, review status and available IDs.', '请核对账号。仅读取当前页可见的标题、发布时间、审核状态和作品 ID。', 'アカウントを確認してください。このページに表示されたタイトル、公開日時、審査状況、作品 ID のみを読み取ります。', '계정을 확인하세요. 현재 페이지에 표시된 제목, 게시 시각, 검토 상태 및 영상 ID만 읽습니다.', 'Verifica la cuenta. Solo se leerán los títulos, fechas de publicación, estados de revisión e identificadores visibles.'],
  noMatch: ['Search by title to show only this video. Check that the counts are visible and try again.', '请搜索标题，只保留目标作品，确认数据可见后重试。', 'タイトルで検索し、対象の動画だけを表示してください。数値が見える状態で再試行してください。', '제목으로 검색하여 이 영상만 남기세요. 수치가 보이면 다시 시도하세요.', 'Busca por título para mostrar solo este vídeo. Comprueba que las cifras sean visibles y vuelve a intentarlo.'],
};

const xiaohongshu = {
  verify: ['Check your RedNote notes and drafts before retrying. No file has been re-sent.', '请先检查小红书笔记管理和草稿箱，未重复发送文件。', '再試行前に RedNote のノートと下書きをご確認ください。ファイルは再送していません。', '다시 시도하기 전에 샤오홍슈의 노트와 초안을 확인하세요. 파일을 다시 보내지 않았습니다.', 'Comprueba tus notas y borradores en RedNote antes de reintentar. El archivo no se ha reenviado.'],
  verifyFirst: ['Complete verification on RedNote before uploading.', '请先在小红书完成验证，再上传。', 'RedNote で認証を済ませてからアップロードしてください。', '샤오홍슈에서 인증한 후 업로드하세요.', 'Completa la verificación en RedNote antes de subir el vídeo.'],
  verifyAccount: ['Complete verification on RedNote, then continue without resending the video.', '已暂停填稿。请在小红书完成验证后继续，不会重新发送视频。', '入力を一時停止しました。 RedNote で認証後に再開してください。動画は再送しません。', '입력을 멈췄습니다. 샤오홍슈에서 인증 후 계속하세요. 영상을 다시 보내지 않습니다.', 'Completa la verificación en RedNote y continúa sin reenviar el vídeo.'],
  signIn: ['Sign in to RedNote to continue. No files will be sent during sign-in.', '请先登录小红书。登录期间不会发送文件。', 'RedNote にログインしてください。ログイン中はファイルを送信しません。', '샤오홍슈에 로그인하세요. 로그인 중에는 파일을 보내지 않습니다.', 'Inicia sesión en RedNote. No se enviarán archivos durante el inicio de sesión.'],
  goReport: ['Go to your notes', '进入笔记管理', 'ノート管理へ', '노트 관리로 이동', 'Ir a tus notas'],
  prepare: ['Check the account. This sends files to RedNote. Only you can publish.', '请核对账号。点击后会上传文件到小红书，最后由你发布。', 'アカウントをご確認ください。 RedNote にファイルを送信し、公開はご自身で行います。', '계정을 확인하세요. 파일을 샤오홍슈에 전송한 후 직접 게시하세요.', 'Verifica la cuenta. Los archivos se enviarán a RedNote. Solo tú puedes publicar.'],
  prepared: ['Check the upload, caption, cover and visibility. Publish manually on RedNote.', '已填稿。请核对上传进度、文案、封面和可见范围，最后在小红书亲自发布。', '入力済みです。アップロード、説明文、カバー、公開範囲を確認し、 RedNote でご自身で公開してください。', '업로드 상태, 설명, 표지와 공개 범위를 확인하고 샤오홍슈에서 직접 게시하세요.', 'Revisa la subida, la descripción, la portada y la visibilidad. Publica tú en RedNote.'],
  unavailable: ['Sign in to RedNote and open a blank video upload page before trying again.', '请登录小红书并打开空白视频上传页，再试一次。', 'RedNote にログインし、空の動画アップロード画面を開いて再試行してください。', '샤오홍슈에 로그인하고 빈 동영상 업로드 화면에서 다시 시도하세요.', 'Inicia sesión en RedNote y abre una página de subida de vídeo vacía antes de reintentar.'],
  report: ['Find this note. Only its visible counts will be read.', '请在笔记管理中找到该笔记，仅读取这篇笔记的可见数据。', 'ノート管理で対象のノートを表示してください。このノートに表示中の数値だけを読み取ります。', '노트 관리에서 이 노트를 찾으세요. 해당 노트에 표시된 수치만 읽습니다.', 'Busca esta nota. Solo se leerán sus cifras visibles.'],
  reportUnavailable: ['Could not read your notes. Return to Studio and try again.', '无法读取笔记，请回创作者中心重试。', 'ノートを読み取れません。スタジオに戻って再度お試しください。', '노트를 읽지 못했습니다. 스튜디오에서 다시 시도하세요.', 'No se pudieron leer las notas. Vuelve al estudio e inténtalo de nuevo.'],
  list: ['Check the account. Read only visible note titles, publication times, review status and available IDs.', '请核对账号。仅读取当前页可见的笔记标题、发布时间、审核状态和笔记 ID。', 'アカウントを確認してください。このページに表示されたノートのタイトル、公開日時、審査状況、ID のみを読み取ります。', '계정을 확인하세요. 현재 페이지에 표시된 노트 제목, 게시 시각, 검토 상태 및 ID만 읽습니다.', 'Verifica la cuenta. Solo se leerán los títulos, fechas de publicación, estados de revisión e identificadores visibles de las notas.'],
  listAction: ['Read note list', '读取笔记列表', 'ノート一覧を読み取る', '노트 목록 읽기', 'Leer lista de notas'],
  emptyList: ['The current list has no notes.', '当前列表暂无笔记。', '現在の一覧にはノートがありません。', '현재 목록에 노트가 없습니다.', 'La lista actual no contiene notas.'],
  pendingList: ['Review in progress. No counts saved. Refresh the page after review and try again.', '笔记审核中，未记录数据。审核通过后请刷新页面再读取。', 'ノートの審査中です。数値は保存していません。審査後にページを更新して再度読み込んでください。', '노트가 검토 중이라 수치를 저장하지 않았습니다. 검토 후 페이지를 새로 고치고 다시 읽어 주세요.', 'Revisión en curso. No se han guardado cifras. Actualiza la página cuando termine la revisión e inténtalo de nuevo.'],
  refreshList: ['The list changed. Refresh it in Studio and select your note again.', '列表已变更，请回创作者中心刷新列表并重新选择笔记。', '一覧が変わりました。スタジオで一覧を更新してノートを選び直してください。', '목록이 변경되었습니다. 스튜디오에서 목록을 새로 고친 후 노트를 다시 선택하세요.', 'La lista ha cambiado. Actualízala en el estudio y vuelve a elegir la nota.'],
  noPosts: ['No notes identified. Scroll or switch pages and try again.', '未识别到笔记，请滚动或翻页后重试。', 'ノートを確認できません。スクロールするかページを切り替えて再度お試しください。', '노트를 찾을 수 없습니다. 스크롤하거나 페이지를 바꾼 후 다시 시도하세요.', 'No se encontraron notas. Desplázate o cambia de página e inténtalo de nuevo.'],
  choosePost: ['Choose a note in Studio to read its metrics.', '请回创作者中心选择一篇笔记，再读取数据。', 'スタジオに戻り、数値を読み取るノートを選んでください。', '스튜디오로 돌아가 지표를 읽을 노트를 선택하세요.', 'Vuelve al estudio y elige una nota para leer sus métricas.'],
  read: ['Read metrics', '读取当前笔记', '数値を読む', '지표 읽기', 'Leer métricas'],
  noMatch: ['No verified data. Bring the matching note and its counts into view.', '未能核对，请将对应笔记和数据滚动到可见区域再试。', '確認できません。該当するノートと数値を表示してください。', '확인하지 못했습니다. 해당 노트와 수치를 화면에 표시하세요.', 'Sin datos verificados. Muestra la nota y sus recuentos.'],
};

// Some sites need a person to open a composer or advance a crop step.
const assisted = {
  ...messages, ...video,
  verifyFirst: ['Complete verification on the site before uploading.', '请先在原站完成验证，再上传。', 'サイトで認証を済ませてからアップロードしてください。', '사이트에서 인증한 다음 업로드하세요.', 'Completa la verificación en el sitio antes de subir el vídeo.'],
  verifyAccount: ['Verify your account on the site, then continue without resending the video.', '请在原站完成验证后继续，不会重新上传视频。', 'サイトで認証後に再開してください。動画は再送しません。', '사이트에서 인증 후 계속하세요. 영상을 다시 보내지 않습니다.', 'Verifica la cuenta en el sitio y continúa sin reenviar el vídeo.'],
  signIn: ['Sign in on the site if supported. No files will be sent during login.', '请在原站登录。若平台不支持内置登录，请使用系统浏览器。登录期间不会发送文件。', 'サイトでログインしてください。非対応の場合は外部ブラウザをご利用ください。ファイルは送信されません。', '사이트에서 로그인하세요. 지원되지 않으면 시스템 브라우저를 사용하세요. 파일은 전송되지 않습니다.', 'Inicia sesión en el sitio. Si no es posible, usa el navegador del sistema. No se enviarán archivos.'],
  goReport: douyin.goReport,
  prepare: ['Open an empty video composer and check the account. This sends your files. You publish manually.', '请先打开空白视频编辑页，核对账号。点击后会上传文件，最后由你发布。', '新規の動画投稿画面を開き、アカウントを確認してください。ファイル送信後の投稿はご自身で行います。', '빈 동영상 게시 화면에서 계정을 확인하세요. 파일 전송 후 직접 게시하세요.', 'Abre el editor de vídeo vacío y comprueba la cuenta. Se enviarán los archivos. Tú publicas.'],
  filling: ['Video sent to the form. If needed, finish cropping and continue to the caption. Do not publish yet.', '视频已交给原站。如需裁剪，请自行调整并进入文案页，暂勿发布。', '動画を選択しました。必要ならトリミングして説明文の画面に進んでください。まだ公開しないでください。', '동영상을 선택했습니다. 필요하면 자른 후 설명 화면으로 이동하세요. 아직 게시하지 마세요.', 'Vídeo seleccionado. Si hace falta, recórtalo y ve al texto. Aún no publiques.'],
  prepared: ['Check the video, text, topics, cover and visibility. Publish manually.', '已填稿。请核对视频、文案、话题、封面和可见范围，最后亲自发布。', '動画、本文、タグ、カバー、公開範囲を確認し、ご自身で公開してください。', '영상, 내용, 태그, 표지와 공개 범위를 확인하고 직접 게시하세요.', 'Revisa el vídeo, el texto, las etiquetas, la portada y la visibilidad. Publica tú.'],
  unavailable: ['Open an empty new video post. If the site does not support this step, continue manually.', '请先在原站打开空白视频发布页。若平台不支持，请手动完成。', '新しい動画投稿画面を開いてください。非対応の場合は手動で続けてください。', '새 동영상 게시 화면을 여세요. 지원되지 않으면 직접 진행하세요.', 'Abre una publicación de vídeo nueva. Si no se admite este paso, continúa a mano.'],
  report: douyin.report,
  reportUnavailable: douyin.reportUnavailable,
  list: ['Check the account. Only the visible post titles and IDs are read.', '请核对账号。仅读取当前页可见的作品标题和作品 ID。', 'アカウントをご確認ください。表示された投稿のタイトルと ID のみを読み取ります。', '계정을 확인하세요. 표시된 게시물의 제목과 ID만 읽습니다.', 'Comprueba la cuenta. Solo se leen los títulos e identificadores visibles.'],
};

const toolbars = new Map([
  ['douyin', { ...messages, ...video, ...douyin }],
  ['xiaohongshu', { ...messages, ...video, ...xiaohongshu }],
]);

export function wordsFor(language, platform = 'bilibili') {
  const index = ['en', 'zh-CN', 'ja', 'ko', 'es'].indexOf(language);
  const network = networks.get(platform);
  const labels = network ? assisted : toolbars.get(platform) ?? messages;
  const words = Object.fromEntries(Object.entries(labels).map(([key, values]) => [key, values[index] ?? values[0]]));
  if (network) {
    for (const key of ['signIn', 'prepare', 'list', 'report']) words[key] = network.name + ' · ' + words[key];
  }
  return words;
}
