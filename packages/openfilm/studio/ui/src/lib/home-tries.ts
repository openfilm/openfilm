/**
 * What one could say to OpenFilm's own skills on Chat's home (components/chat-home/Tries), two or three each, as a
 * person would write it once the skill is picked: a press puts one in the place to write, to be sent or changed. A
 * published skill brings its own (openfilm.json `examples`); one that takes a line of words has the one its card shows
 * (lib/scene-cards), and those here are for the rest. home-tries.test.ts runs it.
 */
import type { Language } from '../i18n/index.ts';
import type { Scene } from './scenes.ts';

export const TRIES: Readonly<Record<string, Readonly<Record<Language, readonly string[]>>>> = {
  'follow-video': {
    'zh-CN': ['照着这条，换成我家咖啡店，画面用我拍的', '节奏和字幕都照它，内容换成我的新书', '同款广告，换成我的产品，做成 15 秒竖屏'],
    en: ['One like this for our coffee shop, with the clips I shot', 'Its pace and captions, about my new book instead', 'The same ad with my product, 15 seconds, vertical'],
    ja: ['これと同じ感じで、うちのカフェ版を。映像は自分で撮ったもので', 'テンポと字幕はそのまま、内容は私の新刊に', '同じ広告を自分の商品で、縦型 15 秒に'],
    ko: ['이 영상처럼 우리 카페 영상을, 제가 찍은 화면으로', '속도와 자막은 그대로, 내용은 제 새 책으로', '같은 광고를 제 제품으로, 세로 15초로'],
    es: ['Uno así para nuestra cafetería, con lo que grabé yo', 'Su ritmo y sus subtítulos, pero sobre mi nuevo libro', 'El mismo anuncio con mi producto, 15 segundos, vertical'],
  },
  'clean-talk': {
    'zh-CN': ['停顿和口头禅都去掉，保留自然的呼吸', '剪到三分钟以内，重点一句都不要少', '说重复的地方，只留讲得最好的一遍'],
    en: ['Take out the pauses and ums, keep it breathing naturally', 'Under three minutes, without losing a single key point', 'Where I said it twice, keep only the better take'],
    ja: ['間と口ぐせをカット。自然な息づかいは残して', '3 分以内に。大事なところは全部残して', '言い直したところは、いちばん良いものだけに'],
    ko: ['멈칫한 곳과 군말은 빼고, 숨은 자연스럽게 남겨 줘', '3분 안으로, 핵심은 하나도 빠지지 않게', '두 번 말한 곳은 더 잘한 쪽만 남겨 줘'],
    es: ['Quita pausas y muletillas, pero que respire natural', 'Menos de tres minutos, sin perder ninguna idea clave', 'Donde lo dije dos veces, deja solo la mejor toma'],
  },
  'add-captions': {
    'zh-CN': ['中英双语，中文在上，英文小一点', '字大一点，关键词换个颜色', '放在画面下方，别挡住脸'],
    en: ['In English and Spanish, the Spanish smaller below', 'Bigger type, with the key words in another colour', 'Low in the frame, clear of the face'],
    ja: ['日本語と英語の 2 行で、英語は小さめに', '文字は大きめ、大事なことばだけ色を変えて', '画面の下のほうに、顔にかからないように'],
    ko: ['한국어와 영어 두 줄로, 영어는 작게', '글자는 크게, 핵심 단어는 다른 색으로', '화면 아래쪽에, 얼굴을 가리지 않게'],
    es: ['En español e inglés, el inglés más pequeño debajo', 'Letra más grande y las palabras clave en otro color', 'Abajo en el cuadro, sin tapar la cara'],
  },
  'make-shorter': {
    'zh-CN': ['挑三段最有意思的，每段 30 秒以内', '每条开头三秒就要抓住人', '只要讲怎么开始的那几段'],
    en: ['The three most interesting parts, each under 30 seconds', 'Each one has to hook in its first three seconds', 'Only the parts about how it all began'],
    ja: ['いちばん面白い 3 か所を、それぞれ 30 秒以内で', 'どれも最初の 3 秒で引きつけて', '始めたころの話だけを選んで'],
    ko: ['가장 재미있는 세 부분을 각각 30초 안으로', '하나하나 첫 3초에 눈길을 잡아 줘', '처음 시작한 이야기만 골라 줘'],
    es: ['Las tres partes más interesantes, de menos de 30 segundos', 'Que cada uno enganche en los tres primeros segundos', 'Solo las partes sobre cómo empezó todo'],
  },
  'footage-to-film': {
    'zh-CN': ['周末去海边拍的，剪成一分钟，轻松一点', '按一天的先后来，从出门到回家', '留下大家在笑的镜头，配一首安静的歌'],
    en: ['Our weekend at the sea, one minute, easy-going', 'In the order of the day, from leaving to coming home', 'Keep the shots where people laugh, under a quiet song'],
    ja: ['週末に海で撮ったものを、気楽な感じの 1 分に', '出かけてから帰るまで、その日の順番で', 'みんなが笑っている場面を残して、静かな曲をのせて'],
    ko: ['주말에 바다에서 찍은 걸 편안한 느낌의 1분으로', '나갈 때부터 돌아올 때까지 하루 순서대로', '다들 웃는 장면을 남기고 조용한 노래를 깔아 줘'],
    es: ['Nuestro fin de semana en el mar, un minuto, sin prisas', 'En el orden del día, desde que salimos hasta que volvemos', 'Deja las tomas en las que nos reímos, con una canción tranquila'],
  },
  'product-ad': {
    'zh-CN': ['雨天也不滑的跑鞋，给每天通勤的人', '突出轻，一只只有 198 克', '高级一点，慢镜头，字要少'],
    en: ['Running shoes that grip in the rain, for people who commute', 'It is all about how light they are: 198 grams each', 'Quiet and premium: slow shots, very few words'],
    ja: ['雨でもすべらないランニングシューズ。毎日通勤する人へ', '軽さを主役に。片足たったの 198 グラム', '上質な感じで。ゆっくりした映像、文字は少なめに'],
    ko: ['비 오는 날에도 미끄럽지 않은 운동화, 매일 출근하는 사람에게', '가벼움을 강조해 줘, 한 짝에 198그램', '고급스럽게, 느린 화면에 글자는 적게'],
    es: ['Zapatillas que no resbalan con lluvia, para quien va a diario al trabajo', 'Lo importante es lo ligeras que son: 198 gramos cada una', 'Sobrio y elegante: planos lentos y muy pocas palabras'],
  },
  'photo-alive': {
    'zh-CN': ['头发和衣角被风轻轻吹动', '镜头慢慢推近，她抬头笑一下', '只让水面和云动，人不动'],
    en: ['Hair and coat stirred gently by the wind', 'The camera moves in slowly, and she looks up and smiles', 'Only the water and the clouds move, the people stay still'],
    ja: ['髪と服のすそが、風でそっと揺れるように', 'カメラがゆっくり近づいて、顔を上げてほほえむ', '動くのは水面と雲だけ、人はそのままで'],
    ko: ['머리카락과 옷자락이 바람에 살짝 흔들리게', '카메라가 천천히 다가가고, 고개를 들어 웃게', '물결과 구름만 움직이고 사람은 그대로'],
    es: ['El pelo y el abrigo se mueven un poco con el viento', 'La cámara se acerca despacio, y ella levanta la vista y sonríe', 'Que solo se muevan el agua y las nubes, no las personas'],
  },
  'translate-video': {
    'zh-CN': ['配音自然一点，语速跟着原片', '只换字幕，原声不动', '人名和品牌名保留原文'],
    en: ['A natural voice, at the pace of the original', 'Subtitles only, keep the original sound', 'Leave names and brands as they are'],
    ja: ['自然な声で、話す速さは元の動画に合わせて', '字幕だけ差し替えて、音声はそのまま', '人名とブランド名は原文のままで'],
    ko: ['자연스러운 목소리로, 속도는 원본에 맞춰서', '자막만 바꾸고 소리는 그대로', '사람 이름과 브랜드 이름은 원문 그대로'],
    es: ['Una voz natural, al ritmo del original', 'Solo los subtítulos, deja el sonido original', 'Los nombres y las marcas, como en el original'],
  },
};

/** Those of one of OpenFilm's own, in the person's language; none: there is nothing to suggest. */
export const triesFor = ({ id, words }: Pick<Scene, 'id' | 'words'>, language: Language): readonly string[] => TRIES[id]?.[language] ?? [words[language]?.[3]].flatMap((one) => one ?? []);
