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
  "version": "0.5.8",
  "date": "2026-12-18",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Stabilize a shaky video clip: turn on Stabilize in the inspector's Properties, with a strength and Auto crop."
      },
      {
        "kind": "new",
        "text": "Fill the bars around a video or picture shown whole with a blurred copy of itself: Blur fill, beside Fit, Fill and Stretch."
      },
      {
        "kind": "new",
        "text": "Mark clips with a color to tell them apart: right-click them and choose Label."
      },
      {
        "kind": "new",
        "text": "Save your face retouching as a preset with a portrait thumbnail, and apply it to other clips in one click from Beauty presets."
      },
      {
        "kind": "new",
        "text": "When you publish a film, pick its cover from a frame of the film with Pick a frame."
      },
      {
        "kind": "new",
        "text": "Pick up a failed export from the export list: Continue export goes on from where it stopped, or choose Export again."
      },
      {
        "kind": "new",
        "text": "New video models through OpenRouter: Meta's Muse Video 2, and Alibaba's HappyWan in place of Wan 3.0 Prime."
      },
      {
        "kind": "new",
        "text": "Your own models running on this computer or your local network (Ollama, LM Studio, vLLM, llama.cpp) no longer need a key."
      },
      {
        "kind": "improved",
        "text": "With snapping on, the split blade snaps to the playhead, clip edges and markers, and cuts exactly there."
      },
      {
        "kind": "improved",
        "text": "An export that hits a crash or runs out of memory carries on from the parts it finished instead of failing."
      },
      {
        "kind": "improved",
        "text": "4K exports with captions over footage are lighter: about 15% less processor time and 30% less memory in our test."
      },
      {
        "kind": "improved",
        "text": "Exports do more on the graphics card: on Apple silicon, titles and captions are drawn over footage with Metal, and on Windows with an NVIDIA card, H.264 exports with color looks or HDR footage can be graded on the GPU."
      },
      {
        "kind": "improved",
        "text": "A video added to a linked folder (a NAS or another disk) shows in the project’s media within seconds."
      },
      {
        "kind": "improved",
        "text": "Films with markers can be published, and their markers go with them. A render larger than 1 GB is shared as a smaller copy made as it publishes."
      },
      {
        "kind": "improved",
        "text": "Editing projects for Premiere Pro and DaVinci Resolve keep more of your footage as the original files, with fades as Opacity keyframes."
      },
      {
        "kind": "improved",
        "text": "On a Mac, HEIC photos show their picture everywhere in OpenFilm and open large from the media pane."
      },
      {
        "kind": "improved",
        "text": "Menus and popovers stay open when a screenshot tool takes the focus, such as WeChat’s, so they can be captured."
      },
      {
        "kind": "improved",
        "text": "A video with several sounds, such as a screen recording, comes onto the timeline as one clip; add its other sounds from the clip’s menu."
      },
      {
        "kind": "fixed",
        "text": "Exports no longer wait for ever while the render is planned when the graphics stop answering."
      },
      {
        "kind": "fixed",
        "text": "Exporting a project into its own folder no longer packs the exports already there, which made each zip twice the last."
      },
      {
        "kind": "fixed",
        "text": "Typing -500 into a number field such as X, Y or an angle gives -500, and dragging or ↑ ↓ from a negative value steps from it."
      },
      {
        "kind": "fixed",
        "text": "A window that shows nothing comes back by itself."
      },
      {
        "kind": "fixed",
        "text": "The Community no longer says its plugins and skills could not be read."
      },
      {
        "kind": "fixed",
        "text": "On a Mac, an export to an exFAT or FAT drive is saved once, not again and again under new numbers."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "视频片段可以做画面稳定：在检查器的「属性」里打开「画面稳定」，可调强度，也可开「自动裁切」。"
      },
      {
        "kind": "new",
        "text": "完整显示的视频或图片，可以用它自己的模糊画面填满两边的空白：在「适应」「填充」「拉伸」旁边选「模糊填充」。"
      },
      {
        "kind": "new",
        "text": "可以给片段加颜色标签来区分：右键选中的片段，选「颜色标签」。"
      },
      {
        "kind": "new",
        "text": "美颜设置可以存成带人像缩略图的预设，在「美颜预设」里一键用到其它片段上。"
      },
      {
        "kind": "new",
        "text": "发布影片时，可以用「从视频选一帧」从影片里挑一帧做封面。"
      },
      {
        "kind": "new",
        "text": "导出失败后，可以在导出列表里接着做：「继续导出」从停下的地方接着导出，或者选「重新导出」。"
      },
      {
        "kind": "new",
        "text": "通过 OpenRouter 新增视频模型：Meta 的 Muse Video 2，以及替换 Wan 3.0 Prime 的阿里 HappyWan。"
      },
      {
        "kind": "new",
        "text": "在本机或局域网里运行的自有模型（Ollama、LM Studio、vLLM、llama.cpp）不再需要填 key。"
      },
      {
        "kind": "improved",
        "text": "开着吸附时，分割刀会吸附到播放头、片段边缘和标记上，切点正好落在吸附的位置。"
      },
      {
        "kind": "improved",
        "text": "导出中途遇到崩溃或内存不足时，会从已完成的部分接着导出，不再直接失败。"
      },
      {
        "kind": "improved",
        "text": "素材上叠字幕的 4K 导出更省资源：实测处理器时间少约 15%，内存少约 30%。"
      },
      {
        "kind": "improved",
        "text": "更多导出工作交给显卡：在 Apple 芯片上用 Metal 把标题和字幕合成到画面上；在有 NVIDIA 显卡的 Windows 上，带调色或 HDR 素材的 H.264 导出也能在显卡上调色。"
      },
      {
        "kind": "improved",
        "text": "链接文件夹（NAS 或其它磁盘）里新加的视频，几秒内就会出现在项目素材里。"
      },
      {
        "kind": "improved",
        "text": "带标记的影片可以发布了，标记会跟着影片一起；超过 1 GB 的成片会在发布时自动压成较小的一份再上传。"
      },
      {
        "kind": "improved",
        "text": "导出给 Premiere Pro 和 DaVinci Resolve 的剪辑工程会保留更多原始素材文件，淡入淡出变成不透明度关键帧。"
      },
      {
        "kind": "improved",
        "text": "在 Mac 上，HEIC 照片在 OpenFilm 里处处都能显示画面，从素材面板打开时显示大图。"
      },
      {
        "kind": "improved",
        "text": "截图工具抢走焦点时（比如微信截图），菜单和弹出框不会关闭，可以截进去。"
      },
      {
        "kind": "improved",
        "text": "带多条声音的视频（比如录屏）拖到时间线上是一个片段，其余声音可以从片段菜单里「添加其余声音」。"
      },
      {
        "kind": "fixed",
        "text": "图形不响应时，导出不会再一直停在准备渲染那一步。"
      },
      {
        "kind": "fixed",
        "text": "把项目导出到它自己的文件夹时，不会再把里面已有的导出打包进去，压缩包不再越导越大。"
      },
      {
        "kind": "fixed",
        "text": "在 X、Y、角度等数字框里输入 -500 就是 -500；从负值拖动或按 ↑ ↓ 也会从这个值正确增减。"
      },
      {
        "kind": "fixed",
        "text": "窗口画面空白时会自己恢复。"
      },
      {
        "kind": "fixed",
        "text": "社区不会再提示插件和技能读取失败。"
      },
      {
        "kind": "fixed",
        "text": "在 Mac 上导出到 exFAT 或 FAT 磁盘只保存一次，不会再反复存成新编号的文件。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "揺れた動画クリップを補正できます。インスペクタの「プロパティ」で「手ぶれ補正」をオンにし、強さと「自動トリミング」を選べます。"
      },
      {
        "kind": "new",
        "text": "全体を表示した動画や画像の余白を、その映像自体をぼかして埋められます。「収める」「埋める」「引き伸ばす」の隣の「ぼかし背景」です。"
      },
      {
        "kind": "new",
        "text": "クリップに色を付けて見分けられます。選んだクリップを右クリックして「ラベルカラー」を選びます。"
      },
      {
        "kind": "new",
        "text": "美顔補正の設定を顔のサムネイル付きのプリセットとして保存し、「美顔プリセット」からほかのクリップにワンクリックで適用できます。"
      },
      {
        "kind": "new",
        "text": "映像を公開するとき、「動画からフレームを選ぶ」で映像の一コマをカバーにできます。"
      },
      {
        "kind": "new",
        "text": "失敗した書き出しは書き出しリストから続けられます。「書き出しを再開」で止まったところから再開するか、「もう一度書き出す」を選びます。"
      },
      {
        "kind": "new",
        "text": "OpenRouter に新しい動画モデルが入りました。Meta の Muse Video 2 と、Wan 3.0 Prime に代わる Alibaba の HappyWan です。"
      },
      {
        "kind": "new",
        "text": "このコンピューターやローカルネットワークで動かす自分のモデル（Ollama、LM Studio、vLLM、llama.cpp）は、キーが不要になりました。"
      },
      {
        "kind": "improved",
        "text": "スナップがオンのとき、分割ブレードが再生ヘッド、クリップの端、マーカーに吸着し、その位置で正確に分割します。"
      },
      {
        "kind": "improved",
        "text": "書き出し中にクラッシュやメモリ不足が起きても、失敗せずに書き出し済みの部分から続けます。"
      },
      {
        "kind": "improved",
        "text": "映像に字幕を重ねた 4K の書き出しが軽くなりました。テストでは CPU 時間が約 15%、メモリが約 30% 減りました。"
      },
      {
        "kind": "improved",
        "text": "グラフィックスでの処理が増えました。Apple シリコンではタイトルと字幕を Metal で映像に合成し、NVIDIA のグラフィックスを積んだ Windows では、カラールックや HDR 素材を含む H.264 の書き出しを GPU でグレーディングできます。"
      },
      {
        "kind": "improved",
        "text": "リンクしたフォルダ（NAS や別のディスク）に追加した動画が、数秒でプロジェクトのメディアに表示されます。"
      },
      {
        "kind": "improved",
        "text": "マーカーのある映像を公開でき、マーカーも一緒に共有されます。1 GB を超えるレンダーは、公開時に小さいコピーを作って送ります。"
      },
      {
        "kind": "improved",
        "text": "Premiere Pro と DaVinci Resolve 用の編集プロジェクトは元の素材ファイルをより多く保ち、フェードは不透明度のキーフレームになります。"
      },
      {
        "kind": "improved",
        "text": "Mac では、HEIC 写真が OpenFilm のどこでも表示され、メディアパネルから大きく開けます。"
      },
      {
        "kind": "improved",
        "text": "スクリーンショットツールがフォーカスを取っても（WeChat など）、メニューやポップオーバーが閉じずに撮影できます。"
      },
      {
        "kind": "improved",
        "text": "複数のサウンドを持つ動画（画面録画など）はタイムラインに 1 つのクリップとして入り、ほかのサウンドはクリップのメニューの「ほかのサウンドを追加」で加えられます。"
      },
      {
        "kind": "fixed",
        "text": "グラフィックスが応答しなくなったとき、書き出しがレンダーの準備で止まったままになりません。"
      },
      {
        "kind": "fixed",
        "text": "プロジェクトを自身のフォルダに書き出しても、既にある書き出しを含めなくなり、zip が毎回倍になることはありません。"
      },
      {
        "kind": "fixed",
        "text": "X、Y、角度などの数値欄に -500 と入力すると -500 になり、負の値からドラッグしたり ↑ ↓ を押したりしても正しく増減します。"
      },
      {
        "kind": "fixed",
        "text": "何も表示されなくなったウィンドウが自動で戻ります。"
      },
      {
        "kind": "fixed",
        "text": "コミュニティで、プラグインやスキルを読み込めなかったと表示されなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "Mac で exFAT や FAT のドライブに書き出すと 1 回だけ保存され、番号を変えて何度も保存されることはなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "흔들린 영상 클립을 보정할 수 있습니다. 인스펙터의 ‘속성’에서 ‘흔들림 보정’을 켜고 강도와 ‘자동 자르기’를 고르세요."
      },
      {
        "kind": "new",
        "text": "전체가 보이게 맞춘 영상이나 사진의 여백을 그 화면을 흐리게 해서 채울 수 있습니다. ‘맞추기’, ‘채우기’, ‘늘이기’ 옆의 ‘블러 배경’입니다."
      },
      {
        "kind": "new",
        "text": "클립에 색을 달아 구분할 수 있습니다. 선택한 클립을 오른쪽 클릭하고 ‘색상 레이블’을 고르세요."
      },
      {
        "kind": "new",
        "text": "얼굴 보정 설정을 인물 썸네일이 있는 프리셋으로 저장하고, ‘뷰티 프리셋’에서 다른 클립에 한 번에 적용할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "영상을 게시할 때 ‘영상에서 프레임 고르기’로 영상의 한 장면을 표지로 고를 수 있습니다."
      },
      {
        "kind": "new",
        "text": "실패한 내보내기는 내보내기 목록에서 이어서 할 수 있습니다. ‘내보내기 계속’은 멈춘 곳부터 이어 가고, 아니면 ‘다시 내보내기’를 고르세요."
      },
      {
        "kind": "new",
        "text": "OpenRouter에 새 영상 모델이 들어왔습니다. Meta의 Muse Video 2, 그리고 Wan 3.0 Prime을 대신하는 Alibaba의 HappyWan입니다."
      },
      {
        "kind": "new",
        "text": "이 컴퓨터나 로컬 네트워크에서 돌리는 내 모델(Ollama, LM Studio, vLLM, llama.cpp)은 이제 키가 필요 없습니다."
      },
      {
        "kind": "improved",
        "text": "스냅이 켜져 있으면 자르기 도구가 재생 헤드, 클립 가장자리, 마커에 붙어 정확히 그 위치에서 자릅니다."
      },
      {
        "kind": "improved",
        "text": "내보내는 중에 충돌이나 메모리 부족이 생겨도 실패하지 않고 이미 끝낸 부분부터 이어서 내보냅니다."
      },
      {
        "kind": "improved",
        "text": "영상 위에 자막을 얹은 4K 내보내기가 가벼워졌습니다. 테스트에서 CPU 시간은 약 15%, 메모리는 약 30% 줄었습니다."
      },
      {
        "kind": "improved",
        "text": "그래픽 카드가 더 많은 일을 합니다. Apple 실리콘에서는 제목과 자막을 Metal로 영상에 합성하고, NVIDIA 그래픽 카드가 있는 Windows에서는 색 보정 룩이나 HDR 소스가 있는 H.264 내보내기를 GPU에서 색 보정할 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "연결한 폴더(NAS나 다른 디스크)에 넣은 영상이 몇 초 안에 프로젝트 미디어에 나타납니다."
      },
      {
        "kind": "improved",
        "text": "마커가 있는 영상을 게시할 수 있고 마커도 함께 공유됩니다. 1GB가 넘는 렌더는 게시하면서 더 작은 사본을 만들어 보냅니다."
      },
      {
        "kind": "improved",
        "text": "Premiere Pro와 DaVinci Resolve용 편집 프로젝트가 원본 소스 파일을 더 많이 유지하고, 페이드는 불투명도 키프레임이 됩니다."
      },
      {
        "kind": "improved",
        "text": "Mac에서 HEIC 사진이 OpenFilm 어디서나 보이고, 미디어 패널에서 크게 열립니다."
      },
      {
        "kind": "improved",
        "text": "스크린숏 도구가 포커스를 가져가도(위챗 등) 메뉴와 팝오버가 닫히지 않아 캡처할 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "소리가 여러 개인 영상(화면 녹화 등)은 타임라인에 클립 하나로 들어가고, 나머지 소리는 클립 메뉴의 ‘나머지 소리 추가’로 넣을 수 있습니다."
      },
      {
        "kind": "fixed",
        "text": "그래픽이 응답하지 않을 때 내보내기가 렌더 준비 단계에서 계속 기다리지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "프로젝트를 자기 폴더로 내보낼 때 이미 있는 내보내기를 함께 묶지 않아, zip이 매번 두 배로 커지지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "X, Y, 각도 같은 숫자 칸에 -500을 입력하면 -500이 되고, 음수 값에서 드래그하거나 ↑ ↓를 눌러도 그 값에서 올바르게 바뀝니다."
      },
      {
        "kind": "fixed",
        "text": "아무것도 보이지 않던 창이 스스로 돌아옵니다."
      },
      {
        "kind": "fixed",
        "text": "커뮤니티에서 플러그인과 스킬을 읽지 못했다는 메시지가 더 이상 나오지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "Mac에서 exFAT이나 FAT 드라이브로 내보낸 파일이 한 번만 저장되고, 번호를 바꿔 가며 계속 다시 저장되지 않습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Estabiliza un clip de vídeo movido: activa Estabilizar en Propiedades del inspector, con una intensidad y Recorte automático."
      },
      {
        "kind": "new",
        "text": "Rellena las bandas de un vídeo o una imagen mostrados enteros con una copia desenfocada de sí mismos: Desenfoque, junto a Ajustar, Rellenar y Estirar."
      },
      {
        "kind": "new",
        "text": "Marca los clips con un color para distinguirlos: haz clic derecho en ellos y elige Etiqueta de color."
      },
      {
        "kind": "new",
        "text": "Guarda tu retoque facial como un preajuste con una miniatura del rostro y aplícalo a otros clips con un clic desde Preajustes de belleza."
      },
      {
        "kind": "new",
        "text": "Al publicar una película, elige su portada entre sus fotogramas con Elegir un fotograma."
      },
      {
        "kind": "new",
        "text": "Retoma una exportación fallida desde la lista de exportaciones: Continuar exportación sigue donde se detuvo, o elige Exportar de nuevo."
      },
      {
        "kind": "new",
        "text": "Nuevos modelos de vídeo en OpenRouter: Muse Video 2 de Meta y HappyWan de Alibaba, que sustituye a Wan 3.0 Prime."
      },
      {
        "kind": "new",
        "text": "Tus propios modelos en este ordenador o en tu red local (Ollama, LM Studio, vLLM, llama.cpp) ya no necesitan clave."
      },
      {
        "kind": "improved",
        "text": "Con el ajuste magnético activado, la cuchilla de corte se ajusta al cabezal, a los bordes de los clips y a los marcadores, y corta justo ahí."
      },
      {
        "kind": "improved",
        "text": "Una exportación que sufre un fallo o se queda sin memoria continúa desde las partes ya terminadas en lugar de fallar."
      },
      {
        "kind": "improved",
        "text": "Las exportaciones 4K con subtítulos sobre el metraje son más ligeras: en nuestra prueba, alrededor de un 15 % menos de procesador y un 30 % menos de memoria."
      },
      {
        "kind": "improved",
        "text": "La tarjeta gráfica hace más: en Apple silicon, los títulos y subtítulos se componen sobre el metraje con Metal, y en Windows con una tarjeta NVIDIA las exportaciones H.264 con looks de color o metraje HDR pueden etalonarse en la GPU."
      },
      {
        "kind": "improved",
        "text": "Un vídeo que añades a una carpeta vinculada (un NAS u otro disco) aparece en los medios del proyecto en segundos."
      },
      {
        "kind": "improved",
        "text": "Las películas con marcadores se pueden publicar y sus marcadores van con ellas. Un render de más de 1 GB se comparte como una copia más pequeña creada al publicar."
      },
      {
        "kind": "improved",
        "text": "Los proyectos de edición para Premiere Pro y DaVinci Resolve conservan más metraje como archivos originales, con los fundidos como fotogramas clave de opacidad."
      },
      {
        "kind": "improved",
        "text": "En Mac, las fotos HEIC se ven en todo OpenFilm y se abren en grande desde el panel de medios."
      },
      {
        "kind": "improved",
        "text": "Los menús y las ventanas emergentes siguen abiertos cuando una herramienta de captura toma el foco, como la de WeChat, así que se pueden capturar."
      },
      {
        "kind": "improved",
        "text": "Un vídeo con varios sonidos, como una grabación de pantalla, entra en la línea de tiempo como un solo clip; añade sus otros sonidos desde el menú del clip."
      },
      {
        "kind": "fixed",
        "text": "Las exportaciones ya no se quedan esperando para siempre al preparar el render cuando los gráficos dejan de responder."
      },
      {
        "kind": "fixed",
        "text": "Exportar un proyecto a su propia carpeta ya no incluye las exportaciones que ya estaban, que duplicaban cada zip."
      },
      {
        "kind": "fixed",
        "text": "Escribir -500 en un campo numérico como X, Y o un ángulo da -500, y arrastrar o pulsar ↑ ↓ desde un valor negativo cambia ese valor."
      },
      {
        "kind": "fixed",
        "text": "Una ventana que no muestra nada se recupera sola."
      },
      {
        "kind": "fixed",
        "text": "La Comunidad ya no dice que no pudo leer sus plugins y habilidades."
      },
      {
        "kind": "fixed",
        "text": "En Mac, una exportación a una unidad exFAT o FAT se guarda una sola vez, no una y otra vez con números nuevos."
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
