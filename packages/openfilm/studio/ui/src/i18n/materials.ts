/** The words of one's own music, sounds, stickers, words, templates, effects, transitions and filters: brought in, made, given to the Community. */
import { currentLanguage, type Language } from './index';

/** The ready-made kinds one can have some of one's own of. */
export const MATERIALS = ['music', 'sound', 'sticker', 'text', 'template', 'effect', 'transition', 'filter'] as const;
export type Material = (typeof MATERIALS)[number];
export const isMaterialKind = (kind: string): kind is Material => (MATERIALS as readonly string[]).includes(kind);

type Each = Record<Material, string>;
interface Words {
  /** brought in from this computer */
  bring: Each;
  /** none of one's own yet, and what to do then */
  none: Each; noneNote: Each;
  /** what is asked before one is made, what may be written, three to press (`|` between them), and how it is said to the agent */
  ask: Each; hint: Each; tries: Each; say: Each;
  /** what the agent is pointed at: where one's own are */
  mine: Each;
  /** which one is given to the Community; that it can not take the kind yet */
  pick: Each; later: Each; fromFree: string;
  pickNote: string; aboutHint: string; notTaken: string; notThis: string; cubeOff: string; checkFile: string; checkSource: string; wrongFilm: string; wrongOutside: string; wrongLook: string; openMine: string; sentNote: string; sentRead: string; readFirst: string; goesUp: string;
}

const en: Words = {
  bring: { music: 'Import music', sound: 'Import a sound', sticker: 'Import a sticker', text: 'Import a text style', template: 'Import a template', effect: 'Import an effect', transition: 'Import a transition', filter: 'Import a filter' },
  none: { music: 'No music of your own yet', sound: 'No sounds of your own yet', sticker: 'No stickers of your own yet', text: 'No text styles of your own yet', template: 'No templates of your own yet', effect: 'No effects of your own yet', transition: 'No transitions of your own yet', filter: 'No filters of your own yet' },
  noneNote: {
    music: 'Import a song of yours, or say how it should feel and OpenFilm makes one.', sound: 'Import a sound of yours, or say what it should be and OpenFilm makes one.',
    sticker: 'Import a picture with a clear background, or say what you want and OpenFilm draws one.', text: 'Say how the words should look and OpenFilm makes the style. Text you keep from a film is here too.',
    template: 'Import a template page, or say what you want and OpenFilm makes one. Clips you keep from a film are here too.', effect: 'Import an effect page, or say what you want and OpenFilm makes one.',
    transition: 'Import a transition page, or say what you want and OpenFilm makes one.', filter: 'Import a .cube file, or say which colors you want and OpenFilm makes one.',
  },
  ask: { music: 'What should the music be like?', sound: 'What should it sound like?', sticker: 'What sticker do you want?', text: 'How should the words look?', template: 'What template do you want?', effect: 'What effect do you want?', transition: 'What transition do you want?', filter: 'Which colors do you want?' },
  hint: {
    music: 'Say the feeling, the instruments, how fast, how long', sound: 'Say what makes the sound, and how long it is', sticker: 'Say what is on it, and in what style', text: 'Say the font, the colors, the outline or the shadow', template: 'Say what it opens, tells or ends, and what one fills in',
    effect: 'Say what is seen over the picture, and how it moves', transition: 'Say how one shot becomes the next, and how fast', filter: 'Say the mood, or a film or a time of day it should look like',
  },
  tries: {
    music: 'Light guitar for a morning vlog, 60 seconds|Slow piano that grows warm at the end, 90 seconds|Tight electronic beat for a product film, 30 seconds', sound: 'A soft whoosh for a title coming in|A wooden click for a button|Rain on a window, 10 seconds, to be repeated',
    sticker: 'A hand-drawn arrow that points right|A paper label that says NEW|A sleepy orange cat, flat colors', text: 'White rounded letters with a thick black outline|Thin gold letters with wide spacing|Yellow words on a black rounded box',
    template: 'A clean title card with a name and a date|Three numbers that count up, one after another|An end card with a logo and one line', effect: 'Dust that floats slowly in the light|A light leak from the right edge|Fine lines of an old television',
    transition: 'Ink that spreads and becomes the next shot|A fast pan to the left with blur|A white flash, very short', filter: 'Soft afternoon, a little faded|Blue night of a city, warm lights kept|Black and white with deep shadows',
  },
  say: { music: 'Make me a piece of music and put it into My music: {what}', sound: 'Make me a sound and put it into My sounds: {what}', sticker: 'Make me a sticker and put it into My stickers: {what}', text: 'Make me a text style and put it into My text: {what}', template: 'Make me a template and put it into My templates: {what}', effect: 'Make me an effect and put it into My effects: {what}', transition: 'Make me a transition and put it into My transitions: {what}', filter: 'Make me a filter and put it into My filters: {what}' },
  mine: { music: 'My music', sound: 'My sounds', sticker: 'My stickers', text: 'My text', template: 'My templates', effect: 'My effects', transition: 'My transitions', filter: 'My filters' },
  pick: { music: 'Choose the music to publish', sound: 'Choose the sound to publish', sticker: 'Choose the sticker to publish', text: 'Choose the text style to publish', template: 'Choose the template to publish', effect: 'Choose the effect to publish', transition: 'Choose the transition to publish', filter: 'Choose the filter to publish' },
  fromFree: 'Free media (CC0)',
  later: { music: 'The Community does not take music yet. You will be able to publish it soon.', sound: 'The Community does not take sounds yet. You will be able to publish them soon.', sticker: 'The Community does not take stickers yet. You will be able to publish them soon.', text: 'The Community does not take text styles yet. You will be able to publish them soon.', template: 'The Community does not take templates yet. You will be able to publish them soon.', effect: 'The Community does not take effects yet. You will be able to publish them soon.', transition: 'The Community does not take transitions yet. You will be able to publish them soon.', filter: 'The Community does not take filters yet. You will be able to publish them soon.' },
  pickNote: 'It carries your name. Others can find it in the Community and use it in their films.', aboutHint: 'What it is like, and what it suits', notTaken: 'These files were not added: {names}. Add {formats}.', notThis: 'This one can not be read', cubeOff: 'Some colors of “{name}” come out a little different from the original file.',
  checkFile: 'The file can be published', checkSource: 'Where it comes from is said', wrongFilm: 'This page can not be used: it does not draw anything with window.film.', wrongOutside: 'This page loads something that is not in it. Ask OpenFilm to put everything into the one file.', wrongLook: 'This file can not be read.', openMine: 'Go to Yours', sentNote: 'It is in the Community now, under your name.', sentRead: 'Someone looks at it first, usually within 48 hours. You will be told.', readFirst: 'Someone looks at it before it is listed, usually within 48 hours.', goesUp: 'It is listed once its files are checked.',
};

