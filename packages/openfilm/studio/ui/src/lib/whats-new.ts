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
  "version": "0.5.3",
  "date": "2026-12-02",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "A project can hold several timelines from the same media, a 16:9 cut and a 9:16 one or a teaser, as tabs: + makes one, each tab's menu renames, duplicates, deletes or makes it the main timeline, and going from one to another is instant, each as you left it."
      },
      {
        "kind": "new",
        "text": "A timeline goes into another as a clip: drag its tab onto the timeline or pick Insert into this timeline, and double-click the clip to open that timeline."
      },
      {
        "kind": "new",
        "text": "Your agent works on the timeline shown, and the clips and moments you point at there are named in that timeline."
      },
      {
        "kind": "new",
        "text": "Volume keyframes: ⌘-click (or ⌥-click) a clip's volume line to add a point and drag it, or use the stopwatch beside Volume in the inspector's Sound tab."
      },
      {
        "kind": "new",
        "text": "Reselect part: right-click a video or sound clip to play another part of its file, keeping its place and length on the timeline."
      },
      {
        "kind": "new",
        "text": "Some characters of a text can have their own font, size, weight and color: select them in the Text inspector's box."
      },
      {
        "kind": "new",
        "text": "Reverse is in a video clip's right-click menu, beside Freeze frame."
      },
      {
        "kind": "new",
        "text": "The source viewer has buttons for Mark in, Mark out, Insert and Overwrite at the playhead, and pictures and videos crop to 3:4 as well."
      },
      {
        "kind": "new",
        "text": "The media library's Project files switch lists the project's other files, such as what an agent made beside the film, and the chat's @ finds every file."
      },
      {
        "kind": "new",
        "text": "On Windows, × keeps OpenFilm at the right end of the taskbar, where agents and exports carry on; Settings › General › Window turns it off."
      },
      {
        "kind": "new",
        "text": "Posts and comments translate into your own language (Settings › Services › Translate to), and faster; Translation picks its agent, model and reasoning effort as the other services do."
      },
      {
        "kind": "improved",
        "text": "A project's card shows its film's first frame until you choose a cover, and the projects' recycle bin no longer looks like a Delete button."
      },
      {
        "kind": "improved",
        "text": "The Community answers sooner, and a post's comments open with it and keep the lines they were typed in."
      },
      {
        "kind": "improved",
        "text": "A plugin's settings end with a link to OpenFilm's own settings, where storage, agents and models are."
      },
      {
        "kind": "fixed",
        "text": "Show inspector opens the panel in narrow layouts, and a layout box picked in Layers stays selected after it is aligned or moved."
      },
      {
        "kind": "fixed",
        "text": "Portuguese and Spanish subtitles no longer end a sentence after a title such as Sra. or Dra., and a short Portuguese line keeps its \"um\"."
      },
      {
        "kind": "fixed",
        "text": "A page saved to the library no longer shows \"Media not found\" in another project, and a timeline's media library shows the project's files."
      },
      {
        "kind": "fixed",
        "text": "The preview follows files changed in another app even when the system misses the change, and a film whose web font never arrives still updates."
      },
      {
        "kind": "fixed",
        "text": "A film shared from Windows plays in the Community, and the Community's banner no longer flickers on computers set to reduce motion."
      },
      {
        "kind": "fixed",
        "text": "On Windows, OpenFilm's folder stays where it was first put, so projects no longer seem lost after reopening the app."
      },
      {
        "kind": "fixed",
        "text": "On Windows, the path at the top of a page beside the sidebar takes clicks again, and a window left black when memory runs short draws again."
      },
      {
        "kind": "fixed",
        "text": "An installation missing files says so and offers the installer, instead of \"A JavaScript error occurred in the main process\"."
      },
      {
        "kind": "fixed",
        "text": "The Generate audio dialog closes only by its × or Cancel, so a click beside it no longer loses what you wrote."
      },
      {
        "kind": "fixed",
        "text": "DeepSeek Harness runs with full access, as every other agent does, and no longer refuses to write outside the project."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "一个项目可以有多条时间线，共用同一批素材（16:9 一版、9:16 一版、再剪个预告），以标签显示：点 + 新建，每个标签的菜单可以重命名、复制、删除或设为主时间线；切换瞬间完成，每条都保持你离开时的样子。"
      },
      {
        "kind": "new",
        "text": "时间线可以作为片段放进另一条时间线：把它的标签拖到时间线上，或选「插入到当前时间线」；双击这个片段就打开那条时间线。"
      },
      {
        "kind": "new",
        "text": "智能体在当前显示的时间线上工作，你在这里指给它的片段和时刻也按这条时间线来认。"
      },
      {
        "kind": "new",
        "text": "音量关键帧：按住 ⌘（或 ⌥）点击片段的音量线加一个点，再拖动它；也可以用检查器「声音」页里音量旁的秒表。"
      },
      {
        "kind": "new",
        "text": "重选时段：右键视频或声音片段，换素材里的另一段来播，片段在时间线上的位置和长度不变。"
      },
      {
        "kind": "new",
        "text": "一段文字里的部分字可以单独设字体、字号、粗细和颜色：在文字检查器的输入框里选中它们就行。"
      },
      {
        "kind": "new",
        "text": "倒放加进了视频片段的右键菜单，就在「定格帧」旁边。"
      },
      {
        "kind": "new",
        "text": "源素材预览加了「设入点」「设出点」「插入到播放头处」「覆盖到播放头处」按钮；图片和视频也能裁成 3:4。"
      },
      {
        "kind": "new",
        "text": "素材面板的「项目文件」开关能列出项目里的其他文件，比如智能体在影片旁边做的东西；对话里的 @ 也能找到所有文件。"
      },
      {
        "kind": "new",
        "text": "Windows 上点 × 后 OpenFilm 留在任务栏右下角，智能体和导出继续进行；在「设置 › 通用 › 窗口」里可以关掉。"
      },
      {
        "kind": "new",
        "text": "帖子和评论会翻译成你自己的语言（设置 › 服务 › 翻译成），也更快了；「翻译」和其他服务一样，可以选智能体、模型和思考强度。"
      },
      {
        "kind": "improved",
        "text": "没选封面时，项目卡片显示影片的第一帧；项目的回收站按钮不再像删除键。"
      },
      {
        "kind": "improved",
        "text": "社区响应更快；帖子的评论随帖子一起打开，并保留原来的换行。"
      },
      {
        "kind": "improved",
        "text": "插件设置的末尾有一个通往 OpenFilm 设置的链接，存储、智能体和模型都在那里。"
      },
      {
        "kind": "fixed",
        "text": "窄布局下「显示检查器」能打开面板了；在图层里选中的布局容器，对齐或移动后不再被取消选中。"
      },
      {
        "kind": "fixed",
        "text": "葡萄牙语和西班牙语字幕不再在 Sra.、Dra. 这类称谓后断句；葡萄牙语的短句也会保留「um」。"
      },
      {
        "kind": "fixed",
        "text": "存进资源库的页面放到别的项目里，不再显示「找不到媒体」；时间线的素材面板显示的就是项目的文件。"
      },
      {
        "kind": "fixed",
        "text": "在其他应用里改了文件，即使系统漏报，预览也能跟上；网页字体一直加载不到的影片也能正常更新。"
      },
      {
        "kind": "fixed",
        "text": "从 Windows 分享的影片能在社区里播放了；系统开了减少动态效果时，社区顶部的横幅不再闪烁。"
      },
      {
        "kind": "fixed",
        "text": "Windows 上 OpenFilm 的文件夹固定在第一次放的位置，重开应用后项目不会再像丢了一样。"
      },
      {
        "kind": "fixed",
        "text": "Windows 上，侧边栏旁页面顶部的路径又能点了；内存不足时变黑的窗口会重新绘制。"
      },
      {
        "kind": "fixed",
        "text": "安装缺了文件时会直接说明，并提供安装包下载，不再弹出「A JavaScript error occurred in the main process」。"
      },
      {
        "kind": "fixed",
        "text": "「生成音频」对话框只能用 × 或「取消」关闭，误点旁边不会再丢掉写好的内容。"
      },
      {
        "kind": "fixed",
        "text": "DeepSeek Harness 和其他智能体一样以完全权限运行，不再拒绝写入项目以外的文件。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "1 つのプロジェクトに、同じ素材から複数のタイムライン（16:9 版と 9:16 版、予告編など）を持てます。タブで表示され、+ で作成、各タブのメニューで名前の変更・複製・削除・メインタイムラインにする、ができます。切り替えは一瞬で、どれも離れたときのままです。"
      },
      {
        "kind": "new",
        "text": "タイムラインを別のタイムラインにクリップとして入れられます。タブをタイムラインにドラッグするか「このタイムラインに挿入」を選び、クリップをダブルクリックするとそのタイムラインが開きます。"
      },
      {
        "kind": "new",
        "text": "エージェントは表示中のタイムラインで作業し、そこで指し示したクリップや時点もそのタイムラインのものとして伝わります。"
      },
      {
        "kind": "new",
        "text": "音量のキーフレーム：クリップの音量ラインを ⌘ クリック（または ⌥ クリック）して点を追加し、ドラッグします。インスペクターの「サウンド」タブで、音量の横のストップウォッチも使えます。"
      },
      {
        "kind": "new",
        "text": "区間を選び直す：ビデオやサウンドのクリップを右クリックすると、タイムライン上の位置と長さはそのままで、素材の別の部分を再生できます。"
      },
      {
        "kind": "new",
        "text": "テキストの一部の文字だけ、フォント・サイズ・太さ・色を変えられます。テキストのインスペクターの入力欄でその文字を選択してください。"
      },
      {
        "kind": "new",
        "text": "逆再生が、ビデオクリップの右クリックメニューの「フリーズフレーム」の隣に入りました。"
      },
      {
        "kind": "new",
        "text": "ソースビューアに「イン点を設定」「アウト点を設定」「再生ヘッドに挿入」「再生ヘッドに上書き」のボタンが付きました。画像とビデオは 3:4 にも切り抜けます。"
      },
      {
        "kind": "new",
        "text": "素材パネルの「プロジェクトファイル」スイッチで、エージェントが映像の横に作ったものなど、プロジェクトのほかのファイルも表示できます。チャットの @ ではすべてのファイルが見つかります。"
      },
      {
        "kind": "new",
        "text": "Windows では × を押すと OpenFilm がタスクバーの右端に残り、エージェントと書き出しは続きます。「設定 › 一般 › ウィンドウ」でオフにできます。"
      },
      {
        "kind": "new",
        "text": "投稿とコメントが自分の言語に翻訳されます（設定 › サービス › 翻訳先の言語）。翻訳は速くなり、「翻訳」もほかのサービスと同じくエージェント、モデル、思考の深さを選べます。"
      },
      {
        "kind": "improved",
        "text": "カバーを選ぶまで、プロジェクトのカードには映像の最初のフレームが表示されます。プロジェクトのごみ箱ボタンは削除ボタンに見えなくなりました。"
      },
      {
        "kind": "improved",
        "text": "コミュニティの応答が速くなりました。投稿のコメントは投稿と一緒に開き、入力したときの改行が保たれます。"
      },
      {
        "kind": "improved",
        "text": "プラグインの設定の最後に、OpenFilm 自体の設定（ストレージ、エージェント、モデル）へのリンクが付きました。"
      },
      {
        "kind": "fixed",
        "text": "狭いレイアウトでも「インスペクターを表示」でパネルが開きます。レイヤーで選んだレイアウトボックスは、整列や移動のあとも選択されたままです。"
      },
      {
        "kind": "fixed",
        "text": "ポルトガル語とスペイン語の字幕が、Sra. や Dra. などの敬称の後で文を区切らなくなりました。ポルトガル語の短い行は「um」を保ちます。"
      },
      {
        "kind": "fixed",
        "text": "ライブラリに保存したページを別のプロジェクトで使っても「メディアが見つかりません」と表示されなくなりました。タイムラインの素材パネルにはプロジェクトのファイルが表示されます。"
      },
      {
        "kind": "fixed",
        "text": "ほかのアプリで変更したファイルを、システムが知らせなくてもプレビューが反映します。Web フォントが届かない映像も更新されます。"
      },
      {
        "kind": "fixed",
        "text": "Windows から共有した映像がコミュニティで再生できるようになりました。動きを減らす設定のコンピュータで、コミュニティのバナーがちらつかなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "Windows で OpenFilm のフォルダが最初に置いた場所に固定され、アプリを開き直してもプロジェクトが消えたように見えなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "Windows で、サイドバーの横に表示したページ上部のパスが再びクリックできます。メモリ不足で黒くなったウィンドウも描き直されます。"
      },
      {
        "kind": "fixed",
        "text": "ファイルが欠けたインストールでは、「A JavaScript error occurred in the main process」の代わりにその旨を伝え、インストーラーのダウンロードを案内します。"
      },
      {
        "kind": "fixed",
        "text": "「音声を生成」ダイアログは × か「キャンセル」でのみ閉じ、横をクリックしても書いた内容が消えなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "DeepSeek Harness はほかのエージェントと同じくフルアクセスで動き、プロジェクト外への書き込みを拒まなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "한 프로젝트에 같은 소재로 여러 타임라인(16:9 버전, 9:16 버전, 예고편 등)을 둘 수 있습니다. 탭으로 표시되며 +로 만들고, 각 탭의 메뉴에서 이름 바꾸기, 복제, 삭제, 메인 타임라인으로 설정을 할 수 있습니다. 전환은 즉시 되고, 각각 떠날 때 그대로입니다."
      },
      {
        "kind": "new",
        "text": "타임라인을 다른 타임라인에 클립으로 넣을 수 있습니다. 탭을 타임라인으로 드래그하거나 '현재 타임라인에 삽입'을 고르고, 클립을 두 번 클릭하면 그 타임라인이 열립니다."
      },
      {
        "kind": "new",
        "text": "에이전트는 표시된 타임라인에서 작업하고, 거기서 가리킨 클립과 시점도 그 타임라인 기준으로 전달됩니다."
      },
      {
        "kind": "new",
        "text": "볼륨 키프레임: 클립의 볼륨 선을 ⌘ 클릭(또는 ⌥ 클릭)해 점을 추가하고 드래그하세요. 인스펙터의 사운드 탭에서 볼륨 옆 스톱워치를 써도 됩니다."
      },
      {
        "kind": "new",
        "text": "구간 다시 선택: 비디오나 사운드 클립을 오른쪽 클릭하면 타임라인에서의 위치와 길이는 그대로 두고 소재의 다른 부분을 재생할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "텍스트의 일부 글자만 글꼴, 크기, 굵기, 색을 따로 정할 수 있습니다. 텍스트 인스펙터의 입력란에서 그 글자를 선택하세요."
      },
      {
        "kind": "new",
        "text": "역재생이 비디오 클립의 오른쪽 클릭 메뉴, 프레임 고정 옆에 들어갔습니다."
      },
      {
        "kind": "new",
        "text": "소스 뷰어에 시작점 지정, 끝점 지정, 재생 헤드에 삽입, 재생 헤드에 덮어쓰기 버튼이 생겼습니다. 이미지와 비디오를 3:4로도 자를 수 있습니다."
      },
      {
        "kind": "new",
        "text": "소재 패널의 '프로젝트 파일' 스위치로 에이전트가 영상 옆에 만든 것 등 프로젝트의 다른 파일도 볼 수 있습니다. 채팅의 @로 모든 파일을 찾을 수 있습니다."
      },
      {
        "kind": "new",
        "text": "Windows에서 ×를 누르면 OpenFilm이 작업 표시줄 오른쪽 끝에 남아 에이전트와 내보내기가 계속됩니다. 설정 › 일반 › 창에서 끌 수 있습니다."
      },
      {
        "kind": "new",
        "text": "게시물과 댓글이 내 언어로 번역되고(설정 › 서비스 › 번역할 언어) 더 빨라졌습니다. 번역도 다른 서비스처럼 에이전트, 모델, 사고 수준을 고를 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "표지를 고르기 전까지 프로젝트 카드에 영상의 첫 프레임이 보입니다. 프로젝트 휴지통 버튼이 더 이상 삭제 버튼처럼 보이지 않습니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티 응답이 빨라졌습니다. 게시물의 댓글은 게시물과 함께 열리고 입력한 줄바꿈을 유지합니다."
      },
      {
        "kind": "improved",
        "text": "플러그인 설정 끝에 OpenFilm 자체 설정(저장 공간, 에이전트, 모델)으로 가는 링크가 생겼습니다."
      },
      {
        "kind": "fixed",
        "text": "좁은 레이아웃에서도 인스펙터 표시로 패널이 열립니다. 레이어에서 고른 레이아웃 상자는 정렬하거나 옮긴 뒤에도 선택된 채로 남습니다."
      },
      {
        "kind": "fixed",
        "text": "포르투갈어와 스페인어 자막이 Sra.나 Dra. 같은 호칭 뒤에서 문장을 끊지 않습니다. 포르투갈어의 짧은 줄은 'um'을 유지합니다."
      },
      {
        "kind": "fixed",
        "text": "라이브러리에 저장한 페이지를 다른 프로젝트에서 써도 '미디어를 찾을 수 없음'이 뜨지 않습니다. 타임라인의 소재 패널에는 프로젝트의 파일이 표시됩니다."
      },
      {
        "kind": "fixed",
        "text": "다른 앱에서 바꾼 파일을 시스템이 알려 주지 않아도 미리보기가 따라갑니다. 웹 글꼴이 끝내 오지 않는 영상도 업데이트됩니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 공유한 영상이 커뮤니티에서 재생됩니다. 동작 줄이기를 켠 컴퓨터에서 커뮤니티 배너가 깜박이지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 OpenFilm 폴더가 처음 둔 곳에 고정되어, 앱을 다시 열어도 프로젝트가 사라진 것처럼 보이지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 사이드바 옆에 표시한 페이지 위쪽의 경로를 다시 클릭할 수 있고, 메모리가 부족해 검게 변한 창도 다시 그려집니다."
      },
      {
        "kind": "fixed",
        "text": "파일이 빠진 설치에서는 'A JavaScript error occurred in the main process' 대신 그 사실을 알리고 설치 프로그램 다운로드를 안내합니다."
      },
      {
        "kind": "fixed",
        "text": "'오디오 생성' 대화상자는 ×나 취소로만 닫혀, 옆을 클릭해도 쓴 내용이 사라지지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "DeepSeek Harness가 다른 에이전트처럼 전체 권한으로 실행되어 프로젝트 밖 쓰기를 거부하지 않습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Un proyecto puede tener varias líneas de tiempo con el mismo material (un corte 16:9 y otro 9:16, un avance), en pestañas: + crea una y el menú de cada pestaña la renombra, la duplica, la elimina o la hace línea de tiempo principal; pasar de una a otra es instantáneo y cada una queda como la dejaste."
      },
      {
        "kind": "new",
        "text": "Una línea de tiempo entra en otra como un clip: arrastra su pestaña a la línea de tiempo o elige Insertar en esta línea de tiempo, y haz doble clic en el clip para abrirla."
      },
      {
        "kind": "new",
        "text": "Tu agente trabaja en la línea de tiempo que se muestra, y los clips y momentos que señalas ahí se nombran en esa línea de tiempo."
      },
      {
        "kind": "new",
        "text": "Fotogramas clave de volumen: haz ⌘-clic (o ⌥-clic) en la línea de volumen de un clip para añadir un punto y arrástralo, o usa el cronómetro junto a Volumen en la pestaña Sonido del inspector."
      },
      {
        "kind": "new",
        "text": "Elegir otra parte: haz clic derecho en un clip de vídeo o sonido para reproducir otra parte de su archivo, con el mismo lugar y la misma duración en la línea de tiempo."
      },
      {
        "kind": "new",
        "text": "Algunos caracteres de un texto pueden tener su propia fuente, tamaño, grosor y color: selecciónalos en el cuadro del inspector de Texto."
      },
      {
        "kind": "new",
        "text": "Reproducir al revés está en el menú contextual de un clip de vídeo, junto a Congelar fotograma."
      },
      {
        "kind": "new",
        "text": "El visor de origen tiene botones para Marcar entrada, Marcar salida, Insertar y Sobrescribir en el cabezal, y las imágenes y los vídeos también se recortan a 3:4."
      },
      {
        "kind": "new",
        "text": "El interruptor Archivos del proyecto del panel de medios muestra los demás archivos del proyecto, como lo que un agente hizo junto a la película, y la @ del chat encuentra todos los archivos."
      },
      {
        "kind": "new",
        "text": "En Windows, × deja OpenFilm en el extremo derecho de la barra de tareas, donde los agentes y las exportaciones siguen; Ajustes › General › Ventana lo desactiva."
      },
      {
        "kind": "new",
        "text": "Las publicaciones y los comentarios se traducen a tu idioma (Ajustes › Servicios › Traducir a), y más rápido; Traducción elige su agente, modelo y nivel de razonamiento como los demás servicios."
      },
      {
        "kind": "improved",
        "text": "La tarjeta de un proyecto muestra el primer fotograma de su película hasta que eliges una portada, y la papelera de los proyectos ya no parece un botón de eliminar."
      },
      {
        "kind": "improved",
        "text": "La Comunidad responde antes, y los comentarios de una publicación se abren con ella y conservan sus saltos de línea."
      },
      {
        "kind": "improved",
        "text": "Los ajustes de un plugin terminan con un enlace a los ajustes de OpenFilm, donde están el almacenamiento, los agentes y los modelos."
      },
      {
        "kind": "fixed",
        "text": "Mostrar inspector abre el panel en diseños estrechos, y una caja de diseño elegida en Capas sigue seleccionada después de alinearla o moverla."
      },
      {
        "kind": "fixed",
        "text": "Los subtítulos en portugués y español ya no terminan una frase tras un tratamiento como Sra. o Dra., y una línea corta en portugués conserva su «um»."
      },
      {
        "kind": "fixed",
        "text": "Una página guardada en la biblioteca ya no muestra «Medio no encontrado» en otro proyecto, y el panel de medios de una línea de tiempo muestra los archivos del proyecto."
      },
      {
        "kind": "fixed",
        "text": "La vista previa sigue los archivos cambiados en otra app aunque el sistema no avise, y una película cuya fuente web nunca llega se actualiza igual."
      },
      {
        "kind": "fixed",
        "text": "Una película compartida desde Windows se reproduce en la Comunidad, y el banner de la Comunidad ya no parpadea en ordenadores con el movimiento reducido."
      },
      {
        "kind": "fixed",
        "text": "En Windows, la carpeta de OpenFilm se queda donde se puso al principio, así que los proyectos ya no parecen perdidos al volver a abrir la app."
      },
      {
        "kind": "fixed",
        "text": "En Windows, la ruta en lo alto de una página junto a la barra lateral vuelve a recibir clics, y una ventana que quedaba negra por falta de memoria se vuelve a dibujar."
      },
      {
        "kind": "fixed",
        "text": "Una instalación a la que le faltan archivos lo dice y ofrece el instalador, en lugar de «A JavaScript error occurred in the main process»."
      },
      {
        "kind": "fixed",
        "text": "El diálogo Generar audio solo se cierra con su × o Cancelar, así que un clic al lado ya no pierde lo que escribiste."
      },
      {
        "kind": "fixed",
        "text": "DeepSeek Harness funciona con acceso completo, como los demás agentes, y ya no se niega a escribir fuera del proyecto."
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
