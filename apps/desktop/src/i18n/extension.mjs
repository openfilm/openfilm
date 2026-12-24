/** What the app asks when an extension in the person's own browser first wants in (extension-door.mjs). `{browser}` is that browser. */
export const EXTENSION_WORDS = {
  en: { ask: 'Let {browser} save pictures and videos from web pages to your Library?', detail: 'The OpenFilm extension in {browser} is asking. You can disconnect it later in Library › Connectors.', allow: 'Allow', deny: 'Don’t Allow' },
  'zh-CN': { ask: '让 {browser} 把网页上的图和视频存进你的资源库吗？', detail: '这是 {browser} 里的 OpenFilm 插件要的。以后可以在资源库的「连接器」里断开。', allow: '允许', deny: '不允许' },
  ja: { ask: '{browser} から、ウェブページの画像や動画をライブラリに保存できるようにしますか？', detail: '{browser} の OpenFilm 拡張機能からの確認です。あとからライブラリの「コネクタ」で接続を解除できます。', allow: '許可', deny: '許可しない' },
  ko: { ask: '{browser}에서 웹 페이지의 사진과 영상을 라이브러리에 저장하도록 허용할까요?', detail: '{browser}의 OpenFilm 확장 프로그램이 요청했습니다. 나중에 라이브러리의 ‘커넥터’에서 연결을 끊을 수 있습니다.', allow: '허용', deny: '허용 안 함' },
  es: { ask: '¿Permitir que {browser} guarde imágenes y videos de páginas web en tu biblioteca?', detail: 'Lo pide la extensión de OpenFilm en {browser}. Puedes desconectarla más tarde en Biblioteca › Conectores.', allow: 'Permitir', deny: 'No permitir' },
};
