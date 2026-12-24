/**
 * What the extension says of its own: how it stands with the app, in the browser's own menus and on its page. What is
 * said over a web page while something of it is kept is openfilm/kernel/i18n/page-keep. `{name}`: a folder's name.
 */
export const EXTENSION_WORDS = {
  en: {
    about: 'Save pictures and videos from any page straight to your OpenFilm Library.',
    connected: 'Connected', closed: 'OpenFilm isn’t open', closedNote: 'Open it, then press again', start: 'Open OpenFilm',
    allowIt: 'Choose Allow in OpenFilm to connect', refused: 'Not connected', refusedNote: 'Press again when you want to use it',
    one: 'Save to “{name}”', page: 'Save to the OpenFilm Library…',
    unable: 'Nothing can be saved here', unableNote: 'The browser’s own pages and its store are closed to extensions. Try it on another page.',
    title: 'Keep what you see on the web', lead: 'Pictures and videos go straight to your OpenFilm Library, with where they are from.',
    joined: 'Connected to OpenFilm', notYet: 'Not connected to OpenFilm yet', connect: 'Connect', closedLong: 'Open OpenFilm and it connects from here.', get: 'Get OpenFilm',
    press: 'Press OpenFilm in the toolbar', pressNote: 'All the pictures of a page at once, a part of it, or the whole page. Can’t see it? Press the puzzle piece at the top right and pin it.',
    right: 'Right-click a picture', rightNote: 'It is saved with where it is from.',
    marks: 'A button on pictures', marksNote: 'Rest the pointer on a picture to save it, or drag it to a folder. Your browser asks you once, as the button has to work on every site. Nothing is read until you press it.',
    foot: 'What you save stays on this computer.',
  },
  'zh-CN': {
    about: '看网页时，图和视频点一下就收进你的 OpenFilm 资源库。',
    connected: '已连上', closed: 'OpenFilm 没开着', closedNote: '打开它，再按一次', start: '打开 OpenFilm',
    allowIt: '去 OpenFilm 里点「允许」，就连上了', refused: '没有连上', refusedNote: '想用的时候再按一次',
    one: '存进「{name}」', page: '收进 OpenFilm 资源库…',
    unable: '这一页收不了', unableNote: '浏览器自己的页面和插件商店不让插件碰，换个网页再按。',
    title: '看网页时，随手收进资源库', lead: '图和视频直接进你的 OpenFilm 资源库，从哪来的也一起记下。',
    joined: '已连上 OpenFilm', notYet: '还没连上 OpenFilm', connect: '连上', closedLong: '打开 OpenFilm，就能在这里连上。', get: '还没装？去下载',
    press: '点工具栏上的 OpenFilm', pressNote: '这一页的图一起收，也能截一块、截整页。没看到它？点浏览器右上角的拼图，把它钉出来。',
    right: '在图片上点右键', rightNote: '这一张存下来，从哪来的也记下。',
    marks: '指着图片时出现收藏钮', marksNote: '点一下就存，也能把图拖到文件夹上。浏览器会问你一次，因为它要在每个网站上都能出现。你不按，它什么都不读。',
    foot: '收下的东西只在这台电脑上。',
  },
  ja: {
    about: 'ウェブページの画像や動画を、ワンクリックで OpenFilm のライブラリに保存します。',
    connected: '接続済み', closed: 'OpenFilm が開いていません', closedNote: '開いてから、もう一度押してください', start: 'OpenFilm を開く',
    allowIt: 'OpenFilm で「許可」を選ぶと接続されます', refused: '接続していません', refusedNote: '使うときにもう一度押してください',
    one: '「{name}」に保存', page: 'OpenFilm ライブラリに保存…',
    unable: 'このページでは保存できません', unableNote: 'ブラウザー自身のページやストアでは拡張機能が使えません。ほかのページで試してください。',
    title: 'ウェブで見つけたものを、すぐライブラリへ', lead: '画像や動画が、出典とともに OpenFilm のライブラリに入ります。',
    joined: 'OpenFilm に接続済み', notYet: 'まだ OpenFilm に接続していません', connect: '接続', closedLong: 'OpenFilm を開くと、ここから接続できます。', get: 'OpenFilm を入手',
    press: 'ツールバーの OpenFilm を押す', pressNote: 'ページの画像をまとめて、一部だけ、またはページ全体を保存できます。見当たらないときは、右上のパズルのアイコンから固定してください。',
    right: '画像を右クリック', rightNote: 'その 1 枚を、出典とともに保存します。',
    marks: '画像に保存ボタンを表示', marksNote: '押すと保存、フォルダへドラッグもできます。すべてのサイトで表示するため、ブラウザーが一度だけ確認します。押すまで何も読み取りません。',
    foot: '保存したものは、このパソコンの中だけに残ります。',
  },
  ko: {
    about: '웹 페이지의 사진과 영상을 한 번에 OpenFilm 라이브러리에 저장합니다.',
    connected: '연결됨', closed: 'OpenFilm이 열려 있지 않습니다', closedNote: '연 다음 다시 눌러 주세요', start: 'OpenFilm 열기',
    allowIt: 'OpenFilm에서 ‘허용’을 누르면 연결됩니다', refused: '연결되지 않았습니다', refusedNote: '쓰고 싶을 때 다시 눌러 주세요',
    one: '‘{name}’에 저장', page: 'OpenFilm 라이브러리에 저장…',
    unable: '이 페이지에서는 저장할 수 없습니다', unableNote: '브라우저 자체 페이지와 스토어에서는 확장 프로그램이 작동하지 않습니다. 다른 페이지에서 눌러 주세요.',
    title: '웹에서 본 것을 바로 라이브러리로', lead: '사진과 영상이 출처와 함께 OpenFilm 라이브러리에 들어갑니다.',
    joined: 'OpenFilm에 연결됨', notYet: '아직 OpenFilm에 연결되지 않았습니다', connect: '연결', closedLong: 'OpenFilm을 열면 여기에서 연결할 수 있습니다.', get: 'OpenFilm 받기',
    press: '도구 모음의 OpenFilm 누르기', pressNote: '페이지의 사진을 한꺼번에, 일부만, 또는 페이지 전체를 저장합니다. 보이지 않으면 오른쪽 위 퍼즐 아이콘에서 고정해 주세요.',
    right: '사진을 오른쪽 클릭', rightNote: '그 한 장을 출처와 함께 저장합니다.',
    marks: '사진 위에 저장 버튼 표시', marksNote: '누르면 저장되고, 폴더로 끌어다 놓을 수도 있습니다. 모든 사이트에서 보여야 하므로 브라우저가 한 번 묻습니다. 누르기 전에는 아무것도 읽지 않습니다.',
    foot: '저장한 것은 이 컴퓨터에만 남습니다.',
  },
  es: {
    about: 'Guarda imágenes y vídeos de cualquier página directamente en tu biblioteca de OpenFilm.',
    connected: 'Conectado', closed: 'OpenFilm no está abierto', closedNote: 'Ábrelo y vuelve a pulsar', start: 'Abrir OpenFilm',
    allowIt: 'Elige Permitir en OpenFilm para conectarlo', refused: 'Sin conectar', refusedNote: 'Vuelve a pulsar cuando quieras usarlo',
    one: 'Guardar en «{name}»', page: 'Guardar en la biblioteca de OpenFilm…',
    unable: 'Aquí no se puede guardar nada', unableNote: 'Las páginas del navegador y su tienda están cerradas a las extensiones. Prueba en otra página.',
    title: 'Guarda lo que ves en la web', lead: 'Las imágenes y los vídeos van directos a tu biblioteca de OpenFilm, con su procedencia.',
    joined: 'Conectado a OpenFilm', notYet: 'Aún sin conectar a OpenFilm', connect: 'Conectar', closedLong: 'Abre OpenFilm y podrás conectarlo desde aquí.', get: 'Obtener OpenFilm',
    press: 'Pulsa OpenFilm en la barra', pressNote: 'Todas las imágenes de la página, una parte o la página entera. ¿No lo ves? Pulsa la pieza de puzle, arriba a la derecha, y fíjalo.',
    right: 'Clic derecho en una imagen', rightNote: 'Se guarda con su procedencia.',
    marks: 'Un botón en las imágenes', marksNote: 'Deja el puntero en una imagen para guardarla, o arrástrala a una carpeta. El navegador te lo pregunta una vez, porque el botón debe aparecer en todos los sitios. No lee nada hasta que lo pulsas.',
    foot: 'Lo que guardas se queda en este ordenador.',
  },
};
/** The words in `language`, or in the nearest there is. @param {string | undefined} language */
export function extensionWords(language) {
  const all = /** @type {Record<string, typeof EXTENSION_WORDS.en>} */ (EXTENSION_WORDS);
  return all[language ?? 'en'] ?? all[/^zh/i.test(language ?? '') ? 'zh-CN' : (language ?? 'en').slice(0, 2)] ?? EXTENSION_WORDS.en;
}
