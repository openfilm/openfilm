const labels = {
  home: ['Dashboard', '工作台', 'ダッシュボード', '대시보드', 'Panel'],
  publish: ['New post', '新建发布', '新規投稿', '새 게시물', 'Nueva publicación'],
  platforms: ['Publishing', '多平台发布', '複数のサービスに投稿', '여러 플랫폼에 게시', 'Publicación en redes'],
  activity: ['Community activity', '社区动态', 'コミュニティの動き', '커뮤니티 활동', 'Actividad de la comunidad'],
  start: ['Start with a video', '从一部成片开始', '動画を選んで始めましょう', '영상 하나로 시작하세요', 'Empieza con un vídeo'],
  hint: [
    'Write your draft now. Choose your accounts when you’re ready to publish.',
    '先选片、写稿。准备发布时再选择平台账号。',
    'まずは原稿を作成し、公開する準備ができたら投稿先のアカウントを選べます。',
    '먼저 초안을 작성하고 게시할 준비가 되면 계정을 선택하세요.',
    'Prepara tu borrador ahora y elige las cuentas cuando quieras publicar.',
  ],
} satisfies Record<string, [string, string, string, string, string]>;

export function studioHomeWords(language: string) {
  const i = ['en', 'zh-CN', 'ja', 'ko', 'es'].indexOf(language);
  return (key: keyof typeof labels) => labels[key][i] ?? labels[key][0];
}
