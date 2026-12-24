/**
 * What people look for in free footage, in English: the collections it comes from (NASA, Wikimedia Commons, the
 * Internet Archive) are searched in English, and find nothing for 海边日落. These are the subjects films are made of,
 * said as people say them; a phrase is read word by word, the longest first, and what is not here is asked as it is.
 */
const ROWS = `city|城市,都市,都会|都市,街並み|도시|ciudad
skyline|天际线|スカイライン|스카이라인|horizonte
street|街道,街头,马路,大街|通り,街角,ストリート|거리|calle
night|夜晚,夜景,夜里,夜,晚上|夜,夜景|밤,야경|noche
traffic|车流,堵车,交通|渋滞,交通|교통|tráfico
building|建筑,大楼,高楼,楼房|建物,ビル|건물|edificio
bridge|桥,大桥|橋|다리|puente
crowd|人群,人流|人混み,群衆|군중|multitud
people|人,人们,人物|人,人々|사람|gente,personas
woman|女人,女生,女性,女孩|女性,女の子|여자,여성|mujer
man|男人,男生,男性,男孩|男性,男の子|남자,남성|hombre
child|孩子,小孩,儿童|子供,子ども|아이|niño,niños
family|家庭,一家人,家人|家族|가족|familia
couple|情侣,夫妻|カップル,夫婦|커플|pareja
baby|宝宝,婴儿|赤ちゃん|아기|bebé
friends|朋友|友達|친구|amigos
wedding|婚礼,结婚|結婚式|결혼식|boda
birthday|生日|誕生日|생일|cumpleaños
party|派对,聚会|パーティー|파티|fiesta
business|商务,商业,公司|ビジネス|비즈니스|negocios
office|办公室,办公|オフィス|사무실|oficina
meeting|会议,开会|会議|회의|reunión
school|学校|学校|학교|escuela
classroom|教室|教室|교실|aula
work|工作|仕事|일|trabajo
factory|工厂|工場|공장|fábrica
technology|科技,技术|テクノロジー,技術|기술|tecnología
computer|电脑,计算机|パソコン,コンピューター|컴퓨터|ordenador,computadora
phone|手机,电话|スマホ,携帯,電話|휴대폰,전화|teléfono,móvil
robot|机器人|ロボット|로봇|robot
nature|自然,大自然|自然|자연|naturaleza
landscape|风景,风光,景色|風景|풍경|paisaje
forest|森林,树林|森,森林|숲|bosque
tree|树,树木,大树|木|나무|árbol
mountain|山,高山,雪山,山脉|山|산|montaña
river|河,河流,江|川|강|río
lake|湖,湖泊|湖|호수|lago
waterfall|瀑布|滝|폭포|cascada
desert|沙漠|砂漠|사막|desierto
grass|草地,草原,草|草原,草|초원,풀|hierba
field|田野,麦田,稻田|畑,田んぼ|들판|campo
flowers|花,鲜花,花朵|花|꽃|flores,flor
cherry blossom|樱花|桜|벚꽃|cerezo
leaves|叶子,树叶,落叶|葉,落ち葉|잎,낙엽|hojas
garden|花园,园林|庭|정원|jardín
island|海岛,岛屿,岛|島|섬|isla
sea|海,大海,海洋|海|바다|mar
ocean waves|海浪,浪花,波浪|波|파도|olas
beach|海边,海滩,沙滩|ビーチ,海辺,砂浜|해변|playa
underwater|水下,海底|水中,海底|물속,수중|submarino
water|水,水面|水,水面|물|agua
rain|雨,下雨,雨天|雨|비|lluvia
snow|雪,下雪,雪景,雪花|雪|눈|nieve
ice|冰,冰川|氷|얼음|hielo
storm|暴风雨,风暴|嵐|폭풍|tormenta
lightning|闪电,雷电|雷,稲妻|번개|relámpago
wind|风,刮风|風|바람|viento
fog|雾,大雾|霧|안개|niebla
clouds|云,云朵,云海|雲|구름|nubes
sky|天空,蓝天|空,青空|하늘|cielo
sunset|日落,夕阳,晚霞,黄昏|夕日,夕焼け,日没|일몰,석양,노을|atardecer
sunrise|日出,清晨,早晨|日の出,朝|일출,아침|amanecer
sun|太阳,阳光|太陽,日光|태양,햇빛|sol
moon|月亮,月球|月|달|luna
stars|星空,星星,繁星|星,星空|별|estrellas
galaxy|银河,星系|銀河|은하|galaxia
space|太空,宇宙|宇宙|우주|espacio
nebula|星云|星雲|성운|nebulosa
earth|地球|地球|지구|tierra
planet|行星,星球|惑星|행성|planeta
mars|火星|火星|화성|marte
rocket|火箭|ロケット|로켓|cohete
astronaut|宇航员,航天员|宇宙飛行士|우주비행사|astronauta
satellite|卫星|衛星|위성|satélite
aurora|极光|オーロラ|오로라|aurora
spring|春天,春季|春|봄|primavera
summer|夏天,夏季|夏|여름|verano
autumn|秋天,秋季|秋|가을|otoño
winter|冬天,冬季|冬|겨울|invierno
fire|火,火焰,大火|火,炎|불,불꽃|fuego
campfire|篝火,营火|焚き火|모닥불|hoguera
smoke|烟,烟雾|煙|연기|humo
explosion|爆炸|爆発|폭발|explosión
fireworks|烟花,烟火,焰火|花火|불꽃놀이|fuegos artificiales
candle|蜡烛|ろうそく,キャンドル|촛불|vela
light|光,灯光,光线|光|빛|luz
neon|霓虹,霓虹灯|ネオン|네온|neón
particles|粒子,光斑|パーティクル,粒子|입자|partículas
texture|纹理,材质,质感|テクスチャ,質感|질감,텍스처|textura
paper|纸,纸张|紙|종이|papel
fabric|布料,布|布|천|tela
wood|木头,木纹|木材,木目|나무결|madera
stone|石头,岩石|石,岩|돌|piedra
metal|金属|金属|금속|metal
background|背景|背景|배경|fondo
abstract|抽象|抽象|추상|abstracto
food|美食,食物,吃的|食べ物,料理|음식|comida
coffee|咖啡|コーヒー|커피|café
tea|茶,喝茶|お茶|차|té
cooking|做饭,烹饪,做菜|料理する|요리|cocinar
restaurant|餐厅,饭店|レストラン|식당|restaurante
bread|面包|パン|빵|pan
fruit|水果|果物,フルーツ|과일|fruta
cake|蛋糕|ケーキ|케이크|pastel
noodles|面条,拉面|麺,ラーメン|국수,라면|fideos
animal|动物|動物|동물|animales
cat|猫,猫咪|猫,ねこ|고양이|gato
dog|狗,小狗|犬,いぬ|개,강아지|perro
bird|鸟,小鸟|鳥|새|pájaro,aves
fish|鱼|魚|물고기|pez,peces
horse|马|馬|말|caballo
butterfly|蝴蝶|蝶|나비|mariposa
insect|昆虫,虫子|昆虫|곤충|insecto
whale|鲸鱼|クジラ|고래|ballena
car|汽车,车,开车|車|자동차|coche,auto
train|火车,高铁,列车|電車,列車|기차|tren
subway|地铁|地下鉄|지하철|metro
airplane|飞机|飛行機|비행기|avión
airport|机场|空港|공항|aeropuerto
ship|船,轮船|船|배|barco
bicycle|自行车,骑车|自転車|자전거|bicicleta
road|公路,道路,路|道路,道|도로,길|carretera
travel|旅行,旅游|旅行|여행|viaje
sport|运动,体育|スポーツ|스포츠|deporte
running|跑步|ランニング|달리기|correr
football|足球|サッカー|축구|fútbol
basketball|篮球|バスケ|농구|baloncesto
swimming|游泳|水泳|수영|natación
yoga|瑜伽|ヨガ|요가|yoga
dance|跳舞,舞蹈|ダンス|춤|baile
music|音乐|音楽|음악|música
concert|演唱会,音乐会|コンサート|콘서트|concierto
guitar|吉他|ギター|기타|guitarra
piano|钢琴|ピアノ|피아노|piano
book|书,看书,读书|本,読書|책|libro
library|图书馆|図書館|도서관|biblioteca
shopping|购物,逛街|買い物|쇼핑|compras
market|市场,菜市场|市場|시장|mercado
money|钱,金钱|お金|돈|dinero
doctor|医生,医院|医者,病院|의사,병원|médico,hospital
science|科学|科学|과학|ciencia
laboratory|实验室,实验|実験室|실험실|laboratorio
history|历史|歴史|역사|historia
war|战争|戦争|전쟁|guerra
temple|寺庙,庙|寺,お寺|사원,절|templo
castle|城堡|城|성|castillo
village|村庄,乡村,农村|村|마을|pueblo
farm|农场|農場|농장|granja
house|房子,家|家|집|casa
room|房间|部屋|방|habitación
kitchen|厨房|キッチン|주방|cocina
window|窗户,窗边|窓|창문|ventana
clock|时钟,钟表|時計|시계|reloj
christmas|圣诞,圣诞节|クリスマス|크리스마스|navidad
new year|新年,春节,过年|新年,お正月|새해,설날|año nuevo
lantern|灯笼|提灯|등불|farol
halloween|万圣节|ハロウィン|할로윈|halloween
heart|爱心,心|ハート|하트|corazón
love|爱,爱情|愛,恋|사랑|amor
drone|航拍|空撮,ドローン|드론|dron
timelapse|延时,延时摄影|タイムラプス|타임랩스|timelapse
slow motion|慢动作,慢镜头|スローモーション|슬로모션|cámara lenta
vintage|复古,怀旧,老|レトロ,昔|빈티지,옛날|vintage,antiguo`;
const COLUMN: Readonly<Record<string, number>> = { 'zh-CN': 1, ja: 2, ko: 3, es: 4 };

