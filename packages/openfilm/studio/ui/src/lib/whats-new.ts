/**
 * What this release brings, said to the person after an update, in every language Studio speaks (a release without them
 * all does not compile), grouped as new, improved and fixed. Only this release's: the dialog tells what the version now
 * running brings, and the changelog on GitHub keeps every release's.
 *
 * Written when a release is made (the release pull request), in place of the release before's: the
 * changesets say everything that changed, for the changelog; these say every change a person would notice, in their
 * words, one entry each (at most 24). Give each a short title and an icon name from marks.ts when useful.
 * A version without notes fails the tests (whats-new.test.ts).
 *
 * After an update they appear once (Studio's prefs keep `seenVersion`). A new install shows none: there is nothing it
 * was updated from.
 */
import type { Language } from '@/i18n';

export type NoteKind = 'new' | 'improved' | 'fixed';
export interface ReleaseNote { kind: NoteKind; icon?: string; title?: string; text: string }
export interface ReleaseNotes { version: string; date: string; notes: Record<Language, ReleaseNote[]> }

export const RELEASE: ReleaseNotes = {
  "version": "1.0.0",
  "date": "2027-01-01",
  "notes": {
    "en": [
      {
        "kind": "new",
        "icon": "film",
        "title": "Private screenings",
        "text": "Choose a film on this computer and send it with a private link, a password too if you like. Nothing is published, and you can take the link back."
      },
      {
        "kind": "new",
        "icon": "folder",
        "title": "File packs in the Community",
        "text": "Share photos, clips and sounds together, folders and all. Look through a pack before you save it."
      },
      {
        "kind": "new",
        "icon": "message",
        "title": "Queue your next message",
        "text": "While the agent is working, write what comes next and queue it. It goes out after the current reply, and you can take it back until then."
      },
      {
        "kind": "new",
        "icon": "sparkles",
        "title": "AtomCode in Chat",
        "text": "Chat can now work with AtomCode. Install it under Settings → Agents."
      },
      {
        "kind": "new",
        "icon": "sliders",
        "title": "Apple hardware only",
        "text": "On a Mac with Apple silicon, an export can be held to the computer’s own video hardware. Find it under Advanced."
      },
      {
        "kind": "improved",
        "icon": "globe",
        "title": "A tidier Browser",
        "text": "Web pages stay out of the way when you switch to Cut or another project, and come back where you left them. Google sign-in is in the toolbar menu."
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "Closer timing in Chinese and Japanese",
        "text": "Captions and word-by-word cuts follow where each word was heard."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Faster animated graphics on Windows",
        "text": "Films with moving SVG graphics export faster, over video too."
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "Press Space to look",
        "text": "In Assets, press Space on a file to see it large."
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "Contests show their dates",
        "text": "See when entries close, when judging ends and when results come out. Entries are shown once the results are published."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Festival films up to 4 GB",
        "text": "Entries and private screenings take videos up to 4 GB, the same as films in the Community."
      },
      {
        "kind": "fixed",
        "icon": "music",
        "title": "Your own sounds and music",
        "text": "Files you bring into Assets show up at once, even offline. You can drop audio or whole folders in."
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "Publishing with your own fonts",
        "text": "A title set in a font only your computer has no longer stops a film from being published. Another font stands in where it is missing."
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "Projects that open slowly",
        "text": "OpenFilm waits for a slow project instead of asking you again and again to skip the preview."
      },
      {
        "kind": "fixed",
        "icon": "user",
        "title": "Cutouts in Jianying and CapCut drafts",
        "text": "A person cut out of a moving shot now exports to a draft, and as a single clip."
      },
      {
        "kind": "fixed",
        "icon": "sun",
        "title": "HDR footage with effects",
        "text": "HDR clips and stills no longer turn too bright when you retouch a face or add an effect."
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "Captions that match the export",
        "text": "Export part of a film and its sound and subtitle file fit it exactly. If a caption file is missing, you are told before it starts."
      },
      {
        "kind": "fixed",
        "icon": "layers",
        "title": "Compound clips stay in step",
        "text": "Copies of a compound clip keep each picture with its own sound when you break them apart."
      },
      {
        "kind": "fixed",
        "icon": "tag",
        "title": "Settings and tags are kept",
        "text": "Your settings, presets, tags and collections stay safe when a file is damaged or two windows save at once."
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "Community covers",
        "text": "Posters that came down half finished or green repair themselves."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Jimeng sign-in",
        "text": "The Jimeng connector signs in again. If you connected it before, reconnect it once."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "icon": "film",
        "title": "私人放映",
        "text": "选一部电脑里的影片，就能生成一条放映链接发给家人朋友，还可以加密码。影片不会公开，链接随时能收回。"
      },
      {
        "kind": "new",
        "icon": "folder",
        "title": "社区文件包",
        "text": "图片、视频和音频可以打包分享，分好的文件夹也会保留。别人的文件包可以先看再保存。"
      },
      {
        "kind": "new",
        "icon": "message",
        "title": "排队发送下一条",
        "text": "智能体还在干活时，可以先把下一句写好排队，等这次回复结束再发出去，发出前能撤回。"
      },
      {
        "kind": "new",
        "icon": "sparkles",
        "title": "对话支持 AtomCode",
        "text": "对话里可以选用 AtomCode 了，在设置的智能体页面安装。"
      },
      {
        "kind": "new",
        "icon": "sliders",
        "title": "仅苹果硬件导出",
        "text": "M 系列芯片的 Mac 可以指定只用苹果硬件编码，选项在导出的高级设置里。"
      },
      {
        "kind": "improved",
        "icon": "globe",
        "title": "浏览器更干净",
        "text": "切到剪辑或其他项目时，网页会一起收起，回来还在原来的位置。工具栏菜单里可以登录 Google。"
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "中文字幕对得更准",
        "text": "中文和日文的逐字字幕、按字剪辑，都会跟着每个字实际说出的时间走。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Windows 导出动画图形更快",
        "text": "带 SVG 动画图形的影片导出更快，叠在视频上也一样。"
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "按空格看大图",
        "text": "在资产里选中文件，按一下空格就能放大预览。"
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "活动日程更清楚",
        "text": "活动页会写明截稿、评审和公布结果的时间，参赛作品在结果公布后展示。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "活动影片放宽到 4 GB",
        "text": "活动投稿和私人放映的视频最大可到 4 GB，和社区影片一样。"
      },
      {
        "kind": "fixed",
        "icon": "music",
        "title": "导入的音效和音乐都能看到了",
        "text": "导入资产的音效和音乐会马上显示，没联网也一样。音频文件和整个文件夹都可以直接拖进去。"
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "用了本机字体也能发布",
        "text": "影片用了只装在你电脑上的字体，不会再发布失败。别人的电脑没有这款字体时，会换成备用字体显示。"
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "打开慢的项目不再反复弹窗",
        "text": "项目加载较慢时会耐心等它打开，不再一遍遍提示跳过预览。"
      },
      {
        "kind": "fixed",
        "icon": "user",
        "title": "抠像能导出剪映草稿了",
        "text": "做过抠像跟踪的视频，导出剪映、CapCut 草稿或单个片段时不再失败，原来的项目直接重新导出即可。"
      },
      {
        "kind": "fixed",
        "icon": "sun",
        "title": "HDR 加效果不再过曝",
        "text": "HDR 视频和图片加美颜或其他效果时，不会再变得过亮。"
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "导出片段时字幕对得上",
        "text": "只导出一段时，声音和字幕文件会和画面对齐。字幕文件找不到时，开始导出前就会告诉你。"
      },
      {
        "kind": "fixed",
        "icon": "layers",
        "title": "拆开复合片段不再串声音",
        "text": "复制过的复合片段拆开后，每个画面还是连着自己的声音。"
      },
      {
        "kind": "fixed",
        "icon": "tag",
        "title": "设置和标签不再丢",
        "text": "文件损坏，或两个窗口同时保存时，你的设置、预设、标签和收藏都会保住。"
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "社区封面自动修好",
        "text": "没下载完整、显示成绿色的封面会自动恢复。"
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "即梦可以登录了",
        "text": "即梦连接器恢复登录。之前连接过的，请重新连接一次。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "icon": "film",
        "title": "プライベート上映",
        "text": "このパソコンの作品を選ぶと、非公開の上映リンクを送れます。パスワードも付けられ、リンクはいつでも取り消せます。"
      },
      {
        "kind": "new",
        "icon": "folder",
        "title": "コミュニティのファイルパック",
        "text": "写真、動画、音声をフォルダごとまとめて共有できます。保存する前に中身も見られます。"
      },
      {
        "kind": "new",
        "icon": "message",
        "title": "次のメッセージを予約",
        "text": "エージェントの作業中に次の指示を書いて送信予約できます。今の返信が終わると送られ、それまでは取り消せます。"
      },
      {
        "kind": "new",
        "icon": "sparkles",
        "title": "チャットで AtomCode",
        "text": "チャットで AtomCode を使えます。設定のエージェントからインストールできます。"
      },
      {
        "kind": "new",
        "icon": "sliders",
        "title": "Apple ハードウェアのみで書き出し",
        "text": "Apple シリコンの Mac では、書き出しを Apple ハードウェアだけに限定できます。詳細設定から選べます。"
      },
      {
        "kind": "improved",
        "icon": "globe",
        "title": "ブラウザがすっきり",
        "text": "カットや別のプロジェクトに移ると Web ページも隠れ、戻ると元の場所から続けられます。Google へのログインはツールバーのメニューから。"
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "日本語と中国語の字幕がより正確に",
        "text": "字幕も単語ごとのカットも、実際に話された位置に合います。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Windows でアニメーション図形の書き出しが高速に",
        "text": "動く SVG を使った作品を、動画に重ねた場合も速く書き出せます。"
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "スペースキーで確認",
        "text": "アセットでファイルを選び、スペースキーを押すと大きく表示されます。"
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "コンテストの日程を表示",
        "text": "応募の締め切り、審査、結果発表の日時が分かります。応募作品は結果発表後に公開されます。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "フェスティバルの動画は 4 GB まで",
        "text": "応募作品とプライベート上映の動画は、コミュニティの作品と同じ 4 GB まで送れます。"
      },
      {
        "kind": "fixed",
        "icon": "music",
        "title": "読み込んだ効果音と音楽",
        "text": "アセットに読み込んだ音は、オフラインでもすぐに表示されます。音声ファイルやフォルダごとのドロップもできます。"
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "手元のフォントを使った作品の公開",
        "text": "自分のパソコンにしかないフォントを使っても、公開に失敗しなくなりました。フォントがない環境では代わりのフォントで表示します。"
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "開くのに時間がかかるプロジェクト",
        "text": "読み込みが遅いプロジェクトは開くまで待ちます。プレビューを省くか何度も聞かれなくなりました。"
      },
      {
        "kind": "fixed",
        "icon": "user",
        "title": "切り抜きを剪映と CapCut の下書きへ",
        "text": "動きを追って切り抜いた映像も、下書きや単独クリップとして書き出せます。"
      },
      {
        "kind": "fixed",
        "icon": "sun",
        "title": "エフェクト付きの HDR",
        "text": "HDR の映像や写真に美肌などのエフェクトをかけても、明るくなりすぎません。"
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "書き出しに合う字幕",
        "text": "一部だけ書き出しても、音声と字幕ファイルがぴったり合います。字幕ファイルがない場合は開始前にお知らせします。"
      },
      {
        "kind": "fixed",
        "icon": "layers",
        "title": "複合クリップの音がずれない",
        "text": "複製した複合クリップを分解しても、映像とその音声の組み合わせが保たれます。"
      },
      {
        "kind": "fixed",
        "icon": "tag",
        "title": "設定とタグを守る",
        "text": "ファイルが壊れたときや二つのウィンドウが同時に保存したときも、設定、プリセット、タグ、コレクションは残ります。"
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "コミュニティのカバー",
        "text": "途中で切れたり緑色になったりしたカバーは自動で直ります。"
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "即夢へのログイン",
        "text": "即夢コネクタに再びログインできます。以前つないだ方は、一度つなぎ直してください。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "icon": "film",
        "title": "비공개 상영",
        "text": "이 컴퓨터의 영상을 골라 비공개 상영 링크로 보낼 수 있습니다. 비밀번호를 걸 수 있고, 링크는 언제든 취소할 수 있습니다."
      },
      {
        "kind": "new",
        "icon": "folder",
        "title": "커뮤니티 파일 팩",
        "text": "사진, 영상, 소리를 폴더째 묶어 공유할 수 있습니다. 저장하기 전에 내용을 미리 볼 수 있습니다."
      },
      {
        "kind": "new",
        "icon": "message",
        "title": "다음 메시지 대기열에 넣기",
        "text": "에이전트가 작업하는 동안 다음 메시지를 대기열에 넣을 수 있습니다. 현재 답변이 끝나면 전송되며, 그 전에는 취소할 수 있습니다."
      },
      {
        "kind": "new",
        "icon": "sparkles",
        "title": "채팅에서 AtomCode",
        "text": "이제 채팅에서 AtomCode를 사용할 수 있습니다. 설정의 에이전트에서 설치하세요."
      },
      {
        "kind": "new",
        "icon": "sliders",
        "title": "Apple 하드웨어만으로 내보내기",
        "text": "Apple 칩 Mac에서는 Apple 하드웨어만 사용해 내보낼 수 있습니다. 고급 설정에서 선택하세요."
      },
      {
        "kind": "improved",
        "icon": "globe",
        "title": "더 깔끔해진 브라우저",
        "text": "컷이나 다른 프로젝트로 이동하면 웹페이지도 함께 숨겨지고, 돌아오면 보던 곳에서 이어집니다. Google 로그인은 도구 막대 메뉴에 있습니다."
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "중국어·일본어 자막 타이밍 개선",
        "text": "자막과 단어별 컷이 실제로 말한 시점에 맞습니다."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Windows에서 더 빠른 애니메이션 그래픽",
        "text": "움직이는 SVG 그래픽이 있는 영상을 더 빠르게 내보냅니다. 영상 위에 겹친 경우도 마찬가지입니다."
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "스페이스 키로 크게 보기",
        "text": "에셋에서 파일을 선택하고 스페이스 키를 누르면 크게 볼 수 있습니다."
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "공모전 일정 표시",
        "text": "접수 마감, 심사, 결과 발표 일정을 볼 수 있습니다. 출품작은 결과 발표 후에 공개됩니다."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "페스티벌 영상은 4 GB까지",
        "text": "출품작과 비공개 상영 영상도 커뮤니티 작품과 똑같이 4 GB까지 보낼 수 있어요."
      },
      {
        "kind": "fixed",
        "icon": "music",
        "title": "가져온 효과음과 음악",
        "text": "에셋에 가져온 소리는 오프라인에서도 바로 보여요. 오디오 파일이나 폴더를 통째로 끌어다 놓아도 돼요."
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "내 컴퓨터 글꼴을 쓴 영상 게시",
        "text": "내 컴퓨터에만 있는 글꼴을 써도 게시가 실패하지 않아요. 글꼴이 없는 곳에서는 대체 글꼴로 보여요."
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "여는 데 오래 걸리는 프로젝트",
        "text": "불러오기가 느린 프로젝트는 열릴 때까지 기다립니다. 미리보기를 건너뛸지 반복해서 묻지 않습니다."
      },
      {
        "kind": "fixed",
        "icon": "user",
        "title": "Jianying·CapCut 초안의 배경 제거",
        "text": "움직임을 추적해 배경을 제거한 영상도 초안이나 단일 클립으로 내보낼 수 있습니다."
      },
      {
        "kind": "fixed",
        "icon": "sun",
        "title": "효과를 적용한 HDR",
        "text": "HDR 영상과 사진에 얼굴 보정이나 효과를 적용해도 지나치게 밝아지지 않습니다."
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "내보낸 구간에 맞는 자막",
        "text": "일부만 내보내도 소리와 자막 파일이 정확히 맞습니다. 자막 파일이 없으면 시작하기 전에 알려 드립니다."
      },
      {
        "kind": "fixed",
        "icon": "layers",
        "title": "복합 클립의 소리 연결 유지",
        "text": "복사한 복합 클립을 분리해도 각 영상이 자기 소리와 연결된 상태로 남습니다."
      },
      {
        "kind": "fixed",
        "icon": "tag",
        "title": "설정과 태그 보호",
        "text": "파일이 손상되거나 두 창이 동시에 저장해도 설정, 프리셋, 태그, 모음이 유지됩니다."
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "커뮤니티 표지",
        "text": "다운로드가 중단되었거나 초록색으로 보이던 표지가 자동으로 복구됩니다."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Jimeng 로그인",
        "text": "Jimeng 커넥터에 다시 로그인할 수 있습니다. 이전에 연결했다면 한 번 다시 연결하세요."
      }
    ],
    "es": [
      {
        "kind": "new",
        "icon": "film",
        "title": "Proyecciones privadas",
        "text": "Elige un vídeo de este ordenador y envíalo con un enlace privado, con contraseña si quieres. No se publica y puedes retirar el enlace."
      },
      {
        "kind": "new",
        "icon": "folder",
        "title": "Paquetes de archivos en la comunidad",
        "text": "Comparte fotos, clips y sonidos juntos, con sus carpetas. Puedes ver un paquete antes de guardarlo."
      },
      {
        "kind": "new",
        "icon": "message",
        "title": "Deja en cola el siguiente mensaje",
        "text": "Mientras el agente trabaja, escribe lo siguiente y ponlo en cola. Se envía al acabar la respuesta y hasta entonces puedes recuperarlo."
      },
      {
        "kind": "new",
        "icon": "sparkles",
        "title": "AtomCode en el chat",
        "text": "El chat ya funciona con AtomCode. Instálalo en los ajustes de agentes."
      },
      {
        "kind": "new",
        "icon": "sliders",
        "title": "Solo hardware de Apple",
        "text": "En un Mac con chip de Apple, puedes exportar solo con el hardware de Apple. Está en los ajustes avanzados."
      },
      {
        "kind": "improved",
        "icon": "globe",
        "title": "Un navegador más ordenado",
        "text": "Al pasar a Cut o a otro proyecto, las páginas se ocultan y luego vuelven donde estaban. El acceso a Google está en el menú de la barra."
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "Mejor sincronía en chino y japonés",
        "text": "Los subtítulos y los cortes por palabra siguen el momento en que se dijo cada una."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Gráficos animados más rápidos en Windows",
        "text": "Los vídeos con gráficos SVG en movimiento se exportan antes, también sobre vídeo."
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "Pulsa Espacio para ver",
        "text": "En Recursos, elige un archivo y pulsa Espacio para verlo en grande."
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "Los concursos muestran sus fechas",
        "text": "Consulta el cierre, la evaluación y los resultados. Las obras se muestran cuando se publican los resultados."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Películas del festival de hasta 4 GB",
        "text": "Las participaciones y las proyecciones privadas admiten vídeos de hasta 4 GB, igual que las películas de la Comunidad."
      },
      {
        "kind": "fixed",
        "icon": "music",
        "title": "Tus propios sonidos y música",
        "text": "Los archivos que traes a Recursos aparecen al momento, también sin conexión. Puedes soltar audio o carpetas enteras."
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "Publicar con tus propias fuentes",
        "text": "Un título con una fuente que solo tiene tu ordenador ya no impide publicar la película. Donde falte, se usa otra fuente."
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "Proyectos que tardan en abrir",
        "text": "OpenFilm espera a que se abran, sin preguntarte una y otra vez si quieres omitir la vista previa."
      },
      {
        "kind": "fixed",
        "icon": "user",
        "title": "Recortes en borradores de Jianying y CapCut",
        "text": "Una persona recortada de un plano en movimiento ya se exporta a un borrador o como clip suelto."
      },
      {
        "kind": "fixed",
        "icon": "sun",
        "title": "HDR con efectos",
        "text": "Los clips y fotos HDR ya no quedan demasiado claros al retocar una cara o añadir un efecto."
      },
      {
        "kind": "fixed",
        "icon": "captions",
        "title": "Subtítulos que encajan",
        "text": "Al exportar una parte, el sonido y los subtítulos coinciden. Si falta un archivo de subtítulos, se avisa antes de empezar."
      },
      {
        "kind": "fixed",
        "icon": "layers",
        "title": "Clips compuestos con su sonido",
        "text": "Al separar copias de un clip compuesto, cada imagen conserva su propio sonido."
      },
      {
        "kind": "fixed",
        "icon": "tag",
        "title": "Ajustes y etiquetas a salvo",
        "text": "Tus ajustes, preajustes, etiquetas y colecciones se conservan aunque un archivo se dañe o dos ventanas guarden a la vez."
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "Portadas de la comunidad",
        "text": "Las portadas incompletas o verdes se reparan solas."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Acceso a Jimeng",
        "text": "El conector de Jimeng vuelve a iniciar sesión. Si ya lo tenías, conéctalo de nuevo una vez."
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
