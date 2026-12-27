/**
 * What is said on a page of the web while something of it is kept in the Library (../page-keep.mjs), in the app's own
 * Browser and in a browser's extension. `{n}`, `{of}`, `{failed}`: how many; `{name}`: a folder's name.
 */
export const KEEP_WORDS = {
  en: {
    keep: 'Save to the Library', pictures: 'All the pictures here', part: 'A part of the page', seen: 'What is in view', whole: 'The whole page',
    count: '{n}', none: 'No pictures here to save', video: 'Save this video', follow: 'Make one like it', videoNote: 'The link, cover and title are saved. The video stays where it is.', noCover: 'Its cover could not be found, so it cannot be saved yet.',
    into: 'Into', library: 'Library', liked: 'References', marks: 'A button on pictures', mark: 'Save to “{name}”',
    title: '{n} pictures on this page', titleOne: '1 picture on this page', noSmall: 'No small ones', least: '{n} px or more', anySize: 'Any size', allSmall: 'None of them is that large',
    all: 'Select all', nothing: 'Deselect', keepOne: 'Save', keepMany: 'Save {n}', nonePicked: 'None picked', had: 'Saved already', close: 'Close',
    area: 'Press a part of the page, or draw a frame', stopArea: 'Esc to stop',
    hadLong: 'Saved already', hadIn: 'Saved already, in “{name}”', kept: 'Saved to “{name}”', keptMany: '{n} saved to “{name}”', keptSome: '{n} saved to “{name}”, {failed} could not be', failed: 'It could not be saved. Try again', failedMany: 'None of them could be saved. Try again',
    keeping: 'Saving {n} of {of}', keepingOne: 'Saving', from: 'With where it is from', hadSome: '{n} were there already', stop: 'Stop',
    drop: 'Let go on a folder', folder: 'Save to a folder', move: 'Another folder', moved: 'Moved to “{name}”', open: 'Show me', wholeLong: 'The page is very long: its first part is saved', noShot: 'This page can’t be captured', away: 'The Library can’t be reached. Is OpenFilm open?',
    picture: 'Picture from the web',
  },
  'zh-CN': {
    keep: '收进资源库', pictures: '这一页一起收', part: '截一块', seen: '截看得见的', whole: '截整页',
    count: '{n} 张', none: '这一页没找到能存的图', video: '存下这条视频', follow: '照着它做一条', videoNote: '存的是链接、封面和标题，视频还在原来的地方。', noCover: '没拿到它的封面，暂时存不了。',
    into: '存到', library: '文件库', liked: '参考', marks: '指着图片时出现收藏钮', mark: '存进「{name}」',
    title: '这一页有 {n} 张图', titleOne: '这一页有 1 张图', noSmall: '不要小图', least: '至少 {n} 像素', anySize: '大小都要', allSmall: '没有这么大的图',
    all: '全选', nothing: '取消全选', keepOne: '存下', keepMany: '存下 {n} 张', nonePicked: '还没选', had: '存过了', close: '关闭',
    area: '点一下截这一块，或者拖一个框', stopArea: 'Esc 不截了',
    hadLong: '已经存过了', hadIn: '已经存过了，在「{name}」', kept: '存进「{name}」了', keptMany: '{n} 张存进「{name}」了', keptSome: '{n} 张存进「{name}」了，{failed} 张没存下来', failed: '没存下来，再试一次', failedMany: '一张都没存下来，再试一次',
    keeping: '正在存 {n}/{of}', keepingOne: '正在存', from: '从哪来的也记下了', hadSome: '{n} 张已经有了，没再存', stop: '停',
    drop: '放到哪里', folder: '存进文件夹', move: '换个文件夹', moved: '放进「{name}」了', open: '打开看看', wholeLong: '页面太长，截了前面一段', noShot: '这个页面截不了', away: '连不上资源库，OpenFilm 开着吗？',
    picture: '网上的图片',
  },
  ja: {
    keep: 'ライブラリに保存', pictures: 'このページの画像をまとめて', part: '一部を切り取る', seen: '見えている範囲', whole: 'ページ全体',
    count: '{n}枚', none: '保存できる画像が見つかりません', video: 'この動画を保存', follow: 'これを手本に作る', videoNote: '保存するのはリンクとカバーとタイトルです。動画は元の場所のままです。', noCover: 'カバーが見つからないため、まだ保存できません。',
    into: '保存先', library: 'ライブラリ', liked: '参考', marks: '画像にボタンを表示', mark: '「{name}」に保存',
    title: 'このページの画像 {n}枚', titleOne: 'このページの画像 1枚', noSmall: '小さい画像を除く', least: '{n}px 以上', anySize: 'すべてのサイズ', allSmall: 'そのサイズの画像はありません',
    all: 'すべて選択', nothing: '選択を解除', keepOne: '保存', keepMany: '{n}枚を保存', nonePicked: '未選択', had: '保存済み', close: '閉じる',
    area: 'クリックでその部分を、ドラッグで枠を切り取り', stopArea: 'Esc でやめる',
    hadLong: 'すでに保存されています', hadIn: 'すでに「{name}」にあります', kept: '「{name}」に保存しました', keptMany: '{n}枚を「{name}」に保存しました', keptSome: '{n}枚を「{name}」に保存しました。{failed}枚は保存できませんでした', failed: '保存できませんでした。もう一度お試しください', failedMany: '1枚も保存できませんでした。もう一度お試しください',
    keeping: '保存しています {n}/{of}', keepingOne: '保存しています', from: '出典も記録しました', hadSome: '{n}枚は保存済みでした', stop: '中止',
    drop: '保存先で放す', folder: 'フォルダに保存', move: '別のフォルダ', moved: '「{name}」に移しました', open: '見る', wholeLong: 'ページが長いため、前の部分だけ保存しました', noShot: 'このページは撮影できません', away: 'ライブラリに接続できません。OpenFilm は開いていますか？',
    picture: 'ウェブの画像',
  },
  ko: {
    keep: '라이브러리에 저장', pictures: '이 페이지의 이미지 한꺼번에', part: '일부분 자르기', seen: '보이는 부분', whole: '페이지 전체',
    count: '{n}장', none: '저장할 이미지를 찾지 못했습니다', video: '이 동영상 저장', follow: '이것처럼 만들기', videoNote: '링크, 커버, 제목을 저장합니다. 동영상은 원래 자리에 그대로 있습니다.', noCover: '커버를 찾지 못해 아직 저장할 수 없습니다.',
    into: '저장 위치', library: '라이브러리', liked: '참고', marks: '이미지에 버튼 표시', mark: '‘{name}’에 저장',
    title: '이 페이지의 이미지 {n}장', titleOne: '이 페이지의 이미지 1장', noSmall: '작은 이미지 제외', least: '{n}px 이상', anySize: '모든 크기', allSmall: '그만큼 큰 이미지가 없습니다',
    all: '모두 선택', nothing: '선택 해제', keepOne: '저장', keepMany: '{n}장 저장', nonePicked: '선택 없음', had: '저장됨', close: '닫기',
    area: '누르면 그 부분을, 끌면 틀만큼 자릅니다', stopArea: 'Esc로 그만두기',
    hadLong: '이미 저장했습니다', hadIn: '이미 ‘{name}’에 있습니다', kept: '‘{name}’에 저장했습니다', keptMany: '{n}장을 ‘{name}’에 저장했습니다', keptSome: '{n}장을 ‘{name}’에 저장했습니다. {failed}장은 저장하지 못했습니다', failed: '저장하지 못했습니다. 다시 시도하세요', failedMany: '한 장도 저장하지 못했습니다. 다시 시도하세요',
    keeping: '저장하는 중 {n}/{of}', keepingOne: '저장하는 중', from: '출처도 함께 기록했습니다', hadSome: '{n}장은 이미 있었습니다', stop: '중지',
    drop: '놓을 폴더', folder: '폴더에 저장', move: '다른 폴더', moved: '‘{name}’(으)로 옮겼습니다', open: '보기', wholeLong: '페이지가 너무 길어 앞부분만 저장했습니다', noShot: '이 페이지는 캡처할 수 없습니다', away: '라이브러리에 연결할 수 없습니다. OpenFilm이 열려 있나요?',
    picture: '웹 이미지',
  },
  es: {
    keep: 'Guardar en la biblioteca', pictures: 'Todas las imágenes', part: 'Una parte', seen: 'Lo que se ve', whole: 'La página entera',
    count: '{n}', none: 'No hay imágenes que guardar', video: 'Guardar este vídeo', follow: 'Hacer uno así', videoNote: 'Se guardan el enlace, la portada y el título. El vídeo sigue donde está.', noCover: 'No se ha encontrado su portada, así que aún no se puede guardar.',
    into: 'En', library: 'Biblioteca', liked: 'Referencias', marks: 'Un botón sobre las imágenes', mark: 'Guardar en «{name}»',
    title: '{n} imágenes en esta página', titleOne: '1 imagen en esta página', noSmall: 'Sin las pequeñas', least: '{n} px o más', anySize: 'Cualquier tamaño', allSmall: 'Ninguna es tan grande',
    all: 'Seleccionar todo', nothing: 'Quitar selección', keepOne: 'Guardar', keepMany: 'Guardar {n}', nonePicked: 'Ninguna elegida', had: 'Ya guardada', close: 'Cerrar',
    area: 'Pulsa una parte de la página o dibuja un marco', stopArea: 'Esc para salir',
    hadLong: 'Ya está guardado', hadIn: 'Ya está en «{name}»', kept: 'Guardado en «{name}»', keptMany: '{n} guardadas en «{name}»', keptSome: '{n} guardadas en «{name}», {failed} no se pudieron guardar', failed: 'No se ha podido guardar. Inténtalo de nuevo', failedMany: 'No se ha podido guardar ninguna. Inténtalo de nuevo',
    keeping: 'Guardando {n} de {of}', keepingOne: 'Guardando', from: 'Con su procedencia', hadSome: '{n} ya estaban', stop: 'Parar',
    drop: 'Suelta en una carpeta', folder: 'Guardar en una carpeta', move: 'Otra carpeta', moved: 'Movido a «{name}»', open: 'Ver', wholeLong: 'La página es muy larga: se guardó la primera parte', noShot: 'Esta página no se puede capturar', away: 'No se llega a la biblioteca. ¿Está abierto OpenFilm?',
    picture: 'Imagen de la web',
  },
};

/** What the app has called the folder things land in, in each of its languages and before it had them (`saved.firstFolder` of Studio's words). */
export const FIRST_FOLDERS = ['Library', 'My files', '我的文件', 'マイファイル', '내 파일', 'Mis archivos'];

/** The words for a language (`zh-Hans-CN`, `es-MX`): the nearest there are. @param {string | null | undefined} language @returns {Record<string, string>} */
export function keepWords(language) {
  const asked = String(language ?? '');
  const own = /** @type {Record<string, Record<string, string>>} */ (KEEP_WORDS);
  return own[asked] ?? (/^zh\b/i.test(asked) ? KEEP_WORDS['zh-CN'] : own[asked.slice(0, 2).toLowerCase()] ?? KEEP_WORDS.en);
}
