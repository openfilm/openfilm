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
  "version": "0.5.7",
  "date": "2026-12-14",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Export the selected clips of a timeline as separate files with Export source clips: MP4 for video and WAV for audio, each cut at its source in and out points."
      },
      {
        "kind": "new",
        "text": "Close the timelines to the left or right of a tab, or all the others, and reopen a closed timeline from the + menu."
      },
      {
        "kind": "new",
        "text": "A skill you ask the agent to make goes in your own skills, so every project has it. A project’s skill can join them with Move to your skills on its page."
      },
      {
        "kind": "improved",
        "text": "Hold Alt (Option on a Mac) and turn the mouse wheel to zoom the timeline, or hold Shift to scroll it sideways. This replaces the Scroll timeline horizontally setting."
      },
      {
        "kind": "improved",
        "text": "Splitting a caption with Enter keeps its word art on both parts, and Backspace at the start of a caption joins it to the one before."
      },
      {
        "kind": "improved",
        "text": "On Windows and Linux, closing OpenFilm during an export keeps its finished parts, and the next export with the same settings continues from them."
      },
      {
        "kind": "improved",
        "text": "On Windows, exports use NVIDIA, Intel or AMD hardware encoding when they can, and move on to another encoder when one is busy."
      },
      {
        "kind": "improved",
        "text": "On Windows, exports stay within your computer’s memory. They don’t start when memory is critically low, and stop with a message if it runs out."
      },
      {
        "kind": "improved",
        "text": "Video exports encoded on the processor finish sooner. Their files are slightly larger."
      },
      {
        "kind": "improved",
        "text": "On Mac and Windows, exports of films longer than a minute reuse repeated shots."
      },
      {
        "kind": "improved",
        "text": "In the Mac app, High quality MP4 exports have 256 kb/s audio instead of 192 kb/s."
      },
      {
        "kind": "improved",
        "text": "HEIC photos keep their orientation in exports, including mirrored ones, and become PNG files in editing projects."
      },
      {
        "kind": "improved",
        "text": "An export you start while OpenFilm is still getting ready waits for it instead of failing."
      },
      {
        "kind": "improved",
        "text": "Community opens on Featured, and its home page shows up to 10 featured films followed by the newest."
      },
      {
        "kind": "improved",
        "text": "A Community film’s new cover appears on its card and page right away. Publishing waits for a cover that is still rendering."
      },
      {
        "kind": "improved",
        "text": "In the Mac app, CapCut draft exports tell you which drafts folder they use and how to change it."
      },
      {
        "kind": "improved",
        "text": "Manage skills in the chat’s / list, and Review and allow on a project’s skills notice, open your own skills in the Library."
      },
      {
        "kind": "fixed",
        "text": "The viewer no longer gets stuck on its loading screen for clips with a LUT."
      },
      {
        "kind": "fixed",
        "text": "If a conversation stays blank after you switch to it, OpenFilm draws it again or reloads it."
      },
      {
        "kind": "fixed",
        "text": "If a clip runs past the end of its file, the export names the clip and the file to fix."
      },
      {
        "kind": "fixed",
        "text": "Editing project and draft exports no longer overwrite files whose names differ only in capitalization."
      },
      {
        "kind": "fixed",
        "text": "Fractional and slowed clips are timed correctly in Final Cut Pro projects, and Blender and Kdenlive projects link their audio more reliably."
      },
      {
        "kind": "fixed",
        "text": "On Windows, a damaged video file stops the export with an error instead of leaving a frozen frame in it."
      },
      {
        "kind": "fixed",
        "text": "Finding an ElevenLabs voice from a long description no longer fails with too many search terms."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "选中时间线上的片段，用「导出素材片段」把它们分别导出为文件：视频是 MP4，音频是 WAV，每段按源素材的入点和出点截取。"
      },
      {
        "kind": "new",
        "text": "可以一次关闭左侧、右侧或其它时间线，关掉的时间线可以在「+」菜单里重新打开。"
      },
      {
        "kind": "new",
        "text": "让智能体做的技能会存进你自己的技能，每个项目都能用。项目里的技能也可以在它的页面上用「移到我的技能」移过去。"
      },
      {
        "kind": "improved",
        "text": "按住 Alt（Mac 上是 Option）滚动鼠标滚轮可以缩放时间轴，按住 Shift 则横向滚动。原来的「横向滚动时间轴」设置已移除。"
      },
      {
        "kind": "improved",
        "text": "用 Enter 拆分字幕时两段都保留花字，在字幕开头按 Backspace 会和上一条合并。"
      },
      {
        "kind": "improved",
        "text": "在 Windows 和 Linux 上，导出途中关闭 OpenFilm 也会保留已完成的部分，下次用同样的设置导出时接着用。"
      },
      {
        "kind": "improved",
        "text": "在 Windows 上，导出会尽量使用 NVIDIA、Intel 或 AMD 的硬件编码，一个编码器忙时自动换另一个。"
      },
      {
        "kind": "improved",
        "text": "在 Windows 上，导出会控制内存占用：内存严重不足时不会开始，中途内存耗尽会停下并提示。"
      },
      {
        "kind": "improved",
        "text": "用处理器编码的视频导出更快了，文件会稍大一些。"
      },
      {
        "kind": "improved",
        "text": "在 Mac 和 Windows 上，导出一分钟以上的影片时会复用重复的镜头。"
      },
      {
        "kind": "improved",
        "text": "在 Mac 应用里，「高」画质 MP4 导出的音频从 192 kb/s 提高到 256 kb/s。"
      },
      {
        "kind": "improved",
        "text": "导出时 HEIC 照片保留拍摄方向，镜像的也一样；导出剪辑工程时会转成 PNG。"
      },
      {
        "kind": "improved",
        "text": "OpenFilm 还在准备时就开始的导出，会等它准备好，不会直接失败。"
      },
      {
        "kind": "improved",
        "text": "社区默认显示「精选」，首页最多展示 10 部精选影片，后面接着最新影片。"
      },
      {
        "kind": "improved",
        "text": "社区影片换了封面后，卡片和影片页马上显示新封面。封面还在生成时，发布会等它完成。"
      },
      {
        "kind": "improved",
        "text": "在 Mac 应用里导出 CapCut 草稿时，会提示草稿存到哪个文件夹，以及怎么更改。"
      },
      {
        "kind": "improved",
        "text": "聊天 / 列表里的「管理技能」和项目技能提示里的「查看并允许」，都会打开资源库里你自己的技能。"
      },
      {
        "kind": "fixed",
        "text": "带 LUT 的片段不会再让播放器卡在加载画面。"
      },
      {
        "kind": "fixed",
        "text": "切换对话后画面一直空白时，OpenFilm 会重新绘制，必要时重新加载。"
      },
      {
        "kind": "fixed",
        "text": "片段超出源文件末尾时，导出会指出需要调整的片段和文件。"
      },
      {
        "kind": "fixed",
        "text": "导出剪辑工程和草稿时，不会再覆盖只有大小写不同的文件。"
      },
      {
        "kind": "fixed",
        "text": "Final Cut Pro 工程里帧数带小数和变速的片段计时正确，Blender 和 Kdenlive 工程的声音链接更可靠。"
      },
      {
        "kind": "fixed",
        "text": "在 Windows 上，视频文件损坏时，导出会停下并报错，不会留下卡住的画面。"
      },
      {
        "kind": "fixed",
        "text": "用较长的描述找 ElevenLabs 声音时，不会再因为搜索词太多而失败。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "タイムラインで選んだクリップを「素材クリップを書き出す」で個別のファイルにできます。映像は MP4、音声は WAV で、素材のイン点とアウト点で切り出します。"
      },
      {
        "kind": "new",
        "text": "左側・右側・他のタイムラインをまとめて閉じられます。閉じたタイムラインは「+」メニューから開き直せます。"
      },
      {
        "kind": "new",
        "text": "エージェントに頼んで作ったスキルは自分のスキルに入り、すべてのプロジェクトで使えます。プロジェクトのスキルも、そのページの「自分のスキルに移動」で移せます。"
      },
      {
        "kind": "improved",
        "text": "Alt（Mac では Option）を押しながらマウスホイールを回すとタイムラインを拡大・縮小し、Shift を押しながらだと横にスクロールします。「タイムラインを横にスクロール」の設定はなくなりました。"
      },
      {
        "kind": "improved",
        "text": "Enter で字幕を分割しても両方にワードアートが残り、字幕の先頭で Backspace を押すと前の字幕とつながります。"
      },
      {
        "kind": "improved",
        "text": "Windows と Linux でも、書き出し中に OpenFilm を閉じると完成した部分が残り、同じ設定での次の書き出しはそこから続きます。"
      },
      {
        "kind": "improved",
        "text": "Windows では、書き出しにできるだけ NVIDIA、Intel、AMD のハードウェアエンコードを使い、使用中のときは別のエンコーダーに切り替えます。"
      },
      {
        "kind": "improved",
        "text": "Windows では、書き出しがパソコンのメモリの範囲内で進みます。メモリが極端に少ないときは始まらず、途中で足りなくなるとメッセージを表示して止まります。"
      },
      {
        "kind": "improved",
        "text": "CPU でエンコードする動画の書き出しが速くなりました。ファイルは少し大きくなります。"
      },
      {
        "kind": "improved",
        "text": "Mac と Windows では、1 分を超える映像の書き出しで、繰り返し使われるショットを再利用します。"
      },
      {
        "kind": "improved",
        "text": "Mac アプリでは、「高画質」の MP4 書き出しの音声が 192 kb/s から 256 kb/s になりました。"
      },
      {
        "kind": "improved",
        "text": "HEIC 写真は書き出しでも向きが保たれ、反転した写真も同様です。編集用プロジェクトでは PNG になります。"
      },
      {
        "kind": "improved",
        "text": "OpenFilm の準備中に始めた書き出しは、失敗せずに準備が整うのを待ちます。"
      },
      {
        "kind": "improved",
        "text": "コミュニティは「おすすめ」から表示され、ホームにはおすすめの映像を最大 10 本、その後に新着を並べます。"
      },
      {
        "kind": "improved",
        "text": "コミュニティの映像のカバーを変えると、カードと映像のページにすぐ反映されます。カバーの生成中は、公開がその完了を待ちます。"
      },
      {
        "kind": "improved",
        "text": "Mac アプリで CapCut の下書きを書き出すと、保存先の下書きフォルダーと変更方法が表示されます。"
      },
      {
        "kind": "improved",
        "text": "チャットの / リストの「スキルを管理」と、プロジェクトのスキルの通知にある「確認して許可」は、ライブラリの自分のスキルを開きます。"
      },
      {
        "kind": "fixed",
        "text": "LUT を使ったクリップで、ビューアが読み込み画面のまま止まらなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "チャットを切り替えた後に画面が空白のままなら、OpenFilm が再描画し、必要なら再読み込みします。"
      },
      {
        "kind": "fixed",
        "text": "クリップが素材の終わりを超えている場合、書き出しで直すべきクリップとファイルが示されます。"
      },
      {
        "kind": "fixed",
        "text": "編集用プロジェクトと下書きの書き出しで、大文字と小文字だけが違う名前のファイルを上書きしなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "Final Cut Pro のプロジェクトで、端数のあるクリップや速度を変えたクリップのタイミングが正しくなり、Blender と Kdenlive のプロジェクトでは音声のリンクがより確実になりました。"
      },
      {
        "kind": "fixed",
        "text": "Windows では、壊れた動画ファイルがあると、止まったフレームを残さずにエラーで書き出しを止めます。"
      },
      {
        "kind": "fixed",
        "text": "長い説明から ElevenLabs の声を探しても、検索語が多すぎて失敗することはなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "타임라인에서 선택한 클립을 ‘소스 클립 내보내기’로 각각의 파일로 만들 수 있습니다. 영상은 MP4, 오디오는 WAV이며 소스의 시작점과 끝점에 맞춰 잘립니다."
      },
      {
        "kind": "new",
        "text": "왼쪽이나 오른쪽 또는 다른 타임라인을 한 번에 닫을 수 있고, 닫은 타임라인은 + 메뉴에서 다시 열 수 있습니다."
      },
      {
        "kind": "new",
        "text": "에이전트에게 만들어 달라고 한 스킬은 내 스킬에 들어가 모든 프로젝트에서 쓸 수 있습니다. 프로젝트의 스킬도 해당 페이지의 ‘내 스킬로 이동’으로 옮길 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "Alt(Mac에서는 Option)를 누른 채 마우스 휠을 돌리면 타임라인이 확대·축소되고, Shift를 누르면 가로로 스크롤됩니다. ‘타임라인 가로 스크롤’ 설정은 없어졌습니다."
      },
      {
        "kind": "improved",
        "text": "Enter로 자막을 나눠도 두 부분 모두 워드아트가 유지되고, 자막 맨 앞에서 Backspace를 누르면 앞 자막과 합쳐집니다."
      },
      {
        "kind": "improved",
        "text": "Windows와 Linux에서도 내보내는 중에 OpenFilm을 닫으면 완료된 부분이 남고, 같은 설정으로 다시 내보낼 때 이어서 사용합니다."
      },
      {
        "kind": "improved",
        "text": "Windows에서는 가능하면 NVIDIA, Intel 또는 AMD 하드웨어 인코딩으로 내보내고, 사용 중인 인코더가 있으면 다른 인코더로 바꿉니다."
      },
      {
        "kind": "improved",
        "text": "Windows에서는 컴퓨터 메모리 한도 안에서 내보냅니다. 메모리가 크게 부족하면 시작하지 않고, 도중에 부족해지면 안내와 함께 멈춥니다."
      },
      {
        "kind": "improved",
        "text": "CPU로 인코딩하는 동영상 내보내기가 더 빨라졌습니다. 파일은 조금 더 커집니다."
      },
      {
        "kind": "improved",
        "text": "Mac과 Windows에서는 1분이 넘는 영상을 내보낼 때 반복되는 장면을 다시 사용합니다."
      },
      {
        "kind": "improved",
        "text": "Mac 앱에서 ‘높음’ 화질의 MP4로 내보내면 오디오가 192kb/s 대신 256kb/s로 저장됩니다."
      },
      {
        "kind": "improved",
        "text": "HEIC 사진은 내보낼 때도 방향이 유지되며 좌우 반전된 사진도 마찬가지입니다. 편집 프로젝트에서는 PNG로 바뀝니다."
      },
      {
        "kind": "improved",
        "text": "OpenFilm이 아직 준비 중일 때 시작한 내보내기는 실패하지 않고 준비가 끝날 때까지 기다립니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티가 ‘추천’으로 열리고, 홈에는 추천 영상을 최대 10개까지 보여 준 뒤 최신 영상을 보여 줍니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티 영상의 표지를 바꾸면 카드와 영상 페이지에 바로 반영됩니다. 표지를 아직 만드는 중이면 게시가 완료될 때까지 기다립니다."
      },
      {
        "kind": "improved",
        "text": "Mac 앱에서 CapCut 초안을 내보낼 때 어느 초안 폴더에 저장되는지와 바꾸는 방법을 알려 줍니다."
      },
      {
        "kind": "improved",
        "text": "채팅 / 목록의 ‘스킬 관리’와 프로젝트 스킬 알림의 ‘확인하고 허용’은 라이브러리의 내 스킬을 엽니다."
      },
      {
        "kind": "fixed",
        "text": "LUT를 적용한 클립 때문에 뷰어가 로딩 화면에서 멈추지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "대화를 전환한 뒤 화면이 계속 비어 있으면 OpenFilm이 다시 그리거나 다시 불러옵니다."
      },
      {
        "kind": "fixed",
        "text": "클립이 원본 파일 끝을 넘으면 내보내기에서 고쳐야 할 클립과 파일을 알려 줍니다."
      },
      {
        "kind": "fixed",
        "text": "편집 프로젝트와 초안을 내보낼 때 대소문자만 다른 이름의 파일을 덮어쓰지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "Final Cut Pro 프로젝트에서 소수 프레임이나 속도를 바꾼 클립의 타이밍이 정확해졌고, Blender와 Kdenlive 프로젝트의 오디오 연결이 더 안정적입니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 손상된 동영상 파일이 있으면 멈춘 프레임을 남기지 않고 오류와 함께 내보내기를 중단합니다."
      },
      {
        "kind": "fixed",
        "text": "긴 설명으로 ElevenLabs 음성을 찾을 때 검색어가 너무 많아 실패하는 일이 없어졌습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Exporta los clips seleccionados de una línea de tiempo como archivos independientes con Exportar clips de origen: MP4 para el vídeo y WAV para el audio, cada uno según sus puntos de entrada y salida."
      },
      {
        "kind": "new",
        "text": "Cierra las líneas de tiempo de la izquierda, de la derecha o todas las demás, y reabre una línea de tiempo cerrada desde el menú +."
      },
      {
        "kind": "new",
        "text": "Una habilidad que le pides al agente va a tus habilidades, así que la tienes en todos los proyectos. Una habilidad de un proyecto puede unirse a ellas con Mover a tus habilidades en su página."
      },
      {
        "kind": "improved",
        "text": "Mantén Alt (Opción en Mac) y gira la rueda del ratón para hacer zoom en la línea de tiempo, o mantén Mayús para desplazarla en horizontal. Sustituye al ajuste Desplazar la línea de tiempo horizontalmente."
      },
      {
        "kind": "improved",
        "text": "Al dividir un subtítulo con Intro, ambas partes conservan su texto artístico, y Retroceso al principio de un subtítulo lo une al anterior."
      },
      {
        "kind": "improved",
        "text": "En Windows y Linux, si cierras OpenFilm durante una exportación, se conservan las partes terminadas y la siguiente exportación con los mismos ajustes continúa desde ellas."
      },
      {
        "kind": "improved",
        "text": "En Windows, las exportaciones usan la codificación por hardware de NVIDIA, Intel o AMD cuando pueden y cambian a otro codificador si uno está ocupado."
      },
      {
        "kind": "improved",
        "text": "En Windows, las exportaciones se ajustan a la memoria del equipo: no empiezan si queda muy poca y se detienen con un aviso si se agota."
      },
      {
        "kind": "improved",
        "text": "Las exportaciones de vídeo codificadas con el procesador terminan antes. Los archivos son algo más grandes."
      },
      {
        "kind": "improved",
        "text": "En Mac y Windows, al exportar películas de más de un minuto se reutilizan los planos repetidos."
      },
      {
        "kind": "improved",
        "text": "En la app para Mac, las exportaciones MP4 en calidad Alta llevan audio a 256 kb/s en lugar de 192 kb/s."
      },
      {
        "kind": "improved",
        "text": "Las fotos HEIC conservan su orientación al exportar, también las reflejadas, y se convierten en PNG en los proyectos de edición."
      },
      {
        "kind": "improved",
        "text": "Si empiezas una exportación mientras OpenFilm aún se está preparando, espera a que esté listo en lugar de fallar."
      },
      {
        "kind": "improved",
        "text": "La Comunidad se abre en Destacados y su página principal muestra hasta 10 películas destacadas, seguidas de las más recientes."
      },
      {
        "kind": "improved",
        "text": "La nueva portada de una película de la Comunidad aparece al momento en su tarjeta y en su página. La publicación espera si la portada aún se está generando."
      },
      {
        "kind": "improved",
        "text": "En la app para Mac, al exportar un borrador de CapCut se indica en qué carpeta de borradores se guarda y cómo cambiarla."
      },
      {
        "kind": "improved",
        "text": "Gestionar habilidades en la lista / del chat y Revisar y permitir en el aviso de habilidades de un proyecto abren tus habilidades en la biblioteca."
      },
      {
        "kind": "fixed",
        "text": "El visor ya no se queda en la pantalla de carga con los clips que tienen una LUT."
      },
      {
        "kind": "fixed",
        "text": "Si una conversación se queda en blanco al cambiar a ella, OpenFilm la vuelve a dibujar o la recarga."
      },
      {
        "kind": "fixed",
        "text": "Si un clip se extiende más allá del final de su archivo, la exportación indica qué clip y qué archivo corregir."
      },
      {
        "kind": "fixed",
        "text": "Las exportaciones a proyectos de edición y borradores ya no sobrescriben archivos cuyos nombres solo se diferencian en mayúsculas y minúsculas."
      },
      {
        "kind": "fixed",
        "text": "Los clips con fotogramas fraccionarios o velocidad cambiada se sincronizan correctamente en los proyectos de Final Cut Pro, y los proyectos de Blender y Kdenlive enlazan el audio de forma más fiable."
      },
      {
        "kind": "fixed",
        "text": "En Windows, un archivo de vídeo dañado detiene la exportación con un error en lugar de dejar un fotograma congelado."
      },
      {
        "kind": "fixed",
        "text": "Buscar una voz de ElevenLabs con una descripción larga ya no falla por tener demasiados términos de búsqueda."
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