const zh: Words = {
  bring: { music: '导入音乐', sound: '导入音效', sticker: '导入贴纸', text: '导入文字', template: '导入模板', effect: '导入特效', transition: '导入转场', filter: '导入滤镜' },
  none: { music: '还没有自己的音乐', sound: '还没有自己的音效', sticker: '还没有自己的贴纸', text: '还没有自己的文字', template: '还没有自己的模板', effect: '还没有自己的特效', transition: '还没有自己的转场', filter: '还没有自己的滤镜' },
  noneNote: {
    music: '导入自己的歌，或者说说想要的感觉，让 OpenFilm 做一首。', sound: '导入自己的音效，或者说说想要的声音，让 OpenFilm 做一个。',
    sticker: '导入透明底的图片，或者说说想要的样子，让 OpenFilm 画一张。', text: '说说想要的样子，让 OpenFilm 做一款。在片子里存下的文字也在这里。',
    template: '导入做好的模板，或者说说想要什么，让 OpenFilm 做一个。在片子里存下的片段也在这里。', effect: '导入做好的特效，或者说说想要什么，让 OpenFilm 做一个。',
    transition: '导入做好的转场，或者说说想要什么，让 OpenFilm 做一个。', filter: '导入 .cube 文件，或者说说想要的颜色，让 OpenFilm 调一个。',
  },
  ask: { music: '想要什么样的音乐？', sound: '想要什么样的音效？', sticker: '想要什么样的贴纸？', text: '想要什么样的文字？', template: '想要什么样的模板？', effect: '想要什么样的特效？', transition: '想要什么样的转场？', filter: '想要什么样的滤镜？' },
  hint: {
    music: '说说感觉、乐器、快慢和长短', sound: '说说是什么发出的声音，有多长', sticker: '说说画的是什么，什么风格', text: '说说字体、颜色、描边或阴影', template: '说说用在开头、中间还是结尾，哪些内容要能换',
    effect: '说说画面上看到什么，怎么动', transition: '说说上一个镜头怎么变成下一个，有多快', filter: '说说氛围，或者像哪种胶片、一天里的什么时候',
  },
  tries: {
    music: '清晨日常的轻快吉他，60 秒|慢慢变暖的钢琴，90 秒|产品片用的利落电子节奏，30 秒', sound: '标题出现时轻轻的一声「嗖」|按下木头按钮的咔哒声|雨打窗户，10 秒，能一直循环',
    sticker: '手绘的箭头，指向右边|写着「新品」的纸标签|一只犯困的橘猫，平涂风格', text: '白色圆体字，粗黑描边|细细的金色字，字距拉开|黑色圆角底上的黄字',
    template: '干净的标题卡，有名字和日期|三个数字依次往上跳|结尾卡片，一个标志加一句话', effect: '光里慢慢飘的灰尘|从右边漏进来的光|老电视的细横纹',
    transition: '墨水晕开，变成下一个镜头|快速向左甩镜，带模糊|很短的一下白闪', filter: '柔和的午后，有一点褪色|城市的蓝色夜晚，灯光还是暖的|黑白，暗部很深',
  },
  say: { music: '帮我做一首音乐，放进我的音乐：{what}', sound: '帮我做一个音效，放进我的音效：{what}', sticker: '帮我做一张贴纸，放进我的贴纸：{what}', text: '帮我做一款文字样式，放进我的文字：{what}', template: '帮我做一个模板，放进我的模板：{what}', effect: '帮我做一个特效，放进我的特效：{what}', transition: '帮我做一个转场，放进我的转场：{what}', filter: '帮我做一个滤镜，放进我的滤镜：{what}' },
  mine: { music: '我的音乐', sound: '我的音效', sticker: '我的贴纸', text: '我的文字', template: '我的模板', effect: '我的特效', transition: '我的转场', filter: '我的滤镜' },
  pick: { music: '选择要发布的音乐', sound: '选择要发布的音效', sticker: '选择要发布的贴纸', text: '选择要发布的文字', template: '选择要发布的模板', effect: '选择要发布的特效', transition: '选择要发布的转场', filter: '选择要发布的滤镜' },
  fromFree: '免费素材（CC0）',
  later: { music: '社区还不收音乐，很快就能发布。', sound: '社区还不收音效，很快就能发布。', sticker: '社区还不收贴纸，很快就能发布。', text: '社区还不收文字，很快就能发布。', template: '社区还不收模板，很快就能发布。', effect: '社区还不收特效，很快就能发布。', transition: '社区还不收转场，很快就能发布。', filter: '社区还不收滤镜，很快就能发布。' },
  pickNote: '署你的名字，别人可以在社区里找到它，用进自己的片子。', aboutHint: '它是什么样的，适合用在哪里', notTaken: '这些文件没有导入：{names}。请选择 {formats}。', notThis: '这个文件读不出来', cubeOff: '「{name}」里有些颜色会和原文件略有不同。',
  checkFile: '文件可以发布', checkSource: '说明了它的来源', wrongFilm: '这个文件用不了：里面没有能画出来的内容。', wrongOutside: '它要用到文件外面的东西，让 OpenFilm 把它们都放进这一个文件里再发布。', wrongLook: '这个文件读不出来。', openMine: '去我的', sentNote: '已经在社区里了，署的是你的名字。', sentRead: '会先由人看一遍，通常 48 小时内有结果，有消息会提醒你。', readFirst: '会先由人看一遍再上架，通常 48 小时内有结果。', goesUp: '文件检查通过后就会上架。',
};