const lists = new Map<string, ReadonlyMap<string, string>>();
function wordsOf(language: string): ReadonlyMap<string, string> {
  const column = COLUMN[language];
  let list = lists.get(language);
  if (!list) {
    list = new Map(column === undefined ? [] : ROWS.split('\n').flatMap((row) => { const cells = row.split('|'); return cells[column]!.split(',').map((said): [string, string] => [said, cells[0]!]); }));
    lists.set(language, list);
  }
  return list;
}

/** What was typed, as the English collections find it; as it is when none of it is known. `names`: more words to know, by what they are said as. */
export function inEnglish(typed: string, language: string, names?: ReadonlyMap<string, string>): string {
  const words = wordsOf(language);
  if (!words.size) return typed;
  const known = (said: string) => words.get(said) ?? names?.get(said);
  const found: string[] = [];
  let any = false;
  for (const piece of typed.toLowerCase().split(/\s+/).filter(Boolean)) {
    const whole = known(piece);
    if (whole) { found.push(whole); any = true; continue; }
    /* words that are written without spaces between them: the longest that is known, and on from there */
    if (/[a-z0-9]/.test(piece) || language === 'es') { found.push(piece); continue; }
    let rest = piece;
    while (rest) {
      let n = Math.min(rest.length, 8);
      while (n > 0 && !known(rest.slice(0, n))) n -= 1;
      if (n) { found.push(known(rest.slice(0, n))!); any = true; }
      rest = rest.slice(n || 1);
    }
  }
  return any ? [...new Set(found)].join(' ') : typed;
}
