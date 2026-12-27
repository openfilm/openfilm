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
  "version": "0.6.0",
  "date": "2026-12-26",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Two ways to work, switched at the top of the sidebar: in Chat you say what you want and the film is made; Studio is the full editor."
      },
      {
        "kind": "new",
        "text": "Create is where a film begins: write what you want, add files, assets and tools, and pick the model. Choose what the page shows and what stands behind it."
      },
      {
        "kind": "new",
        "text": "Saw a video you like? Paste its link on Create, look through its shots, and say what yours should be about."
      },
      {
        "kind": "new",
        "text": "Screening plays the film beside the conversation. Draw a box on the picture to say what to change, or watch it full screen."
      },
      {
        "kind": "new",
        "text": "Assets keeps your files, characters and brands together with music, stickers, filters and effects. Beside a film, press one to try it on the film before you put it in."
      },
      {
        "kind": "new",
        "text": "The Avatar editor: a presenter, or a photo of your own, speaks your script, and goes to the timeline in one click."
      },
      {
        "kind": "new",
        "text": "Color: Auto color, matching one clip to another, your own presets, and keyframes on every color setting."
      },
      {
        "kind": "new",
        "text": "Speed can follow a curve, with six shapes to start from, and slowed clips can have the frames in between filled in."
      },
      {
        "kind": "new",
        "text": "Track a subject to cut out one person or object. Draw a mask by hand, and let it follow what is under it."
      },
      {
        "kind": "new",
        "text": "Mend a video's picture in the inspector: reduce noise, remove flicker, add motion blur."
      },
      {
        "kind": "new",
        "text": "Clean up a clip's sound on its own: enhance the voice, reduce noise or echo, and have music go lower while someone speaks."
      },
      {
        "kind": "new",
        "text": "Detect beats to put markers on the music, or split a video by scene, in one step."
      },
      {
        "kind": "new",
        "text": "More than 100 new connectors, among them Jianying, Box, Asana and Shopify: use them from the chat, on your own account."
      },
      {
        "kind": "new",
        "text": "New models: Seedance 2.6, Seed-Audio 1.5, Doubao TTS 3.0 and Kling 4.5 Preview, and Fish Audio voices with your own key."
      },
      {
        "kind": "new",
        "text": "Creator Studio prepares a video for Douyin, RedNote, Bilibili, WeChat Channels and Kuaishou, with its own words and cover for each."
      },
      {
        "kind": "improved",
        "text": "The inspector is laid out anew: a tab each for picture, sound, speed, motion and color, and effects are picked from pictures of what they do."
      },
      {
        "kind": "improved",
        "text": "Paste attributes carries everything a clip was given: place, crop, mask, color, cutout, speed, sound and fades. Tick what you want."
      },
      {
        "kind": "improved",
        "text": "Scrubbing and playing 4K and multi-camera footage is smoother, most of all on Windows."
      },
      {
        "kind": "improved",
        "text": "On Windows, exports cut people out on the graphics chip instead of one processor core."
      },
      {
        "kind": "improved",
        "text": "Captions you corrected by hand follow the voice when you cut, trim or move it, with your words kept."
      },
      {
        "kind": "improved",
        "text": "Version history first keeps what you have now when you restore a version, and can bring back a single file."
      },
      {
        "kind": "improved",
        "text": "What you were writing is still in the composer after you switch projects or restart, each chat its own."
      },
      {
        "kind": "fixed",
        "text": "Settings counts each cached file once, and the cache limit is checked every ten minutes while a project is open."
      },
      {
        "kind": "fixed",
        "text": "On a Mac, a clip no longer looks darker in the preview as soon as it is given a color or an effect."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "两种用法，在侧边栏顶部随时切换：在「Chat」里说一句想要什么，片子就做好；「Studio」是完整的剪辑器。"
      },
      {
        "kind": "new",
        "text": "「创作」是做片子的起点：写下想要的，加上文件、资产和工具，选好模型。页面显示哪些内容、背景是什么，都可以自己定。"
      },
      {
        "kind": "new",
        "text": "看到喜欢的视频？在「创作」里贴上链接，看看它的每个镜头，再说说你的要讲什么。"
      },
      {
        "kind": "new",
        "text": "「放映」在对话旁边播放影片：在画面上框一下就能说要改哪里，也可以全屏观看。"
      },
      {
        "kind": "new",
        "text": "「资产」把你的文件、角色和品牌，以及音乐、贴纸、滤镜和特效放在一起。剪片时点一下，先在影片上试看，再决定要不要放进去。"
      },
      {
        "kind": "new",
        "text": "新增数字人编辑器：用自带的主播，或者自己的照片，念出你的稿子，一键放到时间线上。"
      },
      {
        "kind": "new",
        "text": "调色：智能调色、让一个片段的颜色跟另一个一致、存成自己的预设，每一项颜色设置都能打关键帧。"
      },
      {
        "kind": "new",
        "text": "速度可以按曲线变化，有六种现成的形状；放慢的片段可以用「智能补帧」补上中间的画面。"
      },
      {
        "kind": "new",
        "text": "用「点选跟踪」抠出指定的人或物；蒙版可以手绘，也能跟着画面里的东西走。"
      },
      {
        "kind": "new",
        "text": "在检查器里修复视频画面：降噪、去频闪、加动态模糊。"
      },
      {
        "kind": "new",
        "text": "单独处理一个片段的声音：人声美化、降噪、去回声；有人说话时，音乐可以自动压低。"
      },
      {
        "kind": "new",
        "text": "一步自动识别音乐的节奏点并打上标记，或者把视频按镜头分割开。"
      },
      {
        "kind": "new",
        "text": "新增 100 多个连接器，包括剪映、Box、Asana 和 Shopify：在对话里用你自己的账号直接操作。"
      },
      {
        "kind": "new",
        "text": "新模型：Seedance 2.6、Seed-Audio 1.5、豆包语音合成 3.0 和 Kling 4.5 Preview；填自己的 key 还能用 Fish Audio 的配音。"
      },
      {
        "kind": "new",
        "text": "「创作者中心」可以为抖音、小红书、B 站、视频号和快手准备视频，每个平台单独写文案、选封面。"
      },
      {
        "kind": "improved",
        "text": "检查器重新排布：画面、音频、速度、动画和颜色各有一页，特效直接看着效果图来选。"
      },
      {
        "kind": "improved",
        "text": "「粘贴属性」会带上片段的全部设置：位置、裁切、蒙版、颜色、抠像、速度、声音和淡入淡出，想要哪些就勾哪些。"
      },
      {
        "kind": "improved",
        "text": "拖动和播放 4K、多机位素材更流畅，Windows 上最明显。"
      },
      {
        "kind": "improved",
        "text": "在 Windows 上导出时，人像抠像改由显卡完成，不再只占用一个处理器核心。"
      },
      {
        "kind": "improved",
        "text": "手动改过的字幕，在剪切、修剪或移动人声时会跟着走，改过的字也会保留。"
      },
      {
        "kind": "improved",
        "text": "恢复版本前，版本历史会先保存现在的内容；也可以只恢复其中一个文件。"
      },
      {
        "kind": "improved",
        "text": "切换项目或重启后，没发出去的话还在输入框里，每个对话各存各的。"
      },
      {
        "kind": "fixed",
        "text": "设置里的缓存大小，每个文件只算一次；打开项目时，每十分钟检查一次缓存上限。"
      },
      {
        "kind": "fixed",
        "text": "在 Mac 上，片段加了颜色或特效后，预览画面不会再变暗。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "使い方は 2 つ。サイドバーの上でいつでも切り替えられます。「Chat」では作りたいものを伝えるだけで動画ができ、「Studio」は本格的なエディターです。"
      },
      {
        "kind": "new",
        "text": "動画づくりは「作成」から。作りたいものを書き、ファイル、アセット、ツールを加えて、モデルを選びます。ページに出す内容と背景も選べます。"
      },
      {
        "kind": "new",
        "text": "気に入った動画があれば、「作成」にリンクを貼り、カットを見ながら、自分の動画で伝えたいことを書いてください。"
      },
      {
        "kind": "new",
        "text": "「試写」は会話の横で動画を再生します。映像を枠で囲んで直したいところを伝えたり、全画面で見たりできます。"
      },
      {
        "kind": "new",
        "text": "「アセット」には、ファイル、キャラクター、ブランドと、音楽、ステッカー、フィルター、エフェクトがまとまっています。動画の横では、押すとまず動画の上で試せます。"
      },
      {
        "kind": "new",
        "text": "アバターエディターが加わりました。用意された話し手や自分の写真が原稿を読み上げ、ワンクリックでタイムラインに入ります。"
      },
      {
        "kind": "new",
        "text": "カラー：自動補正、別のクリップへの色合わせ、自分のプリセット、すべての色設定のキーフレームに対応しました。"
      },
      {
        "kind": "new",
        "text": "速度をカーブで変えられます。6 つの形から始められ、遅くしたクリップは間のフレームを補えます。"
      },
      {
        "kind": "new",
        "text": "「対象を追跡」で特定の人や物を切り抜けます。マスクは手で描け、映像の中のものを追いかけます。"
      },
      {
        "kind": "new",
        "text": "インスペクタで動画の画質を直せます。ノイズを減らし、ちらつきを取り、モーションブラーを加えます。"
      },
      {
        "kind": "new",
        "text": "クリップごとに音を整えられます。声を美しくし、ノイズや反響を減らし、話し声のときに音楽を下げます。"
      },
      {
        "kind": "new",
        "text": "音楽のビートを検出してマーカーを付けたり、動画をシーンごとに分割したりが一度でできます。"
      },
      {
        "kind": "new",
        "text": "100 以上のコネクタが加わりました。Jianying、Box、Asana、Shopify などを、自分のアカウントでチャットから使えます。"
      },
      {
        "kind": "new",
        "text": "新しいモデル：Seedance 2.6、Seed-Audio 1.5、Doubao TTS 3.0、Kling 4.5 Preview。自分のキーがあれば Fish Audio の音声も使えます。"
      },
      {
        "kind": "new",
        "text": "「クリエイタースタジオ」で、Douyin、RedNote、Bilibili、WeChat Channels、Kuaishou 向けに、文章とカバーをそれぞれ用意できます。"
      },
      {
        "kind": "improved",
        "text": "インスペクタを並べ直しました。映像、オーディオ、速度、アニメ、カラーのタブに分かれ、エフェクトは見本の画像から選べます。"
      },
      {
        "kind": "improved",
        "text": "「属性をペースト」がクリップの設定をすべて運びます。位置、切り抜き、マスク、色、背景除去、速度、音、フェードから選べます。"
      },
      {
        "kind": "improved",
        "text": "4K やマルチカメラの素材の移動と再生がなめらかになりました。Windows で特に違いが出ます。"
      },
      {
        "kind": "improved",
        "text": "Windows の書き出しで、人物の切り抜きを 1 つの CPU コアではなくグラフィックスで処理します。"
      },
      {
        "kind": "improved",
        "text": "手で直した字幕が、声を切ったり動かしたりしてもついていき、直した言葉も残ります。"
      },
      {
        "kind": "improved",
        "text": "バージョンを復元する前に、今の内容をバージョン履歴に保存します。ファイルを 1 つだけ戻すこともできます。"
      },
      {
        "kind": "improved",
        "text": "プロジェクトを切り替えても再起動しても、書きかけのメッセージが入力欄に残ります。チャットごとに保存されます。"
      },
      {
        "kind": "fixed",
        "text": "設定のキャッシュサイズは各ファイルを 1 回だけ数え、プロジェクトを開いている間は 10 分ごとに上限を確認します。"
      },
      {
        "kind": "fixed",
        "text": "Mac で、色やエフェクトを付けたクリップがプレビューで暗くなることはなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "두 가지 방식을 사이드바 위에서 언제든 바꿀 수 있습니다. ‘Chat’에서는 원하는 것을 말하면 영상이 만들어지고, ‘Studio’는 전체 편집기입니다."
      },
      {
        "kind": "new",
        "text": "영상은 ‘만들기’에서 시작합니다. 원하는 것을 쓰고, 파일과 에셋과 도구를 더하고, 모델을 고르세요. 페이지에 보일 내용과 배경도 고를 수 있습니다."
      },
      {
        "kind": "new",
        "text": "마음에 드는 영상을 봤다면 ‘만들기’에 링크를 붙여 넣고, 장면을 살펴본 뒤 내 영상의 내용을 알려 주세요."
      },
      {
        "kind": "new",
        "text": "‘시사’는 대화 옆에서 영상을 재생합니다. 화면에 상자를 그려 고칠 곳을 말하거나 전체 화면으로 보세요."
      },
      {
        "kind": "new",
        "text": "‘에셋’에 내 파일, 캐릭터, 브랜드와 음악, 스티커, 필터, 효과가 함께 있습니다. 영상 옆에서는 누르면 넣기 전에 영상에서 먼저 볼 수 있습니다."
      },
      {
        "kind": "new",
        "text": "아바타 편집기가 생겼습니다. 준비된 진행자나 내 사진이 대본을 읽고, 한 번의 클릭으로 타임라인에 들어갑니다."
      },
      {
        "kind": "new",
        "text": "색상: 자동 보정, 다른 클립에 색 맞추기, 나만의 프리셋, 모든 색상 설정의 키프레임을 쓸 수 있습니다."
      },
      {
        "kind": "new",
        "text": "속도를 곡선으로 바꿀 수 있습니다. 여섯 가지 모양에서 시작하고, 느려진 클립은 사이 프레임을 채울 수 있습니다."
      },
      {
        "kind": "new",
        "text": "‘피사체 추적’으로 특정 사람이나 물건을 따낼 수 있습니다. 마스크는 직접 그릴 수 있고, 화면 속 대상을 따라갑니다."
      },
      {
        "kind": "new",
        "text": "인스펙터에서 영상 화질을 고칠 수 있습니다. 노이즈를 줄이고, 깜박임을 없애고, 모션 블러를 더하세요."
      },
      {
        "kind": "new",
        "text": "클립마다 소리를 다듬을 수 있습니다. 목소리를 보정하고, 잡음과 울림을 줄이고, 말할 때 음악을 자동으로 낮춥니다."
      },
      {
        "kind": "new",
        "text": "음악의 비트를 감지해 마커를 넣거나, 영상을 장면별로 나누는 일을 한 번에 할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "새 커넥터가 100개 넘게 생겼습니다. Jianying, Box, Asana, Shopify 등을 내 계정으로 채팅에서 쓸 수 있습니다."
      },
      {
        "kind": "new",
        "text": "새 모델: Seedance 2.6, Seed-Audio 1.5, Doubao TTS 3.0, Kling 4.5 Preview. 내 키가 있으면 Fish Audio 음성도 쓸 수 있습니다."
      },
      {
        "kind": "new",
        "text": "‘크리에이터 스튜디오’에서 Douyin, RedNote, Bilibili, WeChat Channels, Kuaishou에 올릴 영상을 글과 표지까지 따로 준비할 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "인스펙터를 새로 배치했습니다. 화면, 오디오, 속도, 애니메이션, 색상이 탭으로 나뉘고, 효과는 예시 그림을 보고 고릅니다."
      },
      {
        "kind": "improved",
        "text": "‘속성 붙여넣기’가 클립의 모든 설정을 옮깁니다. 위치, 자르기, 마스크, 색상, 배경 제거, 속도, 소리, 페이드 중에서 고르세요."
      },
      {
        "kind": "improved",
        "text": "4K와 멀티캠 소재를 탐색하고 재생할 때 더 부드럽습니다. Windows에서 차이가 가장 큽니다."
      },
      {
        "kind": "improved",
        "text": "Windows에서 내보낼 때 인물 배경 제거를 CPU 코어 하나가 아니라 그래픽 칩으로 처리합니다."
      },
      {
        "kind": "improved",
        "text": "직접 고친 자막이 목소리를 자르거나 옮길 때 함께 움직이고, 고친 문구도 그대로 남습니다."
      },
      {
        "kind": "improved",
        "text": "버전을 복원하기 전에 지금 내용을 버전 기록에 먼저 저장합니다. 파일 하나만 되돌릴 수도 있습니다."
      },
      {
        "kind": "improved",
        "text": "프로젝트를 바꾸거나 다시 시작해도 쓰던 메시지가 입력창에 남아 있습니다. 채팅마다 따로 저장됩니다."
      },
      {
        "kind": "fixed",
        "text": "설정의 캐시 크기는 파일마다 한 번만 세고, 프로젝트가 열려 있는 동안 10분마다 한도를 확인합니다."
      },
      {
        "kind": "fixed",
        "text": "Mac에서 색상이나 효과를 넣은 클립이 미리보기에서 더 어두워 보이지 않습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Dos formas de trabajar, que cambias arriba en la barra lateral: en Chat dices lo que quieres y el vídeo se hace; Studio es el editor completo."
      },
      {
        "kind": "new",
        "text": "Crear es donde empieza un vídeo: escribe lo que quieres, añade archivos, recursos y herramientas, y elige el modelo. También decides qué muestra la página y su fondo."
      },
      {
        "kind": "new",
        "text": "¿Has visto un vídeo que te gusta? Pega su enlace en Crear, mira sus planos y di de qué irá el tuyo."
      },
      {
        "kind": "new",
        "text": "Proyección muestra el vídeo junto a la conversación. Dibuja un recuadro en la imagen para decir qué cambiar, o míralo a pantalla completa."
      },
      {
        "kind": "new",
        "text": "Recursos reúne tus archivos, personajes y marcas con música, stickers, filtros y efectos. Junto a un vídeo, pulsa uno para probarlo antes de ponerlo."
      },
      {
        "kind": "new",
        "text": "Editor de avatares: un presentador, o una foto tuya, lee tu guion y pasa a la línea de tiempo con un clic."
      },
      {
        "kind": "new",
        "text": "Color: Color automático, igualar un clip con otro, ajustes propios y fotogramas clave en cada control de color."
      },
      {
        "kind": "new",
        "text": "La velocidad puede seguir una curva, con seis formas para empezar, y los clips ralentizados pueden rellenar los fotogramas intermedios."
      },
      {
        "kind": "new",
        "text": "Seguir un sujeto recorta a una persona u objeto concreto. Dibuja una máscara a mano y haz que siga lo que hay debajo."
      },
      {
        "kind": "new",
        "text": "Mejora la imagen de un vídeo en el inspector: reduce el ruido, quita el parpadeo y añade desenfoque de movimiento."
      },
      {
        "kind": "new",
        "text": "Limpia el sonido de cada clip: mejora la voz, reduce el ruido o el eco, y baja la música cuando alguien habla."
      },
      {
        "kind": "new",
        "text": "Detecta los pulsos de la música para poner marcadores, o divide un vídeo por escenas, en un solo paso."
      },
      {
        "kind": "new",
        "text": "Más de 100 conectores nuevos, entre ellos Jianying, Box, Asana y Shopify: úsalos desde el chat con tu propia cuenta."
      },
      {
        "kind": "new",
        "text": "Modelos nuevos: Seedance 2.6, Seed-Audio 1.5, Doubao TTS 3.0 y Kling 4.5 Preview, y las voces de Fish Audio con tu propia clave."
      },
      {
        "kind": "new",
        "text": "Estudio de creador prepara un vídeo para Douyin, RedNote, Bilibili, WeChat Channels y Kuaishou, con su texto y portada para cada uno."
      },
      {
        "kind": "improved",
        "text": "El inspector tiene un orden nuevo: una pestaña para imagen, audio, velocidad, animación y color, y los efectos se eligen viendo lo que hacen."
      },
      {
        "kind": "improved",
        "text": "Pegar atributos lleva todo lo que tiene un clip: posición, recorte, máscara, color, velocidad, audio y fundidos. Marca lo que quieras."
      },
      {
        "kind": "improved",
        "text": "Recorrer y reproducir material 4K y multicámara es más fluido, sobre todo en Windows."
      },
      {
        "kind": "improved",
        "text": "En Windows, al exportar, el recorte de personas usa la tarjeta gráfica y no un solo núcleo del procesador."
      },
      {
        "kind": "improved",
        "text": "Los subtítulos que corregiste a mano siguen a la voz cuando la cortas, recortas o mueves, y conservan tus palabras."
      },
      {
        "kind": "improved",
        "text": "El historial de versiones guarda lo que tienes ahora antes de restaurar una versión, y puede recuperar un solo archivo."
      },
      {
        "kind": "improved",
        "text": "Lo que estabas escribiendo sigue ahí al cambiar de proyecto o reiniciar, en cada chat por separado."
      },
      {
        "kind": "fixed",
        "text": "Ajustes cuenta cada archivo de la caché una sola vez y, con un proyecto abierto, comprueba el límite cada diez minutos."
      },
      {
        "kind": "fixed",
        "text": "En Mac, un clip ya no se ve más oscuro en la vista previa al darle un color o un efecto."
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
