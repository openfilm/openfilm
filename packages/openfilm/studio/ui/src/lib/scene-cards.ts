/**
 * The cards of Chat's home, as data: what each field means is in lib/scenes. A card is there because many people need
 * what it makes, often, and because it can be made well; one whose result would not satisfy them is left out, however
 * easy it is to think of. Those with no skill of their own behind them are put away (`archived`) until they have one;
 * seven of the first eight are still offered while theirs are written.
 * To add a card, add an entry here under its kind and topic, with its words in each language it is for. scenes.test.ts
 * says what an entry gets wrong.
 *
 * A card's words are written the way someone who never made a film would say them. The second, what one will see, is
 * said in the conversation's first message too, as the person's own: it names no "you".
 *
 * Templates are not here: they are the library's (`templateScene`), as many as it has.
 */
import type { Language } from '../i18n/index.ts';
import type { LibraryItem } from './library.ts';
import { offered, type Days, type Scene, type Topic } from './scenes.ts';
import { NEW_YEAR_DAYS } from './season.ts';

export const SCENES: readonly Scene[] = [
  /* ── a video one shot: what is said in it ── */
  {
    id: 'add-captions', kind: 'edit', topic: 'talk', needs: 'footage', look: 'caption',
    want: [96, 0.15], shows: ['captions', 'pour'],
    words: {
      'zh-CN': ['加字幕', '听出每一句话，配上清楚好看的字幕'],
      en: ['Add captions', 'Every word heard and written out, clear and easy to read'],
      ja: ['字幕をつける', '話したことばを聞き取って、見やすい字幕に'],
      ko: ['자막 넣기', '말소리를 알아듣고 또렷한 자막을 달아요'],
      es: ['Poner subtítulos', 'Cada frase, escuchada y escrita, clara y fácil de leer'],
    },
  },
  {
    id: 'package-talk', kind: 'edit', topic: 'talk', needs: 'footage', look: 'talk',
    want: [64, 0.35], shows: ['package', 'host', 'host-cut'],
    words: {
      'zh-CN': ['口播包装', '大字、重点和图形，跟着讲的内容一起出来'],
      en: ['Style a talking video', 'Big type, key points and graphics that land as they are said'],
      ja: ['トーク動画をデザイン', '話に合わせて、大きな文字と要点と図が出てくる'],
      ko: ['말하는 영상 꾸미기', '말에 맞춰 큰 글자와 핵심, 그래픽이 나와요'],
      es: ['Dale estilo a la charla', 'Textos grandes, ideas clave y gráficos justo cuando se dicen'],
    },
  },
  {
    id: 'clean-talk', kind: 'edit', topic: 'talk', needs: 'footage', picks: ['pace'],
    want: [80, 0.15], shows: ['trim', 'host'],
    words: {
      'zh-CN': ['口播剪干净', '去掉停顿、口头禅和说错的地方'],
      en: ['Clean up a talk', 'Pauses, ums and slips taken out'],
      ja: ['話し動画をすっきり', '間や「えーと」、言い間違いをカット'],
      ko: ['말하는 영상 다듬기', '멈칫한 곳, “음…”, 말실수를 잘라 내요'],
      es: ['Pulir un vídeo hablado', 'Fuera pausas, muletillas y errores'],
    },
  },
  {
    id: 'make-shorter', kind: 'edit', topic: 'talk', needs: 'footage', look: 'caption', picks: ['count', 'length'], wide: true,
    want: [80, 0.3], shows: ['shorts', 'stage', 'host', 'press'],
    words: {
      'zh-CN': ['长视频变短片', '挑出最精彩的几段，各成一条'],
      en: ['Long video to shorts', 'The best moments picked out, each one a short of its own'],
      ja: ['長い動画を短く分ける', 'いい場面を選んで、それぞれショート動画に'],
      ko: ['긴 영상을 쇼츠로', '가장 좋은 장면을 골라 하나씩 짧은 영상으로'],
      es: ['De vídeo largo a cortos', 'Los mejores momentos, cada uno en su propio corto'],
    },
  },
  {
    id: 'cut-by-script', kind: 'edit', topic: 'talk', needs: 'footage', takes: ['line'], picks: ['pace'],
    want: [38, 0.1], archived: true, shows: ['script', 'host'],
    words: {
      'zh-CN': ['照着稿子剪', '一句话说了好几遍，按稿子挑最好的一遍连起来', '稿子', '大家好，今天讲讲怎么选第一台相机'],
      en: ['Cut to a script', 'The best take of every line, put together in the script’s order', 'The script', 'Hi everyone, today: how to pick a first camera'],
      ja: ['台本どおりに編集', '何度も話した中から、台本の順にいちばん良いものをつなぐ', '台本', 'こんにちは。今日は最初のカメラの選び方です'],
      ko: ['대본대로 편집', '여러 번 말한 것 중 가장 좋은 걸 골라 대본 순서로 이어요', '대본', '안녕하세요, 오늘은 첫 카메라 고르는 법이에요'],
      es: ['Montar según el guion', 'La mejor toma de cada frase, en el orden del guion', 'El guion', 'Hola a todos, hoy: cómo elegir la primera cámara'],
    },
  },
  {
    id: 'meeting-recap', kind: 'edit', topic: 'talk', needs: 'sound', picks: ['length'],
    want: [42, 0.2], archived: true, shows: ['notes', 'hall'],
    words: {
      'zh-CN': ['会议变摘要', '一小时的会，三分钟说完重点'],
      en: ['Meeting in minutes', 'An hour of talk, down to the three minutes that matter'],
      ja: ['会議を要約動画に', '1時間の会議の要点を、3分で'],
      ko: ['회의 요약 영상', '한 시간 회의의 핵심만 3분으로'],
      es: ['Resumen de una reunión', 'Una hora de reunión en los tres minutos que importan'],
    },
  },
  /* ── its picture ── */
  {
    id: 'footage-to-film', kind: 'edit', topic: 'picture', needs: 'footage', takes: ['line'], picks: ['mood', 'pace', 'shape'],
    want: [88, 0.2], shows: ['montage', 'coast', 'train', 'ramen', 'alley'],
    words: {
      'zh-CN': ['素材剪成片', '一堆视频丢进来，挑出好的，跟着音乐剪成一条', '是什么场合', '儿子的足球赛，最后进了两个球'],
      en: ['Turn clips into a film', 'The best moments of a pile of clips, cut to music', 'What was it?', 'My son’s football match, he scored twice'],
      ja: ['素材から1本に', 'たくさんの動画から良いところを選び、音楽に合わせて1本に', 'どんな場面？', '息子のサッカーの試合、2ゴール'],
      ko: ['영상 모아 한 편으로', '잔뜩 찍은 영상에서 좋은 장면만 골라 음악에 맞춰 이어요', '어떤 자리였나요?', '아들 축구 경기, 두 골 넣었어요'],
      es: ['De clips a película', 'Lo mejor de un montón de clips, montado con música', '¿Qué era?', 'El partido de mi hijo, marcó dos goles'],
    },
  },
  {
    id: 'to-vertical', kind: 'edit', topic: 'picture', needs: 'footage', wide: true,
    want: [60, 0], archived: true, shows: ['reframe', 'hiker'],
    words: {
      'zh-CN': ['横屏变竖屏', '主角一直在画面中间，发短视频正合适'],
      en: ['Make it vertical', 'Whoever matters stays in the middle, ready for a phone screen'],
      ja: ['縦動画にする', '主役をずっと真ん中に。スマホにぴったりの縦画面へ'],
      ko: ['세로 영상으로', '주인공이 늘 가운데, 휴대폰 화면에 딱 맞게'],
      es: ['Pasar a vertical', 'Lo importante siempre en el centro, listo para el móvil'],
    },
  },
  {
    id: 'new-background', kind: 'edit', topic: 'picture', needs: 'footage', takes: ['line'], look: 'place', orSaid: true,
    want: [50, 0], archived: true, shows: ['background', 'host', 'host-cut'],
    words: {
      'zh-CN': ['换掉背景', '人留下，身后换成另一个地方', '换成什么背景', '海边的傍晚'],
      en: ['Change the background', 'The person stays, the place behind them changes', 'What should be behind?', 'A beach at dusk'],
      ja: ['背景を変える', '人はそのまま、後ろだけ別の場所に', 'どんな背景にする？', '夕暮れの海'],
      ko: ['배경 바꾸기', '사람은 그대로, 뒤만 다른 곳으로', '어떤 배경으로 할까요', '해 질 녘 바닷가'],
      es: ['Cambiar el fondo', 'La persona se queda, el lugar de detrás cambia', '¿Qué fondo?', 'Una playa al atardecer'],
    },
  },
  {
    id: 'look-better', kind: 'edit', topic: 'picture', needs: 'footage', picks: ['strength'],
    want: [56, 0], archived: true, shows: ['beauty', 'host'],
    words: {
      'zh-CN': ['人像美化', '皮肤匀净，眼睛有神，看着还是本人'],
      en: ['Portrait touch-up', 'Even skin and brighter eyes, still the same person'],
      ja: ['人物をきれいに', '肌はなめらか、目元は明るく、でも本人のまま'],
      ko: ['인물 보정', '피부는 고르게, 눈은 또렷하게, 그래도 본인 그대로'],
      es: ['Retoque de retrato', 'Piel uniforme y ojos más vivos, sin dejar de ser la misma persona'],
    },
  },
  {
    id: 'better-color', kind: 'edit', topic: 'picture', needs: 'footage', look: 'grade',
    want: [44, 0], archived: true, shows: ['grade', 'coast'],
    words: {
      'zh-CN': ['调个好看的颜色', '灰蒙蒙的变通透，几段的颜色也统一'],
      en: ['Better color', 'Dull turns clear, and every clip matches the next'],
      ja: ['色をきれいに', 'くすんだ映像がすっきり、動画どうしの色もそろう'],
      ko: ['색감 보정', '흐릿한 화면이 맑아지고, 영상마다 색도 맞춰져요'],
      es: ['Mejores colores', 'Lo apagado cobra vida y todos los planos combinan'],
    },
  },
  {
    id: 'steady', kind: 'edit', topic: 'picture', needs: 'footage', picks: ['strength'],
    want: [30, 0], archived: true, shows: ['steady', 'forest'],
    words: {
      'zh-CN': ['画面变稳', '走着拍的晃动压下去，镜头顺顺地往前走'],
      en: ['Steady the shot', 'The shake of a handheld walk smoothed into a clean glide'],
      ja: ['手ぶれを直す', '歩きながら撮ったゆれを抑えて、なめらかに進む映像に'],
      ko: ['흔들림 잡기', '걸으면서 찍은 흔들림을 눌러 매끄럽게 나아가요'],
      es: ['Estabilizar', 'El temblor de grabar andando se vuelve un avance suave'],
    },
  },
  {
    id: 'screen-guide', kind: 'edit', topic: 'picture', needs: 'footage', calls: 'recording', picks: ['narrate'], cost: 'some',
    want: [48, 0], archived: true, shows: ['screen'],
    words: {
      'zh-CN': ['录屏变教程', '放大点到的地方，每一步写上说明'],
      en: ['Screen recording guide', 'Zooms in on each click, with a note for every step'],
      ja: ['画面録画をガイドに', 'クリックした所を拡大して、手順ごとに説明を入れる'],
      ko: ['화면 녹화로 튜토리얼', '누른 곳을 확대하고 단계마다 설명을 붙여요'],
      es: ['De grabación a tutorial', 'Amplía cada clic y explica cada paso'],
    },
  },
  /* ── its sound and its language ── */
  {
    id: 'translate-video', kind: 'edit', topic: 'voice', needs: 'footage', picks: ['language', 'dub'], cost: 'some',
    want: [66, 0.35], shows: ['translate', 'press'],
    words: {
      'zh-CN': ['视频翻译', '换成另一种语言，字幕和声音都能换'],
      en: ['Translate a video', 'The same video in another language, subtitles and voice'],
      ja: ['動画を翻訳', '同じ動画を別の言語で。字幕も声も'],
      ko: ['영상 번역', '같은 영상을 다른 언어로, 자막도 목소리도'],
      es: ['Traducir un vídeo', 'El mismo vídeo en otro idioma, con subtítulos y voz'],
    },
  },
  {
    id: 'add-voice', kind: 'edit', topic: 'voice', needs: 'footage', takes: ['line'], picks: ['voice', 'mood'], cost: 'some',
    want: [62, 0.15], archived: true, shows: ['voice', 'alley'],
    words: {
      'zh-CN': ['配上旁白', '看着画面写好词，再念出来', '想讲什么', '奶奶包粽子的一个下午'],
      en: ['Add a voice-over', 'Words written to fit the pictures, then read aloud', 'What should it tell?', 'An afternoon making dumplings with Grandma'],
      ja: ['ナレーションをつける', '映像に合わせて原稿を書き、声で読み上げる', '何を語る？', 'おばあちゃんと餃子を作った午後'],
      ko: ['내레이션 넣기', '화면에 맞춰 대본을 쓰고 목소리로 읽어 줘요', '어떤 이야기인가요', '할머니와 만두를 빚던 오후'],
      es: ['Añadir voz en off', 'Un texto que encaja con las imágenes, leído en voz alta', '¿Qué debe contar?', 'Una tarde haciendo empanadas con la abuela'],
    },
  },
  {
    id: 'add-music', kind: 'edit', topic: 'voice', needs: 'footage', picks: ['mood'],
    want: [80, 0.35], archived: true, shows: ['music', 'train'],
    words: {
      'zh-CN': ['配上音乐', '挑一首合适的，有人说话时自动变轻'],
      en: ['Add music', 'A track that fits, softer whenever someone speaks'],
      ja: ['音楽をつける', '合う曲を選び、話すところでは音を小さく'],
      ko: ['음악 넣기', '어울리는 곡을 고르고, 말할 때는 소리를 낮춰요'],
      es: ['Poner música', 'Una canción que encaja y baja cuando alguien habla'],
    },
  },
  /* ── one photo, moving ── */
  {
    id: 'photo-alive', kind: 'effect', topic: 'alive', needs: 'photo', takes: ['line'], cost: 'much',
    want: [76, 0.4], archived: true, shows: ['alive', 'hiker', 'hiker-cut'],
    words: {
      'zh-CN': ['让照片动起来', '头发被风吹起，眼睛眨了一下', '想让它怎么动', '风吹过来，她笑了'],
      en: ['Bring a photo to life', 'Hair lifts in the wind, and the eyes blink', 'How should it move?', 'A breeze comes by and she smiles'],
      ja: ['写真を動かす', '風で髪がなびいて、ふっとまばたきする', 'どんなふうに動かす？', '風が吹いて、彼女が笑う'],
      ko: ['사진 움직이기', '바람에 머리카락이 날리고 눈을 한 번 깜박여요', '어떻게 움직일까요', '바람이 불고 그녀가 웃는다'],
      es: ['Dale vida a una foto', 'El pelo se mueve con el viento y los ojos parpadean', '¿Cómo debe moverse?', 'Sopla la brisa y ella sonríe'],
    },
  },
  {
    id: 'old-photo', kind: 'effect', topic: 'alive', needs: 'photo', calls: 'old', cost: 'much',
    want: [72, 0.1], archived: true, shows: ['old', 'wedding'],
    words: {
      'zh-CN': ['老照片重现', '抹平折痕，补上颜色，再轻轻动起来'],
      en: ['Restore an old photo', 'Creases gone, colour back, and then a little movement'],
      ja: ['古い写真をよみがえらせる', '折り目を消して色をつけ、そっと動かす'],
      ko: ['옛 사진 되살리기', '구김을 지우고 색을 입힌 뒤 살며시 움직여요'],
      es: ['Revivir una foto antigua', 'Sin arrugas, con color y un poco de movimiento'],
    },
  },
  {
    id: 'snow-on-photo', kind: 'effect', topic: 'alive', needs: 'photo', picks: ['strength'],
    want: [44, 0.2], archived: true, days: { from: 1201, to: 131, only: true }, shows: ['snow', 'alley'],
    words: {
      'zh-CN': ['让照片下雪', '照片里飘起雪，屋檐和树梢亮起彩灯'],
      en: ['Let it snow', 'Snow drifts through the photo, and lights come on along the roofs and trees'],
      ja: ['写真に雪を降らせる', '写真の中に雪が舞い、屋根や木に灯りがともる'],
      ko: ['사진에 눈 내리기', '사진 속에 눈이 내리고 지붕과 나무에 불빛이 켜져요'],
      es: ['Que nieve en la foto', 'Cae nieve en la foto y se encienden luces en tejados y árboles'],
    },
  },
  {
    id: 'santa-at-home', kind: 'effect', topic: 'alive', needs: 'photo', calls: 'room', cost: 'much',
    want: [38, 0.3], archived: true, shows: ['santa', 'living'],
    words: {
      'zh-CN': ['圣诞老人来过', '客厅的照片里，圣诞老人正悄悄放下礼物'],
      en: ['Santa was here', 'Santa, caught on camera leaving presents in the living room'],
      ja: ['サンタさんが来た', 'リビングの写真に、そっとプレゼントを置くサンタさんが映る'],
      ko: ['산타가 다녀갔어요', '거실 사진 속에서 산타가 몰래 선물을 내려놓아요'],
      es: ['Papá Noel en casa', 'Papá Noel, pillado dejando los regalos en el salón'],
    },
  },
  /* ── one photo, another look ── */
  {
    id: 'restyle', kind: 'effect', topic: 'style', needs: 'photo', look: 'art', spread: true, cost: 'much',
    want: [56, 0.2], archived: true, shows: ['style', 'anime', 'watercolor', 'clay', 'comic', 'poster', 'papercut'],
    words: {
      'zh-CN': ['照片变画风', '同一张照片，换成动漫、水彩或黏土的样子，再动起来'],
      en: ['Repaint a photo', 'The same photo as anime, watercolour or clay, then moving'],
      ja: ['写真を絵のように', '同じ写真がアニメや水彩、ねんど風に変わって動き出す'],
      ko: ['사진 그림체 바꾸기', '같은 사진이 애니메이션, 수채화, 점토 느낌으로 바뀌어 움직여요'],
      es: ['Foto con otro estilo', 'La misma foto en anime, acuarela o plastilina, y en movimiento'],
    },
  },
  /* ── from an idea: things and those who sell them ── */
  {
    id: 'product-ad', kind: 'film', topic: 'brand', needs: 'photo', calls: 'product', takes: ['line'], look: 'film', picks: ['length', 'shape'], start: { film: 'color' }, shape: 'tall', cost: 'some',
    want: [74, 0.4], shows: ['product', 'shoes-cut'],
    words: {
      'zh-CN': ['商品广告', '一张商品图，变成有光影、有卖点的广告片', '好在哪', '一双轻到没感觉的跑鞋，雨天不打滑'],
      en: ['Product ad', 'One product photo, lit and moving, with what is good about it', 'What is good about it', 'Running shoes light as air, with grip in the rain'],
      ja: ['商品の広告', '商品写真1枚が、光と動きと売りのある広告に', 'どこが良い？', '羽のように軽いランニングシューズ。雨でもすべらない'],
      ko: ['상품 광고', '상품 사진 한 장이 빛과 움직임, 장점을 담은 광고로', '무엇이 좋나요?', '신은 듯 만 듯 가벼운 러닝화, 빗길에도 안 미끄러워요'],
      es: ['Anuncio de producto', 'Una foto del producto, con luz, movimiento y lo mejor que tiene', 'Qué tiene de bueno', 'Zapatillas ligeras como el aire, que no resbalan con lluvia'],
    },
  },
  {
    id: 'product-film', kind: 'film', topic: 'brand', needs: 'page', look: 'film', picks: ['length', 'shape'], start: { film: 'dark' }, shape: 'wide', cost: 'some',
    want: [58, 0.3], archived: true, shows: ['site'],
    words: {
      'zh-CN': ['官网变宣传片', '读一遍网页，挑出卖点，做成一条产品宣传片'],
      en: ['Website to promo film', 'The page read, its best points picked and made into a promo'],
      ja: ['サイトから紹介動画', 'ページを読んで魅力を拾い、製品の紹介動画に'],
      ko: ['홈페이지로 홍보 영상', '페이지를 읽고 장점만 골라 제품 홍보 영상으로'],
      es: ['De la web a la promo', 'La página leída, sus puntos fuertes y una promo con ellos'],
    },
  },
  {
    id: 'app-demo', kind: 'film', topic: 'brand', needs: 'pictures', calls: 'screens', takes: ['line'], look: 'film', picks: ['length', 'shape'], shape: 'wide',
    want: [42, 0.1], archived: true, shows: ['app'],
    words: {
      'zh-CN': ['App 演示片', '放几张截图，打开、点击、完成，一步一步走一遍', '重点看什么', '三步就能约好时间'],
      en: ['App demo', 'From a few screenshots: open, tap, done, one step after another', 'What to look at', 'Booked in three taps'],
      ja: ['アプリの紹介', 'スクリーンショットから、開く、押す、できた、までを順番に', '見どころ', '3ステップで予約完了'],
      ko: ['앱 소개 영상', '스크린샷 몇 장으로 열고, 누르고, 끝나는 과정을 차례로', '어디를 보여 줄까요?', '세 번만 누르면 예약 끝'],
      es: ['Demo de una app', 'Con unas capturas: abrir, tocar y listo, paso a paso', 'Lo más importante', 'Cita reservada en tres pasos'],
    },
  },
  {
    id: 'shop-tour', kind: 'film', topic: 'brand', needs: 'pictures', calls: 'shop', takes: ['line'], picks: ['mood', 'shape'], shape: 'tall',
    want: [50, 0], archived: true, shows: ['shop', 'bar', 'cafe', 'latte'],
    words: {
      'zh-CN': ['店铺介绍', '从门口走进去，看环境，看招牌', '店名，招牌是什么', '巷口面馆，一碗牛肉面卖了二十年'],
      en: ['Shop tour', 'In through the door, a look around, and what it is known for', 'Its name and specialty', 'Corner Noodles, the same beef broth for twenty years'],
      ja: ['お店紹介', '入口から入って、店内と看板メニューを見せる', '店名と、いちばんの自慢', '路地裏の麺処、牛すじそば20年'],
      ko: ['가게 소개', '문을 열고 들어가 분위기와 대표 메뉴를 보여 줘요', '가게 이름과 대표 메뉴', '골목국숫집, 20년째 같은 국물'],
      es: ['Conoce la tienda', 'Se entra por la puerta, se mira alrededor y se ve lo mejor de la casa', 'Su nombre y su especialidad', 'Casa Paco, veinte años con el mismo caldo'],
    },
  },
  {
    id: 'house-tour', kind: 'film', topic: 'brand', needs: 'pictures', calls: 'rooms', takes: ['line'], picks: ['mood', 'shape'], shape: 'wide',
    want: [40, 0], archived: true, shows: ['house', 'bedroom', 'living'],
    words: {
      'zh-CN': ['房源介绍', '户型、采光、价格，一间一间看', '在哪，多大，多少钱', '滨江花园，89 平，朝南，420 万'],
      en: ['Property tour', 'The layout, the light and the price, room by room', 'Where, how big, how much?', 'Two bedrooms in Leith, south-facing, £280,000'],
      ja: ['物件紹介', '間取りと日当たりと価格を、ひと部屋ずつ', '場所、広さ、価格', '三鷹駅徒歩8分、2LDK、南向き、月12万円'],
      ko: ['매물 소개', '구조와 채광, 가격을 방마다 하나씩', '위치, 크기, 가격', '성수동, 59㎡, 남향, 전세 6억'],
      es: ['Visita a una vivienda', 'La distribución, la luz y el precio, habitación por habitación', 'Dónde, tamaño y precio', 'Piso en Triana, 80 m², exterior, 240.000 €'],
    },
  },
  {
    id: 'logo-motion', kind: 'film', topic: 'brand', needs: 'photo', calls: 'logo', look: 'film', picks: ['shape'], start: { film: 'dark' }, shape: 'wide',
    want: [46, 0], archived: true, shows: ['logo'],
    words: {
      'zh-CN': ['让 Logo 动起来', '一笔画出来，再轻轻落定'],
      en: ['Animate a logo', 'Drawn in one stroke, then settling into place'],
      ja: ['ロゴを動かす', 'ひと筆で描かれて、すっと収まる'],
      ko: ['로고 움직이기', '한 획으로 그려진 뒤 제자리에 살며시'],
      es: ['Anima un logo', 'Se dibuja de un trazo y se posa en su sitio'],
    },
  },
  /* ── for work ── */
  {
    id: 'slides-to-video', kind: 'film', topic: 'work', needs: 'file', calls: 'slides', takes: ['line'], look: 'film', picks: ['narrate', 'length'], shape: 'wide', cost: 'some',
    want: [58, 0.3], archived: true, shows: ['pages', 'team'],
    words: {
      'zh-CN': ['PPT 变视频', '每一页动起来，配上讲解', '讲给谁听', '没参加会议的同事'],
      en: ['Slides to video', 'Every slide moving, with someone talking through it', 'Who is it for?', 'Colleagues who missed the meeting'],
      ja: ['スライドを動画に', '1枚ずつ動き出して、説明の声がつく', 'だれに見せる？', '会議に出られなかった同僚'],
      ko: ['PPT를 영상으로', '한 장씩 움직이고 설명하는 목소리가 붙어요', '누가 보나요', '회의에 못 온 동료들'],
      es: ['De diapositivas a vídeo', 'Cada diapositiva se mueve, con una voz que la explica', '¿Para quién es?', 'Compañeros que no fueron a la reunión'],
    },
  },
  {
    id: 'year-review', kind: 'film', topic: 'work', needs: 'line', takes: ['file', 'pictures'], look: 'film', picks: ['length'], start: { film: 'color' }, shape: 'wide',
    want: [48, 0.1], archived: true, days: NEW_YEAR_DAYS, shows: ['report'],
    words: {
      'zh-CN': ['年终总结', '一年的数字和大事，一条讲完', '今年做成了什么', '新开两家店，老客回头率涨了三成'],
      en: ['Year in review', 'The numbers and the big moments of the year, in one go', 'What got done this year?', 'Two new shops, a third more regulars'],
      ja: ['1年のまとめ', '1年分の数字と大きな出来事を、1本に', '今年できたこと', '2店舗オープン、常連さんが3割増'],
      ko: ['연말 결산', '한 해의 숫자와 큰일을 한 편에', '올해 해낸 일', '매장 두 곳 오픈, 단골 30% 증가'],
      es: ['Resumen del año', 'Las cifras y los grandes momentos del año, en un vídeo', '¿Qué se ha logrado este año?', 'Dos tiendas nuevas y un 30 % más de clientes fijos'],
    },
  },
  {
    id: 'moving-numbers', kind: 'film', topic: 'work', needs: 'file', calls: 'table', takes: ['line'], look: 'film', picks: ['shape', 'length'], shape: 'wide',
    want: [40, 0.1], archived: true, shows: ['chart'],
    words: {
      'zh-CN': ['让数据动起来', '表格里的数字，变成会动的图', '想说明什么', '下半年涨得最快'],
      en: ['Make numbers move', 'The figures in a spreadsheet become moving charts', 'What should they show?', 'The second half of the year grew fastest'],
      ja: ['データを動かす', '表の数字が、動くグラフになる', '何を伝えたい？', '下半期がいちばん伸びた'],
      ko: ['움직이는 데이터', '표 속 숫자가 움직이는 그래프로', '무엇을 보여 줄까요', '하반기에 가장 많이 늘었다'],
      es: ['Datos en movimiento', 'Las cifras de una tabla, en gráficos que se mueven', '¿Qué deben mostrar?', 'El segundo semestre fue el que más creció'],
    },
  },
  {
    id: 'party-opening', kind: 'film', topic: 'work', needs: 'line', takes: ['pictures'], look: 'film', picks: ['length'], start: { film: 'dark' }, shape: 'wide',
    want: [38, 0], archived: true, days: { from: 1210, to: 220 }, shows: ['gala', 'crowd'],
    words: {
      'zh-CN': ['年会开场', '倒数、灯光、公司的名字，全场安静下来', '公司名，今年的主题', '青禾设计，一起发光'],
      en: ['Company party opener', 'A countdown, the lights, the company name, and the room goes quiet', 'The company, and this year’s theme', 'Greenleaf Studio, Shine Together'],
      ja: ['忘年会オープニング', 'カウントダウンと光のあとに、会社の名前がどんと出る', '会社名と今年のテーマ', 'あおば設計、みんなで乾杯'],
      ko: ['송년회 오프닝', '카운트다운과 조명 뒤로 회사 이름이 크게 떠올라요', '회사 이름과 올해 주제', '푸른디자인, 함께 빛나는 밤'],
      es: ['Fiesta de la empresa', 'Cuenta atrás, luces y el nombre de la empresa a lo grande', 'La empresa y el lema de este año', 'Estudio Olivo, brillamos juntos'],
    },
  },
  /* ── what one wants to explain ── */
  {
    id: 'explain-why', kind: 'film', topic: 'explain', needs: 'line', look: 'board', picks: ['length', 'narrate', 'shape'], shape: 'tall', cost: 'some',
    want: [66, 0.25], archived: true, shows: ['explain'],
    words: {
      'zh-CN': ['把一件事讲明白', '一个问题，配上画面和旁白，一步一步讲清楚', '想讲什么', '为什么天空是蓝色的'],
      en: ['Explain anything', 'One question, answered step by step with pictures and a voice', 'The question', 'Why is the sky blue?'],
      ja: ['わかりやすく解説', 'ひとつの疑問を、絵と声で順番に解き明かす', '何を説明する？', '空はどうして青いの？'],
      ko: ['알기 쉽게 설명하기', '궁금한 것 하나를 그림과 목소리로 차근차근 풀어요', '무엇을 설명할까요?', '하늘은 왜 파랄까?'],
      es: ['Explicar lo que sea', 'Una pregunta resuelta paso a paso, con imágenes y voz', '¿Qué hay que explicar?', '¿Por qué el cielo es azul?'],
    },
  },
  {
    id: 'article-to-video', kind: 'film', topic: 'explain', needs: 'page', look: 'film', picks: ['length', 'narrate', 'shape'], shape: 'tall', cost: 'some',
    want: [50, 0.2], archived: true, shows: ['article', 'forest'],
    words: {
      'zh-CN': ['文章变视频', '重点挑出来，一段话一个画面'],
      en: ['Article to video', 'The main points picked out, a picture for each'],
      ja: ['記事を動画に', '要点を選んで、ひとつずつ映像に'],
      ko: ['글을 영상으로', '핵심만 골라 한 장면씩 보여 줘요'],
      es: ['De artículo a vídeo', 'Las ideas principales, cada una con su imagen'],
    },
  },
  {
    id: 'book', kind: 'film', topic: 'explain', needs: 'line', look: 'board', picks: ['length', 'shape'], shape: 'tall', cost: 'some',
    want: [40, 0.1], archived: true, shows: ['book'],
    words: {
      'zh-CN': ['一本书讲完', '几个关键想法，配上画面', '哪本书', '《小王子》'],
      en: ['A book in minutes', 'Its key ideas, each with a picture', 'Which book?', 'The Little Prince'],
      ja: ['1冊を解説', '大事な考えをいくつか、絵と一緒に', 'どの本？', '『星の王子さま』'],
      ko: ['책 한 권 요약', '핵심 생각 몇 가지를 그림과 함께', '어떤 책인가요', '《어린 왕자》'],
      es: ['Un libro en minutos', 'Sus ideas clave, cada una con su imagen', '¿Qué libro?', 'El principito'],
    },
  },
  {
    id: 'route-map', kind: 'film', topic: 'explain', needs: 'line', takes: ['pictures'], picks: ['length', 'shape'], shape: 'wide',
    want: [42, 0.1], archived: true, shows: ['route'],
    words: {
      'zh-CN': ['旅行路线动画', '一条线从家出发，经过每一个地方', '经过哪些地方', '成都 → 康定 → 稻城 → 丽江'],
      en: ['Travel route', 'A line sets off from home and passes through every stop', 'The places along the way', 'London → Paris → Lyon → Nice'],
      ja: ['旅のルート地図', '家から出た線が、立ち寄った街をたどっていく', '通った場所', '東京 → 名古屋 → 京都 → 広島'],
      ko: ['여행 경로 지도', '집에서 출발한 선이 들른 곳을 하나씩 지나가요', '들른 곳', '서울 → 강릉 → 경주 → 부산'],
      es: ['Ruta de viaje', 'Una línea sale de casa y pasa por cada parada', 'Los lugares del camino', 'Madrid → Cuenca → Valencia → Alicante'],
    },
  },
  /* ── for someone ── */
  {
    id: 'birthday-wishes', kind: 'film', topic: 'people', needs: 'line', takes: ['pictures'], look: 'card', picks: ['mood', 'shape'], shape: 'tall',
    want: [80, 0.05], archived: true, shows: ['birthday', 'cake'],
    words: {
      'zh-CN': ['生日祝福', '气球、蜡烛和照片，名字写在最中间', '谁过生日，想说什么', '小米 25 岁，想去哪就去哪'],
      en: ['Birthday wishes', 'Balloons, candles and photos, with the name in the middle', 'Whose birthday, and the wish', 'Happy 25th, Mia! Go see the world'],
      ja: ['誕生日のお祝い', '風船とろうそくと写真、真ん中にその人の名前', 'だれの誕生日？ひとことも', 'ミア、25歳おめでとう。どこへでも行ってね'],
      ko: ['생일 축하', '풍선과 촛불, 사진 한가운데에 이름을', '누구 생일인지, 하고 싶은 말', '미아, 스물다섯 번째 생일 축하해'],
      es: ['Feliz cumpleaños', 'Globos, velas y fotos, con el nombre en el centro', 'Quién cumple años y el deseo', 'Mía cumple 25, ¡a ver mundo!'],
    },
  },
  {
    id: 'memory-film', kind: 'film', topic: 'people', needs: 'pictures', takes: ['line'], picks: ['occasion', 'mood', 'shape'], shape: 'wide',
    want: [86, 0.1], archived: true, shows: ['prints', 'family', 'picnic', 'toast'],
    words: {
      'zh-CN': ['照片做成回忆片', '从一堆照片里挑好的，排好先后，配上音乐和几句话', '给谁的，想说什么', '外公八十岁，一家人都在'],
      en: ['A film of memories', 'The best of a pile of photos, in order, with music and a few words', 'Who it is for, and a few words', 'Grandpa at eighty, with all of us there'],
      ja: ['思い出ムービー', 'たくさんの写真から良いものを選び、音楽とことばを添えて', 'だれに、どんなことばを？', 'おじいちゃん、80歳おめでとう'],
      ko: ['추억 영상', '많은 사진에서 좋은 것만 골라 순서를 맞추고 음악과 글을 넣어요', '누구에게, 어떤 말을?', '할아버지 여든 살, 온 가족이 모인 날'],
      es: ['Película de recuerdos', 'Las mejores fotos en orden, con música y unas palabras', 'Para quién, y qué decirle', 'El abuelo cumple ochenta, con toda la familia'],
    },
  },
  {
    id: 'my-year', kind: 'film', topic: 'people', needs: 'pictures', calls: 'year', takes: ['line'], picks: ['mood', 'shape'], shape: 'tall',
    want: [58, 0.35], archived: true, days: NEW_YEAR_DAYS, shows: ['year', 'coast', 'ramen', 'street', 'cake', 'hiker', 'latte', 'beach', 'alley', 'picnic', 'train', 'rain', 'forest'],
    words: {
      'zh-CN': ['我的这一年', '十二个月的照片，一分钟看完', '写给这一年的话', '搬了家，换了工作，养了一只猫'],
      en: ['My year', 'Twelve months of photos in one minute', 'A line about the year', 'New flat, new job, and a cat'],
      ja: ['今年のわたし', '12か月分の写真を、1分で振り返る', '今年をひとことで', '引っ越して、転職して、猫を迎えた'],
      ko: ['나의 올해', '열두 달 사진을 1분 안에 돌아보기', '올해를 한마디로', '이사하고, 이직하고, 고양이를 데려왔어요'],
      es: ['Mi año', 'Doce meses de fotos en un minuto', 'Una frase sobre el año', 'Casa nueva, trabajo nuevo y un gato'],
    },
  },
  {
    id: 'our-story', kind: 'film', topic: 'people', needs: 'pictures', calls: 'two', takes: ['line'], picks: ['mood', 'shape'], shape: 'wide',
    want: [62, 0.05], archived: true, shows: ['story', 'rings', 'beach'],
    words: {
      'zh-CN': ['我们的故事', '从小时候到遇见对方，婚礼上放给大家看', '两个人的名字，怎么认识的', '林夏和周野，在图书馆抢到同一本书'],
      en: ['Our wedding story', 'From childhood to the day they met, for everyone at the wedding', 'The names, and how they met', 'Lin and Zoe, who reached for the same library book'],
      ja: ['プロフィールムービー', '生まれてから出会うまで。披露宴で流すふたりの物語', 'ふたりの名前と出会い', '夏海と翔、図書館で同じ本に手を伸ばした'],
      ko: ['식전 영상', '어린 시절부터 만나기까지, 예식 전에 트는 두 사람의 이야기', '두 사람 이름과 만난 계기', '서연과 민준, 도서관에서 같은 책을 집었어요'],
      es: ['Nuestra historia', 'De la infancia al día en que se conocieron, para ver en la boda', 'Los dos y cómo se conocieron', 'Lucía y Mateo, el mismo libro en la biblioteca'],
    },
  },
  {
    id: 'wedding-invite', kind: 'film', topic: 'people', needs: 'line', takes: ['pictures'], look: 'card', picks: ['mood', 'shape'], start: { card: 'elegant' }, shape: 'tall',
    want: [38, 0], archived: true, shows: ['wedding', 'rings'],
    words: {
      'zh-CN': ['婚礼请柬', '请柬慢慢打开，写着名字、日子和地方', '新人、时间、地点', '林夏和周野，5 月 2 日，西湖边的草坪'],
      en: ['Wedding invitation', 'The card opens slowly on the names, the day and the place', 'Who, when and where', 'Lin and Zoe, 2 May, on the lawn by the lake'],
      ja: ['結婚式の招待状', 'ゆっくり開くカードに、ふたりの名前と日時と場所', 'ふたりの名前、日時、場所', '夏海と翔、5月2日、湖のほとりの庭で'],
      ko: ['모바일 청첩장', '천천히 열리는 카드에 두 사람 이름과 날짜, 장소를', '두 사람, 날짜, 장소', '서연과 민준, 5월 2일, 호숫가 잔디밭'],
      es: ['Invitación de boda', 'La tarjeta se abre despacio: los nombres, el día y el lugar', 'Quiénes, cuándo y dónde', 'Lucía y Mateo, 2 de mayo, junto al lago'],
    },
  },
  {
    id: 'christmas-card', kind: 'film', topic: 'people', takes: ['line', 'pictures'], look: 'card', picks: ['mood', 'shape'], start: { card: 'elegant' }, shape: 'tall',
    want: [60, 0.15], archived: true, shows: ['christmas', 'toast'],
    words: {
      'zh-CN': ['圣诞贺卡', '雪夜、彩灯和照片，一句祝福慢慢写出来', '祝福的话', '圣诞快乐，外婆'],
      en: ['Christmas card', 'Snow, lights and photos, with a wish written out slowly', 'The wish', 'Merry Christmas, Grandma'],
      ja: ['クリスマスカード', '雪の夜と灯りと写真に、お祝いのことばがゆっくり浮かぶ', 'お祝いのことば', 'おばあちゃん、メリークリスマス'],
      ko: ['크리스마스 카드', '눈 내리는 밤, 반짝이는 불빛과 사진 위로 천천히 써지는 인사', '축하 인사', '할머니, 메리 크리스마스'],
      es: ['Tarjeta de Navidad', 'Nieve, luces y fotos, con un deseo que se escribe poco a poco', 'El deseo', 'Feliz Navidad, abuela'],
    },
  },
  {
    id: 'santa-letter', kind: 'film', topic: 'people', needs: 'line', picks: ['shape'], shape: 'wide', cost: 'some',
    want: [40, 0.1], archived: true, shows: ['letter'],
    words: {
      'zh-CN': ['圣诞老人来信', '圣诞老人叫出孩子的名字，念一封专门写来的信', '孩子叫什么，今年做了什么', '乐乐，5 岁，今年学会了自己刷牙'],
      en: ['A letter from Santa', 'Santa says the child’s name and reads a letter written just for them', 'Their name, and what they did this year', 'Leo, 5, learned to ride a bike this year'],
      ja: ['サンタさんからの手紙', 'サンタさんが名前を呼んで、その子だけの手紙を読んでくれる', 'お子さんの名前と、今年がんばったこと', 'はると、5歳。ひとりで歯みがきできたよ'],
      ko: ['산타의 편지', '산타가 아이 이름을 부르며 하나뿐인 편지를 읽어 줘요', '아이 이름과 올해 잘한 일', '지우, 5살. 혼자 양치질을 해냈어요'],
      es: ['Carta de Papá Noel', 'Papá Noel dice el nombre del peque y lee una carta escrita solo para él o ella', 'Cómo se llama y qué ha hecho este año', 'Leo, 5 años, este año aprendió a montar en bici'],
    },
  },
  {
    id: 'new-year-wishes', kind: 'film', topic: 'people', takes: ['line', 'pictures'], look: 'card', picks: ['mood', 'shape'], shape: 'tall',
    want: [54, 0.4], archived: true, days: { ...NEW_YEAR_DAYS, only: true }, shows: ['newyear', 'neon'],
    words: {
      'zh-CN': ['新年祝福', '烟花亮起来，家人的照片和一句新年的话', '祝福的话', '祝爸妈新的一年身体健康'],
      en: ['New Year wishes', 'Fireworks, family photos and a line for the year ahead', 'The wish', 'A healthy new year to Mum and Dad'],
      ja: ['新年のあいさつ', '花火と家族の写真に、新しい年のひとことを', 'お祝いのことば', 'お父さん、お母さん、今年も元気でいてね'],
      ko: ['새해 인사', '불꽃놀이와 가족사진, 그리고 새해에 전하는 한마디', '새해 인사말', '엄마 아빠, 새해에도 건강하세요'],
      es: ['Feliz Año Nuevo', 'Fuegos artificiales, fotos de familia y un deseo para el año que empieza', 'El deseo', 'Mamá y papá, mucha salud este año'],
    },
  },
  {
    id: 'nengajo', kind: 'film', topic: 'people', instead: 'new-year-wishes', takes: ['line', 'pictures'], look: 'card', picks: ['mood', 'shape'], shape: 'tall',
    want: [58, 0.4], archived: true, days: { ...NEW_YEAR_DAYS, only: true }, shows: ['newyear', 'sunrise'],
    words: {
      ja: ['動く年賀状', 'ひつじと初日の出に、家族の写真と今年のひとこと', '年賀のことば', '本年もよろしくお願いします。山田家一同'],
    },
  },
  {
    id: 'reyes-magos', kind: 'film', topic: 'people', needs: 'line', picks: ['shape'], shape: 'wide', cost: 'some',
    want: [46, 0.1], archived: true, shows: ['kings'],
    words: {
      es: ['Carta de los Reyes', 'Melchor, Gaspar y Baltasar leen una carta con el nombre del peque', 'Cómo se llama y qué ha hecho este año', 'Nora, 6 años, ha ayudado mucho a su hermano'],
    },
  },
  {
    id: 'spring-festival', kind: 'film', topic: 'people', takes: ['line', 'pictures'], look: 'card', picks: ['mood', 'shape'], shape: 'tall',
    want: [76, 0.1], archived: true, days: { from: 110, to: 222, only: true }, shows: ['spring', 'lanterns'],
    words: {
      'zh-CN': ['春节拜年', '红剪纸、全家福，和羊年的一句吉祥话', '拜年的话', '祝外公外婆羊年大吉，身体硬朗'],
    },
  },
  {
    id: 'seollal', kind: 'film', topic: 'people', takes: ['line', 'pictures'], look: 'card', picks: ['mood', 'shape'], shape: 'tall',
    want: [62, 0.1], archived: true, days: { from: 110, to: 212, only: true }, shows: ['newyear', 'sunrise'],
    words: {
      ko: ['설날 인사', '한복과 떡국, 가족사진과 함께 올리는 새해 인사', '세배 인사말', '할아버지 할머니, 새해 복 많이 받으세요'],
    },
  },
  /* ── music ── */
  {
    id: 'lyrics-video', kind: 'film', topic: 'music', needs: 'song', takes: ['pictures'], look: 'lyric', picks: ['shape'], shape: 'wide',
    want: [56, 0.1], archived: true, shows: ['lyrics', 'crowd'],
    words: {
      'zh-CN': ['歌词视频', '唱到哪句，哪句亮起来'],
      en: ['Lyric video', 'Each line lights up as it is sung'],
      ja: ['歌詞動画', '歌っているところの歌詞が光る'],
      ko: ['가사 영상', '부르는 구절마다 가사가 밝아져요'],
      es: ['Vídeo con la letra', 'Cada verso se ilumina al cantarlo'],
    },
  },
  {
    id: 'visualizer', kind: 'film', topic: 'music', needs: 'song', takes: ['photo'], look: 'lyric', picks: ['shape'], shape: 'wide',
    want: [36, 0], archived: true, shows: ['rings', 'neon'],
    words: {
      'zh-CN': ['跟着音乐跳动', '圆圈、波浪和光，跟着节拍一起动'],
      en: ['Moves with the music', 'Circles, waves and light, all on the beat'],
      ja: ['音に合わせて動く', '円と波と光が、ビートに合わせて動く'],
      ko: ['음악 따라 움직이기', '원과 물결, 빛이 박자에 맞춰 움직여요'],
      es: ['Se mueve con la música', 'Círculos, ondas y luz, al compás'],
    },
  },
  {
    id: 'song-for-someone', kind: 'film', topic: 'music', needs: 'line', takes: ['pictures'], picks: ['mood', 'voice'], shape: 'tall', cost: 'much',
    want: [42, 0.3], archived: true, shows: ['song', 'sunrise'],
    words: {
      'zh-CN': ['给 TA 写首歌', '名字和故事，都唱进歌里', '写给谁，讲什么', '写给阿杰，谢谢他每天送我上班'],
      en: ['A song for someone', 'Their name and their story, sung', 'For whom, and what about?', 'For Jay, who drives me to work every day'],
      ja: ['あの人に贈る歌', '名前とエピソードを、歌にして', 'だれに、どんな話？', '毎朝送ってくれるジェイへ'],
      ko: ['누군가를 위한 노래', '이름과 이야기를 노래에 담아요', '누구에게, 어떤 이야기인가요', '매일 출근길을 데려다주는 제이에게'],
      es: ['Una canción para alguien', 'Su nombre y su historia, cantados', '¿Para quién y sobre qué?', 'Para Jay, que me lleva al trabajo cada día'],
    },
  },
  /* ── a video one likes ── */
  {
    id: 'follow-video', kind: 'remake', topic: 'follow', needs: 'video', takes: ['line', 'pictures'], picks: ['shape'], cost: 'some',
    want: [80, 0.3], shows: ['remake', 'ramen', 'latte'],
    words: {
      'zh-CN': ['任意视频复刻', '节奏和样子照着来，内容换成新的', '换成什么内容', '我家的咖啡店'],
      en: ['Remake any video', 'The same pace and look, with new content', 'What should it be about?', 'My coffee shop'],
      ja: ['どんな動画も再現', 'テンポも見た目もお手本のまま、中身だけ入れ替える', 'どんな内容にする？', 'うちのカフェ'],
      ko: ['어떤 영상이든 따라하기', '속도와 느낌은 그대로, 내용만 바꿔요', '어떤 내용으로 바꿀까요', '우리 동네 카페'],
      es: ['Recrear cualquier vídeo', 'El mismo ritmo y estilo, con otro contenido', '¿De qué debe tratar?', 'Mi cafetería'],
    },
  },
];

