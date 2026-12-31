/**
 * The ready-made ones that come with OpenFilm, of every sort: people, talking heads, places, things, what is sold, styles
 * and brands made up for it. Their pictures are the ones the home shows its tools with (CC0, its README says from where)
 * and the portraits of the talking heads (Avatar's own, kept here too: the page reaches no plugin's files); a close
 * view of one is a part of the same picture. Nobody's own until added (subject-ready).
 */
import type { SubjectType, RoleVoice } from '@/lib/library-roles';
import type { Brand } from '@/lib/library-brands';
import type { SubjectWord } from '@/i18n/subject-pages';
import aheng from './portraits/aheng.jpg';
import chenyuan from './portraits/chenyuan.jpg';
import qiaoan from './portraits/qiaoan.jpg';
import shuyan from './portraits/shuyan.jpg';
import xiaolu from './portraits/xiaolu.jpg';
import xiaoman from './portraits/xiaoman.jpg';
import zhouye from './portraits/zhouye.jpg';
import alley from '../chat-home/sample/pictures/alley.webp';
import anime from '../chat-home/sample/pictures/anime.webp';
import bar from '../chat-home/sample/pictures/bar.webp';
import beach from '../chat-home/sample/pictures/beach.webp';
import bedroom from '../chat-home/sample/pictures/bedroom.webp';
import cafe from '../chat-home/sample/pictures/cafe.webp';
import cake from '../chat-home/sample/pictures/cake.webp';
import clay from '../chat-home/sample/pictures/clay.webp';
import coast from '../chat-home/sample/pictures/coast.webp';
import comic from '../chat-home/sample/pictures/comic.webp';
import crowd from '../chat-home/sample/pictures/crowd.webp';
import family from '../chat-home/sample/pictures/family.webp';
import forest from '../chat-home/sample/pictures/forest.webp';
import hall from '../chat-home/sample/pictures/hall.webp';
import hikerCut from '../chat-home/sample/pictures/hiker-cut.webp';
import hiker from '../chat-home/sample/pictures/hiker.webp';
import hostCut from '../chat-home/sample/pictures/host-cut.webp';
import host from '../chat-home/sample/pictures/host.webp';
import lanterns from '../chat-home/sample/pictures/lanterns.webp';
import latte from '../chat-home/sample/pictures/latte.webp';
import living from '../chat-home/sample/pictures/living.webp';
import neon from '../chat-home/sample/pictures/neon.webp';
import papercut from '../chat-home/sample/pictures/papercut.webp';
import picnic from '../chat-home/sample/pictures/picnic.webp';
import poster from '../chat-home/sample/pictures/poster.webp';
import pour from '../chat-home/sample/pictures/pour.webp';
import ramen from '../chat-home/sample/pictures/ramen.webp';
import rings from '../chat-home/sample/pictures/rings.webp';
import shoesCut from '../chat-home/sample/pictures/shoes-cut.webp';
import speaker from '../chat-home/sample/pictures/speaker.webp';
import stage from '../chat-home/sample/pictures/stage.webp';
import street from '../chat-home/sample/pictures/street.webp';
import sunrise from '../chat-home/sample/pictures/sunrise.webp';
import toast from '../chat-home/sample/pictures/toast.webp';
import train from '../chat-home/sample/pictures/train.webp';
import watercolor from '../chat-home/sample/pictures/watercolor.webp';
import wedding from '../chat-home/sample/pictures/wedding.webp';

/** In the five languages of the app: English, Chinese, Japanese, Korean, Spanish. */
export type Said = readonly [en: string, zh: string, ja: string, ko: string, es: string];
/** Edges of a picture that are left off: top, right, bottom and left, in parts of a hundred. */
type Edges = `${number}% ${number}% ${number}% ${number}%`;
/** `alone`: taken out of its ground already. `face`: which of the faces it is (`faceNames`); `name`: what else it is called. */
interface Shown { src: string; view?: string; of?: Edges; alone?: 'half' | 'whole'; face?: number; name?: Said }
export interface Sample { id: string; sort?: SubjectWord; name: Said; about?: Said; facts?: Readonly<Record<string, Said | string>>; voice?: RoleVoice; inks?: readonly string[]; pictures: readonly Shown[] }

const doubao = (id: string, name: string): RoleVoice => ({ key: `voice:doubao/multi_${id}_v3_uranus_bigtts`, name });
const warm = doubao('female_zhixingnv', '知性女声 3.0');
/** What a cut picture is empty of, round what it is of. */
const HOST: Edges = '0% 25.8% 0% 28.5%', HIKER: Edges = '3.1% 60.7% 0% 20.1%', SHOES: Edges = '10% 17% 12% 17%';

