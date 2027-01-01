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
  "version": "0.6.4",
  "date": "2026-12-31",
  "notes": {
    "en": [
      {
        "kind": "new",
        "icon": "image",
        "title": "Find a photo’s file",
        "text": "In Cut, right-click a photo to find it in Media or show its file on your computer."
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "Captions checked on screen",
        "text": "Spoken words and numbers no longer go missing. Your agent looks at the captions on the picture before it says they are done."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "A quicker playhead",
        "text": "Dragging the playhead stays responsive on busy timelines, and works better backwards through 4K footage on Windows."
      },
      {
        "kind": "improved",
        "icon": "type",
        "title": "Exports named after their timeline",
        "text": "With several timelines in a project, an export takes the name of its tab. You can still type another."
      },
      {
        "kind": "improved",
        "icon": "camera",
        "title": "Photos while Unsplash is down",
        "text": "If the Unsplash connector is unavailable, open its website from the message and find photos there. Home now suggests Shutterstock."
      },
      {
        "kind": "fixed",
        "icon": "globe",
        "title": "Web pages beside any layout",
        "text": "The Browser shows its tabs, address bar and pages again when Cut uses a vertical or custom layout."
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "Sounds come along when you share",
        "text": "Sharing a timeline includes the sounds it uses from a linked project folder."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "DaVinci Resolve on Windows",
        "text": "OpenFilm connects to DaVinci Resolve Studio 21.2.2 installed outside Program Files."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "icon": "image",
        "title": "找到图片在哪里",
        "text": "在剪辑里右键图片，可以在素材中找到它，或打开它所在的文件夹。"
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "字幕会看过画面再交付",
        "text": "口播里的字和数字不再漏掉。智能体会先看画面上的字幕，确认没问题再说完成。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "拖动播放头更跟手",
        "text": "内容多的时间线拖动更顺，在 Windows 上倒着拖 4K 素材也更稳。"
      },
      {
        "kind": "improved",
        "icon": "type",
        "title": "导出按时间线命名",
        "text": "项目里有多条时间线时，导出默认用标签页的名字，也可以自己改。"
      },
      {
        "kind": "improved",
        "icon": "camera",
        "title": "Unsplash 连不上也能找图",
        "text": "Unsplash 连接器暂时不可用时，可以从提示里打开它的网页找图。首页改为推荐 Shutterstock。"
      },
      {
        "kind": "fixed",
        "icon": "globe",
        "title": "任何布局都能看网页",
        "text": "剪辑用竖屏或自定义布局时，浏览器的标签页、地址栏和网页会正常显示，不再黑屏。"
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "分享时带上声音",
        "text": "分享时间线时，会带上它用到的、来自项目链接文件夹的声音。"
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Windows 上的达芬奇",
        "text": "达芬奇 Studio 21.2.2 没装在 Program Files 里，现在也能连接。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "icon": "image",
        "title": "写真のファイルを探す",
        "text": "カットで写真を右クリックすると、メディア内の場所やパソコン上のファイルを表示できます。"
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "字幕を画面で確認",
        "text": "話した言葉や数字が抜けなくなりました。エージェントは画面の字幕を確かめてから完了を伝えます。"
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "再生ヘッドがより軽快に",
        "text": "クリップの多いタイムラインでも滑らかにドラッグできます。Windows では 4K 素材の逆方向のドラッグも安定しました。"
      },
      {
        "kind": "improved",
        "icon": "type",
        "title": "書き出し名はタイムライン名に",
        "text": "タイムラインが複数あるときは、タブの名前が書き出しのファイル名になります。変更もできます。"
      },
      {
        "kind": "improved",
        "icon": "camera",
        "title": "Unsplash が使えないときも写真を探せます",
        "text": "Unsplash のコネクタが一時的に使えないときは、メッセージからウェブサイトを開いて写真を探せます。ホームのおすすめは Shutterstock になりました。"
      },
      {
        "kind": "fixed",
        "icon": "globe",
        "title": "どのレイアウトでもウェブページを表示",
        "text": "カットが縦型やカスタムのレイアウトでも、ブラウザのタブ、アドレスバー、ページが表示されます。"
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "共有に音声も含まれます",
        "text": "タイムラインを共有すると、リンクしたプロジェクトフォルダーの音声も一緒に含まれます。"
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Windows の DaVinci Resolve",
        "text": "Program Files 以外に入れた DaVinci Resolve Studio 21.2.2 にも接続できます。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "icon": "image",
        "title": "사진 파일 찾기",
        "text": "컷에서 사진을 마우스 오른쪽 버튼으로 클릭하면 미디어에서 찾거나 컴퓨터에 있는 파일을 볼 수 있습니다."
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "화면에서 확인하는 자막",
        "text": "말한 단어와 숫자가 더 이상 빠지지 않습니다. 에이전트는 화면의 자막을 확인한 뒤 완료를 알립니다."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "더 빠른 재생 헤드",
        "text": "클립이 많은 타임라인에서도 부드럽게 드래그됩니다. Windows에서 4K 영상을 거꾸로 드래그할 때도 더 안정적입니다."
      },
      {
        "kind": "improved",
        "icon": "type",
        "title": "타임라인 이름으로 내보내기",
        "text": "프로젝트에 타임라인이 여러 개면 탭 이름이 내보낼 파일 이름이 됩니다. 직접 바꿀 수도 있습니다."
      },
      {
        "kind": "improved",
        "icon": "camera",
        "title": "Unsplash가 안 될 때도 사진 찾기",
        "text": "Unsplash 커넥터를 잠시 쓸 수 없으면 메시지에서 웹사이트를 열어 사진을 찾을 수 있습니다. 홈에서는 이제 Shutterstock을 추천합니다."
      },
      {
        "kind": "fixed",
        "icon": "globe",
        "title": "어떤 레이아웃에서도 웹페이지 표시",
        "text": "컷이 세로 또는 사용자 지정 레이아웃일 때도 브라우저의 탭, 주소창, 페이지가 표시됩니다."
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "공유할 때 소리도 함께",
        "text": "타임라인을 공유하면 연결된 프로젝트 폴더의 소리도 함께 포함됩니다."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "Windows의 DaVinci Resolve",
        "text": "Program Files 밖에 설치한 DaVinci Resolve Studio 21.2.2에도 연결됩니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "icon": "image",
        "title": "Encuentra el archivo de una foto",
        "text": "En Cut, haz clic derecho en una foto para encontrarla en Medios o ver su archivo en tu ordenador."
      },
      {
        "kind": "improved",
        "icon": "captions",
        "title": "Subtítulos revisados en pantalla",
        "text": "Ya no se pierden palabras ni números. Tu agente mira los subtítulos en la imagen antes de decir que están listos."
      },
      {
        "kind": "improved",
        "icon": "film",
        "title": "Un cabezal más ágil",
        "text": "Arrastrar el cabezal es más fluido en líneas de tiempo cargadas, y también hacia atrás con vídeo 4K en Windows."
      },
      {
        "kind": "improved",
        "icon": "type",
        "title": "Exportaciones con el nombre de su línea de tiempo",
        "text": "Si el proyecto tiene varias, la exportación toma el nombre de su pestaña. Puedes escribir otro."
      },
      {
        "kind": "improved",
        "icon": "camera",
        "title": "Fotos aunque Unsplash no responda",
        "text": "Si el conector de Unsplash no está disponible, abre su web desde el mensaje y busca fotos allí. Inicio ahora sugiere Shutterstock."
      },
      {
        "kind": "fixed",
        "icon": "globe",
        "title": "Páginas web con cualquier diseño",
        "text": "El navegador vuelve a mostrar sus pestañas, la barra de direcciones y las páginas cuando Cut usa un diseño vertical o personalizado."
      },
      {
        "kind": "fixed",
        "icon": "waves",
        "title": "Los sonidos también se comparten",
        "text": "Al compartir una línea de tiempo se incluyen los sonidos que usa de una carpeta vinculada del proyecto."
      },
      {
        "kind": "fixed",
        "icon": "link",
        "title": "DaVinci Resolve en Windows",
        "text": "OpenFilm se conecta a DaVinci Resolve Studio 21.2.2 instalado fuera de Program Files."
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