/**
 * The library's own templates, by their names there: what each is for, how much it is wanted, its time of year, and the
 * library's music under one that has none of its own. One that is not here (a new one, someone else's) stands with the
 * rest, under `more`.
 */
interface Known { topic: Topic; want: Scene['want']; days?: Days; music?: string }
const TEMPLATES: Readonly<Record<string, Known>> = {
  'travel-diary': { topic: 'life', want: [74, 0.1], music: 'plucky-light-underscore-f5be3b' },
  'travel-vlog': { topic: 'life', want: [60, 0.1] },
  'daily-vlog-opener': { topic: 'life', want: [58, 0.2], music: 'cafe-tape-piano-8646df' },
  'food-review': { topic: 'life', want: [44, 0.1], music: 'morning-kitchen-jazz-04c7e6' },
  'weekend-vlog': { topic: 'life', want: [50, 0.1] },
  'old-days': { topic: 'life', want: [52, 0.1] },
  'weekend-recap': { topic: 'life', want: [44, 0.1], music: 'bright-electro-pop-groove-d9ec8e' },
  'birthday-party': { topic: 'days', want: [70, 0.05], music: 'birthday-celebration-piano-52fa16' },
  'new-year': { topic: 'days', want: [40, 0.4], days: NEW_YEAR_DAYS },
  birthday: { topic: 'days', want: [62, 0] },
  'love-story': { topic: 'days', want: [66, 0.05] },
  'beat-cut': { topic: 'beat', want: [82, 0.25] },
  'cinema-open': { topic: 'beat', want: [52, 0.1] },
  'comic-cuts': { topic: 'beat', want: [40, 0.1] },
  'product-promo': { topic: 'shop', want: [52, 0.1] },
  'flash-sale': { topic: 'shop', want: [44, 0] },
  'product-launch': { topic: 'shop', want: [50, 0.1], music: 'confident-tech-launch-4c279b' },
  'event-announcement': { topic: 'shop', want: [42, 0], music: 'bright-electro-pop-groove-d9ec8e' },
  'brand-intro': { topic: 'shop', want: [40, 0] },
  'tutorial-steps': { topic: 'know', want: [44, 0], music: 'indie-explainer-groove-c6b104' },
  'top-3-countdown': { topic: 'know', want: [42, 0], music: 'playful-electronic-pop-c27b46' },
  'quote-card': { topic: 'know', want: [46, 0], music: 'garden-serenade-piano-strings-5533fa' },
  'how-to': { topic: 'know', want: [38, 0] },
  'news-flash': { topic: 'know', want: [40, 0.1] },
};

/** A template of the library as a card: its own name, its own picture, and as many of one's pictures as it has places for. */
export function templateScene({ cid = '', name }: Pick<LibraryItem, 'cid' | 'name'>): Scene {
  const template = cid.replace(/^template\//, '');
  const { topic = 'more', want = [20, 0], days, music } = TEMPLATES[template] ?? {};
  return {
    id: `template-${template.replace(/[^a-z]+/g, '-')}`, kind: 'template', topic, needs: 'pictures', takes: ['line'], picks: ['frame'], want, ...(days ? { days } : {}), shows: ['template'], template, ...(music ? { music } : {}),
    words: Object.fromEntries(Object.entries(name).map(([language, said]) => [language, [said, ''] as const])),
  };
}

/** The cards offered on `day` to someone who reads `language`. */
export function cardsOn(day: Date, language: Language): readonly Scene[] {
  const cards = SCENES.filter((scene) => scene.words[language] && offered(scene, day));
  return cards.filter(({ id }) => !cards.some(({ instead }) => instead === id));
}