export const SAMPLES: Readonly<Record<SubjectType, readonly Sample[]>> = {
  person: [
    { id: 'lin-xia', sort: 'sort_real', name: ['Lin Xia', '林夏', 'リン・シア', '린샤', 'Lin Xia'], voice: warm,
      about: ['A host in her thirties: dark wavy hair pinned up, purple blazer, cream top', '三十出头的主持人，深色卷发挽在脑后，紫色西装外套，米白内搭', '三十代の司会者。まとめた黒いウェーブヘア、紫のジャケット、生成りのインナー', '삼십 대 진행자. 올려 묶은 짙은 웨이브 머리, 보라색 재킷, 크림색 상의', 'Presentadora de treinta y tantos: pelo oscuro ondulado recogido, americana morada, top crema'],
      facts: { age: ['Early thirties', '三十出头', '30代前半', '30대 초반', 'Treinta y pocos'], tall: ['168 cm', '168 厘米', '168 cm', '168 cm', '168 cm'], temper: ['Calm, quick to smile', '沉稳，爱笑', '落ち着いていて、よく笑う', '차분하고 잘 웃음', 'Serena, sonríe con facilidad'], speech: ['Short sentences, never hurried', '句子短，不急', '短い文で、ゆっくり', '짧은 문장, 서두르지 않음', 'Frases cortas, sin prisa'] },
      pictures: [{ src: hostCut, view: 'front', alone: 'half', of: HOST }, { src: host, view: 'expression', face: 1, of: '0% 36% 46% 32%' }, { src: host, view: 'shot' }] },
    { id: 'hiker', sort: 'sort_real', name: ['The hiker', '徒步的人', '山を歩く人', '등산하는 사람', 'La excursionista'],
      about: ['Hair in a bun, rust jacket, dark trousers, a green pack on her back', '头发盘起，铁锈色外套，深色长裤，背一个绿色大包', 'お団子ヘア、さび色のジャケット、黒いパンツ、緑のリュック', '올림머리, 녹슨 색 재킷, 짙은 바지, 초록 배낭', 'Moño, chaqueta color óxido, pantalón oscuro, mochila verde'],
      facts: { age: ['Twenties', '二十多岁', '20代', '20대', 'Veintitantos'], tall: ['165 cm', '165 厘米', '165 cm', '165 cm', '165 cm'], temper: ['Says little, walks fast', '话少，走得快', '口数は少なく、足は速い', '말이 적고 걸음이 빠름', 'Habla poco, anda rápido'] },
      pictures: [{ src: hikerCut, view: 'back', alone: 'whole', of: HIKER }, { src: hiker, view: 'shot' }, { src: hiker, view: 'pose', of: '0% 52% 0% 12%', name: ['On a rock', '站在石头上', '岩の上', '바위 위', 'Sobre una roca'] }] },
    { id: 'mio', sort: 'sort_toon', name: ['Mio', '阿澄', 'ミオ', '미오', 'Mio'],
      about: ['Dark hair in a loose bun, cream knit sweater, always a book in her hands', '黑发松松挽起，米色毛衣，手里总有一本书', 'ゆるくまとめた黒髪、生成りのセーター、いつも本を手に', '느슨하게 묶은 검은 머리, 크림색 니트, 늘 책을 들고 있음', 'Pelo oscuro en moño suelto, jersey crema, siempre con un libro'],
      facts: { age: ['Nineteen', '十九岁', '19歳', '열아홉 살', 'Diecinueve'], temper: ['Quiet, dreams with eyes open', '安静，爱发呆', '静かで、よくぼんやりする', '조용하고 멍하니 있기를 좋아함', 'Callada, soñadora'], speech: ['Softly, trailing off', '轻声，话说一半', '小さな声で、言いかけてやめる', '작은 목소리, 말끝을 흐림', 'Bajito, deja frases a medias'] },
      pictures: [{ src: anime, view: 'front', of: '0% 6% 12% 42%' }, { src: anime, view: 'expression', face: 0, of: '0% 16% 48% 50%' }, { src: anime, view: 'shot' }] },
    { id: 'sunny', sort: 'sort_toon', name: ['Sunny', '阿晴', 'サニー', '써니', 'Sunny'],
      about: ['A golden retriever with sunglasses and a red scarf, one paw on the wheel', '戴墨镜、系红围巾的金毛，一只爪子搭在方向盘上', 'サングラスに赤いスカーフのゴールデン、片手でハンドル', '선글라스에 빨간 스카프를 두른 골든 리트리버, 한 발은 핸들에', 'Un golden con gafas de sol y pañuelo rojo, una pata al volante'],
      facts: { age: ['Four', '四岁', '4歳', '네 살', 'Cuatro'], temper: ['Always in high spirits', '永远兴高采烈', 'いつも上機嫌', '늘 신이 나 있음', 'Siempre de buen humor'], speech: ['Loud, in exclamations', '嗓门大，句句感叹', '大声で、ぜんぶ感嘆符', '큰 목소리, 감탄사로', 'A gritos, todo exclamaciones'] },
      pictures: [{ src: comic, view: 'front', of: '2% 28% 24% 12%' }, { src: comic, view: 'expression', face: 1, of: '4% 40% 44% 28%' }, { src: comic, view: 'shot' }] },
    { id: 'dou-dou', sort: 'sort_toon', name: ['Dou Dou', '豆豆', 'まめ', '콩이', 'Dou Dou'],
      about: ['A clay boy with brown curls, a red shirt and round cheeks', '黏土小男孩，棕色卷发，红衣服，脸圆圆的', '茶色の巻き毛、赤いシャツ、まるいほほの粘土の男の子', '갈색 곱슬머리, 빨간 옷, 볼이 동그란 점토 소년', 'Un niño de plastilina: rizos castaños, camiseta roja, mofletes'],
      facts: { age: ['Five', '五岁', '5歳', '다섯 살', 'Cinco'], temper: ['Curious, impatient', '好奇，坐不住', '好奇心いっぱい、じっとしていない', '호기심 많고 가만있지 못함', 'Curioso, impaciente'], speech: ['In questions', '总在问为什么', 'いつも「なんで？」', '늘 “왜?”라고 물음', 'Siempre pregunta'] },
      pictures: [{ src: clay, view: 'front', of: '0% 44% 8% 14%' }, { src: clay, view: 'expression', of: '2% 46% 42% 20%', name: ['Blowing out candles', '吹蜡烛', 'ろうそくを吹く', '촛불 불기', 'Sopla las velas'] }, { src: clay, view: 'shot' }] },
  ],
  avatar: [
    { id: 'shuyan', sort: 'sort_women', name: ['Shu Yan', '舒言', 'シュイエン', '수옌', 'Shu Yan'], voice: doubao('female_wenrouxiaoya', '温柔小雅 3.0'), pictures: [{ src: shuyan, view: 'shot' }],
      facts: { good: ['Book talk', '读书分享', '読書の話', '책 이야기', 'Lecturas'], tone: ['Gentle', '温柔', 'やさしい', '다정한', 'Suave'] } },
    { id: 'chenyuan', sort: 'sort_men', name: ['Chen Yuan', '陈远', 'チェンユエン', '천위안', 'Chen Yuan'], voice: doubao('male_ruyayichen', '儒雅逸辰 3.0'), pictures: [{ src: chenyuan, view: 'shot' }],
      facts: { good: ['News', '资讯播报', 'ニュース', '뉴스', 'Noticias'], tone: ['Steady', '沉稳', '落ち着いた', '차분한', 'Sereno'] } },
    { id: 'xiaoman', sort: 'sort_women', name: ['Xiaoman', '小满', 'シャオマン', '샤오만', 'Xiaoman'], voice: doubao('female_huoliyingxiao_nv', '活力小满 3.0'), pictures: [{ src: xiaoman, view: 'shot' }],
      facts: { good: ['Products', '产品介绍', '商品紹介', '제품 소개', 'Productos'], tone: ['Lively', '活泼', '元気な', '활기찬', 'Animado'] } },
    { id: 'aheng', sort: 'sort_men', name: ['Aheng', '阿衡', 'アーホン', '아헝', 'Aheng'], voice: doubao('male_m191', '云舟 3.0'), pictures: [{ src: aheng, view: 'shot' }],
      facts: { good: ['Home design', '家装设计', 'インテリア', '인테리어', 'Interiorismo'], tone: ['Expert', '专业', '専門的な', '전문적인', 'Experto'] } },
    { id: 'qiaoan', sort: 'sort_women', name: ['Qiao An', '乔安', 'チャオアン', '차오안', 'Qiao An'], voice: warm, pictures: [{ src: qiaoan, view: 'shot' }],
      facts: { good: ['Lessons', '知识讲解', '解説', '강의', 'Clases'], tone: ['Warm', '亲切', '親しみやすい', '친근한', 'Cercano'] } },
    { id: 'zhouye', sort: 'sort_men', name: ['Zhou Ye', '周野', 'ジョウイエ', '저우예', 'Zhou Ye'], voice: doubao('male_yangguangqingnian', '阳光青年 3.0'), pictures: [{ src: zhouye, view: 'shot' }],
      facts: { good: ['Everyday life', '生活分享', '暮らし', '일상', 'Vida diaria'], tone: ['Lively', '活泼', '元気な', '활기찬', 'Animado'] } },
    { id: 'xiaolu', sort: 'sort_women', name: ['Xiaolu', '小鹿', 'シャオルー', '샤오루', 'Xiaolu'], voice: doubao('female_tuanzi', '团子 3.0'), pictures: [{ src: xiaolu, view: 'shot' }],
      facts: { good: ['Home café', '咖啡日常', 'おうちカフェ', '홈카페', 'Café en casa'], tone: ['Warm', '亲切', '親しみやすい', '친근한', 'Cercano'] } },
  ],
  place: [
    { id: 'cafe', sort: 'sort_inside', name: ['The white café', '白色咖啡馆', '白いカフェ', '하얀 카페', 'La cafetería blanca'],
      about: ['Tall windows, pale wood, plants, a counter of pastries', '大窗户，浅色木头，绿植，一柜子面包', '大きな窓、明るい木、植物、パンの並ぶカウンター', '큰 창, 밝은 나무, 식물, 빵이 놓인 카운터', 'Ventanales, madera clara, plantas, mostrador de bollería'],
      facts: { weather: ['Clear', '晴', '晴れ', '맑음', 'Despejado'], where: ['On a street corner', '街角', '街角', '길모퉁이', 'En una esquina'] },
      pictures: [{ src: cafe, view: 'wide' }, { src: cafe, view: 'mid', of: '38% 48% 0% 0%' }, { src: cafe, view: 'detail', of: '8% 0% 44% 62%' }] },
    { id: 'reading-room', sort: 'sort_inside', name: ['The reading room', '书房', '書斎', '서재', 'La sala de lectura'],
      about: ['Lamplight, velvet armchairs, a wall of books', '台灯，丝绒沙发，一整面墙的书', 'ランプの光、ビロードの椅子、壁一面の本', '램프 불빛, 벨벳 의자, 벽 가득한 책', 'Luz de lámpara, butacas de terciopelo, una pared de libros'],
      facts: { weather: ['Night, rain outside', '夜，窗外下雨', '夜、外は雨', '밤, 밖에는 비', 'Noche, fuera llueve'], where: ['An old house', '老房子里', '古い家', '오래된 집', 'Una casa antigua'] },
      pictures: [{ src: living, view: 'wide' }, { src: living, view: 'mid', of: '14% 0% 22% 52%' }, { src: living, view: 'detail', of: '56% 42% 0% 0%' }] },
    { id: 'counter', sort: 'sort_inside', name: ['The late diner', '深夜小馆', '夜の食堂', '심야 식당', 'La barra de noche'],
      about: ['A long wooden counter, stools, warm lamps over an open kitchen', '一条长木吧台，高脚凳，暖灯照着开放厨房', '長い木のカウンター、丸椅子、暖かい灯りとオープンキッチン', '긴 나무 카운터, 스툴, 따뜻한 등 아래 열린 주방', 'Una barra larga de madera, taburetes, lámparas cálidas y cocina abierta'],
      facts: { weather: ['Night', '夜里', '夜', '밤', 'Noche'], where: ['A side street', '巷子里', '路地裏', '골목 안', 'Una callejuela'] },
      pictures: [{ src: bar, view: 'wide' }, { src: bar, view: 'mid', of: '20% 0% 14% 48%' }, { src: bar, view: 'detail', of: '34% 56% 6% 0%' }] },
    { id: 'old-alley', sort: 'sort_outside', name: ['The old alley', '石板巷', '石畳の路地', '돌길 골목', 'El callejón'],
      about: ['Stone houses, flowers over the wall, lit shop windows at dusk', '石头房子，花爬过墙头，傍晚亮着灯的橱窗', '石造りの家、壁を越える花、夕暮れに灯るショーウィンドー', '돌집, 담을 넘은 꽃, 해 질 녘 불 켜진 진열창', 'Casas de piedra, flores sobre el muro, escaparates al anochecer'],
      facts: { weather: ['Clear dusk', '晴朗的傍晚', '晴れた夕暮れ', '맑은 해 질 녘', 'Atardecer claro'], where: ['An old town', '老城里', '旧市街', '구시가지', 'Casco antiguo'] },
      pictures: [{ src: alley, view: 'wide' }, { src: alley, view: 'mid', of: '8% 0% 4% 58%' }, { src: alley, view: 'detail', of: '44% 58% 0% 0%' }] },
    { id: 'white-village', sort: 'sort_outside', name: ['The white village', '海边白房子', '海辺の白い村', '바닷가 하얀 마을', 'El pueblo blanco'],
      about: ['White houses down a cliff, blue doors, the sea below', '白房子顺着山崖往下，蓝色的门，底下是海', '崖に連なる白い家、青い扉、下には海', '절벽을 따라 선 흰 집, 파란 문, 아래는 바다', 'Casas blancas en el acantilado, puertas azules, el mar abajo'],
      facts: { weather: ['Bright sun', '大太阳', '快晴', '쨍한 햇빛', 'Sol fuerte'], where: ['An island', '岛上', '島', '섬', 'Una isla'] },
      pictures: [{ src: coast, view: 'wide' }, { src: coast, view: 'mid', of: '0% 14% 36% 40%' }, { src: coast, view: 'detail', of: '36% 0% 0% 70%' }] },
    { id: 'forest-path', sort: 'sort_outside', name: ['The forest path', '林间小路', '森の小道', '숲길', 'El sendero'],
      about: ['Tall trees, ferns, sunbeams coming down through mist', '高高的树，蕨类，阳光穿过雾气落下来', '高い木々、シダ、霧を抜ける光の筋', '키 큰 나무, 고사리, 안개 사이로 드는 햇살', 'Árboles altos, helechos, rayos de sol entre la niebla'],
      facts: { weather: ['Morning mist', '晨雾', '朝もや', '아침 안개', 'Niebla de mañana'], where: ['Deep in the woods', '树林深处', '森の奥', '숲속 깊은 곳', 'En lo hondo del bosque'] },
      pictures: [{ src: forest, view: 'wide' }, { src: forest, view: 'mid', of: '0% 6% 34% 46%' }, { src: forest, view: 'detail', of: '30% 54% 4% 0%' }] },
    { id: 'golden-street', sort: 'sort_outside', name: ['The golden street', '洒满阳光的街', '夕陽の通り', '황금빛 거리', 'La calle dorada'],
      about: ['Low sun down a street of trees, brick steps, a bicycle by the wall', '夕阳顺着一排树照过来，砖台阶，墙边停着一辆自行车', '並木に低い日差し、れんがの階段、壁際の自転車', '가로수 사이로 낮게 드는 해, 벽돌 계단, 벽 옆 자전거', 'Sol bajo entre árboles, escalones de ladrillo, una bici junto al muro'],
      facts: { weather: ['Clear', '晴', '晴れ', '맑음', 'Despejado'], where: ['A quiet quarter', '安静的街区', '静かな住宅街', '조용한 동네', 'Un barrio tranquilo'] },
      pictures: [{ src: street, view: 'wide' }, { src: street, view: 'mid', of: '0% 0% 26% 48%' }, { src: street, view: 'detail', of: '36% 48% 0% 0%' }] },
    { id: 'beach-dusk', sort: 'sort_outside', name: ['The beach at dusk', '黄昏的海滩', '夕暮れの浜辺', '해 질 녘 해변', 'La playa al atardecer'],
      about: ['Pink clouds, a flat sea, wet sand, nobody about', '粉色的云，平静的海，湿的沙子，没什么人', '桃色の雲、凪いだ海、濡れた砂、人けはない', '분홍 구름, 잔잔한 바다, 젖은 모래, 인적 없음', 'Nubes rosas, mar en calma, arena mojada, nadie'],
      facts: { weather: ['High clouds', '薄云', '薄曇り', '옅은 구름', 'Nubes altas'], where: ['By the sea', '海边', '海辺', '바닷가', 'Junto al mar'] },
      pictures: [{ src: beach, view: 'wide' }, { src: beach, view: 'mid', of: '32% 6% 12% 50%' }, { src: beach, view: 'detail', of: '0% 34% 48% 14%' }] },
    { id: 'train-window', sort: 'sort_inside', name: ['By the train window', '火车窗边', '列車の窓辺', '기차 창가', 'La ventanilla del tren'],
      about: ['A blue seat, a small table, green hills going by', '蓝色座椅，小桌板，绿色的山坡往后退', '青い座席、小さなテーブル、流れる緑の丘', '파란 좌석, 작은 테이블, 스쳐 가는 초록 언덕', 'Asiento azul, mesita, colinas verdes que pasan'],
      facts: { weather: ['Sun and clouds', '多云', '晴れときどき曇り', '구름 조금', 'Sol y nubes'], where: ['On the way', '路上', '移動中', '이동 중', 'De camino'] },
      pictures: [{ src: train, view: 'wide' }, { src: train, view: 'mid', of: '44% 36% 0% 14%' }, { src: train, view: 'detail', of: '4% 0% 44% 44%' }] },
    { id: 'hall', sort: 'sort_inside', name: ['The launch hall', '发布会现场', '発表会の会場', '발표회장', 'La sala de presentación'],
      about: ['Rows of people, a lit stage, a large white screen', '一排排观众，亮着的台子，一块大白屏', '並ぶ観客、照らされた舞台、大きな白いスクリーン', '줄지은 관객, 밝은 무대, 커다란 흰 화면', 'Filas de público, escenario iluminado, una gran pantalla blanca'],
      facts: { where: ['An old factory', '老厂房里', '古い工場', '옛 공장', 'Una antigua fábrica'] },
      pictures: [{ src: hall, view: 'wide' }, { src: hall, view: 'mid', of: '0% 0% 36% 46%' }, { src: hall, view: 'detail', of: '48% 40% 0% 0%' }] },
    { id: 'hills', sort: 'sort_outside', name: ['Hills at sunrise', '日出的群山', '朝日の山並み', '해 뜨는 산', 'Colinas al amanecer'],
      about: ['Blue ridges one behind another, mist in the valleys', '蓝色山脊一层叠一层，山谷里有雾', '重なる青い稜線、谷には霧', '겹겹의 푸른 능선, 골짜기의 안개', 'Crestas azules una tras otra, niebla en los valles'],
      facts: { weather: ['Mist', '有雾', '霧', '안개', 'Niebla'], where: ['In the mountains', '山里', '山の中', '산속', 'En la montaña'] },
      pictures: [{ src: sunrise, view: 'wide' }, { src: sunrise, view: 'mid', of: '30% 40% 8% 0%' }, { src: sunrise, view: 'detail', of: '6% 10% 50% 48%' }] },
    { id: 'neon-city', sort: 'sort_outside', name: ['The neon city', '霓虹城', 'ネオンの街', '네온 도시', 'La ciudad de neón'],
      about: ['Towers lit magenta and cyan, a road running to the sun', '高楼亮着洋红和青色，一条路通向落日', 'マゼンタとシアンに光る塔、夕日へ続く道', '자홍과 청록으로 빛나는 고층, 해로 이어진 길', 'Torres en magenta y cian, una carretera hacia el sol'],
      facts: { weather: ['Clear dusk', '晴朗的傍晚', '晴れた夕暮れ', '맑은 해 질 녘', 'Atardecer claro'], where: ['The future', '未来', '未来', '미래', 'El futuro'] },
      pictures: [{ src: neon, view: 'wide' }, { src: neon, view: 'mid', of: '4% 10% 40% 40%' }, { src: neon, view: 'detail', of: '40% 56% 0% 0%' }] },
  ],
  object: [
    { id: 'morning-cup', name: ['The morning cup', '早上那杯咖啡', '朝の一杯', '아침 커피', 'El café de la mañana'],
      about: ['A speckled stoneware cup, a heart in the foam', '带斑点的粗陶杯，奶泡上一颗心', '斑点のある陶器のカップ、泡にハート', '점박이 도자기 잔, 거품 위 하트', 'Taza de gres moteado, un corazón en la espuma'],
      facts: { owner: ['Whoever sits by the window', '坐窗边的人', '窓辺に座る人', '창가에 앉은 사람', 'Quien se sienta junto a la ventana'], size: '14 × 11 × 8 cm', stuff: ['Stoneware', '粗陶', '陶器', '도자기', 'Gres'] },
      pictures: [{ src: latte, view: 'front', of: '34% 14% 2% 34%' }, { src: latte, view: 'detail', of: '40% 24% 34% 42%' }, { src: latte }] },
    { id: 'bicycle', name: ['The green bicycle', '绿色自行车', '緑の自転車', '초록 자전거', 'La bicicleta verde'],
      about: ['An old city bicycle, a wicker basket with flowers in front', '老式城市车，前面的藤筐里放着花', '古いシティサイクル、前の籐かごに花', '오래된 도시형 자전거, 앞 바구니에 꽃', 'Una bici urbana antigua con flores en la cesta'],
      facts: { owner: ['Mio', '阿澄', 'ミオ', '미오', 'Mio'], size: '175 × 60 × 105 cm', stuff: ['Steel, wicker', '钢，藤', '鋼、籐', '강철, 등나무', 'Acero, mimbre'] },
      pictures: [{ src: street, view: 'front', of: '34% 48% 0% 0%' }, { src: street, view: 'detail', of: '34% 66% 32% 2%' }] },
    { id: 'picnic-basket', name: ['The picnic basket', '野餐篮', 'ピクニックかご', '피크닉 바구니', 'La cesta de pícnic'],
      about: ['A woven basket with leather straps, a checked cloth over the edge', '编织篮，皮带扣，边上搭着格子布', '革ベルトの編みかご、縁に格子の布', '가죽끈 달린 바구니, 가장자리에 체크 천', 'Cesta trenzada con correas de cuero y un paño a cuadros'],
      facts: { size: '42 × 30 × 38 cm', stuff: ['Wicker, leather', '藤，皮', '籐、革', '등나무, 가죽', 'Mimbre, cuero'] },
      pictures: [{ src: picnic, view: 'front', of: '12% 46% 12% 8%' }, { src: picnic, view: 'detail', of: '34% 6% 22% 44%', name: ['What is in it', '里面的东西', '中身', '안에 든 것', 'Lo que lleva'] }, { src: picnic }] },
    { id: 'notebook', name: ['The blank notebook', '空白的本子', '白いノート', '빈 공책', 'El cuaderno en blanco'],
      about: ['Lying open, thick cream paper, nothing written yet', '摊开着，米白厚纸，还什么都没写', '開いたまま、厚い生成りの紙、まだ白紙', '펼쳐진 두꺼운 크림색 종이, 아직 아무것도 안 쓰임', 'Abierto, papel grueso crema, aún sin escribir'],
      facts: { size: '21 × 15 × 2 cm', stuff: ['Paper, linen', '纸，布面', '紙、布', '종이, 천', 'Papel, lino'] },
      pictures: [{ src: bedroom, view: 'front', of: '52% 14% 2% 22%' }, { src: bedroom }] },
    { id: 'rings', name: ['A pair of rings', '一对戒指', '一対の指輪', '반지 한 쌍', 'Un par de anillos'],
      about: ['Two plain gold bands, worn', '两枚素圈金戒指，戴在手上', '飾りのない金の指輪が二つ', '무늬 없는 금반지 두 개', 'Dos alianzas de oro lisas, puestas'],
      facts: { size: '2 × 2 × 0.3 cm', stuff: ['Gold', '金', '金', '금', 'Oro'] },
      pictures: [{ src: rings, view: 'front' }, { src: rings, view: 'detail', of: '14% 38% 44% 26%' }] },
    { id: 'dripper', name: ['The glass dripper', '玻璃滤杯', 'ガラスのドリッパー', '유리 드리퍼', 'El filtro de cristal'],
      about: ['A ribbed glass cone over a small jug, coffee running through', '带棱的玻璃滤杯架在小壶上，咖啡正往下滴', '溝のあるガラスの円すいと小さなポット', '골이 있는 유리 드리퍼와 작은 주전자', 'Cono de cristal estriado sobre una jarrita'],
      facts: { size: '12 × 10 × 9 cm', stuff: ['Glass', '玻璃', 'ガラス', '유리', 'Cristal'] },
      pictures: [{ src: pour, view: 'front', of: '10% 16% 0% 32%' }, { src: pour, view: 'detail', of: '20% 26% 42% 36%' }, { src: pour }] },
  ],
  product: [
    { id: 'white-shoes', sort: 'sort_goods', name: ['White sneakers', '小白鞋', '白いスニーカー', '흰 운동화', 'Zapatillas blancas'],
      about: ['Plain white leather, round laces, a thick even sole', '纯白皮面，圆鞋带，厚薄一致的底', '真っ白な革、丸ひも、均一な厚いソール', '새하얀 가죽, 둥근 끈, 고른 두께의 밑창', 'Piel blanca lisa, cordón redondo, suela gruesa y pareja'],
      facts: { point1: ['Soft from the first day', '第一天就不磨脚', '初日から足になじむ', '첫날부터 편안함', 'Blandas desde el primer día'], point2: ['Wipes clean', '一擦就干净', '拭くだけできれい', '닦으면 깨끗해짐', 'Se limpian con un paño'], point3: ['Goes with anything', '配什么都行', '何にでも合う', '무엇에나 어울림', 'Van con todo'], size: '29 × 11 × 10 cm' },
      pictures: [{ src: shoesCut, view: 'front', alone: 'whole', of: SHOES }] },
    { id: 'speaker', sort: 'sort_goods', name: ['Pebble speaker', '卵石音箱', '小石のスピーカー', '조약돌 스피커', 'Altavoz guijarro'],
      about: ['Terracotta, smooth as a stone, a woven band round its foot', '陶土红，光滑得像石头，底下一圈织网', '赤土色、石のようになめらか、足元に編み地', '테라코타색, 돌처럼 매끈하고 아래에 직물 띠', 'Terracota, lisa como una piedra, con banda tejida abajo'],
      facts: { point1: ['Fits in one hand', '一只手拿得住', '片手に収まる', '한 손에 잡힘', 'Cabe en una mano'], point2: ['Plays for twenty hours', '一次放二十小时', '一度の充電で20時間', '한 번 충전으로 20시간', 'Veinte horas de música'], point3: ['Rain does no harm', '淋雨也没事', '雨でも平気', '비를 맞아도 괜찮음', 'Aguanta la lluvia'], size: '18 × 12 × 9 cm' },
      pictures: [{ src: speaker, view: 'front', of: '12% 14% 6% 10%' }, { src: speaker, view: 'used' }, { src: speaker, view: 'detail', of: '20% 22% 36% 46%' }] },
    { id: 'cake', sort: 'sort_food', name: ['Birthday cake', '生日蛋糕', 'バースデーケーキ', '생일 케이크', 'Tarta de cumpleaños'],
      about: ['Vanilla cream, sprinkles, seven striped candles', '香草奶油，彩色糖粒，七根条纹蜡烛', 'バニラクリーム、カラースプレー、縞のろうそく七本', '바닐라 크림, 스프링클, 줄무늬 초 일곱 개', 'Crema de vainilla, virutas de colores, siete velas a rayas'],
      facts: { point1: ['Baked the same morning', '当天早上现烤', '当日の朝に焼く', '당일 아침에 구움', 'Horneada esa mañana'], point2: ['Half the sugar', '糖减一半', '砂糖は半分', '설탕은 절반', 'La mitad de azúcar'], size: '20 × 20 × 12 cm' },
      pictures: [{ src: cake, view: 'front', of: '4% 4% 0% 26%' }, { src: cake, view: 'used' }, { src: cake, view: 'detail', of: '42% 14% 8% 40%' }] },
    { id: 'ramen', sort: 'sort_food', name: ['Tonkotsu ramen', '豚骨拉面', 'とんこつラーメン', '돈코츠 라멘', 'Ramen tonkotsu'],
      about: ['Thin noodles, a soft egg, seared pork, spring onion', '细面，溏心蛋，炙烤叉烧，葱花', '細麺、半熟卵、炙りチャーシュー、ねぎ', '가는 면, 반숙란, 구운 차슈, 파', 'Fideos finos, huevo jugoso, cerdo asado, cebolleta'],
      facts: { point1: ['Broth simmered for twelve hours', '汤熬足十二小时', '12時間煮込んだスープ', '열두 시간 우린 국물', 'Caldo de doce horas'], point2: ['Noodles made each day', '面当天做', '麺は毎日手作り', '면은 매일 만듦', 'Fideos del día'], point3: ['Ready in three minutes', '三分钟上桌', '3分で出来上がり', '3분이면 완성', 'Lista en tres minutos'] },
      pictures: [{ src: ramen, view: 'front' }, { src: ramen, view: 'detail', of: '40% 58% 4% 6%' }, { src: ramen, view: 'used', of: '0% 6% 28% 40%' }] },
  ],
  style: [
    { id: 'clay', sort: 'sort_craft', name: ['Clay', '黏土', 'クレイ', '클레이', 'Plastilina'], inks: ['#462618', '#8a3a24', '#c0593a', '#ce7f4d', '#e4a868', '#d9c08e'],
      about: ['Soft light, round shapes, prints of the hand left in', '光很软，东西圆圆的，看得见手捏的痕迹', 'やわらかな光、丸い形、手の跡', '부드러운 빛, 둥근 형태, 손자국', 'Luz suave, formas redondas, huellas de la mano'],
      facts: { light: ['Soft and warm, from one lamp', '柔，偏暖，像一盏灯照着', '一つの灯りのようにやわらかく暖かい', '한 등에서 오는 부드럽고 따뜻한 빛', 'Suave y cálida, de una lámpara'], texture: ['Clay with fingerprints', '带指纹的黏土', '指紋の残る粘土', '지문이 남은 점토', 'Plastilina con huellas'], line: ['Round, no sharp edges', '圆，没有尖角', '丸く、角がない', '둥글고 모서리가 없음', 'Redondas, sin aristas'], comp: ['Close, eye level of a child', '近，孩子的视线高度', '近く、子どもの目の高さ', '가까이, 아이 눈높이', 'Cerca, a la altura de un niño'], avoid: ['Gloss, thin parts', '反光，细枝', '光沢、細い部分', '광택, 가는 부분', 'Brillos, piezas finas'] },
      pictures: [{ src: clay, view: 'texture' }, { src: clay, view: 'light', of: '0% 0% 40% 52%' }, { src: clay, view: 'color', of: '46% 14% 0% 40%' }] },
    { id: 'cut-paper', sort: 'sort_craft', name: ['Cut paper', '剪纸', '切り絵', '종이 공예', 'Papel recortado'], inks: ['#690302', '#960b08', '#c41d18', '#eb4635', '#f4b9a0'],
      about: ['Red paper, clean cut edges, layers with a little shadow', '大红的纸，边缘剪得干净，一层一层有影子', '赤い紙、きれいな切り口、重なりの影', '붉은 종이, 깔끔한 가장자리, 겹겹의 그림자', 'Papel rojo, bordes limpios, capas con sombra'],
      facts: { light: ['Even, a thin shadow under each layer', '平，每层底下一道薄影', '均一、各層の下に薄い影', '고르게, 겹마다 얇은 그림자', 'Pareja, una sombra fina bajo cada capa'], texture: ['Matt paper', '哑光的纸', 'つやのない紙', '무광 종이', 'Papel mate'], line: ['Cut sharp, curls and scallops', '剪得利落，卷草和月牙纹', '鋭い切り口、唐草と三日月', '날카로운 재단, 덩굴과 초승달 무늬', 'Corte nítido, volutas y medias lunas'], comp: ['Full, framed on every side', '满，四边有框', '四辺を囲んで埋める', '사방을 두른 꽉 찬 화면', 'Llena, enmarcada por los cuatro lados'], avoid: ['Other colors, gradients', '别的颜色，渐变', 'ほかの色、グラデーション', '다른 색, 그러데이션', 'Otros colores, degradados'] },
      pictures: [{ src: papercut, view: 'line' }, { src: lanterns, view: 'comp' }, { src: lanterns, view: 'light', of: '0% 50% 44% 10%' }] },
    { id: 'neon-night', sort: 'sort_drawn', name: ['Neon at night', '霓虹夜', 'ネオンの夜', '네온의 밤', 'Neón de noche'], inks: ['#17122b', '#31205e', '#6e4697', '#af289a', '#d73363', '#2bc4e0'],
      about: ['Dark all round, magenta and cyan light', '四周很暗，洋红和青色的光', '暗がりにマゼンタとシアンの光', '어두운 주변, 자홍과 청록의 빛', 'Oscuro, luz magenta y cian'],
      facts: { light: ['From the signs only', '只有灯牌的光', '看板の光だけ', '간판 불빛만', 'Solo la de los rótulos'], texture: ['Glass, wet ground', '玻璃，湿地面', 'ガラス、濡れた地面', '유리, 젖은 바닥', 'Cristal, suelo mojado'], comp: ['Deep, lines running to one point', '纵深，线都收向一点', '一点に向かう奥行き', '한 점으로 모이는 깊이', 'Profunda, hacia un punto'], avoid: ['Daylight, earth colors', '日光，土色', '日光、土の色', '햇빛, 흙색', 'Luz de día, tierras'] },
      pictures: [{ src: neon, view: 'color' }, { src: crowd, view: 'light' }, { src: neon, view: 'comp', of: '30% 20% 0% 20%' }] },
    { id: 'anime', sort: 'sort_drawn', name: ['Evening anime', '暖夜动画', '夜のアニメ', '저녁 애니메이션', 'Anime al anochecer'], inks: ['#3a1c12', '#5b2918', '#975631', '#c27845', '#eeac62', '#f7dca6'],
      about: ['Fine lines, amber lamplight, soft shading', '线条细，琥珀色灯光，柔和的上色', '細い線、琥珀色の灯り、やわらかな塗り', '가는 선, 호박색 불빛, 부드러운 채색', 'Líneas finas, luz ámbar, sombreado suave'],
      facts: { light: ['Many small warm lamps', '许多小暖灯', 'たくさんの小さな暖かい灯り', '작고 따뜻한 등 여러 개', 'Muchas lucecitas cálidas'], line: ['Thin, dark brown', '细，深棕色', '細い、こげ茶', '가늘고 짙은 갈색', 'Finas, marrón oscuro'], comp: ['The person fills the right half', '人占右半边', '人物が右半分を占める', '인물이 오른쪽 절반', 'La persona llena la mitad derecha'], avoid: ['Photo-like skin', '照片一样的皮肤', '写真のような肌', '사진 같은 피부', 'Piel de foto'] },
      pictures: [{ src: anime, view: 'color' }, { src: anime, view: 'line', of: '0% 14% 44% 48%' }, { src: anime, view: 'light', of: '6% 54% 0% 0%' }] },
    { id: 'pop-comic', sort: 'sort_drawn', name: ['Pop comic', '波普漫画', 'ポップコミック', '팝 만화', 'Cómic pop'], inks: ['#1d1a1a', '#c73520', '#efc86d', '#ffd23c', '#6db5d2', '#f6f1e4'],
      about: ['Thick black lines, dots, flat bright colors', '粗黑线，网点，平涂的亮色', '太い黒線、網点、平らで鮮やかな色', '굵은 검은 선, 망점, 평평하고 밝은 색', 'Línea negra gruesa, puntos, colores planos'],
      facts: { light: ['None: only flat color', '没有光影，只有平涂', '影なし、ベタ塗り', '명암 없이 평면 채색', 'Ninguna: color plano'], texture: ['Printed dots', '印刷网点', '印刷の網点', '인쇄 망점', 'Puntos de imprenta'], line: ['Black, thick outside', '黑，外轮廓更粗', '黒、外側は太く', '검정, 바깥이 굵음', 'Negra, más gruesa por fuera'], comp: ['Low angle, close', '低机位，近', '低い位置から、近く', '낮은 각도, 가까이', 'Ángulo bajo, cerca'], avoid: ['Gradients, grey', '渐变，灰', 'グラデーション、灰色', '그러데이션, 회색', 'Degradados, gris'] },
      pictures: [{ src: comic, view: 'line' }, { src: comic, view: 'texture', of: '0% 52% 62% 0%' }, { src: comic, view: 'color', of: '40% 0% 0% 40%' }] },
    { id: 'watercolor', sort: 'sort_drawn', name: ['Watercolor', '水彩', '水彩', '수채화', 'Acuarela'], inks: ['#5b6470', '#968c88', '#c37665', '#d7927e', '#ecd9cf', '#f6efe8'],
      about: ['Paper showing through, colors running into each other', '露出纸色，颜色互相晕开', '紙の白を残し、色がにじむ', '종이 색이 비치고 색이 번짐', 'El papel asoma, los colores se funden'],
      facts: { light: ['Bright paper, no black', '靠纸的白，不用黑', '紙の白で、黒は使わない', '종이의 흰색으로, 검정 없이', 'El blanco del papel, sin negro'], texture: ['Rough paper, wet edges', '粗纹纸，湿边', '荒い紙、にじみの縁', '거친 종이, 젖은 가장자리', 'Papel rugoso, bordes húmedos'], line: ['Loose pencil under the paint', '颜料底下有松松的铅笔线', '絵の具の下にゆるい鉛筆線', '물감 아래 느슨한 연필선', 'Lápiz suelto bajo la pintura'], avoid: ['Hard outlines', '硬轮廓', 'かたい輪郭', '딱딱한 윤곽', 'Contornos duros'] },
      pictures: [{ src: watercolor, view: 'color' }, { src: rings, view: 'texture' }, { src: watercolor, view: 'line', of: '0% 18% 46% 34%' }] },
    { id: 'travel-poster', sort: 'sort_drawn', name: ['Travel poster', '旅行海报', '旅のポスター', '여행 포스터', 'Cartel de viaje'], inks: ['#4a2f28', '#b8452f', '#e0a13a', '#f2c94c', '#5f9ea8', '#f3e3c3'],
      about: ['Painted light, warm walls, a blue sky, like an old print', '画出来的光，暖色的墙，蓝天，像老印刷品', '描かれた光、暖色の壁、青空、古い印刷のよう', '그려 낸 빛, 따뜻한 벽, 파란 하늘, 옛 인쇄물처럼', 'Luz pintada, muros cálidos, cielo azul, como un impreso antiguo'],
      facts: { light: ['Noon sun, short shadows', '正午的太阳，影子短', '真昼の日差し、短い影', '한낮의 해, 짧은 그림자', 'Sol de mediodía, sombras cortas'], texture: ['Grain of an old print', '老印刷的颗粒', '古い印刷の粒子', '옛 인쇄의 입자', 'Grano de imprenta antigua'], comp: ['One thing large, going uphill', '一样东西画大，往坡上走', '一つを大きく、坂道で', '하나를 크게, 오르막으로', 'Una cosa grande, cuesta arriba'], avoid: ['Photos, neon', '照片感，霓虹', '写真らしさ、ネオン', '사진 느낌, 네온', 'Foto, neón'] },
      pictures: [{ src: poster, view: 'color' }, { src: poster, view: 'comp', of: '6% 4% 6% 42%' }, { src: poster, view: 'texture', of: '0% 62% 34% 0%' }] },
    { id: 'old-photo', sort: 'sort_photo', name: ['Old family photo', '老照片', '古い家族写真', '오래된 가족사진', 'Foto antigua'], inks: ['#4b3933', '#6a5646', '#9e826c', '#c9b7a4', '#e6dccb'],
      about: ['Faded, a little brown, soft at the edges', '褪了色，有点发黄，边缘发虚', '色あせて少し茶色、縁はやわらかい', '빛바랜 갈색, 가장자리가 흐림', 'Desvaída, algo marrón, bordes suaves'],
      facts: { light: ['Open shade', '树荫底下', '木陰の光', '나무 그늘 빛', 'Sombra abierta'], texture: ['Film grain, dust', '胶片颗粒，灰点', 'フィルムの粒子、ほこり', '필름 입자, 먼지', 'Grano de película, motas'], comp: ['People in the middle, looking at us', '人在正中，看着镜头', '人は中央、こちらを見る', '사람은 가운데, 이쪽을 봄', 'Gente al centro, mirando'], avoid: ['Pure white, sharp detail', '纯白，太锐', '純白、鋭さ', '순백, 지나친 선명함', 'Blanco puro, nitidez'] },
      pictures: [{ src: wedding, view: 'color' }, { src: family, view: 'comp' }, { src: family, view: 'texture', of: '0% 30% 46% 14%' }] },
    { id: 'golden-hour', sort: 'sort_photo', name: ['Golden hour', '黄昏金光', 'ゴールデンアワー', '골든 아워', 'Hora dorada'], inks: ['#2a200c', '#624b28', '#b08756', '#f0c07f', '#ffe2a8'],
      about: ['Low sun behind everything, long shadows', '低低的太阳在背后，影子很长', '低い太陽の逆光、長い影', '뒤에서 드는 낮은 해, 긴 그림자', 'Sol bajo a contraluz, sombras largas'],
      facts: { light: ['Low, from behind, amber', '低，逆光，琥珀色', '低い逆光、琥珀色', '낮은 역광, 호박색', 'Baja, a contraluz, ámbar'], comp: ['The sun just out of the way', '太阳刚好被挡住一点', '太陽を少しだけ隠す', '해를 살짝 가려서', 'El sol medio tapado'], avoid: ['Blue shadows, flash', '蓝影子，闪光灯', '青い影、フラッシュ', '푸른 그림자, 플래시', 'Sombras azules, flash'] },
      pictures: [{ src: street, view: 'light' }, { src: toast, view: 'color' }, { src: street, view: 'comp', of: '0% 16% 34% 36%' }] },
  ],
  other: [
    { id: 'lisbon-tram', name: ['The tram poster', '电车海报', '路面電車のポスター', '전차 포스터', 'El cartel del tranvía'], facts: { use: ['On a wall, on a cover', '贴墙上，做封面', '壁に、表紙に', '벽에, 표지에', 'En la pared, de portada'] }, pictures: [{ src: poster }] },
    { id: 'by-the-sea', name: ['By the sea', '海边的几张', '海辺で', '바닷가', 'Junto al mar'], facts: { use: ['Openings, pauses', '开场，过渡', '冒頭、つなぎ', '오프닝, 사이 장면', 'Aperturas, pausas'] }, pictures: [{ src: coast }, { src: beach }, { src: sunrise }] },
    { id: 'on-stage', name: ['On stage', '舞台上', '舞台の上', '무대 위', 'En el escenario'], facts: { use: ['Talks, launches', '演讲，发布会', '講演、発表会', '강연, 발표회', 'Charlas, lanzamientos'] }, pictures: [{ src: stage }, { src: hall }, { src: crowd }] },
  ],
};