const ja: Words = {
  bring: { music: '音楽を読み込む', sound: '効果音を読み込む', sticker: 'ステッカーを読み込む', text: '文字スタイルを読み込む', template: 'テンプレートを読み込む', effect: 'エフェクトを読み込む', transition: 'トランジションを読み込む', filter: 'フィルターを読み込む' },
  none: { music: '自分の音楽はまだありません', sound: '自分の効果音はまだありません', sticker: '自分のステッカーはまだありません', text: '自分の文字スタイルはまだありません', template: '自分のテンプレートはまだありません', effect: '自分のエフェクトはまだありません', transition: '自分のトランジションはまだありません', filter: '自分のフィルターはまだありません' },
  noneNote: {
    music: '自分の曲を読み込むか、雰囲気を伝えて OpenFilm に作ってもらえます。', sound: '自分の音を読み込むか、ほしい音を伝えて OpenFilm に作ってもらえます。', sticker: '背景が透明な画像を読み込むか、ほしい絵を伝えて OpenFilm に描いてもらえます。', text: 'ほしい見た目を伝えると OpenFilm が作ります。映像から保存した文字もここに入ります。',
    template: '作ったテンプレートを読み込むか、内容を伝えて OpenFilm に作ってもらえます。映像から保存したクリップもここに入ります。', effect: '作ったエフェクトを読み込むか、内容を伝えて OpenFilm に作ってもらえます。', transition: '作ったトランジションを読み込むか、内容を伝えて OpenFilm に作ってもらえます。', filter: '.cube ファイルを読み込むか、ほしい色を伝えて OpenFilm に作ってもらえます。',
  },
  ask: { music: 'どんな音楽がほしいですか？', sound: 'どんな効果音がほしいですか？', sticker: 'どんなステッカーがほしいですか？', text: 'どんな文字にしますか？', template: 'どんなテンプレートがほしいですか？', effect: 'どんなエフェクトがほしいですか？', transition: 'どんなトランジションがほしいですか？', filter: 'どんな色にしますか？' },
  hint: { music: '雰囲気、楽器、速さ、長さ', sound: '何の音か、どのくらいの長さか', sticker: '何の絵か、どんな画風か', text: 'フォント、色、縁取り、影', template: 'どこで使うか、差し替えたいところ', effect: '画面に何が見え、どう動くか', transition: '次のカットへどう変わるか、速さ', filter: '雰囲気、フィルムの種類、時間帯' },
  tries: {
    music: '朝の日常に合う軽いギター、60 秒|少しずつ温かくなるピアノ、90 秒|製品映像向けの引き締まった電子音、30 秒', sound: 'タイトルが出るときの軽い風切り音|木のボタンを押す音|窓に当たる雨、10 秒、繰り返せるもの', sticker: '右を指す手描きの矢印|「新発売」と書いた紙のラベル|眠そうな茶トラ猫、平塗り', text: '白い丸文字に太い黒の縁取り|字間を広げた細い金色の文字|黒い角丸の上の黄色い文字',
    template: '名前と日付のすっきりしたタイトル|三つの数字が順に増えていく|ロゴと一言のエンドカード', effect: '光の中をゆっくり漂うほこり|右端から差し込む光|古いテレビの細い線', transition: 'インクがにじんで次のカットになる|左への素早いパン、ぼけつき|ごく短い白いフラッシュ', filter: 'やわらかな午後、少し色あせた感じ|青い夜の街、灯りは暖かいまま|影の深い白黒',
  },
  say: { music: '音楽を一曲作って、自分の音楽に入れてください：{what}', sound: '効果音を一つ作って、自分の効果音に入れてください：{what}', sticker: 'ステッカーを一つ作って、自分のステッカーに入れてください：{what}', text: '文字スタイルを一つ作って、自分の文字に入れてください：{what}', template: 'テンプレートを一つ作って、自分のテンプレートに入れてください：{what}', effect: 'エフェクトを一つ作って、自分のエフェクトに入れてください：{what}', transition: 'トランジションを一つ作って、自分のトランジションに入れてください：{what}', filter: 'フィルターを一つ作って、自分のフィルターに入れてください：{what}' },
  mine: { music: '自分の音楽', sound: '自分の効果音', sticker: '自分のステッカー', text: '自分の文字', template: '自分のテンプレート', effect: '自分のエフェクト', transition: '自分のトランジション', filter: '自分のフィルター' },
  pick: { music: '公開する音楽を選ぶ', sound: '公開する効果音を選ぶ', sticker: '公開するステッカーを選ぶ', text: '公開する文字スタイルを選ぶ', template: '公開するテンプレートを選ぶ', effect: '公開するエフェクトを選ぶ', transition: '公開するトランジションを選ぶ', filter: '公開するフィルターを選ぶ' },
  fromFree: '無料素材（CC0）',
  later: { music: 'コミュニティはまだ音楽に対応していません。まもなく公開できるようになります。', sound: 'コミュニティはまだ効果音に対応していません。まもなく公開できるようになります。', sticker: 'コミュニティはまだステッカーに対応していません。まもなく公開できるようになります。', text: 'コミュニティはまだ文字スタイルに対応していません。まもなく公開できるようになります。', template: 'コミュニティはまだテンプレートに対応していません。まもなく公開できるようになります。', effect: 'コミュニティはまだエフェクトに対応していません。まもなく公開できるようになります。', transition: 'コミュニティはまだトランジションに対応していません。まもなく公開できるようになります。', filter: 'コミュニティはまだフィルターに対応していません。まもなく公開できるようになります。' },
  pickNote: 'あなたの名前で公開され、ほかの人がコミュニティで見つけて自分の映像に使えます。', aboutHint: 'どんなものか、何に合うか', notTaken: '読み込めなかったファイル：{names}。{formats} を選んでください。', notThis: 'このファイルは読めません', cubeOff: '「{name}」の一部の色は、元のファイルと少し違って見えます。',
  checkFile: 'ファイルを公開できる', checkSource: '出どころが書いてある', wrongFilm: 'このファイルは使えません。描ける内容が入っていません。', wrongOutside: 'ファイルの外にあるものを使っています。OpenFilm に一つのファイルにまとめてもらってください。', wrongLook: 'このファイルは読めません。', openMine: '自分のものへ', sentNote: 'あなたの名前でコミュニティに公開されました。', sentRead: '先に人が確認します。通常 48 時間以内に結果をお知らせします。', readFirst: '公開の前に人が確認します。通常 48 時間以内です。', goesUp: 'ファイルの確認が済むと公開されます。',
};

