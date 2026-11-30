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
  "version": "0.5.1",
  "date": "2026-11-30",
  "notes": {
    "en": [
      {
        "kind": "fixed",
        "text": "Exports work again in the desktop app: videos, GIFs, image sequences, Premiere Pro XML and CapCut drafts no longer fail with \"child_process.fork() is not supported\"."
      },
      {
        "kind": "improved",
        "text": "Every service is in Settings › Services again, with nothing to install first: the recommended ones first, the rest behind \"N more\". The model menus list every service too."
      },
      {
        "kind": "improved",
        "text": "The Community's plugins are its workbenches and connectors. Services and models live in Settings."
      },
      {
        "kind": "new",
        "text": "Import in the Library: its plugins, connectors and skills pages take a folder or a GitHub address of your own, next to Get from the Community."
      }
    ],
    "zh-CN": [
      {
        "kind": "fixed",
        "text": "桌面端的导出恢复正常：视频、GIF、图片序列、Premiere Pro XML 和剪映草稿不再报「child_process.fork() is not supported」。"
      },
      {
        "kind": "improved",
        "text": "所有服务商都回到「设置 › 服务」，不用先安装：推荐的在前，其余的在「还有 N 个」里。模型菜单也列出所有服务商。"
      },
      {
        "kind": "improved",
        "text": "社区的插件只有工作台和连接器，服务商和模型都在设置里。"
      },
      {
        "kind": "new",
        "text": "资源库可以自己导入：插件、连接器和技能页「从社区获取」旁边有「导入…」，选文件夹或贴 GitHub 地址都行。"
      }
    ],
    "ja": [
      {
        "kind": "fixed",
        "text": "デスクトップアプリの書き出しが再び動くようになりました。動画、GIF、連番画像、Premiere Pro XML、CapCut の下書きが「child_process.fork() is not supported」で失敗しなくなりました。"
      },
      {
        "kind": "improved",
        "text": "すべてのサービスが「設定 › サービス」に戻り、先にインストールする必要はありません。おすすめが先頭、ほかは「ほか N 件」の中です。モデルメニューにもすべてのサービスが並びます。"
      },
      {
        "kind": "improved",
        "text": "コミュニティのプラグインはワークベンチとコネクタだけになり、サービスとモデルは設定にあります。"
      },
      {
        "kind": "new",
        "text": "ライブラリで読み込みができます。プラグイン、コネクタ、スキルのページで「コミュニティから入手」の横にある「読み込む…」から、フォルダや GitHub のアドレスを指定できます。"
      }
    ],
    "ko": [
      {
        "kind": "fixed",
        "text": "데스크톱 앱에서 내보내기가 다시 됩니다. 영상, GIF, 이미지 시퀀스, Premiere Pro XML, CapCut 초안이 더 이상 \"child_process.fork() is not supported\"로 실패하지 않습니다."
      },
      {
        "kind": "improved",
        "text": "모든 서비스가 다시 설정 › 서비스에 있으며 먼저 설치할 필요가 없습니다. 추천 서비스가 먼저, 나머지는 \"N개 더\" 안에 있습니다. 모델 메뉴에도 모든 서비스가 나옵니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티의 플러그인은 워크벤치와 커넥터만 있고, 서비스와 모델은 설정에 있습니다."
      },
      {
        "kind": "new",
        "text": "라이브러리에서 직접 가져오기: 플러그인, 커넥터, 스킬 페이지의 \"커뮤니티에서 받기\" 옆 \"가져오기…\"로 폴더나 GitHub 주소를 가져올 수 있습니다."
      }
    ],
    "es": [
      {
        "kind": "fixed",
        "text": "Las exportaciones vuelven a funcionar en la app de escritorio: vídeos, GIF, secuencias de imágenes, Premiere Pro XML y borradores de CapCut ya no fallan con \"child_process.fork() is not supported\"."
      },
      {
        "kind": "improved",
        "text": "Todos los servicios vuelven a estar en Ajustes › Servicios, sin instalar nada antes: primero los recomendados y el resto en \"N más\". Los menús de modelos también muestran todos los servicios."
      },
      {
        "kind": "improved",
        "text": "Los plugins de la Comunidad son sus espacios de trabajo y sus conectores. Los servicios y los modelos están en Ajustes."
      },
      {
        "kind": "new",
        "text": "Importar en la Biblioteca: las páginas de plugins, conectores y skills aceptan una carpeta o una dirección de GitHub propia, junto a Conseguir en la Comunidad."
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
