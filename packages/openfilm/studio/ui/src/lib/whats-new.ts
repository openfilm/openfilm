/**
 * What this release brings, said to the person after an update, in every language Studio speaks (a release without them
 * all does not compile), grouped as new, improved and fixed. Only this release's: the dialog tells what the version now
 * running brings, and the changelog on GitHub keeps every release's.
 *
 * Written when a release is made (the release pull request), in place of the release before's: the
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
  "version": "0.6.1",
  "date": "2026-12-28",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Speak instead of typing: press the microphone in the composer. Settings → Services → Voice input can use a model on this computer instead."
      },
      {
        "kind": "new",
        "text": "While OpenFilm works, press Enter to add instructions or Option+Enter (Alt+Enter on Windows) to queue a request. The queue sits above the message box. With the box empty, repeat the shortcut to recall the last request."
      },
      {
        "kind": "new",
        "text": "A clip can have several layers of color, each for a shape, the people in the picture or one color. The new color board sets color, saturation and exposure in one place."
      },
      {
        "kind": "new",
        "text": "AI video eraser can remove an object from a short, steady clip on this computer. Compare the result with the original before you apply it."
      },
      {
        "kind": "new",
        "text": "Find and download models that run on this computer in Settings → Services → Local services, with the space and memory each one needs."
      },
      {
        "kind": "new",
        "text": "Claude Code, Codex, Cursor and other agents can make a whole film in OpenFilm: see MCP and command line in Settings."
      },
      {
        "kind": "new",
        "text": "Events have a page of their own, with their prizes, the time left and past winners."
      },
      {
        "kind": "new",
        "text": "Say where else your film can be watched, with links to Douyin, RedNote, Bilibili, YouTube and more. Tags are now written with # in the description."
      },
      {
        "kind": "new",
        "text": "Computer Use is off by default. Once connected, it can operate the desktop app you name. Connected tools and browser forms run without a prompt."
      },
      {
        "kind": "new",
        "text": "On Windows, new experimental connectors work with Unreal Engine, Unity, Houdini, Godot and After Effects. You can also export editable XML for Premiere Pro and search CapCut’s cloud catalog for effects and fonts."
      },
      {
        "kind": "improved",
        "text": "On a Mac with Apple silicon, edited footage exports about two to eight times as fast, with its color, effects and transitions."
      },
      {
        "kind": "improved",
        "text": "OpenFilm’s built-in agent runs commands as you without asking each time. You can still answer questions and review charges before generating a paid video."
      },
      {
        "kind": "improved",
        "text": "If an external agent makes no progress for 5 minutes, OpenFilm alerts you. The turn stops after 15 minutes of inactivity unless you choose “Keep waiting”."
      },
      {
        "kind": "improved",
        "text": "Chat shows one timeline at a time, with a switch under the film. Export there opens the full export window."
      },
      {
        "kind": "improved",
        "text": "Everything in Assets is kept in one folder and renamed right where its name stands, and a file’s details are easier to read."
      },
      {
        "kind": "improved",
        "text": "A film’s page in the Community keeps the film on the left, and its maker and the comments on the right."
      },
      {
        "kind": "improved",
        "text": "Files brought in together are placed by the numbers in their names, 2 before 10."
      },
      {
        "kind": "improved",
        "text": "When a chat reaches the model’s video limit, Continue carries the task into a new chat."
      },
      {
        "kind": "improved",
        "text": "With your own service, a picture or video it has accepted is not paid for twice when the download or the saving fails."
      },
      {
        "kind": "fixed",
        "text": "On Windows, a canvas, markers or Assets no longer lose what they had when another program holds their file for a moment."
      },
      {
        "kind": "fixed",
        "text": "OpenFilm no longer asks you to install ffmpeg when its own is only slow to start, as on Windows after an update."
      },
      {
        "kind": "fixed",
        "text": "Trimming, moving or deleting a shot next to a cross dissolve keeps the shots around it together."
      },
      {
        "kind": "fixed",
        "text": "Films no longer stay blank when OpenFilm was updated while it was open."
      },
      {
        "kind": "fixed",
        "text": "A film that opens on black no longer goes out with a black cover."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "说话代替打字：按下输入框里的麦克风就行。也可以在「设置 → 服务商 → 语音输入」里换成装在本机的模型。"
      },
      {
        "kind": "new",
        "text": "任务进行中，回车可补充要求，Option + 回车（Windows 用 Alt + 回车）可排队。队列按顺序显示在输入框上方。输入框为空时，按同一快捷键撤回最后一条。"
      },
      {
        "kind": "new",
        "text": "一个片段可以叠加多层调色，每层只作用于一个形状、画面里的人或某一种颜色。新增颜色板，色彩、饱和度和曝光在一处调。"
      },
      {
        "kind": "new",
        "text": "「AI 视频消除」可以在本机从一段较短、画面平稳的视频里去掉物体，先和原片对比，满意再用。"
      },
      {
        "kind": "new",
        "text": "在「设置 → 服务商 → 本地服务」里查找和下载能在本机运行的模型，每个需要多少空间和内存都写清楚了。"
      },
      {
        "kind": "new",
        "text": "Claude Code、Codex、Cursor 等其他智能体也能在 OpenFilm 里做完一整部片子：见设置里的「MCP 和命令行」。"
      },
      {
        "kind": "new",
        "text": "「活动」有了自己的页面：奖项、剩余时间和往期获奖者都在这里。"
      },
      {
        "kind": "new",
        "text": "分享到社区的影片可以附上抖音、小红书、B 站、YouTube 等平台的链接。标签直接在简介里用 # 写。"
      },
      {
        "kind": "new",
        "text": "「电脑操作」默认关闭，连接后可操作你指定的桌面应用。使用已连接的工具和提交网页表单时不再逐次弹窗。"
      },
      {
        "kind": "new",
        "text": "在 Windows 上，新增 Unreal Engine、Unity、Houdini、Godot 和 After Effects 的连接器（试验功能）。还可以为 Premiere Pro 导出可编辑的 XML 时间线，在 CapCut 云端搜索特效和字体。"
      },
      {
        "kind": "improved",
        "text": "在 Apple 芯片的 Mac 上，实拍素材剪成的片子导出快了约 2 到 8 倍，带调色、特效和转场的也一样。"
      },
      {
        "kind": "improved",
        "text": "内置智能体以你的身份运行命令，不再逐条弹窗。需要你做选择时会提问，付费生成视频前仍需你确认。"
      },
      {
        "kind": "improved",
        "text": "外部智能体连续 5 分钟没有进展时，OpenFilm 会提醒你。如果没有选择「继续等待」，连续 15 分钟没有进展时会自动停止本轮对话。"
      },
      {
        "kind": "improved",
        "text": "Chat 里一次只显示一条时间线，在影片下方切换。那里的「导出」会打开完整的导出窗口。"
      },
      {
        "kind": "improved",
        "text": "「资产」里的东西都放在同一个文件夹里，名字在原处就能改，文件详情也重新排过，更好读。"
      },
      {
        "kind": "improved",
        "text": "社区的影片页分成左右两边：左边看片，右边是作者和评论。"
      },
      {
        "kind": "improved",
        "text": "一起导入的多个文件按名字里的数字排好，2 在 10 前面。"
      },
      {
        "kind": "improved",
        "text": "对话里的视频数量到了模型上限时，点「继续」可以带着任务和进度换到新对话里接着做。"
      },
      {
        "kind": "improved",
        "text": "用自己的服务生成时，任务已被接受但下载或保存失败，重试会取回原来的结果，不会再付一次钱。"
      },
      {
        "kind": "fixed",
        "text": "在 Windows 上，画布、标记或「资产」的文件被其他程序短暂占用时，不会再丢失原来的内容。"
      },
      {
        "kind": "fixed",
        "text": "OpenFilm 自带的 ffmpeg 只是启动慢时（比如 Windows 上刚更新完），不会再让你去安装 ffmpeg。"
      },
      {
        "kind": "fixed",
        "text": "修剪、移动或删除叠化旁边的镜头时，相邻的镜头不会再散开。"
      },
      {
        "kind": "fixed",
        "text": "OpenFilm 开着时完成更新，影片不会再变成空白、要重启才恢复。"
      },
      {
        "kind": "fixed",
        "text": "开头是黑场的影片，发布时封面不会再是黑的。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "入力欄のマイクを押せば、話すだけで入力できます。「設定 → サービス → 音声入力」で、このコンピューター上のモデルにも切り替えられます。"
      },
      {
        "kind": "new",
        "text": "作業中は Enter で指示を追加し、Option+Enter（Windows は Alt+Enter）で次の依頼を予約できます。入力欄の上に順番が表示されます。入力欄が空のときに同じキーを押すと、最後の依頼を取り戻せます。"
      },
      {
        "kind": "new",
        "text": "1 つのクリップに色のレイヤーを重ね、図形の中、映っている人、特定の色だけに効かせられます。新しいボードでは、色、彩度、露出をまとめて調整できます。"
      },
      {
        "kind": "new",
        "text": "「AI動画消しゴム」で、短く手ぶれの少ない動画から、このコンピューター上で物を消せます。元の映像と見比べてから適用できます。"
      },
      {
        "kind": "new",
        "text": "「設定 → サービス → ローカルサービス」で、このコンピューターで動くモデルを探してダウンロードできます。必要な容量とメモリもわかります。"
      },
      {
        "kind": "new",
        "text": "Claude Code、Codex、Cursor など、ほかのエージェントからも OpenFilm で動画を最後まで作れます。設定の「MCP とコマンドライン」をご覧ください。"
      },
      {
        "kind": "new",
        "text": "イベントの専用ページができました。賞、残り時間、これまでの受賞者を見られます。"
      },
      {
        "kind": "new",
        "text": "コミュニティの動画に、Douyin、RedNote、Bilibili、YouTube などのリンクを添えられます。タグは説明文に # で書きます。"
      },
      {
        "kind": "new",
        "text": "「コンピューター操作」は初期状態ではオフです。接続すると指定したアプリを操作できます。接続済みツールの使用やウェブフォームの送信で毎回の確認はありません。"
      },
      {
        "kind": "new",
        "text": "Windows で、Unreal Engine、Unity、Houdini、Godot、After Effects と連携できるようになりました（試験機能）。Premiere Pro 用の編集可能な XML タイムラインを書き出したり、CapCut のクラウドでエフェクトやフォントを検索したりできます。"
      },
      {
        "kind": "improved",
        "text": "Apple シリコン搭載の Mac で、撮影素材を編集した動画の書き出しが約 2〜8 倍速くなりました。カラー、エフェクト、トランジション付きでも同様です。"
      },
      {
        "kind": "improved",
        "text": "内蔵エージェントは毎回確認せずにあなたの権限でコマンドを実行します。選択が必要なときは質問し、有料の動画生成前には確認を求めます。"
      },
      {
        "kind": "improved",
        "text": "外部エージェントに 5 分間進展がないと、OpenFilm が通知します。「待ち続ける」を選ばない限り、進展がないまま 15 分経つとそのターンは自動的に停止します。"
      },
      {
        "kind": "improved",
        "text": "Chat ではタイムラインを 1 つずつ表示し、動画の下で切り替えます。書き出しは、設定を選べるウィンドウが開きます。"
      },
      {
        "kind": "improved",
        "text": "「アセット」の中身が 1 つのフォルダーにまとまりました。名前はその場で変更でき、ファイルの詳細も見やすくなりました。"
      },
      {
        "kind": "improved",
        "text": "コミュニティの動画ページは、左に動画、右に作者とコメントという並びになりました。"
      },
      {
        "kind": "improved",
        "text": "まとめて読み込んだファイルは、名前の数字の順に並びます（2 は 10 の前）。"
      },
      {
        "kind": "improved",
        "text": "チャットがモデルの動画数の上限に達しても、「続ける」で作業を新しいチャットに引き継げます。"
      },
      {
        "kind": "improved",
        "text": "自分のサービスで受け付け済みの画像や動画は、ダウンロードや保存に失敗しても、二重に課金されません。"
      },
      {
        "kind": "fixed",
        "text": "Windows で、ほかのプログラムが一時的にファイルを使っていても、キャンバス、マーカー、アセットの内容が失われなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "内蔵の ffmpeg の起動が遅いだけのとき（Windows での更新直後など）に、インストールを求めなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "クロスディゾルブの隣のカットをトリム、移動、削除しても、前後のカットがずれなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "OpenFilm を開いたまま更新しても、動画が表示されなくなることはなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "冒頭が黒い動画を公開しても、カバーが真っ黒にならなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "입력창의 마이크를 누르고 말로 입력하세요. 설정 → 서비스 → 음성 입력에서 이 컴퓨터에 설치한 모델로 바꿀 수도 있습니다."
      },
      {
        "kind": "new",
        "text": "작업 중 Enter로 지시를 추가하고 Option+Enter(Windows에서는 Alt+Enter)로 요청을 대기열에 넣으세요. 입력란 위에 순서대로 표시됩니다. 입력란이 비었을 때 같은 단축키를 누르면 마지막 요청을 다시 편집할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "클립 하나에 색 레이어를 여러 개 쌓고, 도형 안이나 사람, 특정 색에만 적용할 수 있습니다. 새 보드에서는 색, 채도, 노출을 한곳에서 조절합니다."
      },
      {
        "kind": "new",
        "text": "‘AI 동영상 지우개’로 짧고 흔들림이 적은 영상에서 이 컴퓨터만으로 물체를 지울 수 있습니다. 원본과 비교한 뒤 적용하세요."
      },
      {
        "kind": "new",
        "text": "설정 → 서비스 → 로컬 서비스에서 이 컴퓨터에서 실행되는 모델을 찾아 내려받으세요. 필요한 저장 공간과 메모리도 표시됩니다."
      },
      {
        "kind": "new",
        "text": "Claude Code, Codex, Cursor 같은 다른 에이전트로도 OpenFilm에서 영상 한 편을 끝까지 만들 수 있습니다. 설정의 ‘MCP와 명령줄’을 확인하세요."
      },
      {
        "kind": "new",
        "text": "이벤트 전용 페이지가 생겼습니다. 상, 남은 시간, 지난 수상자를 볼 수 있습니다."
      },
      {
        "kind": "new",
        "text": "커뮤니티에 올린 영상에 Douyin, RedNote, Bilibili, YouTube 등의 링크를 달 수 있습니다. 태그는 설명에 #으로 적습니다."
      },
      {
        "kind": "new",
        "text": "컴퓨터 조작은 기본적으로 꺼져 있습니다. 연결하면 지정한 데스크톱 앱을 조작할 수 있습니다. 연결된 도구 사용이나 웹 양식 제출 시 매번 확인하지 않습니다."
      },
      {
        "kind": "new",
        "text": "Windows에서 Unreal Engine, Unity, Houdini, Godot, After Effects와 연결할 수 있습니다(실험 기능). Premiere Pro용 편집 가능한 XML 타임라인을 내보내고 CapCut 클라우드에서 효과와 글꼴을 검색할 수도 있습니다."
      },
      {
        "kind": "improved",
        "text": "Apple 실리콘 Mac에서 촬영본을 편집한 영상을 약 2~8배 빠르게 내보냅니다. 색 보정, 효과, 전환이 있어도 마찬가지입니다."
      },
      {
        "kind": "improved",
        "text": "내장 에이전트는 매번 묻지 않고 사용자 권한으로 명령을 실행합니다. 선택이 필요하면 질문하고 유료 동영상을 생성하기 전에 확인을 요청합니다."
      },
      {
        "kind": "improved",
        "text": "외부 에이전트가 5분 동안 작업을 진행하지 않으면 OpenFilm이 알려 줍니다. ‘계속 기다리기’를 선택하지 않으면 진행이 없는 시간이 15분에 이르렀을 때 이번 요청이 자동으로 중지됩니다."
      },
      {
        "kind": "improved",
        "text": "Chat은 타임라인을 한 번에 하나씩 보여 주며, 영상 아래에서 바꿀 수 있습니다. 내보내기를 누르면 전체 내보내기 창이 열립니다."
      },
      {
        "kind": "improved",
        "text": "에셋의 모든 항목이 폴더 하나에 모이고, 이름은 그 자리에서 바로 바꿀 수 있으며, 파일 정보도 보기 쉬워졌습니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티의 영상 페이지는 왼쪽에 영상, 오른쪽에 만든 사람과 댓글을 보여 줍니다."
      },
      {
        "kind": "improved",
        "text": "함께 가져온 파일은 이름의 숫자 순서대로 놓입니다. 2가 10보다 앞에 옵니다."
      },
      {
        "kind": "improved",
        "text": "대화가 모델의 영상 개수 한도에 이르면, 계속을 눌러 새 대화에서 작업을 이어 갈 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "내 서비스가 이미 접수한 이미지나 영상은 다운로드나 저장에 실패해도 비용이 두 번 청구되지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 다른 프로그램이 파일을 잠시 사용 중이어도 캔버스, 마커, 에셋의 내용이 사라지지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "내장 ffmpeg가 느리게 시작될 뿐인데(예: Windows에서 업데이트 직후) ffmpeg를 설치하라고 하지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "크로스 디졸브 옆의 컷을 자르거나 옮기거나 지워도 주변 컷이 흐트러지지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "OpenFilm을 켜 둔 채 업데이트해도 영상이 빈 화면으로 남지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "검은 화면으로 시작하는 영상을 게시해도 커버가 검게 나오지 않습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Habla en vez de escribir: pulsa el micrófono del cuadro de mensaje. En Ajustes → Servicios → Entrada por voz puedes usar un modelo de este ordenador."
      },
      {
        "kind": "new",
        "text": "Mientras trabaja OpenFilm, pulsa Intro para añadir instrucciones u Opción+Intro (Alt+Intro en Windows) para poner una petición en la cola que aparece sobre el cuadro de texto. Con el cuadro vacío, repite el atajo para recuperar la última petición."
      },
      {
        "kind": "new",
        "text": "Un clip puede tener varias capas de color, cada una para una forma, las personas de la imagen o un solo color. El nuevo tablero reúne color, saturación y exposición."
      },
      {
        "kind": "new",
        "text": "El borrador de vídeo con IA quita un objeto de un clip corto y estable en este ordenador. Compara el resultado con el original antes de aplicarlo."
      },
      {
        "kind": "new",
        "text": "En Ajustes → Servicios → Servicios locales puedes buscar y descargar modelos que funcionan en este ordenador, con el espacio y la memoria que necesitan."
      },
      {
        "kind": "new",
        "text": "Claude Code, Codex, Cursor y otros agentes pueden hacer una película entera en OpenFilm: mira MCP y línea de comandos en Ajustes."
      },
      {
        "kind": "new",
        "text": "Los eventos tienen su propia página, con los premios, el tiempo que queda y los ganadores anteriores."
      },
      {
        "kind": "new",
        "text": "Indica dónde más se puede ver tu película, con enlaces a Douyin, RedNote, Bilibili, YouTube y otros. Las etiquetas se escriben con # en la descripción."
      },
      {
        "kind": "new",
        "text": "El control del ordenador viene desactivado. Al conectarlo, puede manejar la aplicación que indiques. Los agentes pueden usar las herramientas conectadas y enviar formularios web sin pedir permiso cada vez."
      },
      {
        "kind": "new",
        "text": "En Windows, nuevos conectores experimentales funcionan con Unreal Engine, Unity, Houdini, Godot y After Effects. También puedes exportar secuencias XML editables para Premiere Pro y buscar efectos y fuentes en la nube de CapCut."
      },
      {
        "kind": "improved",
        "text": "En un Mac con chip de Apple, el metraje editado se exporta entre dos y ocho veces más rápido, con su color, efectos y transiciones."
      },
      {
        "kind": "improved",
        "text": "El agente integrado de OpenFilm ejecuta comandos con tus permisos sin pedir confirmación cada vez. Te pregunta cuando necesita una decisión y pide tu aprobación antes de generar un vídeo de pago."
      },
      {
        "kind": "improved",
        "text": "Si un agente externo no avanza durante 5 minutos, OpenFilm te avisa. El turno se detiene tras 15 minutos de inactividad, salvo que elijas «Seguir esperando»."
      },
      {
        "kind": "improved",
        "text": "Chat muestra una línea de tiempo cada vez, con un selector bajo la película. Exportar abre allí la ventana de exportación completa."
      },
      {
        "kind": "improved",
        "text": "Todo lo de Recursos está en una sola carpeta y se renombra donde aparece su nombre. Los detalles de cada archivo se leen mejor."
      },
      {
        "kind": "improved",
        "text": "La página de una película en la Comunidad deja la película a la izquierda, y a su autor y los comentarios a la derecha."
      },
      {
        "kind": "improved",
        "text": "Los archivos que se importan juntos se colocan por el número de su nombre: el 2 antes que el 10."
      },
      {
        "kind": "improved",
        "text": "Cuando un chat llega al límite de vídeos del modelo, Continuar lleva la tarea a un chat nuevo."
      },
      {
        "kind": "improved",
        "text": "Con tu propio servicio, una imagen o un vídeo ya aceptado no se paga dos veces si falla la descarga o el guardado."
      },
      {
        "kind": "fixed",
        "text": "En Windows, un lienzo, los marcadores o Recursos ya no pierden su contenido cuando otro programa ocupa su archivo un momento."
      },
      {
        "kind": "fixed",
        "text": "OpenFilm ya no pide instalar ffmpeg cuando el suyo solo tarda en arrancar, como en Windows tras una actualización."
      },
      {
        "kind": "fixed",
        "text": "Recortar, mover o borrar un plano junto a un fundido encadenado ya no separa los planos de al lado."
      },
      {
        "kind": "fixed",
        "text": "Las películas ya no se quedan en blanco si OpenFilm se actualiza mientras está abierto."
      },
      {
        "kind": "fixed",
        "text": "Una película que empieza en negro ya no se publica con una portada negra."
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