const ko: Words = {
  bring: { music: '음악 가져오기', sound: '효과음 가져오기', sticker: '스티커 가져오기', text: '글자 스타일 가져오기', template: '템플릿 가져오기', effect: '효과 가져오기', transition: '전환 가져오기', filter: '필터 가져오기' },
  none: { music: '아직 내 음악이 없습니다', sound: '아직 내 효과음이 없습니다', sticker: '아직 내 스티커가 없습니다', text: '아직 내 글자 스타일이 없습니다', template: '아직 내 템플릿이 없습니다', effect: '아직 내 효과가 없습니다', transition: '아직 내 전환이 없습니다', filter: '아직 내 필터가 없습니다' },
  noneNote: {
    music: '내 노래를 가져오거나, 원하는 느낌을 말하면 OpenFilm이 만들어 줍니다.', sound: '내 소리를 가져오거나, 원하는 소리를 말하면 OpenFilm이 만들어 줍니다.', sticker: '배경이 투명한 그림을 가져오거나, 원하는 모습을 말하면 OpenFilm이 그려 줍니다.', text: '원하는 모습을 말하면 OpenFilm이 만들어 줍니다. 영상에서 저장한 글자도 여기에 있습니다.',
    template: '만든 템플릿을 가져오거나, 원하는 것을 말하면 OpenFilm이 만들어 줍니다. 영상에서 저장한 클립도 여기에 있습니다.', effect: '만든 효과를 가져오거나, 원하는 것을 말하면 OpenFilm이 만들어 줍니다.', transition: '만든 전환을 가져오거나, 원하는 것을 말하면 OpenFilm이 만들어 줍니다.', filter: '.cube 파일을 가져오거나, 원하는 색을 말하면 OpenFilm이 만들어 줍니다.',
  },
  ask: { music: '어떤 음악이 필요한가요?', sound: '어떤 효과음이 필요한가요?', sticker: '어떤 스티커가 필요한가요?', text: '글자가 어떤 모습이면 좋을까요?', template: '어떤 템플릿이 필요한가요?', effect: '어떤 효과가 필요한가요?', transition: '어떤 전환이 필요한가요?', filter: '어떤 색이면 좋을까요?' },
  hint: { music: '느낌, 악기, 빠르기, 길이', sound: '무엇이 내는 소리인지, 얼마나 긴지', sticker: '무엇을 그리는지, 어떤 화풍인지', text: '글꼴, 색, 테두리나 그림자', template: '어디에 쓰는지, 무엇을 바꿀 수 있어야 하는지', effect: '화면에 무엇이 보이고 어떻게 움직이는지', transition: '다음 장면으로 어떻게 바뀌는지, 얼마나 빠른지', filter: '분위기, 필름 종류, 하루 중 시간' },
  tries: {
    music: '아침 일상에 맞는 가벼운 기타, 60초|점점 따뜻해지는 피아노, 90초|제품 영상용 단단한 전자 비트, 30초', sound: '제목이 나올 때의 가벼운 바람 소리|나무 버튼을 누르는 소리|창문에 떨어지는 비, 10초, 반복 가능', sticker: '오른쪽을 가리키는 손그림 화살표|"신제품"이라고 쓴 종이 라벨|졸린 주황 고양이, 단색 채색', text: '흰 둥근 글자에 굵은 검은 테두리|자간이 넓은 가는 금색 글자|검은 둥근 상자 위의 노란 글자',
    template: '이름과 날짜가 있는 깔끔한 제목|차례로 올라가는 숫자 세 개|로고와 한 줄이 있는 엔딩 카드', effect: '빛 속을 천천히 떠다니는 먼지|오른쪽에서 새어 드는 빛|오래된 텔레비전의 가는 줄', transition: '잉크가 번지며 다음 장면이 됩니다|왼쪽으로 빠르게 넘기기, 흐림 포함|아주 짧은 흰 번쩍임', filter: '부드러운 오후, 조금 바랜 느낌|파란 도시의 밤, 불빛은 따뜻하게|그림자가 깊은 흑백',
  },
  say: { music: '음악 한 곡을 만들어 내 음악에 넣어 주세요: {what}', sound: '효과음 하나를 만들어 내 효과음에 넣어 주세요: {what}', sticker: '스티커 하나를 만들어 내 스티커에 넣어 주세요: {what}', text: '글자 스타일 하나를 만들어 내 글자에 넣어 주세요: {what}', template: '템플릿 하나를 만들어 내 템플릿에 넣어 주세요: {what}', effect: '효과 하나를 만들어 내 효과에 넣어 주세요: {what}', transition: '전환 하나를 만들어 내 전환에 넣어 주세요: {what}', filter: '필터 하나를 만들어 내 필터에 넣어 주세요: {what}' },
  mine: { music: '내 음악', sound: '내 효과음', sticker: '내 스티커', text: '내 글자', template: '내 템플릿', effect: '내 효과', transition: '내 전환', filter: '내 필터' },
  pick: { music: '게시할 음악 선택', sound: '게시할 효과음 선택', sticker: '게시할 스티커 선택', text: '게시할 글자 스타일 선택', template: '게시할 템플릿 선택', effect: '게시할 효과 선택', transition: '게시할 전환 선택', filter: '게시할 필터 선택' },
  fromFree: '무료 소재(CC0)',
  later: { music: '커뮤니티가 아직 음악을 받지 않습니다. 곧 게시할 수 있게 됩니다.', sound: '커뮤니티가 아직 효과음을 받지 않습니다. 곧 게시할 수 있게 됩니다.', sticker: '커뮤니티가 아직 스티커를 받지 않습니다. 곧 게시할 수 있게 됩니다.', text: '커뮤니티가 아직 글자 스타일을 받지 않습니다. 곧 게시할 수 있게 됩니다.', template: '커뮤니티가 아직 템플릿을 받지 않습니다. 곧 게시할 수 있게 됩니다.', effect: '커뮤니티가 아직 효과를 받지 않습니다. 곧 게시할 수 있게 됩니다.', transition: '커뮤니티가 아직 전환을 받지 않습니다. 곧 게시할 수 있게 됩니다.', filter: '커뮤니티가 아직 필터를 받지 않습니다. 곧 게시할 수 있게 됩니다.' },
  pickNote: '내 이름으로 게시되며, 다른 사람이 커뮤니티에서 찾아 자기 영상에 쓸 수 있습니다.', aboutHint: '어떤 것인지, 어디에 어울리는지', notTaken: '가져오지 못한 파일: {names}. {formats} 파일을 선택하세요.', notThis: '이 파일은 읽을 수 없습니다', cubeOff: '“{name}”의 일부 색은 원본 파일과 조금 다르게 보입니다.',
  checkFile: '파일을 게시할 수 있음', checkSource: '출처를 밝힘', wrongFilm: '이 파일은 쓸 수 없습니다. 그릴 내용이 없습니다.', wrongOutside: '파일 밖에 있는 것을 사용합니다. OpenFilm에게 한 파일에 모두 넣어 달라고 하세요.', wrongLook: '이 파일은 읽을 수 없습니다.', openMine: '내 것으로 가기', sentNote: '내 이름으로 커뮤니티에 올라갔습니다.', sentRead: '먼저 사람이 확인하며, 보통 48시간 안에 결과를 알려 드립니다.', readFirst: '올리기 전에 사람이 확인합니다. 보통 48시간 이내입니다.', goesUp: '파일 확인이 끝나면 올라갑니다.',
};

