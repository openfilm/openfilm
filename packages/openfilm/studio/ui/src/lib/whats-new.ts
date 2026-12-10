/**
 * What this release brings, said to the person after an update, in every language Studio speaks (a release without them
 * all does not compile), grouped as new, improved and fixed. Only this release's: the dialog tells what the version now
 * running brings, and the changelog on GitHub keeps every release's.
 *
 * Written when a release is made (the "Version packages" pull request), in place of the release before's: the
 * changesets say everything that changed, for the changelog; these say every change a person would notice, in their
 * words, one line each (at most 24). A version without them fails the tests (whats-new.test.ts), so that pull request
 * cannot be merged until they are written.
 *
 * After an update they appear once (Studio's prefs keep `seenVersion`). A new install shows none: there is nothing it
 * was updated from.
 */
import type { Language } from '@/i18n';

export type NoteKind = 'new' | 'improved' | 'fixed';
export interface ReleaseNote { kind: NoteKind; text: string }
export interface ReleaseNotes { version: string; date: string; notes: Record<Language, ReleaseNote[]> }

export const RELEASE: ReleaseNotes = {
  "version": "0.5.5",
  "date": "2026-12-08",
  "notes": {
    "en": [
      {
        "kind": "fixed",
        "text": "OpenFilm installs and updates on Windows again: 0.5.4's installer stopped at \"15422/15425\" on every computer and kept the version you had."
      },
      {
        "kind": "improved",
        "text": "Each conversation is its own: it keeps its own timeline, canvas and Cut, with its playhead, selection and undo steps, and a new conversation opens on the new tab."
      },
      {
        "kind": "improved",
        "text": "Going to another conversation shows it at once, as you left it, without the editor flashing."
      },
      {
        "kind": "improved",
        "text": "Pick the timeline a conversation's agent works on with Edit this one on the timeline's tab; a timeline you make or copy while it works stays yours."
      },
      {
        "kind": "improved",
        "text": "The timeline tabs show this conversation's agent alone, and a tab's menu reads Edit this one, Reference in chat, New, Rename, Duplicate, Delete."
      },
      {
        "kind": "improved",
        "text": "Every store's search in the Community shows its matches right under the field as you type."
      },
      {
        "kind": "improved",
        "text": "A new project opens without a flash, and with no startup editor set a new conversation opens on the new tab."
      },
      {
        "kind": "fixed",
        "text": "Plugins and skills from the Community install on slow connections, and a failed install says why in your language."
      },
      {
        "kind": "fixed",
        "text": "Deleting a project no longer leaves its covers and timelines on the projects list as \"Folder not found\"."
      },
      {
        "kind": "fixed",
        "text": "Retry processing in a video's Effects works the first time after a model failed to load."
      },
      {
        "kind": "fixed",
        "text": "With the app zoomed in or out, a short conversation no longer shows a scrollbar after you send a message."
      },
      {
        "kind": "fixed",
        "text": "On Windows, Storage counts small files at their full size, and an update that could not install before ten in the morning is reported."
      }
    ],
    "zh-CN": [
      {
        "kind": "fixed",
        "text": "Windows 上又能正常安装和更新了：0.5.4 的安装程序在所有电脑上都停在「15422/15425」，并保留原来的版本。"
      },
      {
        "kind": "improved",
        "text": "每个对话都是独立的：各自有自己的时间线、画布和剪辑，播放头、选中和撤销步骤也各归各的；新建对话会打开新标签页。"
      },
      {
        "kind": "improved",
        "text": "切到另一个对话会立刻显示你离开时的样子，编辑器不再闪一下。"
      },
      {
        "kind": "improved",
        "text": "在时间线标签上点「改这条」，选定这个对话的 agent 要改的时间线；agent 工作时你新建或复制的时间线仍然归你。"
      },
      {
        "kind": "improved",
        "text": "时间线标签只显示当前对话的 agent，标签菜单依次是：改这条、在对话中引用、新建、重命名、复制、删除。"
      },
      {
        "kind": "improved",
        "text": "社区里每个分区的搜索都和首页一样：边输入，结果边出现在搜索框下面。"
      },
      {
        "kind": "improved",
        "text": "新建项目不再闪屏；没有设置启动编辑器时，新建对话会打开新标签页。"
      },
      {
        "kind": "fixed",
        "text": "网速慢时也能安装社区的插件和技能，安装失败时会用你的语言说明原因。"
      },
      {
        "kind": "fixed",
        "text": "删除项目后，它的封面和时间线不会再以「找不到文件夹」留在项目列表里。"
      },
      {
        "kind": "fixed",
        "text": "模型加载失败后，视频「效果」里的「重试处理」第一次点就有效。"
      },
      {
        "kind": "fixed",
        "text": "应用放大或缩小时，短对话发出消息后不再出现滚动条。"
      },
      {
        "kind": "fixed",
        "text": "Windows 上「存储空间」按实际大小统计小文件；早上十点前没装上的更新也会如实报告。"
      }
    ],
    "ja": [
      {
        "kind": "fixed",
        "text": "Windows でのインストールとアップデートが再びできるようになりました。0.5.4 のインストーラーはどのパソコンでも「15422/15425」で止まり、元のバージョンのままでした。"
      },
      {
        "kind": "improved",
        "text": "会話ごとに独立しました。タイムライン、キャンバス、カット（再生位置、選択、取り消しの履歴）を会話ごとに持ち、新しい会話は新しいタブで開きます。"
      },
      {
        "kind": "improved",
        "text": "別の会話に移ると、離れたときのままの画面がすぐに表示され、エディターがちらつきません。"
      },
      {
        "kind": "improved",
        "text": "タイムラインのタブで「これを編集」を選ぶと、その会話の agent が作業するタイムラインが決まります。agent の作業中にあなたが作成・複製したタイムラインはあなたのものです。"
      },
      {
        "kind": "improved",
        "text": "タイムラインのタブには今の会話の agent だけが表示されます。タブのメニューは「これを編集」「チャットで参照」「新規作成」「名前を変更」「複製」「削除」の順です。"
      },
      {
        "kind": "improved",
        "text": "コミュニティのどのストアの検索も、入力するそばから検索欄のすぐ下に結果が表示されます。"
      },
      {
        "kind": "improved",
        "text": "新しいプロジェクトがちらつかずに開きます。起動エディターが未設定なら、新しい会話は新しいタブで開きます。"
      },
      {
        "kind": "fixed",
        "text": "回線が遅くてもコミュニティのプラグインとスキルをインストールできます。失敗したときは、その理由をあなたの言語で表示します。"
      },
      {
        "kind": "fixed",
        "text": "プロジェクトを削除しても、そのカバーとタイムラインが「フォルダーが見つかりません」としてプロジェクト一覧に残らなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "モデルの読み込みに失敗した後、動画の「エフェクト」の「処理を再試行」が一度で効くようになりました。"
      },
      {
        "kind": "fixed",
        "text": "アプリを拡大・縮小しているとき、短い会話でメッセージを送ってもスクロールバーが出なくなりました。"
      },
      {
        "kind": "fixed",
        "text": "Windows の「ストレージ」が小さなファイルを実際のサイズで数えます。午前 10 時前にインストールできなかったアップデートも報告されます。"
      }
    ],
    "ko": [
      {
        "kind": "fixed",
        "text": "Windows에서 다시 설치하고 업데이트할 수 있습니다. 0.5.4 설치 프로그램은 모든 컴퓨터에서 \"15422/15425\"에서 멈추고 기존 버전을 그대로 두었습니다."
      },
      {
        "kind": "improved",
        "text": "대화마다 독립적입니다. 대화마다 자신의 타임라인, 캔버스, 컷(재생 위치, 선택, 실행 취소 단계)을 가지며, 새 대화는 새 탭에서 열립니다."
      },
      {
        "kind": "improved",
        "text": "다른 대화로 가면 떠날 때 모습 그대로 바로 보이고, 편집기가 깜박이지 않습니다."
      },
      {
        "kind": "improved",
        "text": "타임라인 탭에서 \"이 타임라인 수정\"을 눌러 그 대화의 agent가 작업할 타임라인을 정합니다. agent가 작업하는 동안 직접 만들거나 복제한 타임라인은 내 것으로 남습니다."
      },
      {
        "kind": "improved",
        "text": "타임라인 탭에는 지금 대화의 agent만 표시되며, 탭 메뉴는 \"이 타임라인 수정\", \"채팅에서 참조\", \"새로 만들기\", \"이름 바꾸기\", \"복제\", \"삭제\" 순입니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티의 모든 스토어 검색에서 입력하는 대로 검색창 바로 아래에 결과가 나타납니다."
      },
      {
        "kind": "improved",
        "text": "새 프로젝트가 깜박임 없이 열리고, 시작 편집기를 정하지 않았으면 새 대화가 새 탭에서 열립니다."
      },
      {
        "kind": "fixed",
        "text": "느린 연결에서도 커뮤니티의 플러그인과 스킬을 설치할 수 있고, 설치에 실패하면 그 이유를 사용자의 언어로 알려 줍니다."
      },
      {
        "kind": "fixed",
        "text": "프로젝트를 삭제해도 그 표지와 타임라인이 \"폴더를 찾을 수 없음\"으로 프로젝트 목록에 남지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "모델을 불러오지 못한 뒤, 동영상 \"효과\"의 \"처리 다시 시도\"가 한 번에 작동합니다."
      },
      {
        "kind": "fixed",
        "text": "앱을 확대하거나 축소한 상태에서 짧은 대화에 메시지를 보내도 스크롤 막대가 나타나지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "Windows의 \"저장 공간\"이 작은 파일을 실제 크기로 계산하고, 오전 10시 전에 설치하지 못한 업데이트도 알려 줍니다."
      }
    ],
    "es": [
      {
        "kind": "fixed",
        "text": "OpenFilm vuelve a instalarse y actualizarse en Windows: el instalador de la 0.5.4 se detenía en \"15422/15425\" en todos los equipos y dejaba la versión que tenías."
      },
      {
        "kind": "improved",
        "text": "Cada conversación es independiente: tiene su propia línea de tiempo, su lienzo y su Cut, con su cabezal, su selección y sus pasos para deshacer, y una conversación nueva se abre en la pestaña nueva."
      },
      {
        "kind": "improved",
        "text": "Al ir a otra conversación, se muestra al instante tal como la dejaste, sin que el editor parpadee."
      },
      {
        "kind": "improved",
        "text": "Elige la línea de tiempo en la que trabaja el agente de una conversación con Editar esta en su pestaña; una línea de tiempo que creas o duplicas mientras trabaja sigue siendo tuya."
      },
      {
        "kind": "improved",
        "text": "Las pestañas de las líneas de tiempo muestran solo el agente de esta conversación, y su menú dice Editar esta, Mencionar en el chat, Nueva, Renombrar, Duplicar, Eliminar."
      },
      {
        "kind": "improved",
        "text": "La búsqueda de cada tienda de la Comunidad muestra los resultados justo debajo del campo mientras escribes."
      },
      {
        "kind": "improved",
        "text": "Un proyecto nuevo se abre sin parpadeos y, si no hay un editor de inicio elegido, una conversación nueva se abre en la pestaña nueva."
      },
      {
        "kind": "fixed",
        "text": "Los complementos y las habilidades de la Comunidad se instalan con conexiones lentas, y si una instalación falla se explica el motivo en tu idioma."
      },
      {
        "kind": "fixed",
        "text": "Al eliminar un proyecto, sus portadas y líneas de tiempo ya no se quedan en la lista de proyectos como \"Carpeta no encontrada\"."
      },
      {
        "kind": "fixed",
        "text": "Reintentar el procesamiento, en los Efectos de un vídeo, funciona a la primera tras un fallo al cargar un modelo."
      },
      {
        "kind": "fixed",
        "text": "Con la app ampliada o reducida, una conversación corta ya no muestra una barra de desplazamiento al enviar un mensaje."
      },
      {
        "kind": "fixed",
        "text": "En Windows, Almacenamiento cuenta los archivos pequeños por su tamaño real, y se avisa de una actualización que no se pudo instalar antes de las diez de la mañana."
      }
    ]
  }
};

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b` (x.y.z; a pre-release is older than its release). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const at = v.indexOf('-');
    return { parts: (at < 0 ? v : v.slice(0, at)).split('.').map((n) => Number(n) || 0), pre: at < 0 ? '' : v.slice(at + 1) };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return Math.sign(x.pre.localeCompare(y.pre, 'en', { numeric: true }));
}

/** This release's notes when `version` is this release, else null. */
export function releaseNotes(version: string, release: ReleaseNotes = RELEASE): ReleaseNotes | null {
  return compareVersions(release.version, version) === 0 ? release : null;
}

/** Said on the window to show this release's notes again (Settings → About, Developer's preview). */
export const WHATS_NEW_EVENT = 'openfilm:whats-new';
export function showWhatsNew(): void {
  window.dispatchEvent(new CustomEvent(WHATS_NEW_EVENT));
}
