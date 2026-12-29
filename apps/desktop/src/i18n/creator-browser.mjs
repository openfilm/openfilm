/** Local controls of the isolated creator window. */
export const CREATOR_WORDS = {
  'zh-CN': ['返回', '刷新', '返回创作者中心', '关闭', '页面加载失败，请刷新重试'],
  en: ['Back', 'Reload', 'Creator Studio', 'Close', 'Could not load the page. Try reloading.'],
  ja: ['戻る', '再読み込み', 'クリエイタースタジオ', '閉じる', 'ページを読み込めません。再読み込みしてください。'],
  ko: ['뒤로', '새로고침', '크리에이터 스튜디오', '닫기', '페이지를 불러오지 못했습니다. 새로고침해 주세요.'],
  es: ['Atrás', 'Recargar', 'Centro de creadores', 'Cerrar', 'No se pudo cargar la página. Vuelve a cargarla.'],
};

export const BILIBILI_SIGN_IN = {
  'zh-CN': ['在 B 站完成短信登录或扫码后在手机上确认。未跳转时可重新检测。', '重新检测登录', '正在检查 B 站登录状态…', '还未确认登录。请在 B 站完成验证后重试。'],
  en: ['Sign in by SMS or confirm the QR sign-in on your phone. Still here? Check again.', 'Check sign-in', 'Checking Bilibili sign-in…', 'Sign-in not confirmed. Finish verification on Bilibili and try again.'],
  ja: ['SMS でログインするか、QR コードを読み取りスマホで確認してください。画面が切り替わらない場合は再確認できます。', 'ログインを再確認', 'ログインを確認中…', 'ログインを確認できません。Bilibili で認証後、再試行してください。'],
  ko: ['문자로 로그인하거나 QR 코드를 스캔한 뒤 휴대폰에서 확인하세요. 화면이 그대로면 다시 확인하세요.', '로그인 다시 확인', 'Bilibili 로그인 확인 중…', '로그인이 확인되지 않았습니다. Bilibili에서 인증을 완료하고 다시 시도하세요.'],
  es: ['Entra por SMS o confirma el QR en el móvil. Si no avanzas, vuelve a comprobar.', 'Comprobar acceso', 'Comprobando el acceso a Bilibili…', 'Acceso sin confirmar. Completa la verificación en Bilibili y vuelve a intentarlo.'],
};

export const CHANNELS_SIGN_IN = {
  'zh-CN': ['请用微信扫码并在手机上确认，登录后会自动检测。', '请在视频号助手中选择要关联的视频号。', '未识别到视频号。请在此窗口打开视频号助手首页后重试。', '重新检测'],
  en: ['Scan with WeChat and confirm on your phone. We’ll check again after sign-in.', 'Choose a channel in WeChat Channels.', 'No channel found. Open the Channels dashboard in this window and try again.', 'Check again'],
  ja: ['WeChat で QR コードを読み取り、スマホで確認してください。ログイン後に自動検出します。', '連携するチャンネルを選択してください。', 'チャンネルを確認できません。この画面でチャンネルの管理ホームを開き、再試行してください。', '再確認'],
  ko: ['WeChat으로 QR 코드를 스캔하고 휴대폰에서 확인하세요. 로그인 후 자동으로 확인합니다.', 'WeChat 채널에서 연결할 채널을 선택하세요.', '채널을 찾지 못했습니다. 이 창에서 채널 관리 홈을 열고 다시 시도하세요.', '다시 확인'],
  es: ['Escanea el QR con WeChat y confirma en el móvil. Se comprobará al iniciar sesión.', 'Elige el canal que quieres vincular en WeChat Channels.', 'No se detectó el canal. Abre el panel de Channels en esta ventana e inténtalo de nuevo.', 'Volver a comprobar'],
};

export const LEAVE_UPLOAD = {
  'zh-CN': ['要离开投稿页吗？', '离开可能中断上传，未保存的内容也可能丢失。已经上传的文件不会被撤回。', '继续留在此页', '离开'],
  en: ['Leave the upload page?', 'Leaving may interrupt the upload or lose unsaved changes. Files already sent cannot be recalled here.', 'Stay', 'Leave'],
  ja: ['投稿画面を離れますか？', 'アップロードが中断し、未保存の内容が失われる場合があります。送信済みのファイルは取り消せません。', 'このまま続ける', '離れる'],
  ko: ['게시 화면을 나가시겠어요?', '업로드가 중단되거나 저장하지 않은 내용이 사라질 수 있습니다. 이미 전송된 파일은 취소되지 않습니다.', '이 화면에 머물기', '나가기'],
  es: ['¿Salir de la página de envío?', 'Puedes interrumpir la subida o perder cambios sin guardar. Los archivos enviados no se retirarán.', 'Quedarme', 'Salir'],
};

