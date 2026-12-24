const languages = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const words = {
  title: ['Review drafts', '确认本次备稿', '下書きの確認', '초안 확인', 'Revisar borradores'],
  uploads: ['Uploads', '上传填稿', 'アップロード', '업로드', 'Subidas'],
  handoffs: ['Local only', '仅备好素材', '端末で準備', '로컬 준비', 'Solo preparación local'],
  account: [
    'Uploads use the account signed in on each site. Local labels do not verify identity. Cancel if you are unsure which account is active.',
    '上传使用各站当前登录的账号。备注不能验证账号身份，如不确定，请取消后先核对。',
    '各サイトでログイン中のアカウントに送信します。メモでは本人確認はできません。不明な場合はキャンセルして確認してください。',
    '각 사이트에 로그인된 계정으로 업로드합니다. 메모는 계정 확인을 대신할 수 없습니다. 확실하지 않으면 취소하고 확인하세요.',
    'Se usará la sesión activa de cada sitio. Las etiquetas locales no verifican la identidad. Si tienes dudas, cancela y comprueba las cuentas.',
  ],
  sends: [
    'Files and text go to the sites, which may keep drafts. Only you can publish or schedule.',
    '文件和文案会发送到原站，平台可能保留草稿。发布和定时由你亲自操作。',
    'ファイルと本文は各サイトに送られ、下書きが残る場合があります。公開や予約はご自身で行います。',
    '파일과 문구가 전송되며 사이트에 초안이 남을 수 있습니다. 게시와 예약은 직접 진행하세요.',
    'Se enviarán archivos y textos. Los sitios pueden guardar borradores. Solo tú publicas o programas.',
  ],
  youtube: [
    'YouTube materials stay local. Upload and publish in Studio using the system browser.',
    'YouTube 仅在本机备好素材，请在系统浏览器的 Studio 中自行上传和发布。',
    'YouTube は端末での準備のみです。標準ブラウザの Studio からご自身でアップロードして公開してください。',
    'YouTube 자료는 기기에만 준비됩니다. 기본 브라우저의 Studio에서 직접 업로드하고 게시하세요.',
    'El material de YouTube se prepara en este equipo. Súbelo y publícalo en Studio desde el navegador del sistema.',
  ],
  local: ['Upload manually', '手动上传', '手動アップロード', '직접 업로드', 'Subida manual'],
  auto: ['Prepare on site', '原站填稿', 'サイトで入力', '사이트에 입력', 'Preparar en el sitio'],
  default: ['Default session', '默认会话', '既定のセッション', '기본 세션', 'Sesión predeterminada'],
  caption: ['Review text', '查看文案', '本文を確認', '문구 확인', 'Ver texto'],
  heading: ['Title', '标题', 'タイトル', '제목', 'Título'],
  body: ['Description', '正文', '本文', '본문', 'Descripción'],
  tags: ['Topics', '话题', 'タグ', '주제', 'Temas'],
  time: ['Planned time only', '计划时间，仅供参考', '予定時刻（参考）', '예정 시간 참고용', 'Hora prevista, solo de referencia'],
  cover: ['Cover selected', '已选封面', 'カバーあり', '표지 선택됨', 'Portada elegida'],
  noCover: ['No cover selected', '未选封面', 'カバー未選択', '표지 없음', 'Sin portada'],
  cancel: ['Cancel', '取消', 'キャンセル', '취소', 'Cancelar'],
  confirm: ['Upload and prepare drafts', '确认上传并填稿', 'アップロードして下書きを作成', '업로드하고 초안 준비', 'Subir y preparar borradores'],
  prepare: ['Prepare materials', '备好素材', '素材を準備', '자료 준비', 'Preparar archivos'],
  douyin: ['Douyin', '抖音', 'Douyin', '더우인', 'Douyin'],
  xiaohongshu: ['RedNote', '小红书', 'RedNote', '샤오홍슈', 'RedNote'],
  bilibili: ['Bilibili', '哔哩哔哩', 'Bilibili', '빌리빌리', 'Bilibili'],
  kuaishou: ['Kuaishou', '快手', 'Kuaishou', '콰이쇼우', 'Kuaishou'],
  weixin: ['WeChat Channels', '视频号', 'WeChat チャンネル', '위챗 채널', 'Canales de WeChat'],
  linkedin: ['LinkedIn', '领英', 'LinkedIn', 'LinkedIn', 'LinkedIn'],
  feed: ['Instagram Feed', 'Instagram 动态', 'Instagram フィード', 'Instagram 피드', 'Feed de Instagram'],
};

export function batchWords(language) {
  const index = Math.max(0, languages.indexOf(language));
  const labels = Object.fromEntries(Object.entries(words).map(([key, values]) => [key, values[index]]));
  return { ...labels, lang: languages[index], platforms: {
    douyin: labels.douyin, xiaohongshu: labels.xiaohongshu, bilibili: labels.bilibili, weixin: labels.weixin,
    kuaishou: labels.kuaishou, linkedin: labels.linkedin, youtube: 'YouTube', instagram: 'Instagram Reels',
    tiktok: 'TikTok', facebook: 'Facebook', pinterest: 'Pinterest', x: 'X', threads: 'Threads',
  } };
}
