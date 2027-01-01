import { useLanguage, type Language } from './index';

const words = {
  files: ['Files to share', '将公开的文件', '公開するファイル', '공개할 파일', 'Archivos para compartir'],
  summary: ['{n} of {total} selected · {size}', '已选 {n} / {total} 个文件 · {size}', '{total} 件中 {n} 件を選択 · {size}', '{total}개 중 {n}개 선택 · {size}', '{n} de {total} seleccionados · {size}'],
  excluded: ['{n} excluded', '已排除 {n} 个', '除外 {n} 件', '{n}개 제외됨', '{n} excluidos'],
  skipped: ['{n} unsupported', '{n} 个不符合要求', '非対応 {n} 件', '지원되지 않음 {n}개', '{n} no compatibles'],
  include: ['Include {name}', '发布「{name}」', '「{name}」を公開する', '‘{name}’ 포함', 'Incluir «{name}»'],
  choose: ['Select at least one compatible file', '请至少勾选一个符合要求的文件', '対応するファイルを 1 件以上選択してください', '지원되는 파일을 하나 이상 선택하세요', 'Elige al menos un archivo compatible'],
  sectionLimit: ['Use up to 40 sections with names of 1–40 characters.', '最多 40 个分组，每个组名 1–40 字。', 'グループは最大 40 個、名前は 1～40 文字です。', '그룹은 최대 40개이며 이름은 1~40자입니다.', 'Hasta 40 secciones con nombres de 1 a 40 caracteres.'],
  folderLimit: ['This folder has over 200 files. Split it into smaller folders and try again.', '这个文件夹超过 200 个文件。请拆成多个文件夹后分别投稿。', 'このフォルダには 200 件を超えるファイルがあります。フォルダを分けて再度お試しください。', '파일이 200개를 초과합니다. 폴더를 나눠서 다시 시도하세요.', 'Esta carpeta supera los 200 archivos. Divídela en carpetas más pequeñas e inténtalo de nuevo.'],
  title: ['Name your pack', '填写文件包名称', 'ファイルパックの名前を入力', '파일 팩 이름 입력', 'Ponle un nombre al paquete'],
  reserved: ['Remove “OpenFilm” or “official” from the pack name.', '请去掉名称中的「OpenFilm」「官方」或「official」。', '名前から「OpenFilm」「公式（official）」「官方」を削除してください。', '이름에서 “OpenFilm”, “official” 또는 “官方”을 삭제하세요.', 'Quita «OpenFilm», «official» o «官方» del nombre.'],
  describe: ['Use 10–300 characters to describe the files and their use. For example, “Rainy streets and passing cars for a nighttime scene.”', '用 10–300 字介绍素材和用途。例如「雨夜街景和车流声，适合城市短片转场」。', '内容と使い方を 10～300 文字で紹介します。例「街の夜景に合う雨の街並みと車の走行音」', '내용과 활용법을 10~300자로 적으세요. 예를 들어 “도시 야경에 어울리는 빗속 거리와 자동차 소리”', 'Describe el contenido y su uso en 10 a 300 caracteres. Por ejemplo, «Calles bajo la lluvia y tráfico para escenas nocturnas».'],
  editName: ['Name each selected file', '补全已选文件的名称', '選択した各ファイルに名前を付ける', '선택한 모든 파일의 이름을 입력하세요', 'Ponle un nombre a cada archivo seleccionado'],
  tags: ['Separate tags with commas', '用逗号分隔，如夜景，车流', 'タグをカンマで区切ります', '쉼표로 태그 구분', 'Separa las etiquetas con comas'],
  source: ['Source for all selected files', '已选文件的来源', '選択した全ファイルの出所', '선택한 모든 파일의 출처', 'Origen de todos los archivos seleccionados'],
  tool: ['Enter the AI tool or model (2–80 characters)', '填写 AI 工具或模型名称（2–80 字）', 'AI ツール名・モデル名を 2～80 文字で入力', 'AI 도구 또는 모델 이름을 입력하세요(2~80자)', 'Indica la herramienta o el modelo de IA (2 a 80 caracteres)'],
  url: ['Enter the original CC0 page URL (https://…)', '填写 CC0 原始发布页链接（https://…）', 'CC0 の公開元の URL（https://…）を入力', 'CC0 원본 페이지 주소를 입력하세요(https://…)', 'Pega el enlace a la página original con CC0 (https://…)'],
  confirm: ['I have the right to share the selected files under {license}.', '我确认有权按 {license} 许可分享已选文件。', '選択したファイルを {license} で共有する権利があります。', '선택한 파일을 {license} 라이선스로 공유할 권리가 있습니다.', 'Tengo derecho a compartir los archivos seleccionados con la licencia {license}.'],
  review: ['After approval, anyone can download these files. Track the review in {works}.', '审核通过后，所有人都能下载已选文件。进度可在「{works}」查看。', '承認後は誰でも選択したファイルをダウンロードできます。審査状況は「{works}」で確認できます。', '승인 후 누구나 선택한 파일을 다운로드할 수 있습니다. {works}에서 진행 상황을 확인하세요.', 'Tras la aprobación, cualquiera podrá descargar estos archivos. Consulta el estado en {works}.'],
  failed: ['Couldn’t check the files. Check that they’re still in your library and try again.', '无法检查文件。请确认文件仍在文件库里，然后重试。', 'ファイルを確認できませんでした。ライブラリにあることを確認して再試行してください。', '파일을 확인할 수 없습니다. 라이브러리에 있는지 확인하고 다시 시도하세요.', 'No se pudieron verificar los archivos. Comprueba que siguen en la biblioteca y vuelve a intentarlo.'],
  importFailed: ['Couldn’t add these files. Check them and try again.', '有文件没能添加，请检查后重新选择。', '追加できなかったファイルを確認して再度選択してください。', '추가하지 못한 파일을 확인한 후 다시 선택하세요.', 'Hay archivos que no se pudieron añadir. Revísalos y vuelve a seleccionarlos.'],
  folderChange: ['Adding or moving files here also changes the local folder.', '在这里添加或移动文件，也会改动本地文件夹。', 'ファイルの追加や移動はローカルフォルダにも反映されます。', '파일을 추가하거나 옮기면 로컬 폴더에도 반영됩니다.', 'Añadir o mover archivos aquí también modifica la carpeta local.'],
  folderFailed: ['Couldn’t update the folder. Check the name and try again.', '未能更新文件夹，请检查是否重名后重试。', 'フォルダを更新できませんでした。名前を確認して再試行してください。', '폴더를 업데이트하지 못했습니다. 이름을 확인하고 다시 시도하세요.', 'No se pudo actualizar la carpeta. Comprueba el nombre e inténtalo de nuevo.'],
} as const;

const index: Record<Language, number> = { en: 0, 'zh-CN': 1, ja: 2, ko: 3, es: 4 };
export function usePackReviewText() {
  const language = useLanguage();
  return (key: keyof typeof words) => words[key][index[language]]!;
}
