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
  "version": "0.5.6",
  "date": "2026-12-12",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Drag files and folders into chat together, or type @ to find a project folder."
      },
      {
        "kind": "new",
        "text": "In the source viewer, mark a range with I and O, then press ⌘L or Ctrl+L to reference just that part in chat."
      },
      {
        "kind": "new",
        "text": "Connect your own ComfyUI in Settings › Services and use its workflows to generate images and videos on the canvas."
      },
      {
        "kind": "new",
        "text": "Use Doubao CLI as a chat agent with your own Doubao account on supported computers."
      },
      {
        "kind": "new",
        "text": "Design a cover from any frame, add text and stickers, and save it as a JPG or PNG at a size you choose."
      },
      {
        "kind": "new",
        "text": "In Jianying and CapCut drafts, styled subtitles stay editable, including overlapping lines and translations."
      },
      {
        "kind": "improved",
        "text": "OpenFilm starts on Projects. Double-click a project to open it right away and see which parts are still loading."
      },
      {
        "kind": "improved",
        "text": "Send a message while the agent works to redirect it immediately. Tasks in other chats keep running."
      },
      {
        "kind": "improved",
        "text": "Rearrange and save the panels in Cut, or start with one of three layouts, including a vertical layout."
      },
      {
        "kind": "improved",
        "text": "Press R to change a clip’s speed by dragging its edges. Volume points stay visible, and the waveform follows your adjustments."
      },
      {
        "kind": "improved",
        "text": "Community films start playing sooner. If you quit during an upload, it resumes the next time you open OpenFilm with the same account."
      },
      {
        "kind": "improved",
        "text": "Edit a Community film’s title, description or cover without the local project or another video upload."
      },
      {
        "kind": "improved",
        "text": "Video exports follow the tracks as you see and hear them. Hide subtitles or mute audio on the timeline before exporting."
      },
      {
        "kind": "improved",
        "text": "Supported Windows GPUs speed up video exports. On Apple silicon, supported layers in Jianying and CapCut drafts use hardware acceleration."
      },
      {
        "kind": "improved",
        "text": "Editing projects link to original media by default, so you can trim compatible clips again. Choose Copy complete media to move the project to another computer."
      },
      {
        "kind": "improved",
        "text": "OpenFilm clears older cache files as disk space runs low. You can also free up space from the sidebar without touching your projects or media."
      },
      {
        "kind": "fixed",
        "text": "An agent working from an older copy of a film no longer overwrites your manual edits, including keyframes you moved."
      },
      {
        "kind": "fixed",
        "text": "All timelines in a project show the same canvases and media. Long canvas notes are saved in full."
      },
      {
        "kind": "fixed",
        "text": "Make all on the canvas reuses completed, unchanged results so you avoid paying twice for them."
      },
      {
        "kind": "fixed",
        "text": "If an audio file is missing but its duration is known, the export window tells you which audio will be skipped and lets you export the video."
      },
      {
        "kind": "fixed",
        "text": "When a clip runs just past the end of its file, preview and export hold the last frame until the next cut."
      },
      {
        "kind": "fixed",
        "text": "Project exports from any timeline include shared files and media linked from other timelines."
      },
      {
        "kind": "fixed",
        "text": "OpenFilm redraws the window if it goes black after your computer wakes or you reconnect a display."
      },
      {
        "kind": "fixed",
        "text": "On Linux, agent sign-in opens a terminal, and PNG and OpenTimelineIO exports work with the bundled FFmpeg."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "可以把文件和文件夹一起拖进对话，也可以输入 @ 查找项目里的文件夹。"
      },
      {
        "kind": "new",
        "text": "在素材预览里用 I 和 O 标出起点和终点，按 ⌘L 或 Ctrl+L 就能在对话里只引用这一段。"
      },
      {
        "kind": "new",
        "text": "在「设置 › 服务」接入自己的 ComfyUI，就能在画布上用自己的工作流生成图片和视频。"
      },
      {
        "kind": "new",
        "text": "在支持豆包 CLI 的电脑上，可以用自己的豆包账号登录，把豆包作为对话智能体。"
      },
      {
        "kind": "new",
        "text": "选取任意一帧设计封面，加入文字和贴纸，还能按自定尺寸保存为 JPG 或 PNG。"
      },
      {
        "kind": "new",
        "text": "导出到剪映和 CapCut 的草稿保留字幕样式，重叠的字幕和译文也可以分别编辑。"
      },
      {
        "kind": "improved",
        "text": "启动时直接进入「项目」页。双击项目立即打开，还在加载的部分会在原位显示提示。"
      },
      {
        "kind": "improved",
        "text": "智能体工作时，直接发消息就能让它停下当前任务，按新要求继续。其他对话里的任务照常进行。"
      },
      {
        "kind": "improved",
        "text": "在剪辑里可以拖动面板、自定义并保存布局，也可以直接选用包括竖屏在内的三种预设。"
      },
      {
        "kind": "improved",
        "text": "按 R 后拖动片段边缘即可变速。音量控制点常驻时间线，拖动时波形跟着变化。"
      },
      {
        "kind": "improved",
        "text": "社区影片起播更快。上传途中退出应用，下次用同一账号打开 OpenFilm 时会自动续传。"
      },
      {
        "kind": "improved",
        "text": "更新社区影片的标题、简介或封面，无需本地项目，也不用重新上传视频。"
      },
      {
        "kind": "improved",
        "text": "导出视频以时间线上可见、可听的轨道为准。想去掉字幕或声音，导出前隐藏字幕轨或将音轨静音即可。"
      },
      {
        "kind": "improved",
        "text": "Windows 上支持的显卡可加速视频导出。搭载 Apple 芯片的 Mac 导出剪映和 CapCut 草稿时，支持的图层会使用硬件加速。"
      },
      {
        "kind": "improved",
        "text": "导出剪辑工程默认链接原始素材，支持的片段可以继续调整剪切范围。要换电脑剪辑时，可以选择复制完整素材。"
      },
      {
        "kind": "improved",
        "text": "磁盘空间不足时，OpenFilm 会自动清理旧缓存。也可以从侧栏手动清理，项目和原始素材都会保留。"
      },
      {
        "kind": "fixed",
        "text": "智能体基于旧版本继续修改时，不会再覆盖你的手动编辑，拖动过的关键帧也会保留。"
      },
      {
        "kind": "fixed",
        "text": "同一项目的所有时间线都能看到相同的画布和素材。画布上的长笔记也能完整保存。"
      },
      {
        "kind": "fixed",
        "text": "画布上的「全部生成」会跳过已生成且没有改动的内容，避免重复付费。"
      },
      {
        "kind": "fixed",
        "text": "缺少音频文件但已知其时长时，导出窗口会列出将跳过的声音，你仍然可以导出视频。"
      },
      {
        "kind": "fixed",
        "text": "片段的出点略微超出源文件时，预览和导出都会保留最后一帧，直到下一个剪切点。"
      },
      {
        "kind": "fixed",
        "text": "从任意一条时间线导出项目，都会打包共享文件和其他时间线链接的素材。"
      },
      {
        "kind": "fixed",
        "text": "电脑唤醒或重新连接显示器后，如果应用窗口变黑，OpenFilm 会自动重绘。"
      },
      {
        "kind": "fixed",
        "text": "Linux 上登录智能体会打开终端。用应用自带的 FFmpeg 就能导出 PNG 和 OpenTimelineIO 工程。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "ファイルとフォルダーをまとめてチャットにドラッグできます。@ を入力するとプロジェクト内のフォルダーを探せます。"
      },
      {
        "kind": "new",
        "text": "素材のプレビューで I と O で範囲を指定し、⌘L または Ctrl+L を押すと、その部分だけをチャットで参照できます。"
      },
      {
        "kind": "new",
        "text": "「設定 › サービス」でお使いの ComfyUI に接続すると、そのワークフローでキャンバス上に画像や動画を生成できます。"
      },
      {
        "kind": "new",
        "text": "Doubao CLI 対応のパソコンでは、自分の Doubao アカウントでチャットのエージェントとして Doubao を使えます。"
      },
      {
        "kind": "new",
        "text": "好きなフレームに文字やステッカーを加えてカバーを作り、指定したサイズの JPG または PNG で保存できます。"
      },
      {
        "kind": "new",
        "text": "Jianying と CapCut の下書きでは字幕のスタイルが保たれ、重なる字幕や翻訳も個別に編集できます。"
      },
      {
        "kind": "improved",
        "text": "起動時に「プロジェクト」が表示されます。ダブルクリックですぐにプロジェクトが開き、読み込み中の箇所がわかります。"
      },
      {
        "kind": "improved",
        "text": "エージェントの作業中にメッセージを送ると、すぐに新しい指示に切り替わります。他のチャットの作業は続きます。"
      },
      {
        "kind": "improved",
        "text": "編集パネルを並べ替えて配置を保存できます。縦向きを含む 3 種類のレイアウトからも選べます。"
      },
      {
        "kind": "improved",
        "text": "R キーを押してクリップの端をドラッグすると再生速度を調整できます。音量ポイントは常に表示され、調整に合わせて波形も変わります。"
      },
      {
        "kind": "improved",
        "text": "コミュニティの映像の再生開始が早くなりました。アップロード中に終了しても、次回同じアカウントで開くと再開します。"
      },
      {
        "kind": "improved",
        "text": "コミュニティの映像のタイトル、説明、カバーは、手元にプロジェクトがなくても動画を再アップロードせずに変更できます。"
      },
      {
        "kind": "improved",
        "text": "動画にはタイムラインで表示中の映像と聞こえる音声が書き出されます。字幕や音声を外すには、書き出す前に字幕を非表示にするか音声をミュートします。"
      },
      {
        "kind": "improved",
        "text": "Windows では対応 GPU で動画の書き出しが速くなります。Apple シリコン搭載 Mac では、Jianying と CapCut の下書きで対応レイヤーの描画を高速化します。"
      },
      {
        "kind": "improved",
        "text": "編集用プロジェクトは標準で元の素材にリンクし、対応するクリップを再度トリミングできます。別のパソコンに移す場合は素材全体をコピーする設定を選べます。"
      },
      {
        "kind": "improved",
        "text": "ディスクの空き容量が少なくなると、古いキャッシュを自動で削除します。サイドバーからもプロジェクトや素材を残したまま容量を確保できます。"
      },
      {
        "kind": "fixed",
        "text": "エージェントが古い映像データを使って作業しても、移動したキーフレームなど手動での編集が上書きされなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "同じプロジェクトなら、どのタイムラインからも同じキャンバスと素材が見えます。キャンバスの長いメモも全文保存されます。"
      },
      {
        "kind": "fixed",
        "text": "キャンバスの「すべて生成」では、生成済みで変更のないものを再利用し、重複した課金を防ぎます。"
      },
      {
        "kind": "fixed",
        "text": "音声ファイルが見つからなくても長さがわかる場合は、書き出し画面で省略する音声を確認して動画を書き出せます。"
      },
      {
        "kind": "fixed",
        "text": "クリップの終了位置が素材の長さをわずかに超えても、プレビューと書き出しで次のカットまで最終フレームを表示します。"
      },
      {
        "kind": "fixed",
        "text": "どのタイムラインからプロジェクトを書き出しても、共有ファイルと他のタイムラインからリンクした素材が含まれます。"
      },
      {
        "kind": "fixed",
        "text": "スリープからの復帰後やディスプレイの再接続後にウィンドウが真っ黒になると、OpenFilm が自動で再描画します。"
      },
      {
        "kind": "fixed",
        "text": "Linux でエージェントにログインするとターミナルが開きます。同梱の FFmpeg で PNG と OpenTimelineIO を書き出せます。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "파일과 폴더를 함께 채팅으로 끌어오거나 @를 입력해 프로젝트 안의 폴더를 찾을 수 있습니다."
      },
      {
        "kind": "new",
        "text": "원본 미리보기에서 I와 O로 구간을 지정한 뒤 ⌘L 또는 Ctrl+L을 누르면 해당 구간만 채팅에서 참조할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "설정 › 서비스에서 내 ComfyUI를 연결하면 캔버스에서 내 워크플로로 이미지와 동영상을 생성할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "Doubao CLI를 지원하는 컴퓨터에서는 내 Doubao 계정으로 Doubao를 채팅 에이전트로 사용할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "원하는 프레임에 글자와 스티커를 추가해 표지를 만들고 원하는 크기의 JPG 또는 PNG로 저장할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "Jianying과 CapCut 초안에 자막 스타일이 유지되며 겹치는 자막과 번역도 따로 편집할 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "OpenFilm이 프로젝트 화면에서 시작합니다. 프로젝트를 두 번 클릭하면 바로 열리고 아직 불러오는 중인 영역에 안내가 표시됩니다."
      },
      {
        "kind": "improved",
        "text": "에이전트가 작업 중일 때 메시지를 보내면 바로 새 지시를 따릅니다. 다른 채팅의 작업은 계속됩니다."
      },
      {
        "kind": "improved",
        "text": "편집 패널을 원하는 대로 배치해 저장하거나 세로형을 포함한 세 가지 기본 레이아웃 중에서 선택할 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "R을 누르고 클립 가장자리를 끌면 속도를 조절할 수 있습니다. 볼륨 포인트가 항상 표시되고 조절에 따라 파형도 바뀝니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티 영상이 더 빨리 재생됩니다. 업로드 중에 앱을 닫아도 같은 계정으로 다시 열면 이어서 업로드합니다."
      },
      {
        "kind": "improved",
        "text": "로컬 프로젝트가 없어도 커뮤니티 영상의 제목, 설명, 표지를 바꿀 수 있습니다. 영상을 다시 올릴 필요도 없습니다."
      },
      {
        "kind": "improved",
        "text": "동영상은 타임라인에서 보이고 들리는 대로 내보냅니다. 자막이나 소리를 빼려면 내보내기 전에 자막을 숨기거나 오디오를 음소거하세요."
      },
      {
        "kind": "improved",
        "text": "Windows에서는 지원되는 GPU로 동영상을 더 빠르게 내보낼 수 있습니다. Apple Silicon Mac에서는 Jianying과 CapCut 초안의 지원 레이어에 하드웨어 가속을 사용합니다."
      },
      {
        "kind": "improved",
        "text": "편집 프로젝트를 내보낼 때 기본적으로 원본 미디어를 연결해 지원되는 클립을 다시 다듬을 수 있습니다. 다른 컴퓨터로 옮길 때는 미디어 전체를 복사하는 옵션을 선택하세요."
      },
      {
        "kind": "improved",
        "text": "디스크 공간이 부족하면 오래된 캐시가 자동으로 정리됩니다. 사이드바에서도 프로젝트와 원본 미디어는 그대로 두고 공간을 확보할 수 있습니다."
      },
      {
        "kind": "fixed",
        "text": "에이전트가 이전 버전으로 작업하더라도 직접 옮긴 키프레임 등 수동 편집 내용이 덮어써지지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "같은 프로젝트의 모든 타임라인에서 동일한 캔버스와 미디어가 보입니다. 캔버스의 긴 메모도 끝까지 저장됩니다."
      },
      {
        "kind": "fixed",
        "text": "캔버스의 ‘모두 생성’은 이미 생성한 뒤 변경하지 않은 결과를 재사용해 중복 결제를 방지합니다."
      },
      {
        "kind": "fixed",
        "text": "오디오 파일이 없어도 길이를 알 수 있으면 내보내기 창에서 제외할 오디오를 확인하고 동영상을 내보낼 수 있습니다."
      },
      {
        "kind": "fixed",
        "text": "클립 끝이 원본 파일 길이를 조금 넘으면 미리보기와 내보내기에서 다음 컷까지 마지막 프레임을 유지합니다."
      },
      {
        "kind": "fixed",
        "text": "어느 타임라인에서 프로젝트를 내보내도 공유 파일과 다른 타임라인에 연결된 미디어가 포함됩니다."
      },
      {
        "kind": "fixed",
        "text": "절전 모드에서 돌아오거나 디스플레이를 다시 연결한 뒤 창이 검게 변하면 OpenFilm이 화면을 다시 그립니다."
      },
      {
        "kind": "fixed",
        "text": "Linux에서 에이전트에 로그인하면 터미널이 열립니다. 앱에 포함된 FFmpeg로 PNG와 OpenTimelineIO 프로젝트를 내보낼 수 있습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Arrastra archivos y carpetas juntos al chat o escribe @ para buscar una carpeta del proyecto."
      },
      {
        "kind": "new",
        "text": "En el visor de origen, marca un tramo con I y O y pulsa ⌘L o Ctrl+L para citar solo ese tramo en el chat."
      },
      {
        "kind": "new",
        "text": "Conecta tu propio ComfyUI en Ajustes › Servicios y usa tus flujos de trabajo para generar imágenes y vídeos en el lienzo."
      },
      {
        "kind": "new",
        "text": "En equipos compatibles, usa Doubao CLI como agente de chat con tu propia cuenta de Doubao."
      },
      {
        "kind": "new",
        "text": "Elige un fotograma para la portada, añade texto y pegatinas y guárdala en JPG o PNG con el tamaño que prefieras."
      },
      {
        "kind": "new",
        "text": "Los borradores de Jianying y CapCut conservan el estilo de los subtítulos y permiten editar por separado las líneas superpuestas y las traducciones."
      },
      {
        "kind": "improved",
        "text": "OpenFilm se inicia en Proyectos. Al hacer doble clic en un proyecto, se abre enseguida y ves qué partes siguen cargándose."
      },
      {
        "kind": "improved",
        "text": "Envía un mensaje mientras trabaja el agente para cambiar sus instrucciones al instante. Las tareas de los demás chats siguen en marcha."
      },
      {
        "kind": "improved",
        "text": "Reorganiza los paneles de edición y guarda la distribución o elige uno de los tres diseños, incluido el vertical."
      },
      {
        "kind": "improved",
        "text": "Pulsa R y arrastra los bordes de un clip para cambiar su velocidad. Los puntos de volumen siempre están visibles y la forma de onda refleja los ajustes."
      },
      {
        "kind": "improved",
        "text": "Las películas de la Comunidad empiezan a reproducirse antes. Si cierras OpenFilm durante una subida, se reanuda al volver a abrirlo con la misma cuenta."
      },
      {
        "kind": "improved",
        "text": "Actualiza el título, la descripción o la portada de una película de la Comunidad sin tener el proyecto local ni volver a subir el vídeo."
      },
      {
        "kind": "improved",
        "text": "El vídeo se exporta tal como se ve y se oye en la línea de tiempo. Si quieres excluir subtítulos o audio, oculta la pista de subtítulos o silencia la de audio antes de exportar."
      },
      {
        "kind": "improved",
        "text": "Las GPU compatibles aceleran la exportación de vídeo en Windows. En Mac con chip de Apple, las capas compatibles de los borradores de Jianying y CapCut usan aceleración por hardware."
      },
      {
        "kind": "improved",
        "text": "Los proyectos de edición enlazan por defecto los archivos originales para que puedas volver a recortar los clips compatibles. Para llevar el proyecto a otro equipo, elige copiar los archivos completos."
      },
      {
        "kind": "improved",
        "text": "OpenFilm limpia la caché antigua cuando queda poco espacio en disco. También puedes liberar espacio desde la barra lateral sin afectar a tus proyectos ni archivos multimedia."
      },
      {
        "kind": "fixed",
        "text": "Cuando un agente trabaja con una copia anterior de la película, respeta tus cambios manuales, incluidos los fotogramas clave que has movido."
      },
      {
        "kind": "fixed",
        "text": "Todas las líneas de tiempo de un proyecto muestran los mismos lienzos y archivos multimedia. Las notas largas del lienzo se guardan completas."
      },
      {
        "kind": "fixed",
        "text": "«Crear todo» en el lienzo reutiliza los resultados ya generados que no han cambiado para evitar que pagues dos veces."
      },
      {
        "kind": "fixed",
        "text": "Si falta un archivo de audio pero se conoce su duración, la ventana de exportación indica qué audio se omitirá y permite exportar el vídeo."
      },
      {
        "kind": "fixed",
        "text": "Si un clip se extiende un poco más allá del final del archivo, la vista previa y la exportación mantienen el último fotograma hasta el siguiente corte."
      },
      {
        "kind": "fixed",
        "text": "Al exportar el proyecto desde cualquier línea de tiempo se incluyen los archivos compartidos y los medios enlazados desde otras líneas de tiempo."
      },
      {
        "kind": "fixed",
        "text": "Si la ventana se queda en negro al salir del reposo o volver a conectar una pantalla, OpenFilm la vuelve a dibujar."
      },
      {
        "kind": "fixed",
        "text": "En Linux, el inicio de sesión del agente abre una terminal y puedes exportar archivos PNG y proyectos OpenTimelineIO con el FFmpeg incluido."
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
