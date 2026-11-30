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
  "version": "0.5.2",
  "date": "2026-11-30",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Cut has layouts for vertical films, as 剪映 has: the Layout button in Cut's top bar offers Vertical (viewer right) and Vertical (viewer left), with the viewer a full-height column, so a 9:16 film fills it."
      },
      {
        "kind": "new",
        "text": "The Community's Articles are now Posts, in boards (Showcase, Tutorial, Questions, Discussion and more), listed hot, new or top, with the pinned and the most liked as highlights."
      },
      {
        "kind": "new",
        "text": "A post's comments are threads, answers to answers, with likes on comments; a comment takes emoji and formatting, and Share is one button everywhere in the Community."
      },
      {
        "kind": "new",
        "text": "Translate a post or a comment in another language with your own agent: Settings › Services › Translation picks the agent and model."
      },
      {
        "kind": "new",
        "text": "Inworld makes video: MiniMax's Hailuo 3 Turbo, clips with sound, 5 to 10 seconds long."
      },
      {
        "kind": "improved",
        "text": "iPhone HDR footage keeps its look when graded: it is turned into SDR as the preview shows it, no longer flat and grey, and HDR and SDR clips match in every export."
      },
      {
        "kind": "improved",
        "text": "Premiere Pro and DaVinci Resolve XML also bring the footage itself, on a switched-off track under each clip with a look, with the whole file to trim into and its sound linked."
      },
      {
        "kind": "improved",
        "text": "The sidebar shows every project as the app opens, not only the open ones first and the rest a few seconds later."
      },
      {
        "kind": "improved",
        "text": "A Community profile's followers list says how many followers have no Community page yet, so its count and its list agree."
      },
      {
        "kind": "improved",
        "text": "On Windows, OpenFilm's folder goes in your Videos folder wherever you moved it, and a projects folder you choose in Settings › Storage gets the asset library beside it."
      },
      {
        "kind": "fixed",
        "text": "Agents and exports work on Intel Macs again."
      },
      {
        "kind": "fixed",
        "text": "Exports on Windows no longer fail with \"EBUSY: resource busy or locked, rename … resume.json\"."
      },
      {
        "kind": "fixed",
        "text": "Exports on Windows no longer repeat parts of the picture down the frame, as some H.264 and HEVC exports did."
      },
      {
        "kind": "fixed",
        "text": "Cut's and the canvas's shortcuts no longer act while the Community, the library or the projects cover the editor."
      },
      {
        "kind": "fixed",
        "text": "Renaming a project from the sidebar says why it could not, as the title bar does."
      },
      {
        "kind": "fixed",
        "text": "The cover design says why when Remove background or another step fails, and its Design with AI works again."
      },
      {
        "kind": "fixed",
        "text": "Switch account for CodeBuddy works: CodeBuddy opens in a terminal to sign out and in with another account."
      },
      {
        "kind": "fixed",
        "text": "Updating Google Antigravity from Settings › Agents works on Windows."
      },
      {
        "kind": "fixed",
        "text": "A new conversation's Assets chip has the name and icon of the Assets button it opens."
      },
      {
        "kind": "fixed",
        "text": "Liking, saving and commenting on a Community post work, and Esc closes only the window over a Community page."
      },
      {
        "kind": "fixed",
        "text": "A web page or a film built to be slow to read can no longer stall Studio."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "剪辑新增竖屏布局，和剪映一样：剪辑顶栏的布局按钮里有「竖屏创作（右）」「竖屏创作（左）」，预览占满一侧整列，9:16 的片子正好铺满。"
      },
      {
        "kind": "new",
        "text": "社区的文章改成了帖子，分在各个版块里（作品分享、教程、问答、讨论等），可以按热门、最新、最高排序，置顶和最受欢迎的帖子放在精选里。"
      },
      {
        "kind": "new",
        "text": "帖子的评论可以层层回复，评论也能点赞；写评论可以加表情和格式；社区里的分享统一成一个按钮。"
      },
      {
        "kind": "new",
        "text": "别的语言写的帖子和评论，可以用你自己的智能体翻译：在「设置 › 服务 › 翻译」里选智能体和模型。"
      },
      {
        "kind": "new",
        "text": "Inworld 可以生成视频了：MiniMax 海螺 3 Turbo，带声音，5 到 10 秒。"
      },
      {
        "kind": "improved",
        "text": "iPhone 拍的 HDR 素材调色后保持原样：先按预览里看到的样子转成 SDR 再调色，不再一调就发灰发平；HDR 和 SDR 片段在各种导出里也一致。"
      },
      {
        "kind": "improved",
        "text": "导出 Premiere Pro 和达芬奇 XML 时，带效果的片段下方会多一条关闭的原素材轨道：整段原文件可以随意修剪，声音也连在一起。"
      },
      {
        "kind": "improved",
        "text": "侧边栏打开应用时就显示全部项目，不再先出打开的几个、其余的过几秒才出来。"
      },
      {
        "kind": "improved",
        "text": "社区主页的粉丝列表会说明有几位还没有社区主页，数字和列表对得上。"
      },
      {
        "kind": "improved",
        "text": "Windows 上，OpenFilm 的文件夹跟着「视频」文件夹走，你把它挪到哪都行；在「设置 › 存储」里换了项目文件夹，素材库也会放在它旁边。"
      },
      {
        "kind": "fixed",
        "text": "Intel 芯片的 Mac 上，智能体和导出恢复正常。"
      },
      {
        "kind": "fixed",
        "text": "Windows 上导出不再报「EBUSY: resource busy or locked, rename … resume.json」。"
      },
      {
        "kind": "fixed",
        "text": "Windows 上导出的视频不再出现图形纵向重复、错位，部分 H.264 和 HEVC 导出曾有这个问题。"
      },
      {
        "kind": "fixed",
        "text": "社区、资源库或项目页盖住编辑器时，剪辑和画布的快捷键不再生效。"
      },
      {
        "kind": "fixed",
        "text": "在侧边栏重命名项目失败时，会和标题栏一样说明原因。"
      },
      {
        "kind": "fixed",
        "text": "封面设计里「抠图」等操作失败时会说明原因；AI 设计封面也恢复正常。"
      },
      {
        "kind": "fixed",
        "text": "CodeBuddy 的切换账号可以用了：会在终端里打开 CodeBuddy，退出后换另一个账号登录。"
      },
      {
        "kind": "fixed",
        "text": "Windows 上在「设置 › 智能体」里更新 Google Antigravity 恢复正常。"
      },
      {
        "kind": "fixed",
        "text": "新对话里的「素材」标签和它打开的素材按钮名字、图标一致了。"
      },
      {
        "kind": "fixed",
        "text": "社区帖子的点赞、收藏和评论恢复正常；在社区页面上的弹窗里按 Esc 只关掉这个弹窗。"
      },
      {
        "kind": "fixed",
        "text": "故意写得很难解析的网页或影片，不会再让 Studio 卡住。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "編集に縦型動画のレイアウトが加わりました（CapCut と同じく）。編集のトップバーにあるレイアウトボタンから「縦型編集（右）」「縦型編集（左）」を選ぶと、プレビューが片側の縦一列になり、9:16 の動画がぴったり収まります。"
      },
      {
        "kind": "new",
        "text": "コミュニティの記事は「投稿」になり、ボード（作品紹介、チュートリアル、質問、雑談など）に分かれました。人気順、新着順、トップ順で並べられ、固定された投稿と人気の投稿がハイライトに並びます。"
      },
      {
        "kind": "new",
        "text": "投稿のコメントはスレッドになり、返信に返信でき、コメントにいいねできます。コメントには絵文字と書式が使え、コミュニティの共有はどこでも同じボタンになりました。"
      },
      {
        "kind": "new",
        "text": "ほかの言語の投稿やコメントを、自分のエージェントで翻訳できます。「設定 › サービス › 翻訳」でエージェントとモデルを選びます。"
      },
      {
        "kind": "new",
        "text": "Inworld で動画を作れます。MiniMax の Hailuo 3 Turbo、音声付きで 5〜10 秒です。"
      },
      {
        "kind": "improved",
        "text": "iPhone の HDR 素材は色を調整しても見た目が保たれます。プレビューの見た目どおり SDR に変換してから調整するので、くすんで平板になりません。HDR と SDR のクリップはどの書き出しでもそろいます。"
      },
      {
        "kind": "improved",
        "text": "Premiere Pro と DaVinci Resolve の XML に、効果付きクリップの下に元素材そのもののトラック（オフ）が付くようになりました。ファイル全体をトリムでき、音声もリンクされています。"
      },
      {
        "kind": "improved",
        "text": "サイドバーはアプリを開いた時点ですべてのプロジェクトを表示します。開いているものが先に出て、残りが数秒遅れることはなくなりました。"
      },
      {
        "kind": "improved",
        "text": "コミュニティのプロフィールのフォロワー一覧に、まだコミュニティのページがないフォロワーの数が表示され、数と一覧が合うようになりました。"
      },
      {
        "kind": "improved",
        "text": "Windows では OpenFilm のフォルダが、移動先にかかわらず「ビデオ」フォルダに置かれます。「設定 › ストレージ」でプロジェクトフォルダを選ぶと、素材ライブラリはその隣に置かれます。"
      },
      {
        "kind": "fixed",
        "text": "Intel Mac でエージェントと書き出しが再び動くようになりました。"
      },
      {
        "kind": "fixed",
        "text": "Windows での書き出しが「EBUSY: resource busy or locked, rename … resume.json」で失敗しなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "Windows で書き出した動画で、図形が縦に繰り返されたりずれたりしなくなりました（一部の H.264 と HEVC の書き出しで起きていました）。"
      },
      {
        "kind": "fixed",
        "text": "コミュニティ、ライブラリ、プロジェクトの画面がエディタを覆っている間、編集とキャンバスのショートカットが効かなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "サイドバーでプロジェクトの名前を変えられなかったとき、タイトルバーと同じく理由が表示されます。"
      },
      {
        "kind": "fixed",
        "text": "カバーデザインで「背景除去」などが失敗したとき理由が表示され、AI でデザインも再び動くようになりました。"
      },
      {
        "kind": "fixed",
        "text": "CodeBuddy のアカウント切り替えが動くようになりました。ターミナルで CodeBuddy が開き、ログアウトして別のアカウントでログインできます。"
      },
      {
        "kind": "fixed",
        "text": "Windows で「設定 › エージェント」から Google Antigravity を更新できるようになりました。"
      },
      {
        "kind": "fixed",
        "text": "新しい会話の「素材」チップが、開く素材ボタンと同じ名前とアイコンになりました。"
      },
      {
        "kind": "fixed",
        "text": "コミュニティの投稿へのいいね、保存、コメントが動くようになり、コミュニティのページ上のウィンドウで Esc を押すとそのウィンドウだけが閉じます。"
      },
      {
        "kind": "fixed",
        "text": "読み込みに時間がかかるよう作られた Web ページや動画で Studio が止まらなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "편집에 세로 영상용 레이아웃이 생겼습니다(CapCut처럼). 편집 상단 바의 레이아웃 버튼에서 \"세로 편집 (오른쪽)\" 또는 \"세로 편집 (왼쪽)\"을 고르면 뷰어가 한쪽 전체 높이를 차지해 9:16 영상이 꽉 찹니다."
      },
      {
        "kind": "new",
        "text": "커뮤니티의 글은 이제 게시물이며 게시판(작품 소개, 튜토리얼, 질문, 토론 등)에 나뉩니다. 인기순, 최신순, 최고순으로 볼 수 있고, 고정된 게시물과 인기 게시물이 하이라이트에 모입니다."
      },
      {
        "kind": "new",
        "text": "게시물 댓글은 스레드로 답글에 답글을 달 수 있고, 댓글에 좋아요를 누를 수 있습니다. 댓글에 이모지와 서식을 쓸 수 있으며, 커뮤니티의 공유는 어디서나 같은 버튼입니다."
      },
      {
        "kind": "new",
        "text": "다른 언어로 쓴 게시물과 댓글을 내 에이전트로 번역할 수 있습니다. 설정 › 서비스 › 번역에서 에이전트와 모델을 고릅니다."
      },
      {
        "kind": "new",
        "text": "Inworld로 영상을 만들 수 있습니다. MiniMax Hailuo 3 Turbo, 소리 포함 5~10초."
      },
      {
        "kind": "improved",
        "text": "iPhone HDR 영상은 색을 보정해도 모습이 유지됩니다. 미리보기에 보이는 대로 SDR로 바꾼 뒤 보정하므로 더 이상 회색으로 밋밋해지지 않고, HDR과 SDR 클립이 모든 내보내기에서 맞습니다."
      },
      {
        "kind": "improved",
        "text": "Premiere Pro와 DaVinci Resolve XML에 효과가 있는 클립 아래로 원본 영상 트랙(꺼짐)이 함께 들어갑니다. 파일 전체를 트림할 수 있고 소리도 연결되어 있습니다."
      },
      {
        "kind": "improved",
        "text": "사이드바가 앱을 열 때 모든 프로젝트를 바로 보여 줍니다. 열린 프로젝트만 먼저 나오고 나머지가 몇 초 뒤에 나오던 문제가 없어졌습니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티 프로필의 팔로워 목록에 아직 커뮤니티 페이지가 없는 팔로워 수가 표시되어, 숫자와 목록이 맞습니다."
      },
      {
        "kind": "improved",
        "text": "Windows에서 OpenFilm 폴더는 동영상 폴더를 어디로 옮겼든 그 안에 생깁니다. 설정 › 저장소에서 프로젝트 폴더를 고르면 에셋 라이브러리는 그 옆에 놓입니다."
      },
      {
        "kind": "fixed",
        "text": "Intel Mac에서 에이전트와 내보내기가 다시 됩니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 내보내기가 더 이상 \"EBUSY: resource busy or locked, rename … resume.json\"으로 실패하지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 내보낸 영상에 도형이 세로로 반복되거나 어긋나지 않습니다(일부 H.264, HEVC 내보내기에서 생기던 문제)."
      },
      {
        "kind": "fixed",
        "text": "커뮤니티, 라이브러리, 프로젝트 화면이 에디터를 덮고 있을 때 편집과 캔버스 단축키가 동작하지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "사이드바에서 프로젝트 이름을 바꾸지 못하면 제목 표시줄처럼 그 이유를 알려 줍니다."
      },
      {
        "kind": "fixed",
        "text": "표지 디자인에서 \"배경 제거\" 등이 실패하면 이유를 알려 주고, AI로 디자인도 다시 됩니다."
      },
      {
        "kind": "fixed",
        "text": "CodeBuddy 계정 전환이 됩니다. 터미널에서 CodeBuddy가 열려 로그아웃 후 다른 계정으로 로그인할 수 있습니다."
      },
      {
        "kind": "fixed",
        "text": "Windows에서 설정 › 에이전트의 Google Antigravity 업데이트가 됩니다."
      },
      {
        "kind": "fixed",
        "text": "새 대화의 에셋 칩이 열어 주는 에셋 버튼과 같은 이름과 아이콘이 되었습니다."
      },
      {
        "kind": "fixed",
        "text": "커뮤니티 게시물의 좋아요, 저장, 댓글이 되고, 커뮤니티 페이지 위 창에서 Esc를 누르면 그 창만 닫힙니다."
      },
      {
        "kind": "fixed",
        "text": "읽기 느리게 만든 웹 페이지나 영상이 더 이상 Studio를 멈추게 하지 못합니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Edición tiene diseños para vídeos verticales, como CapCut: el botón de diseño de su barra superior ofrece Vertical (visor a la derecha) y Vertical (visor a la izquierda), con el visor en una columna de toda la altura, donde un vídeo 9:16 cabe entero."
      },
      {
        "kind": "new",
        "text": "Los artículos de la Comunidad ahora son publicaciones, en foros (Escaparate, Tutorial, Preguntas, Debate y más), ordenadas por populares, nuevas o mejores, con las fijadas y las que más gustan como destacadas."
      },
      {
        "kind": "new",
        "text": "Los comentarios de una publicación son hilos, con respuestas a respuestas y me gusta en los comentarios; un comentario admite emoji y formato, y Compartir es un mismo botón en toda la Comunidad."
      },
      {
        "kind": "new",
        "text": "Traduce una publicación o un comentario en otro idioma con tu propio agente: Ajustes › Servicios › Traducción elige el agente y el modelo."
      },
      {
        "kind": "new",
        "text": "Inworld hace vídeo: Hailuo 3 Turbo de MiniMax, clips con sonido de 5 a 10 segundos."
      },
      {
        "kind": "improved",
        "text": "El material HDR del iPhone conserva su aspecto al etalonarlo: se pasa a SDR tal como lo muestra la vista previa, ya no queda plano y gris, y los clips HDR y SDR coinciden en todas las exportaciones."
      },
      {
        "kind": "improved",
        "text": "El XML de Premiere Pro y DaVinci Resolve trae también el material original, en una pista desactivada bajo cada clip con efectos, con el archivo entero para recortar y su sonido vinculado."
      },
      {
        "kind": "improved",
        "text": "La barra lateral muestra todos los proyectos al abrir la app, no solo los abiertos primero y el resto unos segundos después."
      },
      {
        "kind": "improved",
        "text": "La lista de seguidores de un perfil de la Comunidad dice cuántos aún no tienen página en la Comunidad, así el número y la lista coinciden."
      },
      {
        "kind": "improved",
        "text": "En Windows, la carpeta de OpenFilm va en tu carpeta Vídeos, dondequiera que la hayas movido, y una carpeta de proyectos elegida en Ajustes › Almacenamiento lleva la biblioteca de recursos al lado."
      },
      {
        "kind": "fixed",
        "text": "Los agentes y las exportaciones vuelven a funcionar en los Mac con Intel."
      },
      {
        "kind": "fixed",
        "text": "Las exportaciones en Windows ya no fallan con \"EBUSY: resource busy or locked, rename … resume.json\"."
      },
      {
        "kind": "fixed",
        "text": "Las exportaciones en Windows ya no repiten partes de la imagen hacia abajo, como pasaba en algunas exportaciones H.264 y HEVC."
      },
      {
        "kind": "fixed",
        "text": "Los atajos de Edición y del lienzo ya no actúan mientras la Comunidad, la biblioteca o los proyectos cubren el editor."
      },
      {
        "kind": "fixed",
        "text": "Cambiar el nombre de un proyecto desde la barra lateral dice por qué no se pudo, como la barra de título."
      },
      {
        "kind": "fixed",
        "text": "El diseño de portada dice por qué falla Quitar fondo u otro paso, y Diseñar con IA vuelve a funcionar."
      },
      {
        "kind": "fixed",
        "text": "Cambiar de cuenta en CodeBuddy funciona: CodeBuddy se abre en una terminal para cerrar sesión y entrar con otra cuenta."
      },
      {
        "kind": "fixed",
        "text": "Actualizar Google Antigravity desde Ajustes › Agentes funciona en Windows."
      },
      {
        "kind": "fixed",
        "text": "El chip Recursos de una conversación nueva tiene el nombre y el icono del botón Recursos que abre."
      },
      {
        "kind": "fixed",
        "text": "Dar me gusta, guardar y comentar una publicación de la Comunidad funcionan, y Esc cierra solo la ventana sobre una página de la Comunidad."
      },
      {
        "kind": "fixed",
        "text": "Una página web o un vídeo hecho para leerse despacio ya no puede atascar Studio."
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