// The optional selection is a local display hint, never a verified platform identity.
export const ADD_ACCOUNT = {
  'zh-CN': ['登录后核对发布账号。可选用自己的头像和昵称，仅保存在本机。', '完成添加', '选用头像和昵称',
    '请点击页面上自己的头像或昵称。', '取消选取', '未找到可用资料。可以重试或直接完成添加。', '清除选择', '已选用头像', '请先在平台登录并核对账号。'],
  en: ['Sign in and check the posting account. A photo and name are optional and stay on this device.', 'Finish adding', 'Pick photo and name',
    'Click your photo or name on the page.', 'Cancel selection', 'No profile found. Try again or finish without it.', 'Clear selection', 'Photo selected', 'Sign in and check your account on the site first.'],
  ja: ['投稿アカウントを確認してください。画像と名前は選択した場合のみこの端末に保存されます。', '追加を完了', '画像と名前を選択',
    'ページで自分の画像または名前をクリックしてください。', '選択を中止', '取得できませんでした。再試行するか、このまま追加できます。', '選択を解除', '画像を選択済み', '先にサイトでログインしてアカウントを確認してください。'],
  ko: ['로그인 후 게시 계정을 확인하세요. 선택한 사진과 이름은 기기에만 저장됩니다.', '추가 완료', '사진과 이름 선택',
    '페이지에서 내 사진이나 이름을 클릭하세요.', '선택 취소', '프로필을 찾지 못했습니다. 다시 시도하거나 그대로 완료하세요.', '선택 지우기', '사진 선택됨', '먼저 사이트에서 로그인 후 계정을 확인하세요.'],
  es: ['Inicia sesión y revisa la cuenta. La foto y el nombre son opcionales y se guardan en este dispositivo.', 'Finalizar', 'Elegir foto y nombre',
    'Haz clic en tu foto o nombre en la página.', 'Cancelar selección', 'No se encontró el perfil. Puedes reintentar o terminar sin él.', 'Borrar selección', 'Foto seleccionada', 'Inicia sesión y comprueba tu cuenta en la plataforma.'],
};

export const UPDATE_ACCOUNT = {
  'zh-CN': ['核对发布账号后，选用自己的头像或昵称。资料仅保存在本机。', '保存资料', '未找到可用资料。请重新选取自己的头像或昵称。'],
  en: ['Check the posting account and pick your photo or name. They stay on this device.', 'Save profile', 'No profile found. Pick your photo or name again.'],
  ja: ['投稿アカウントを確認して、画像または名前を選択してください。この端末にのみ保存されます。', 'プロフィールを保存', '取得できませんでした。自分の画像または名前を再度選択してください。'],
  ko: ['게시 계정을 확인하고 내 사진이나 이름을 선택하세요. 이 기기에만 저장됩니다.', '프로필 저장', '프로필을 찾지 못했습니다. 내 사진이나 이름을 다시 선택하세요.'],
  es: ['Comprueba la cuenta y elige tu foto o nombre. Solo se guardan en este dispositivo.', 'Guardar perfil', 'No se encontró el perfil. Vuelve a elegir tu foto o nombre.'],
};

export const ACCOUNT_PREVIEW = {
  'zh-CN': ['登录后会自动识别头像和昵称，确认后仅保存在本机。', '正在识别当前账号的头像和昵称…', '正在打开你的 B 站空间，识别头像和昵称…', '未能识别账号资料。可手动选取，也可直接添加。', '未能识别账号资料。请手动选取自己的头像或昵称。', '手动选取'],
  en: ['After sign-in, check your photo and name. They are saved locally only after confirmation.', 'Looking for your photo and name…', 'Opening your Bilibili space to find your photo and name…', 'Profile not found. Pick it manually or finish without it.', 'Profile not found. Pick your photo or name.', 'Pick manually'],
  ja: ['ログイン後、画像と名前を自動で読み取ります。確認後、この端末にのみ保存します。', '画像と名前を確認中…', '自分の Bilibili スペースで画像と名前を確認中…', '取得できませんでした。手動で選ぶか、そのまま追加できます。', '取得できませんでした。自分の画像または名前を選んでください。', '手動で選択'],
  ko: ['로그인 후 사진과 닉네임을 자동으로 찾습니다. 확인한 후에만 이 기기에 저장됩니다.', '사진과 닉네임을 찾는 중…', '내 Bilibili 공간에서 사진과 닉네임을 찾는 중…', '프로필을 찾지 못했습니다. 직접 선택하거나 그대로 추가하세요.', '프로필을 찾지 못했습니다. 내 사진이나 닉네임을 선택하세요.', '직접 선택'],
  es: ['Tras iniciar sesión, revisa tu foto y tu nombre. Solo se guardarán en este dispositivo al confirmar.', 'Buscando tu foto y nombre…', 'Abriendo tu espacio de Bilibili para buscar tu foto y nombre…', 'No se encontró el perfil. Elígelo manualmente o continúa sin él.', 'No se encontró el perfil. Elige tu foto o nombre.', 'Elegir manualmente'],
};
