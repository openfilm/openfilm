/**
 * What quitting asks while Studio is busy (an export rendering, or a work being sent to the Community, either of which
 * quitting would stop): its message, its detail, and its two buttons, by the app's language.
 */
export const QUIT_BUSY_WORDS = {
  en: ['OpenFilm is still working', 'An export or a share to the Community is running. Quitting now stops it, and it will have to start again.', 'Quit Anyway', 'Keep Working'],
  'zh-CN': ['OpenFilm 还在工作', '正在导出，或正在发布到社区。现在退出会中断它，之后要重新开始。', '仍然退出', '继续工作'],
  es: ['OpenFilm sigue trabajando', 'Hay una exportación o una publicación en la Comunidad en curso. Si sales ahora se detendrá y tendrá que empezar de nuevo.', 'Salir de todos modos', 'Seguir trabajando'],
  ja: ['OpenFilm はまだ作業中です', '書き出しか、コミュニティへの公開が進行中です。いま終了すると止まり、やり直しになります。', '終了する', '作業を続ける'],
  ko: ['OpenFilm이 아직 작업 중이에요', '내보내기나 커뮤니티 게시가 진행 중이에요. 지금 종료하면 멈추고, 처음부터 다시 해야 해요.', '그래도 종료', '계속 작업'],
};
