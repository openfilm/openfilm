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
  "version": "0.5.4",
  "date": "2026-12-07",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Several conversations can change one project at once while you edit it: undoing a conversation's turn takes back only what it wrote and keeps your changes and the other conversations'."
      },
      {
        "kind": "new",
        "text": "Change the timeline while an agent works and it is told what you changed and fits its work around it; your edit lands only on what you saw."
      },
      {
        "kind": "new",
        "text": "A message you send while a task runs waits its turn instead of stopping it; Stop and send sends it at once."
      },
      {
        "kind": "new",
        "text": "The timeline tabs show which agent works on which timeline, and the chat says which timeline your message changes."
      },
      {
        "kind": "new",
        "text": "Open an editor in a window of its own: right-click its tab and choose Open in New Window, or drag the tab out of the window."
      },
      {
        "kind": "new",
        "text": "Titles, motion graphics, the Library's animations and compound clips have a speed, as videos and sounds do."
      },
      {
        "kind": "new",
        "text": "Add to my presets: right-click words, a caption or clips on the timeline to keep them in My presets."
      },
      {
        "kind": "new",
        "text": "Export › Editing project takes every timeline of a project, or the ones you tick, in one export, and can make an OpenTimelineIO (.otio) project."
      },
      {
        "kind": "new",
        "text": "Community films play as on video sites: a billboard of picks, collections that play in order, captions you can turn off, and play counts."
      },
      {
        "kind": "new",
        "text": "Community posts read as a timeline, For you and Following, and Reply answers a post where it is."
      },
      {
        "kind": "new",
        "text": "Publishing runs in the background: keep working while the card at the bottom left shows how far it has got, and cancel it there."
      },
      {
        "kind": "new",
        "text": "Every service in Settings › Services can be set to None."
      },
      {
        "kind": "new",
        "text": "Settings › General › Storage lists what each area holds, to show, clear, restore or delete, and cleans old cache and the recycle bin by itself unless you turn that off."
      },
      {
        "kind": "new",
        "text": "Connect Blender and DaVinci Resolve Studio on your computer, 23 services such as Figma, GitHub, Linear and Zapier, or any MCP server by its address, and every agent can work with them."
      },
      {
        "kind": "improved",
        "text": "OpenFilm's own agent starts lighter, takes fewer steps, answers in your language from its first line, and stops once what you asked for works."
      },
      {
        "kind": "improved",
        "text": "The Export window is redesigned around the picture, with a strip of the film to choose the part."
      },
      {
        "kind": "improved",
        "text": "剪映 and CapCut drafts export much faster, and so do moving pictures and AV1 or VP9 footage."
      },
      {
        "kind": "improved",
        "text": "The Community opens at once and keeps up as it changes."
      },
      {
        "kind": "improved",
        "text": "The Browser is now got from its page in the Community (Community › Plugins), and a new tab shows your bookmarks."
      },
      {
        "kind": "improved",
        "text": "Cut's layout is kept for each conversation and each timeline, and custom layouts are back in the Layout menu."
      },
      {
        "kind": "improved",
        "text": "Cut's keyframes work as in a mainstream editor: ‹ ◇ › beside each property sets one at the playhead, and on the timeline you drag them or right-click one for its curve."
      },
      {
        "kind": "fixed",
        "text": "A Windows update can no longer leave OpenFilm uninstalled, and closing the window on Windows asks whether to keep it running or quit."
      },
      {
        "kind": "fixed",
        "text": "A film that plays another of its timelines as a clip, and phone screen recordings, export again."
      },
      {
        "kind": "fixed",
        "text": "A filter from the Community goes onto the timeline again, and markers added in another workbench show at once."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "多个对话可以同时修改同一个项目，你也可以同时在 Studio 里编辑：撤销某个对话的一轮，只撤回它写的内容，你和其他对话的修改都会保留。"
      },
      {
        "kind": "new",
        "text": "agent 工作时你改了时间线，它会知道你改了什么，并接着你的修改继续做；你的修改只会落在你看到的版本上。"
      },
      {
        "kind": "new",
        "text": "任务运行时发出的消息会排队，等任务做完再发，不再打断它；点「停止并发送」可以立刻发出。"
      },
      {
        "kind": "new",
        "text": "时间线标签页上能看到哪个 agent 在改哪条时间线，聊天框也会说明这条消息改的是哪条时间线。"
      },
      {
        "kind": "new",
        "text": "编辑器可以在独立窗口中打开：右键标签页选「在新窗口中打开」，或把标签页拖出窗口。"
      },
      {
        "kind": "new",
        "text": "标题、动态图形、资源库动画和复合片段也能调速了，和视频、音频一样。"
      },
      {
        "kind": "new",
        "text": "添加到我的预设：在时间线上右键文字、字幕或片段，就能存进「我的预设」。"
      },
      {
        "kind": "new",
        "text": "导出 › 剪辑工程可以一次导出项目的全部时间线或勾选的几条，还能导出 OpenTimelineIO（.otio）工程。"
      },
      {
        "kind": "new",
        "text": "社区影片像视频网站一样观看：精选大屏、按顺序播放的合集、可以关闭的字幕，还有播放次数。"
      },
      {
        "kind": "new",
        "text": "社区帖子以时间线呈现，分「推荐」和「关注」，回复直接在原处进行。"
      },
      {
        "kind": "new",
        "text": "发布在后台进行：可以继续做别的，进度显示在左下角的卡片上，也能在那里取消。"
      },
      {
        "kind": "new",
        "text": "设置 › 服务里的每一项服务都可以设为「无」。"
      },
      {
        "kind": "new",
        "text": "设置 › 通用 › 存储会列出每个区域里有什么，可以查看、清理、恢复或删除；旧缓存和回收站会自动清理，也可以关掉。"
      },
      {
        "kind": "new",
        "text": "可连接本机的 Blender 和 DaVinci Resolve Studio、Figma、GitHub、Linear、Zapier 等 23 项服务，或按地址添加任意 MCP 服务器，所有 agent 都能使用。"
      },
      {
        "kind": "improved",
        "text": "OpenFilm 自带的 agent 启动更轻、步骤更少，从第一句起就用你的语言回复，做好你要的就停下。"
      },
      {
        "kind": "improved",
        "text": "导出窗口围绕画面重新设计，用下方的影片条选择要导出的部分。"
      },
      {
        "kind": "improved",
        "text": "剪映和 CapCut 草稿导出快了很多，带动画的画面和 AV1、VP9 素材也导出得更快。"
      },
      {
        "kind": "improved",
        "text": "社区打开即显示，内容有变化时实时更新。"
      },
      {
        "kind": "improved",
        "text": "浏览器改为在社区的插件页获取（社区 › 插件），新标签页会显示你的书签。"
      },
      {
        "kind": "improved",
        "text": "剪辑布局按每个对话、每条时间线分别保存，自定义布局也回到了布局菜单里。"
      },
      {
        "kind": "improved",
        "text": "Cut 的关键帧与主流剪辑软件一致：属性旁的 ‹ ◇ › 在播放头处打关键帧，时间线上可拖动关键帧，右键设置缓入、缓出等曲线。"
      },
      {
        "kind": "fixed",
        "text": "Windows 更新不会再把 OpenFilm 卸载掉；在 Windows 上关闭窗口时会询问是保持运行还是退出。"
      },
      {
        "kind": "fixed",
        "text": "把另一条时间线当作片段的影片和手机录屏，都能正常导出了。"
      },
      {
        "kind": "fixed",
        "text": "社区里的滤镜又能加到时间线上了，其他工作台添加的标记也会立刻显示。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "複数の会話で1つのプロジェクトを同時に変更でき、その間も Studio で編集できます。会話のターンを取り消すと、その会話が書いた内容だけが戻り、あなたや他の会話の変更は残ります。"
      },
      {
        "kind": "new",
        "text": "エージェントの作業中にタイムラインを変更すると、何を変えたかがエージェントに伝わり、それに合わせて作業を続けます。あなたの編集は、見ていた内容にだけ反映されます。"
      },
      {
        "kind": "new",
        "text": "タスクの実行中に送ったメッセージは、タスクを止めずに順番を待ちます。「停止して送信」ですぐに送ることもできます。"
      },
      {
        "kind": "new",
        "text": "タイムラインのタブに、どのエージェントがどのタイムラインで作業しているかが表示され、チャットではメッセージがどのタイムラインを変えるかが示されます。"
      },
      {
        "kind": "new",
        "text": "エディタを専用のウインドウで開けます。タブを右クリックして「新しいウインドウで開く」を選ぶか、タブをウインドウの外へドラッグします。"
      },
      {
        "kind": "new",
        "text": "タイトル、モーショングラフィックス、ライブラリのアニメーション、複合クリップにも、動画や音声と同じように速度を設定できます。"
      },
      {
        "kind": "new",
        "text": "マイプリセットに追加：タイムライン上の文字、字幕、クリップを右クリックして「マイプリセット」に保存できます。"
      },
      {
        "kind": "new",
        "text": "書き出し › 編集プロジェクトで、プロジェクトのすべてのタイムライン、またはチェックしたものを一度に書き出せます。OpenTimelineIO（.otio）にも対応しました。"
      },
      {
        "kind": "new",
        "text": "コミュニティの作品を動画サイトのように観られます。ピックアップの大きな表示、順番に再生されるコレクション、オフにできる字幕、再生回数。"
      },
      {
        "kind": "new",
        "text": "コミュニティの投稿は「おすすめ」と「フォロー中」のタイムラインで読め、返信はその場でできます。"
      },
      {
        "kind": "new",
        "text": "公開はバックグラウンドで進みます。作業を続けながら左下のカードで進み具合を確認でき、そこから取り消すこともできます。"
      },
      {
        "kind": "new",
        "text": "設定 › サービスのどのサービスも「なし」にできます。"
      },
      {
        "kind": "new",
        "text": "設定 › 一般 › ストレージで各領域の中身を一覧し、表示、消去、復元、削除ができます。古いキャッシュとごみ箱は、オフにしない限り自動で片付きます。"
      },
      {
        "kind": "new",
        "text": "このコンピュータの Blender と DaVinci Resolve Studio、Figma・GitHub・Linear・Zapier など 23 のサービス、またはアドレスで任意の MCP サーバーを接続すると、すべてのエージェントが使えます。"
      },
      {
        "kind": "improved",
        "text": "OpenFilm 自身のエージェントは起動が軽く、手順が少なくなり、最初の一文からあなたの言語で答え、頼んだことができた時点で止まります。"
      },
      {
        "kind": "improved",
        "text": "書き出しウインドウを画面中心に作り直し、下の作品ストリップで書き出す範囲を選べるようにしました。"
      },
      {
        "kind": "improved",
        "text": "剪映と CapCut の下書きの書き出しが大幅に速くなり、動きのある画像や AV1・VP9 の映像も速く書き出せます。"
      },
      {
        "kind": "improved",
        "text": "コミュニティはすぐに開き、変化があればその場で更新されます。"
      },
      {
        "kind": "improved",
        "text": "ブラウザはコミュニティのプラグインページ（コミュニティ › プラグイン）から入手するようになり、新しいタブにはブックマークが表示されます。"
      },
      {
        "kind": "improved",
        "text": "Cut の配置は会話ごと、タイムラインごとに保存され、カスタム配置も配置メニューに戻りました。"
      },
      {
        "kind": "improved",
        "text": "Cut のキーフレームが一般的な編集ソフトと同じ操作になりました。各プロパティの ‹ ◇ › で再生ヘッドにキーフレームを追加し、タイムラインでドラッグしたり、右クリックでイーズインなどのカーブを選べます。"
      },
      {
        "kind": "fixed",
        "text": "Windows の更新で OpenFilm がアンインストールされたままになることはなくなりました。Windows でウインドウを閉じると、動かし続けるか終了するかを尋ねます。"
      },
      {
        "kind": "fixed",
        "text": "別のタイムラインをクリップとして使う作品と、スマートフォンの画面収録を、再び書き出せるようになりました。"
      },
      {
        "kind": "fixed",
        "text": "コミュニティのフィルターを再びタイムラインに追加でき、別のワークベンチで追加したマーカーもすぐに表示されます。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "여러 대화가 한 프로젝트를 동시에 바꿀 수 있고, 그동안 Studio에서 직접 편집할 수도 있습니다. 대화의 한 턴을 취소하면 그 대화가 쓴 것만 되돌리고, 내 변경과 다른 대화의 변경은 그대로 둡니다."
      },
      {
        "kind": "new",
        "text": "에이전트가 작업하는 동안 타임라인을 바꾸면, 무엇을 바꿨는지 에이전트에게 전달되고 그에 맞춰 작업을 이어갑니다. 내 편집은 내가 보던 내용에만 적용됩니다."
      },
      {
        "kind": "new",
        "text": "작업이 실행 중일 때 보낸 메시지는 작업을 멈추지 않고 차례를 기다립니다. '중지하고 보내기'로 바로 보낼 수도 있습니다."
      },
      {
        "kind": "new",
        "text": "타임라인 탭에 어떤 에이전트가 어떤 타임라인에서 작업 중인지 표시되고, 채팅은 메시지가 어느 타임라인을 바꾸는지 알려 줍니다."
      },
      {
        "kind": "new",
        "text": "편집기를 별도 창에서 열 수 있습니다. 탭을 오른쪽 클릭해 '새 창에서 열기'를 고르거나, 탭을 창 밖으로 끌어내세요."
      },
      {
        "kind": "new",
        "text": "제목, 모션 그래픽, 라이브러리 애니메이션, 복합 클립도 영상과 소리처럼 속도를 바꿀 수 있습니다."
      },
      {
        "kind": "new",
        "text": "내 프리셋에 추가: 타임라인의 글자, 자막, 클립을 오른쪽 클릭해 '내 프리셋'에 저장할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "내보내기 › 편집 프로젝트로 프로젝트의 모든 타임라인이나 선택한 타임라인을 한 번에 내보낼 수 있고, OpenTimelineIO(.otio) 프로젝트도 만들 수 있습니다."
      },
      {
        "kind": "new",
        "text": "커뮤니티 작품을 동영상 사이트처럼 볼 수 있습니다: 추천작 대형 배너, 순서대로 재생되는 컬렉션, 끌 수 있는 자막, 재생 수."
      },
      {
        "kind": "new",
        "text": "커뮤니티 게시물은 '추천'과 '팔로잉' 타임라인으로 읽고, 답글은 그 자리에서 답니다."
      },
      {
        "kind": "new",
        "text": "게시는 백그라운드에서 진행됩니다. 다른 작업을 계속하는 동안 왼쪽 아래 카드에서 진행 상황을 보고, 거기서 취소할 수도 있습니다."
      },
      {
        "kind": "new",
        "text": "설정 › 서비스의 모든 서비스를 '없음'으로 둘 수 있습니다."
      },
      {
        "kind": "new",
        "text": "설정 › 일반 › 저장 공간에서 각 영역에 무엇이 있는지 보고, 표시·비우기·복원·삭제를 할 수 있습니다. 오래된 캐시와 휴지통은 끄지 않는 한 자동으로 정리됩니다."
      },
      {
        "kind": "new",
        "text": "이 컴퓨터의 Blender와 DaVinci Resolve Studio, Figma·GitHub·Linear·Zapier 등 23개 서비스, 또는 주소로 추가한 MCP 서버를 연결하면 모든 에이전트가 함께 쓸 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "OpenFilm 자체 에이전트는 더 가볍게 시작하고 단계가 줄었으며, 첫 문장부터 내 언어로 답하고 요청한 것이 되면 멈춥니다."
      },
      {
        "kind": "improved",
        "text": "내보내기 창을 화면 중심으로 다시 설계했고, 아래의 작품 스트립으로 내보낼 부분을 고릅니다."
      },
      {
        "kind": "improved",
        "text": "剪映(Jianying)과 CapCut 초안 내보내기가 훨씬 빨라졌고, 움직이는 이미지와 AV1·VP9 영상도 더 빨리 내보냅니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티가 바로 열리고, 바뀌는 내용이 즉시 반영됩니다."
      },
      {
        "kind": "improved",
        "text": "브라우저는 이제 커뮤니티의 플러그인 페이지(커뮤니티 › 플러그인)에서 받고, 새 탭에는 북마크가 표시됩니다."
      },
      {
        "kind": "improved",
        "text": "Cut의 레이아웃은 대화마다, 타임라인마다 따로 저장되고, 사용자 레이아웃도 레이아웃 메뉴로 돌아왔습니다."
      },
      {
        "kind": "improved",
        "text": "Cut의 키프레임이 일반적인 편집 프로그램처럼 동작합니다. 각 속성 옆의 ‹ ◇ ›로 재생 헤드에 키프레임을 추가하고, 타임라인에서 끌어 옮기거나 오른쪽 클릭으로 이즈 인 등 커브를 고를 수 있습니다."
      },
      {
        "kind": "fixed",
        "text": "Windows 업데이트 때문에 OpenFilm이 제거된 채 남는 일은 더 이상 없습니다. Windows에서 창을 닫으면 계속 실행할지 종료할지 묻습니다."
      },
      {
        "kind": "fixed",
        "text": "다른 타임라인을 클립으로 쓰는 작품과 휴대폰 화면 녹화를 다시 내보낼 수 있습니다."
      },
      {
        "kind": "fixed",
        "text": "커뮤니티의 필터를 다시 타임라인에 넣을 수 있고, 다른 워크벤치에서 추가한 마커도 바로 보입니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Varias conversaciones pueden cambiar un mismo proyecto a la vez mientras lo editas: deshacer un turno de una conversación quita solo lo que ella escribió y conserva tus cambios y los de las demás."
      },
      {
        "kind": "new",
        "text": "Si cambias la línea de tiempo mientras un agente trabaja, se le dice qué cambiaste y ajusta su trabajo a ello; tu edición se aplica solo a lo que estabas viendo."
      },
      {
        "kind": "new",
        "text": "Un mensaje enviado mientras una tarea se ejecuta espera su turno en vez de detenerla; Detener y enviar lo manda al momento."
      },
      {
        "kind": "new",
        "text": "Las pestañas de la línea de tiempo muestran qué agente trabaja en cada línea de tiempo, y el chat dice qué línea de tiempo cambia tu mensaje."
      },
      {
        "kind": "new",
        "text": "Abre un editor en una ventana propia: haz clic derecho en su pestaña y elige Abrir en una ventana nueva, o arrastra la pestaña fuera de la ventana."
      },
      {
        "kind": "new",
        "text": "Los títulos, los gráficos animados, las animaciones de la biblioteca y los clips compuestos tienen velocidad, como los vídeos y los sonidos."
      },
      {
        "kind": "new",
        "text": "Añadir a mis ajustes: haz clic derecho en textos, subtítulos o clips de la línea de tiempo para guardarlos en Mis ajustes."
      },
      {
        "kind": "new",
        "text": "Exportar › Proyecto de edición exporta de una vez todas las líneas de tiempo de un proyecto, o las que marques, y puede crear un proyecto OpenTimelineIO (.otio)."
      },
      {
        "kind": "new",
        "text": "Las películas de la comunidad se ven como en los sitios de vídeo: una cartelera de destacados, colecciones que se reproducen en orden, subtítulos que se pueden quitar y número de reproducciones."
      },
      {
        "kind": "new",
        "text": "Las publicaciones de la comunidad se leen como una cronología, Para ti y Siguiendo, y Responder contesta en el mismo sitio."
      },
      {
        "kind": "new",
        "text": "Publicar sigue en segundo plano: sigue trabajando mientras la tarjeta de abajo a la izquierda muestra el avance, y cancélalo desde ahí."
      },
      {
        "kind": "new",
        "text": "Cada servicio de Ajustes › Servicios se puede poner en Ninguno."
      },
      {
        "kind": "new",
        "text": "Ajustes › General › Almacenamiento muestra qué hay en cada zona para verlo, vaciarlo, restaurarlo o borrarlo, y limpia por sí solo la caché antigua y la papelera salvo que lo desactives."
      },
      {
        "kind": "new",
        "text": "Conecta Blender y DaVinci Resolve Studio de tu ordenador, 23 servicios como Figma, GitHub, Linear y Zapier, o cualquier servidor MCP por su dirección, y todos los agentes podrán usarlos."
      },
      {
        "kind": "improved",
        "text": "El agente propio de OpenFilm arranca más ligero, da menos pasos, responde en tu idioma desde la primera frase y se detiene en cuanto lo que pediste funciona."
      },
      {
        "kind": "improved",
        "text": "La ventana Exportar se ha rediseñado en torno a la imagen, con una tira de la película para elegir la parte."
      },
      {
        "kind": "improved",
        "text": "Los borradores de 剪映 (Jianying) y CapCut se exportan mucho más rápido, y también las imágenes en movimiento y el metraje AV1 o VP9."
      },
      {
        "kind": "improved",
        "text": "La comunidad se abre al instante y se mantiene al día a medida que cambia."
      },
      {
        "kind": "improved",
        "text": "El Navegador se consigue ahora en su página de la comunidad (Comunidad › Plugins), y una pestaña nueva muestra tus marcadores."
      },
      {
        "kind": "improved",
        "text": "La disposición de Cut se guarda para cada conversación y cada línea de tiempo, y los diseños personalizados vuelven al menú Disposición."
      },
      {
        "kind": "improved",
        "text": "Los fotogramas clave de Cut funcionan como en un editor habitual: ‹ ◇ › junto a cada propiedad pone uno en el cabezal, y en la línea de tiempo se arrastran o, con clic derecho, se elige su curva."
      },
      {
        "kind": "fixed",
        "text": "Una actualización de Windows ya no puede dejar OpenFilm desinstalado, y al cerrar la ventana en Windows se pregunta si seguir en marcha o salir."
      },
      {
        "kind": "fixed",
        "text": "Las películas que reproducen otra de sus líneas de tiempo como clip, y las grabaciones de pantalla del móvil, se exportan de nuevo."
      },
      {
        "kind": "fixed",
        "text": "Un filtro de la comunidad vuelve a entrar en la línea de tiempo, y los marcadores añadidos en otro espacio de trabajo aparecen al momento."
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
