/**
 * What is said on a page of the web while something of it is kept in the Library (../page-keep.mjs), in the app's own
 * Browser and in a browser's extension. `{n}`, `{of}`, `{failed}`: how many; `{name}`: a folder's name.
 */
export const KEEP_WORDS = {
  en: {
    keep: 'Save to the Library', pictures: 'All the pictures here', capture: 'Screenshot', part: 'Selection', seen: 'Visible area', whole: 'Full page',
    count: '{n}', none: 'No pictures here to save', video: 'Save this video', follow: 'Make one like it', videoNote: 'The link, cover and title are saved. The video stays where it is.', noCover: 'Its cover could not be found, so it cannot be saved yet.',
    into: 'Into', library: 'Library', liked: 'References', marks: 'Show save button on hover', mark: 'Save to “{name}”',
    folders: 'Folders', boards: 'Mood boards', toBoard: 'Add to a mood board', onBoard: 'Added {n} to “{name}”', alreadyOnBoard: 'Already on “{name}”', boardFailed: 'Saved in the Library, but could not add to “{name}”', boardGone: 'Mood board unavailable. Choose another destination.',
    title: '{n} pictures on this page', titleOne: '1 picture on this page', noSmall: 'No small ones', least: '{n} px or more', anySize: 'Any size', allSmall: 'None of them is that large',
    all: 'Select all', nothing: 'Deselect', keepOne: 'Save', keepMany: 'Save {n}', nonePicked: 'None picked', had: 'Saved already', close: 'Close',
    area: 'Press a part of the page, or draw a frame', stopArea: 'Esc to stop',
    hadLong: 'Saved already', hadIn: 'Saved already, in “{name}”', kept: 'Saved to “{name}”', keptMany: '{n} saved to “{name}”', keptSome: '{n} saved to “{name}”, {failed} could not be', failed: 'It could not be saved. Try again', failedMany: 'None of them could be saved. Try again',
    keeping: 'Saving {n} of {of}', keepingOne: 'Saving', from: 'With where it is from', hadSome: '{n} were there already', stop: 'Stop',
    drop: 'Let go on a folder', folder: 'Save to a folder', move: 'Another folder', moved: 'Moved to “{name}”', open: 'Show me', wholeLong: 'The page is very long: its first part is saved', noShot: 'This page can’t be captured', away: 'The Library can’t be reached. Is OpenFilm open?',
    picture: 'Picture from the web',
  },
  'zh-CN': {
    keep: '存入文件库', pictures: '选择网页图片', capture: '网页截图', part: '自选区域', seen: '可见区域', whole: '整个页面',
    count: '{n} 张', none: '未找到可保存的图片', video: '保存视频参考', follow: '照着它做一条', videoNote: '仅保存封面、标题和原视频链接', noCover: '没拿到它的封面，暂时存不了。',
    into: '保存到', library: '文件库', liked: '参考', marks: '悬停图片时显示保存按钮', mark: '存进「{name}」',
    folders: '文件夹', boards: '情绪板', toBoard: '添加到情绪板', onBoard: '已添加 {n} 张到情绪板「{name}」', alreadyOnBoard: '情绪板「{name}」中已有这些图片', boardFailed: '图片已在文件库，未能添加到「{name}」', boardGone: '情绪板不可用，请重新选择保存位置',
    title: '网页图片 · {n} 张', titleOne: '网页图片 · 1 张', noSmall: '过滤小图', least: '至少 {n} 像素', anySize: '全部尺寸', allSmall: '没有符合尺寸要求的图片',
    all: '全选', nothing: '取消全选', keepOne: '保存', keepMany: '保存 {n} 张', nonePicked: '未选择图片', had: '已保存', close: '关闭',
    area: '点击页面元素或拖动框选', stopArea: 'Esc 取消',
    hadLong: '已经存过了', hadIn: '已经存过了，在「{name}」', kept: '存进「{name}」了', keptMany: '{n} 张存进「{name}」了', keptSome: '{n} 张存进「{name}」了，{failed} 张没存下来', failed: '没存下来，再试一次', failedMany: '一张都没存下来，再试一次',
    keeping: '正在存 {n}/{of}', keepingOne: '正在存', from: '从哪来的也记下了', hadSome: '{n} 张已经有了，没再存', stop: '停',
    drop: '放到哪里', folder: '存进文件夹', move: '换个文件夹', moved: '放进「{name}」了', open: '打开看看', wholeLong: '页面太长，截了前面一段', noShot: '这个页面截不了', away: '连不上资源库，OpenFilm 开着吗？',
    picture: '网上的图片',
  },
  ja: {
    keep: 'ライブラリに保存', pictures: 'ページの画像を選択', capture: 'スクリーンショット', part: '範囲指定', seen: '表示範囲', whole: 'ページ全体',
    count: '{n}枚', none: '保存できる画像が見つかりません', video: 'この動画を保存', follow: 'これを手本に作る', videoNote: '保存するのはリンクとカバーとタイトルです。動画は元の場所のままです。', noCover: 'カバーが見つからないため、まだ保存できません。',
    into: '保存先', library: 'ライブラリ', liked: '参考', marks: '画像にボタンを表示', mark: '「{name}」に保存',
    folders: 'フォルダ', boards: 'ムードボード', toBoard: 'ムードボードに追加', onBoard: '「{name}」に{n}枚追加しました', alreadyOnBoard: '「{name}」に追加済みです', boardFailed: 'ライブラリに保存しましたが「{name}」に追加できませんでした', boardGone: 'ムードボードを利用できません。保存先を選び直してください',
    title: 'このページの画像 {n}枚', titleOne: 'このページの画像 1枚', noSmall: '小さい画像を除く', least: '{n}px 以上', anySize: 'すべてのサイズ', allSmall: 'そのサイズの画像はありません',
    all: 'すべて選択', nothing: '選択を解除', keepOne: '保存', keepMany: '{n}枚を保存', nonePicked: '未選択', had: '保存済み', close: '閉じる',
    area: 'クリックでその部分を、ドラッグで枠を切り取り', stopArea: 'Esc でやめる',
    hadLong: 'すでに保存されています', hadIn: 'すでに「{name}」にあります', kept: '「{name}」に保存しました', keptMany: '{n}枚を「{name}」に保存しました', keptSome: '{n}枚を「{name}」に保存しました。{failed}枚は保存できませんでした', failed: '保存できませんでした。もう一度お試しください', failedMany: '1枚も保存できませんでした。もう一度お試しください',
    keeping: '保存しています {n}/{of}', keepingOne: '保存しています', from: '出典も記録しました', hadSome: '{n}枚は保存済みでした', stop: '中止',
    drop: '保存先で放す', folder: 'フォルダに保存', move: '別のフォルダ', moved: '「{name}」に移しました', open: '見る', wholeLong: 'ページが長いため、前の部分だけ保存しました', noShot: 'このページは撮影できません', away: 'ライブラリに接続できません。OpenFilm は開いていますか？',
    picture: 'ウェブの画像',
  },
  ko: {
    keep: '라이브러리에 저장', pictures: '페이지 이미지 선택', capture: '스크린샷', part: '영역 선택', seen: '보이는 영역', whole: '페이지 전체',
    count: '{n}장', none: '저장할 이미지를 찾지 못했습니다', video: '이 동영상 저장', follow: '이것처럼 만들기', videoNote: '링크, 커버, 제목을 저장합니다. 동영상은 원래 자리에 그대로 있습니다.', noCover: '커버를 찾지 못해 아직 저장할 수 없습니다.',
    into: '저장 위치', library: '라이브러리', liked: '참고', marks: '이미지에 버튼 표시', mark: '‘{name}’에 저장',
    folders: '폴더', boards: '무드보드', toBoard: '무드보드에 추가', onBoard: '‘{name}’에 {n}장 추가했습니다', alreadyOnBoard: '이미 ‘{name}’에 있습니다', boardFailed: '라이브러리에 저장했지만 ‘{name}’에 추가하지 못했습니다', boardGone: '무드보드를 사용할 수 없습니다. 저장 위치를 다시 선택하세요',
    title: '이 페이지의 이미지 {n}장', titleOne: '이 페이지의 이미지 1장', noSmall: '작은 이미지 제외', least: '{n}px 이상', anySize: '모든 크기', allSmall: '그만큼 큰 이미지가 없습니다',
    all: '모두 선택', nothing: '선택 해제', keepOne: '저장', keepMany: '{n}장 저장', nonePicked: '선택 없음', had: '저장됨', close: '닫기',
    area: '누르면 그 부분을, 끌면 틀만큼 자릅니다', stopArea: 'Esc로 그만두기',
    hadLong: '이미 저장했습니다', hadIn: '이미 ‘{name}’에 있습니다', kept: '‘{name}’에 저장했습니다', keptMany: '{n}장을 ‘{name}’에 저장했습니다', keptSome: '{n}장을 ‘{name}’에 저장했습니다. {failed}장은 저장하지 못했습니다', failed: '저장하지 못했습니다. 다시 시도하세요', failedMany: '한 장도 저장하지 못했습니다. 다시 시도하세요',
    keeping: '저장하는 중 {n}/{of}', keepingOne: '저장하는 중', from: '출처도 함께 기록했습니다', hadSome: '{n}장은 이미 있었습니다', stop: '중지',
    drop: '놓을 폴더', folder: '폴더에 저장', move: '다른 폴더', moved: '‘{name}’(으)로 옮겼습니다', open: '보기', wholeLong: '페이지가 너무 길어 앞부분만 저장했습니다', noShot: '이 페이지는 캡처할 수 없습니다', away: '라이브러리에 연결할 수 없습니다. OpenFilm이 열려 있나요?',
    picture: '웹 이미지',
  },
  es: {
    keep: 'Guardar en la biblioteca', pictures: 'Elegir imágenes', capture: 'Captura de pantalla', part: 'Selección', seen: 'Zona visible', whole: 'Toda la página',
    count: '{n}', none: 'No hay imágenes que guardar', video: 'Guardar este vídeo', follow: 'Hacer uno así', videoNote: 'Se guardan el enlace, la portada y el título. El vídeo sigue donde está.', noCover: 'No se ha encontrado su portada, así que aún no se puede guardar.',
    into: 'En', library: 'Biblioteca', liked: 'Referencias', marks: 'Un botón sobre las imágenes', mark: 'Guardar en «{name}»',
    folders: 'Carpetas', boards: 'Tableros', toBoard: 'Añadir a un tablero', onBoard: '{n} imágenes añadidas a «{name}»', alreadyOnBoard: 'Ya están en «{name}»', boardFailed: 'Se guardaron en la biblioteca, pero no se pudieron añadir a «{name}»', boardGone: 'Tablero no disponible. Elige otro destino.',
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
