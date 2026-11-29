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
  "version": "0.5.0",
  "date": "2026-11-29",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Plugins: Cut, Canvas and the Browser come with OpenFilm and can be turned off. Get more workbenches, skills, connectors and services from the Community."
      },
      {
        "kind": "new",
        "text": "The Community in the app: films, plugins, skills, assets and articles people share, reviewed before they are listed. Follow makers, like, save and comment, with notifications."
      },
      {
        "kind": "new",
        "text": "The Browser shows web pages in tabs beside your project, and agents can open, read and click in them while you watch."
      },
      {
        "kind": "new",
        "text": "Change voice: a clip's speech spoken in another voice, its pace, pauses and feeling kept."
      },
      {
        "kind": "new",
        "text": "Chat without opening a project: the home, the Library and the Community have the chat beside them."
      },
      {
        "kind": "new",
        "text": "Connectors: sign in to Dropbox, Frame.io, Notion, Adobe, Canva or Vimeo once, and every agent can use it."
      },
      {
        "kind": "new",
        "text": "Write articles for the Community, in one language or several, and publish them from the app."
      },
      {
        "kind": "improved",
        "text": "Cut's Adjust tab works as an editing app's does, takes your own LUTs, and its cover designer is one window."
      },
      {
        "kind": "improved",
        "text": "Films cut from long recordings export several times faster, and an export's progress moves steadily from start to end."
      },
      {
        "kind": "improved",
        "text": "Every service OpenFilm makes media with is a plugin of its own, with its own logo; a plugin anyone makes can bring one."
      },
      {
        "kind": "improved",
        "text": "A plugin runs its program, or updates by itself, only when OpenFilm's own signature vouches for it. Otherwise it asks you first."
      },
      {
        "kind": "improved",
        "text": "The desktop app runs on Electron 45, and it and its updates download from openfilm.dev."
      },
      {
        "kind": "fixed",
        "text": "A connector opens only a web page to sign in, and Studio's sign-in is taken only from its own pages."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "插件：剪辑、画布和浏览器随 OpenFilm 自带，可以关闭。更多工作台、技能、连接器和服务可以从社区获取。"
      },
      {
        "kind": "new",
        "text": "应用内的社区：大家分享的影片、插件、技能、素材和文章，经过审核后上架。可以关注创作者、点赞、收藏和评论，还有通知。"
      },
      {
        "kind": "new",
        "text": "浏览器在项目旁边用标签页打开网页，智能体可以在你的注视下打开、阅读和点击。"
      },
      {
        "kind": "new",
        "text": "换音色：把片段里的人声换成另一个声音，节奏、停顿和情绪都保留。"
      },
      {
        "kind": "new",
        "text": "不用打开项目也能对话：首页、素材库和社区旁边都有对话。"
      },
      {
        "kind": "new",
        "text": "连接器：登录一次 Dropbox、Frame.io、Notion、Adobe、Canva 或 Vimeo，所有智能体都能使用。"
      },
      {
        "kind": "new",
        "text": "为社区写文章，可以用一种或多种语言，在应用里直接发布。"
      },
      {
        "kind": "improved",
        "text": "剪辑的调节面板用起来和剪辑软件一样，可以导入自己的 LUT，封面设计合成一个窗口。"
      },
      {
        "kind": "improved",
        "text": "用长录像剪出的影片导出快了好几倍，导出进度从头到尾稳步前进。"
      },
      {
        "kind": "improved",
        "text": "OpenFilm 用来生成媒体的每个服务都是独立的插件，有自己的图标；任何人做的插件也能带来服务。"
      },
      {
        "kind": "improved",
        "text": "插件只有经过 OpenFilm 自己的签名担保，才会运行程序或自动更新；否则会先问你。"
      },
      {
        "kind": "improved",
        "text": "桌面应用运行在 Electron 45 上，应用和更新都从 openfilm.dev 下载。"
      },
      {
        "kind": "fixed",
        "text": "连接器登录时只会打开网页，Studio 的登录状态只认它自己的页面。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "プラグイン：カット、キャンバス、ブラウザーは OpenFilm に付属し、オフにできます。ワークベンチ、スキル、コネクタ、サービスはコミュニティから追加できます。"
      },
      {
        "kind": "new",
        "text": "アプリ内のコミュニティ：みんなが共有した映画、プラグイン、スキル、素材、記事を、審査のうえ掲載します。クリエイターのフォロー、いいね、保存、コメント、通知に対応。"
      },
      {
        "kind": "new",
        "text": "ブラウザーはプロジェクトの横にタブで Web ページを表示し、エージェントがあなたの見ている前で開いたり、読んだり、クリックしたりできます。"
      },
      {
        "kind": "new",
        "text": "声の変換：クリップの話し声を別の声に変えます。テンポ、間、感情はそのままです。"
      },
      {
        "kind": "new",
        "text": "プロジェクトを開かずにチャット：ホーム、ライブラリ、コミュニティの横にチャットがあります。"
      },
      {
        "kind": "new",
        "text": "コネクタ：Dropbox、Frame.io、Notion、Adobe、Canva、Vimeo に一度サインインすれば、すべてのエージェントが使えます。"
      },
      {
        "kind": "new",
        "text": "コミュニティ向けの記事を、一つまたは複数の言語で書き、アプリから公開できます。"
      },
      {
        "kind": "improved",
        "text": "カットの調整タブは編集アプリと同じように使え、独自の LUT を読み込めます。カバーデザインは一つのウィンドウになりました。"
      },
      {
        "kind": "improved",
        "text": "長い録画から編集した映画の書き出しが数倍速くなり、進行状況が最初から最後まで着実に進みます。"
      },
      {
        "kind": "improved",
        "text": "OpenFilm がメディア生成に使う各サービスは独立したプラグインになり、それぞれのロゴを持ちます。誰が作ったプラグインでもサービスを追加できます。"
      },
      {
        "kind": "improved",
        "text": "プラグインがプログラムを実行したり自動更新したりするのは、OpenFilm 自身の署名が保証するときだけです。それ以外は先に確認します。"
      },
      {
        "kind": "improved",
        "text": "デスクトップアプリは Electron 45 で動作し、アプリと更新は openfilm.dev からダウンロードされます。"
      },
      {
        "kind": "fixed",
        "text": "コネクタのサインインで開くのは Web ページだけになり、Studio のサインインは Studio 自身のページからのみ受け付けます。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "플러그인: 컷, 캔버스, 브라우저는 OpenFilm에 포함되어 있으며 끌 수 있습니다. 워크벤치, 스킬, 커넥터, 서비스는 커뮤니티에서 더 받을 수 있습니다."
      },
      {
        "kind": "new",
        "text": "앱 안의 커뮤니티: 사람들이 공유한 영화, 플러그인, 스킬, 소재, 글을 검토한 뒤 게시합니다. 크리에이터 팔로우, 좋아요, 저장, 댓글과 알림을 지원합니다."
      },
      {
        "kind": "new",
        "text": "브라우저는 프로젝트 옆 탭에 웹 페이지를 보여 주며, 에이전트가 사용자가 보는 앞에서 열고, 읽고, 클릭할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "목소리 바꾸기: 클립의 말소리를 다른 목소리로 바꾸며, 빠르기와 쉼, 감정은 그대로 유지합니다."
      },
      {
        "kind": "new",
        "text": "프로젝트를 열지 않고도 채팅: 홈, 라이브러리, 커뮤니티 옆에 채팅이 있습니다."
      },
      {
        "kind": "new",
        "text": "커넥터: Dropbox, Frame.io, Notion, Adobe, Canva, Vimeo에 한 번 로그인하면 모든 에이전트가 사용할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "커뮤니티에 올릴 글을 하나 또는 여러 언어로 써서 앱에서 바로 게시할 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "컷의 조정 탭이 편집 앱처럼 작동하고, 직접 만든 LUT를 가져올 수 있으며, 표지 디자인은 하나의 창이 되었습니다."
      },
      {
        "kind": "improved",
        "text": "긴 녹화로 편집한 영화를 몇 배 빠르게 내보내며, 내보내기 진행률이 처음부터 끝까지 꾸준히 올라갑니다."
      },
      {
        "kind": "improved",
        "text": "OpenFilm이 미디어를 만드는 각 서비스가 저마다 로고를 가진 독립 플러그인이 되었고, 누가 만든 플러그인이든 서비스를 가져올 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "플러그인은 OpenFilm 자체 서명이 보증할 때만 프로그램을 실행하거나 스스로 업데이트합니다. 그렇지 않으면 먼저 묻습니다."
      },
      {
        "kind": "improved",
        "text": "데스크톱 앱이 Electron 45에서 실행되며, 앱과 업데이트를 openfilm.dev에서 내려받습니다."
      },
      {
        "kind": "fixed",
        "text": "커넥터 로그인 시 웹 페이지만 열리며, Studio의 로그인은 Studio 자체 페이지에서만 받아들입니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Plugins: Cut, Canvas y el navegador vienen con OpenFilm y se pueden desactivar. Consigue más espacios de trabajo, skills, conectores y servicios en la Comunidad."
      },
      {
        "kind": "new",
        "text": "La Comunidad en la app: películas, plugins, skills, recursos y artículos que comparte la gente, revisados antes de publicarse. Sigue a creadores, da me gusta, guarda y comenta, con notificaciones."
      },
      {
        "kind": "new",
        "text": "El navegador muestra páginas web en pestañas junto a tu proyecto, y los agentes pueden abrirlas, leerlas y hacer clic en ellas mientras miras."
      },
      {
        "kind": "new",
        "text": "Cambiar voz: el habla de un clip con otra voz, conservando su ritmo, sus pausas y su emoción."
      },
      {
        "kind": "new",
        "text": "Chatea sin abrir un proyecto: el inicio, la Biblioteca y la Comunidad tienen el chat al lado."
      },
      {
        "kind": "new",
        "text": "Conectores: inicia sesión una vez en Dropbox, Frame.io, Notion, Adobe, Canva o Vimeo, y todos los agentes pueden usarlo."
      },
      {
        "kind": "new",
        "text": "Escribe artículos para la Comunidad, en uno o varios idiomas, y publícalos desde la app."
      },
      {
        "kind": "improved",
        "text": "La pestaña Ajustar de Cut funciona como la de una app de edición, admite tus propios LUT, y el diseñador de portadas es una sola ventana."
      },
      {
        "kind": "improved",
        "text": "Las películas montadas con grabaciones largas se exportan varias veces más rápido, y el progreso avanza de forma constante de principio a fin."
      },
      {
        "kind": "improved",
        "text": "Cada servicio con el que OpenFilm crea medios es un plugin propio, con su logotipo; un plugin de cualquiera puede traer uno."
      },
      {
        "kind": "improved",
        "text": "Un plugin ejecuta su programa, o se actualiza solo, únicamente cuando lo avala la firma de OpenFilm. Si no, te pregunta antes."
      },
      {
        "kind": "improved",
        "text": "La app de escritorio funciona con Electron 45, y la app y sus actualizaciones se descargan de openfilm.dev."
      },
      {
        "kind": "fixed",
        "text": "Un conector solo abre una página web para iniciar sesión, y Studio solo acepta su inicio de sesión desde sus propias páginas."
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
