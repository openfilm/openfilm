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
  "version": "0.6.3",
  "date": "2026-12-31",
  "notes": {
    "en": [
      {
        "kind": "new",
        "icon": "message",
        "title": "A mailbox for the Wish Box",
        "text": "Find the New Year Wish Box in a snow-capped mailbox on the Chat home screen."
      },
      {
        "kind": "new",
        "icon": "palette",
        "title": "Model brands at a glance",
        "text": "Models show their own brand in Chat, the editor, Canvas and Settings, whichever service runs them."
      },
      {
        "kind": "improved",
        "icon": "frame",
        "title": "A smoother first start",
        "text": "The welcome guide opens straight onto your workspace, and its buttons stay in place while OpenFilm looks for assistants."
      },
      {
        "kind": "improved",
        "icon": "user",
        "title": "Your own assistant first",
        "text": "New chats start with an assistant already on your computer. If none is ready, OpenFilm’s own takes over."
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "Follows your system",
        "text": "OpenFilm switches between light and dark with your computer. Choose a fixed look in Settings if you prefer."
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "New badges wait for you",
        "text": "A new badge stays in the title bar until you open or dismiss it, and opens faster."
      },
      {
        "kind": "improved",
        "icon": "clapperboard",
        "title": "New Year gift on Home",
        "text": "Home shows the New Year gift and when you can claim it."
      },
      {
        "kind": "improved",
        "icon": "layers",
        "title": "Easier update notes",
        "text": "Each change has a heading. Switch between new features, improvements and fixes."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "A simpler bar under the picture",
        "text": "The volume control is gone from Cut’s viewer. Full screen keeps its own."
      },
      {
        "kind": "fixed",
        "icon": "sparkles",
        "title": "The welcome shows once",
        "text": "Once you finish the welcome guide, it stays away, even when another program is using OpenFilm’s port."
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "Whole covers on Home",
        "text": "Creative picks shows tall and square covers uncropped."
      },
      {
        "kind": "fixed",
        "icon": "map-pin",
        "title": "Sharing leaves out places",
        "text": "Clips and photos you share no longer carry where they were taken. Your own files stay the same."
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "No sound from hidden players",
        "text": "Switching between Chat and Studio pauses the film you leave. Closing the Browser stops its pages."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Safer imported films",
        "text": "Films from the Community or GitHub no longer bring instructions or programs for your agents."
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "One deadline everywhere",
        "text": "An event shows the same deadline on its card and its page."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "icon": "message",
        "title": "盲盒有了信箱",
        "text": "对话首页多了一个积雪的信箱，新年创作盲盒就在里面。"
      },
      {
        "kind": "new",
        "icon": "palette",
        "title": "一眼认出模型",
        "text": "对话、剪辑、画布和设置里的模型都显示自己的品牌标志，不论由哪家服务提供。"
      },
      {
        "kind": "improved",
        "icon": "frame",
        "title": "首次打开更顺",
        "text": "欢迎引导结束后直接展开工作区。检测智能体时，按钮不再移动。"
      },
      {
        "kind": "improved",
        "icon": "user",
        "title": "优先用你电脑上的智能体",
        "text": "新对话默认使用电脑上已经装好的智能体，没有可用的才用 OpenFilm 智能体。"
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "外观跟随系统",
        "text": "深色和浅色随电脑自动切换，也可以在设置里固定一种。"
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "新徽章会等你",
        "text": "新徽章留在标题栏，直到你打开或关掉它，打开也更快。"
      },
      {
        "kind": "improved",
        "icon": "clapperboard",
        "title": "首页显示新年礼包",
        "text": "首页会显示新年礼包和开放领取的时间。"
      },
      {
        "kind": "improved",
        "icon": "layers",
        "title": "更新说明更好读",
        "text": "每项更新都有小标题，可以在新功能、改进和修复之间切换。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "画面下方更简洁",
        "text": "剪辑画面下方去掉了音量控制，全屏播放时仍可调节。"
      },
      {
        "kind": "fixed",
        "icon": "sparkles",
        "title": "欢迎引导只出现一次",
        "text": "看过的引导不会再出现，即使 OpenFilm 的端口被其他程序占用。"
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "首页封面完整显示",
        "text": "创意精选里的竖版和方形封面不再被裁切。"
      },
      {
        "kind": "fixed",
        "icon": "map-pin",
        "title": "分享不带拍摄地点",
        "text": "分享到社区的视频和照片不再包含拍摄地点，你自己的文件不变。"
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "看不见的影片不再出声",
        "text": "在 Chat 和 Studio 之间切换时，离开的影片会自动暂停。关闭浏览器标签页，网页的声音也会停止。"
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "导入影片更安全",
        "text": "从社区或 GitHub 导入影片时，不再带入给智能体的指令和程序。"
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "活动截止时间一致",
        "text": "活动卡片和详情页显示同一个截止时间，简体中文统一用北京时间。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "icon": "message",
        "title": "願いごとボックスのポスト",
        "text": "チャットのホームに雪の積もったポストが登場。新年の願いごとボックスはここから開けます。"
      },
      {
        "kind": "new",
        "icon": "palette",
        "title": "モデルのブランドがひと目でわかる",
        "text": "チャット、エディター、キャンバス、設定で、どのサービス経由でもモデル自身のブランドマークを表示します。"
      },
      {
        "kind": "improved",
        "icon": "frame",
        "title": "初回起動がよりスムーズに",
        "text": "ようこそガイドからそのままワークスペースが開きます。アシスタントの確認中もボタンの位置は動きません。"
      },
      {
        "kind": "improved",
        "icon": "user",
        "title": "お使いのアシスタントを優先",
        "text": "新しいチャットは、コンピューターにあるアシスタントで始まります。使えるものがないときは OpenFilm のエージェントを使います。"
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "システムの外観に合わせる",
        "text": "ライトとダークがコンピューターに合わせて切り替わります。設定で固定することもできます。"
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "新しいバッジが待っています",
        "text": "新しいバッジは、開くか閉じるまでタイトルバーに残ります。表示も速くなりました。"
      },
      {
        "kind": "improved",
        "icon": "clapperboard",
        "title": "ホームに新年ギフト",
        "text": "ホームに新年ギフトと受け取り開始の日時を表示します。"
      },
      {
        "kind": "improved",
        "icon": "layers",
        "title": "読みやすい更新情報",
        "text": "変更ごとに見出しがつき、新機能、改善、修正を切り替えて読めます。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "映像の下をすっきりと",
        "text": "カットの映像の下から音量調整をなくしました。フルスクリーンでは引き続き調整できます。"
      },
      {
        "kind": "fixed",
        "icon": "sparkles",
        "title": "ようこそガイドは一度だけ",
        "text": "一度見終えたガイドは再び表示されません。ほかのプログラムが OpenFilm のポートを使っていても同じです。"
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "ホームのカバーを全体表示",
        "text": "「創作セレクション」で、縦長や正方形のカバーが切れずに表示されます。"
      },
      {
        "kind": "fixed",
        "icon": "map-pin",
        "title": "共有に撮影場所を含めない",
        "text": "共有する動画や写真に撮影場所が含まれなくなりました。手元のファイルは変わりません。"
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "見えない映像の音を停止",
        "text": "Chat と Studio を切り替えると、離れた側の映像が一時停止します。ブラウザを閉じるとページの音も止まります。"
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "読み込む作品をより安全に",
        "text": "コミュニティや GitHub の作品に、エージェントへの指示やプログラムが含まれなくなりました。"
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "締め切りの表示を統一",
        "text": "イベントのカードと詳細ページに同じ締め切りを表示します。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "icon": "message",
        "title": "소원 상자 우편함",
        "text": "채팅 홈에 눈 덮인 우편함이 생겼습니다. 새해 소원 상자를 여기에서 열 수 있습니다."
      },
      {
        "kind": "new",
        "icon": "palette",
        "title": "한눈에 알아보는 모델",
        "text": "채팅, 편집기, 캔버스, 설정에서 어느 서비스로 실행하든 모델 고유의 브랜드 마크를 표시합니다."
      },
      {
        "kind": "improved",
        "icon": "frame",
        "title": "더 매끄러운 첫 실행",
        "text": "환영 안내에서 작업 공간이 바로 열립니다. 어시스턴트를 확인하는 동안에도 버튼이 움직이지 않습니다."
      },
      {
        "kind": "improved",
        "icon": "user",
        "title": "내 컴퓨터의 어시스턴트 우선",
        "text": "새 채팅은 컴퓨터에 있는 어시스턴트로 시작합니다. 사용할 수 있는 것이 없으면 OpenFilm 에이전트를 사용합니다."
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "시스템 모양 따르기",
        "text": "밝은 모드와 어두운 모드가 컴퓨터에 맞춰 바뀝니다. 설정에서 하나로 고정할 수도 있습니다."
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "기다려 주는 새 배지",
        "text": "새 배지는 열거나 닫을 때까지 제목 표시줄에 남아 있으며 더 빨리 열립니다."
      },
      {
        "kind": "improved",
        "icon": "clapperboard",
        "title": "홈에서 보는 새해 선물",
        "text": "홈에 새해 선물과 받을 수 있는 시간이 표시됩니다."
      },
      {
        "kind": "improved",
        "icon": "layers",
        "title": "읽기 쉬운 업데이트 안내",
        "text": "변경 사항마다 제목이 있고 새 기능, 개선, 수정 사이를 전환할 수 있습니다."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "더 간결한 화면 아래 막대",
        "text": "컷의 화면 아래에서 음량 조절을 없앴습니다. 전체 화면에서는 계속 조절할 수 있습니다."
      },
      {
        "kind": "fixed",
        "icon": "sparkles",
        "title": "환영 가이드는 한 번만",
        "text": "한 번 마친 가이드는 다시 나타나지 않습니다. 다른 프로그램이 OpenFilm 포트를 쓰고 있어도 마찬가지입니다."
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "홈 커버 전체 표시",
        "text": "‘추천 작품’에서 세로형과 정사각형 커버가 잘리지 않고 보입니다."
      },
      {
        "kind": "fixed",
        "icon": "map-pin",
        "title": "공유할 때 촬영 장소 제외",
        "text": "공유하는 영상과 사진에 촬영 장소가 더 이상 포함되지 않습니다. 내 파일은 그대로입니다."
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "보이지 않는 영상은 조용하게",
        "text": "Chat과 Studio를 전환하면 떠난 쪽의 영상이 일시 정지됩니다. 브라우저를 닫으면 페이지 소리도 멈춥니다."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "더 안전한 작품 가져오기",
        "text": "커뮤니티나 GitHub의 작품에 에이전트용 지시나 프로그램이 더 이상 따라오지 않습니다."
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "하나로 통일된 마감 시간",
        "text": "이벤트 카드와 상세 페이지에 같은 마감 시간이 표시됩니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "icon": "message",
        "title": "Un buzón para los deseos",
        "text": "La caja de deseos de Año Nuevo está ahora en un buzón nevado en el inicio de Chat."
      },
      {
        "kind": "new",
        "icon": "palette",
        "title": "Cada modelo con su marca",
        "text": "Los modelos muestran su propia marca en Chat, el editor, el lienzo y los ajustes, sea cual sea el servicio."
      },
      {
        "kind": "improved",
        "icon": "frame",
        "title": "Un primer inicio más fluido",
        "text": "La guía de bienvenida se abre directamente al espacio de trabajo y sus botones no se mueven mientras se buscan asistentes."
      },
      {
        "kind": "improved",
        "icon": "user",
        "title": "Primero, tu propio asistente",
        "text": "Los chats nuevos empiezan con un asistente que ya tienes en tu equipo. Si no hay ninguno listo, se usa el de OpenFilm."
      },
      {
        "kind": "improved",
        "icon": "image",
        "title": "Sigue a tu sistema",
        "text": "El aspecto claro u oscuro cambia con tu equipo. También puedes fijar uno en los ajustes."
      },
      {
        "kind": "improved",
        "icon": "star",
        "title": "Las insignias nuevas te esperan",
        "text": "Una insignia nueva se queda en la barra de título hasta que la abres o la descartas, y se abre más rápido."
      },
      {
        "kind": "improved",
        "icon": "clapperboard",
        "title": "El regalo de Año Nuevo en Inicio",
        "text": "Inicio muestra el regalo de Año Nuevo y cuándo puedes recogerlo."
      },
      {
        "kind": "improved",
        "icon": "layers",
        "title": "Novedades más fáciles de leer",
        "text": "Cada cambio tiene un título. Alterna entre funciones nuevas, mejoras y correcciones."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Una barra más sencilla",
        "text": "El control de volumen ya no está bajo la imagen en Cut. La pantalla completa conserva el suyo."
      },
      {
        "kind": "fixed",
        "icon": "sparkles",
        "title": "La bienvenida, una sola vez",
        "text": "Cuando terminas la guía de bienvenida, no vuelve a aparecer, aunque otro programa use el puerto de OpenFilm."
      },
      {
        "kind": "fixed",
        "icon": "image",
        "title": "Portadas completas en Inicio",
        "text": "«Selección creativa» muestra enteras las portadas verticales y cuadradas."
      },
      {
        "kind": "fixed",
        "icon": "map-pin",
        "title": "Compartir sin ubicación",
        "text": "Los clips y fotos que compartes ya no indican dónde se tomaron. Tus archivos no cambian."
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "Sin sonido de reproductores ocultos",
        "text": "Al cambiar entre Chat y Studio se pausa la película que dejas. Al cerrar el navegador se detienen sus páginas."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Películas importadas más seguras",
        "text": "Las películas de la Comunidad o de GitHub ya no traen instrucciones ni programas para tus agentes."
      },
      {
        "kind": "fixed",
        "icon": "clock",
        "title": "Una sola fecha límite",
        "text": "Cada evento muestra la misma fecha límite en su tarjeta y en su página."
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