const es: Words = {
  bring: { music: 'Importar música', sound: 'Importar un sonido', sticker: 'Importar un sticker', text: 'Importar un estilo de texto', template: 'Importar una plantilla', effect: 'Importar un efecto', transition: 'Importar una transición', filter: 'Importar un filtro' },
  none: { music: 'Aún no tienes música propia', sound: 'Aún no tienes sonidos propios', sticker: 'Aún no tienes stickers propios', text: 'Aún no tienes estilos de texto propios', template: 'Aún no tienes plantillas propias', effect: 'Aún no tienes efectos propios', transition: 'Aún no tienes transiciones propias', filter: 'Aún no tienes filtros propios' },
  noneNote: {
    music: 'Importa una canción tuya o di cómo debe sentirse y OpenFilm la hace.', sound: 'Importa un sonido tuyo o di cuál quieres y OpenFilm lo hace.', sticker: 'Importa una imagen con fondo transparente o di qué quieres y OpenFilm la dibuja.', text: 'Di cómo deben verse las palabras y OpenFilm hace el estilo. El texto que guardas de una película también está aquí.',
    template: 'Importa una plantilla o di qué quieres y OpenFilm la hace. Los clips que guardas de una película también están aquí.', effect: 'Importa un efecto o di qué quieres y OpenFilm lo hace.', transition: 'Importa una transición o di qué quieres y OpenFilm la hace.', filter: 'Importa un archivo .cube o di qué colores quieres y OpenFilm lo hace.',
  },
  ask: { music: '¿Cómo debe ser la música?', sound: '¿Qué sonido quieres?', sticker: '¿Qué sticker quieres?', text: '¿Cómo deben verse las palabras?', template: '¿Qué plantilla quieres?', effect: '¿Qué efecto quieres?', transition: '¿Qué transición quieres?', filter: '¿Qué colores quieres?' },
  hint: { music: 'La sensación, los instrumentos, la velocidad, la duración', sound: 'Qué hace el sonido y cuánto dura', sticker: 'Qué se ve y en qué estilo', text: 'La fuente, los colores, el contorno o la sombra', template: 'Dónde se usa y qué se puede cambiar', effect: 'Qué se ve sobre la imagen y cómo se mueve', transition: 'Cómo un plano se vuelve el siguiente y con qué rapidez', filter: 'El ambiente, una película o una hora del día' },
  tries: {
    music: 'Guitarra ligera para un vlog matutino, 60 segundos|Piano lento que se vuelve cálido, 90 segundos|Ritmo electrónico firme para un producto, 30 segundos', sound: 'Un soplo suave para un título que entra|El clic de un botón de madera|Lluvia en una ventana, 10 segundos, para repetir', sticker: 'Una flecha dibujada a mano hacia la derecha|Una etiqueta de papel que dice NUEVO|Un gato naranja con sueño, colores planos', text: 'Letras blancas redondas con contorno negro grueso|Letras doradas finas y espaciadas|Palabras amarillas sobre una caja negra redondeada',
    template: 'Un título limpio con nombre y fecha|Tres números que suben uno tras otro|Un cierre con logotipo y una línea', effect: 'Polvo que flota despacio en la luz|Una fuga de luz desde la derecha|Líneas finas de un televisor viejo', transition: 'Tinta que se extiende y se vuelve el siguiente plano|Un barrido rápido a la izquierda con desenfoque|Un destello blanco muy corto', filter: 'Tarde suave, un poco desteñida|Noche azul de ciudad con luces cálidas|Blanco y negro con sombras profundas',
  },
  say: { music: 'Hazme una pieza de música y ponla en Mi música: {what}', sound: 'Hazme un sonido y ponlo en Mis sonidos: {what}', sticker: 'Hazme un sticker y ponlo en Mis stickers: {what}', text: 'Hazme un estilo de texto y ponlo en Mi texto: {what}', template: 'Hazme una plantilla y ponla en Mis plantillas: {what}', effect: 'Hazme un efecto y ponlo en Mis efectos: {what}', transition: 'Hazme una transición y ponla en Mis transiciones: {what}', filter: 'Hazme un filtro y ponlo en Mis filtros: {what}' },
  mine: { music: 'Mi música', sound: 'Mis sonidos', sticker: 'Mis stickers', text: 'Mi texto', template: 'Mis plantillas', effect: 'Mis efectos', transition: 'Mis transiciones', filter: 'Mis filtros' },
  pick: { music: 'Elige la música que publicas', sound: 'Elige el sonido que publicas', sticker: 'Elige el sticker que publicas', text: 'Elige el estilo de texto que publicas', template: 'Elige la plantilla que publicas', effect: 'Elige el efecto que publicas', transition: 'Elige la transición que publicas', filter: 'Elige el filtro que publicas' },
  fromFree: 'Material gratis (CC0)',
  later: { music: 'La Comunidad aún no recibe música. Podrás publicarla pronto.', sound: 'La Comunidad aún no recibe sonidos. Podrás publicarlos pronto.', sticker: 'La Comunidad aún no recibe stickers. Podrás publicarlos pronto.', text: 'La Comunidad aún no recibe estilos de texto. Podrás publicarlos pronto.', template: 'La Comunidad aún no recibe plantillas. Podrás publicarlas pronto.', effect: 'La Comunidad aún no recibe efectos. Podrás publicarlos pronto.', transition: 'La Comunidad aún no recibe transiciones. Podrás publicarlas pronto.', filter: 'La Comunidad aún no recibe filtros. Podrás publicarlos pronto.' },
  pickNote: 'Lleva tu nombre. Otros pueden encontrarlo en la Comunidad y usarlo en sus películas.', aboutHint: 'Cómo es y para qué sirve', notTaken: 'Estos archivos no se añadieron: {names}. Elige {formats}.', notThis: 'Este archivo no se puede leer', cubeOff: 'Algunos colores de «{name}» salen un poco distintos del archivo original.',
  checkFile: 'El archivo se puede publicar', checkSource: 'Se dice de dónde viene', wrongFilm: 'Este archivo no sirve: no dibuja nada.', wrongOutside: 'Usa algo que no está dentro del archivo. Pide a OpenFilm que lo ponga todo en un solo archivo.', wrongLook: 'Este archivo no se puede leer.', openMine: 'Ir a lo tuyo', sentNote: 'Ya está en la Comunidad con tu nombre.', sentRead: 'Primero lo mira una persona, normalmente en 48 horas. Te avisaremos.', readFirst: 'Una persona lo mira antes de publicarlo, normalmente en 48 horas.', goesUp: 'Se publica en cuanto se revisan sus archivos.',
};

const all: Record<Language, Words> = { en, 'zh-CN': zh, ja, ko, es };
export const materialWords = (lang = currentLanguage()): Words => all[lang];