/** Brands made up for OpenFilm, each complete enough to try on a film; their letters are ones a computer has. */
type MadeUp = Pick<Brand, 'title' | 'text'> & { id: string; name: Said; line: Said; inks: readonly string[] };
const plainly = (name: string): Said => [name, name, name, name, name];
const TEXT = { family: 'PingFang SC', weight: 400 };
export const BRANDS: readonly MadeUp[] = [
  { id: 'shanxing', name: ['Shanxing', '山行咖啡', '山行珈琲', '산행커피', 'Shanxing'], line: ['Coffee from the hills', '山里来的咖啡', '山からのコーヒー', '산에서 온 커피', 'Café de montaña'], title: { family: 'Songti SC', weight: 900 }, text: TEXT, inks: ['#1d3b2f', '#e9e2d0', '#c8642d', '#8fa58c'] },
  { id: 'aero', name: plainly('AERO'), line: ['Lighter, and further', '轻一点，跑远一点', '軽く、もっと遠くへ', '더 가볍게, 더 멀리', 'Más ligero, más lejos'], title: { family: 'Helvetica Neue', weight: 700 }, text: TEXT, inks: ['#f0552b', '#fff6ef', '#1b1b1d', '#ffc7ae'] },
  { id: 'xubai', name: ['Xubai', '叙白', '叙白', '서백', 'Xubai'], line: ['Quiet things for a home', '安静的日用器物', '静かな暮らしの道具', '조용한 집안 물건', 'Cosas tranquilas para casa'], title: { family: 'Songti SC', weight: 400 }, text: TEXT, inks: ['#ece7dc', '#2c2a26', '#b4a48a', '#8c3b2e'] },
  { id: 'saltwater', name: plainly('saltwater'), line: ['Swim before breakfast', '早饭前先游一圈', '朝食の前にひと泳ぎ', '아침 먹기 전에 한 바퀴', 'Nadar antes de desayunar'], title: { family: 'Avenir Next', weight: 600 }, text: TEXT, inks: ['#0f6e84', '#fdf6ec', '#ff8f6b', '#0b2b35'] },
  { id: 'monday', name: plainly('Monday Press'), line: ['Small books, big type', '小书，大字', '小さな本、大きな文字', '작은 책, 큰 글자', 'Libros pequeños, letra grande'], title: { family: 'Futura', weight: 700 }, text: TEXT, inks: ['#f5d547', '#161616', '#ffffff', '#e2574c'] },
  { id: 'grain-rain', name: ['Grain Rain', '谷雨', '穀雨', '곡우', 'Lluvia de grano'], line: ['Tea picked before the rain', '雨前采的茶', '雨の前に摘んだお茶', '비 오기 전에 딴 차', 'Té recogido antes de la lluvia'], title: { family: 'Kaiti SC', weight: 700 }, text: TEXT, inks: ['#6f7f4f', '#f3f0e2', '#2f3a26', '#d8c48a'] },
];
