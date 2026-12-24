import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { en } from '../i18n/en.ts';
import { LANGUAGES, type Language } from '../i18n/index.ts';
import { heldAs, heldKind, placed, type HeldAs } from './held-files.ts';
import { SCENES, cardsOn, templateScene } from './scene-cards.ts';
import { PICKS, choicesOf, languageSaid, type PickId } from './scene-picks.ts';
import { NEW_YEAR_DAYS } from './season.ts';
import { CALLED, KINDS, TOPICS, apart, asksOf, byWanted, inSeason, linkIn, madeOf, offered, pageIn, pickedFirst, picksOf, ratioOf, sentence, siteOf, wanted, whyWanted, within, type Scene } from './scenes.ts';

const languages = LANGUAGES.map((l) => l.code);
const sceneOf = (id: string) => { const scene = SCENES.find((one) => one.id === id); assert.ok(scene, `${id} is no card`); return scene; };
const on = (day: string) => new Date(`${day}T12:00:00`);
/* days a year has: a plain one of each season, and those that are someone's holiday */
const DAYS = ['2026-12-16', '2026-12-31', '2027-01-02', '2027-01-25', '2027-02-10', '2027-04-14', '2027-07-20', '2027-09-30', '2027-11-11'].map(on);

const home: Readonly<Record<string, unknown>> = en.chatHome, picks: Readonly<Record<string, unknown>> = en.chatPick, drawn: Readonly<Record<string, unknown>> = en.chatSample;
const without = (words: Readonly<Record<string, unknown>>, names: readonly string[]) => names.filter((name) => typeof words[name] !== 'string');

/* words of the trade: someone who never made a film does not know them */
const TRADE: Partial<Record<Language, RegExp>> = {
  'zh-CN': new RegExp('智能体|提示词|工作流|渲染|分镜|时间线|参数|模型|关键帧'),
  en: /\b(?:agent|prompt|workflow|render|storyboard|timeline|parameter|model|keyframe)s?\b/i,
};
/* what one will see and what the words are called are on the card and, in the first message, the person's own: they
   are told to nobody */
const YOU: Readonly<Record<Language, RegExp>> = {
  'zh-CN': new RegExp('[你您]'), en: /\byou(?:r|rs)?\b/i, ja: new RegExp('あなた|きみの'), ko: new RegExp('당신|여러분'), es: /(?<!\p{L})(?:tus?|te|ti|usted|os|vuestr[oa]s?)(?!\p{L})/iu,
};
/* an example that tells what to write, where one is wanted that someone wrote */
const TOLD: Partial<Record<Language, RegExp>> = { 'zh-CN': new RegExp('^(?:你的|比如|例如|请|可以)'), en: /^(?:your |e\.g|for example|enter )/i };

/** What a card gets wrong in one language, in words; none: it can be shown. */
function troubles(scene: Scene, language: Language): string[] {
  const words = scene.words[language];
  if (!words) return [];
  const [title, gist, line, example] = words;
  const wide = /^(?:zh|ja|ko)/.test(language);
  const [longest, long] = wide ? [12, 36] : [24, 84];
  const out: string[] = [];
  if (title.trim().length < 2 || title.length > longest) out.push(`its title is 2 to ${longest} characters`);
  if (gist.trim().length < 4 || gist.length > long) out.push(`what one will see is said in ${long} characters at most`);
  if (/[.。]$/.test(gist)) out.push('what one will see has no full stop: the message it is said in gives it one');
  if (YOU[language].test(`${gist} ${line ?? ''}`)) out.push('what one will see, or what the words are called, is told to nobody');
  if (asksOf(scene).includes('line') !== Boolean(line && example)) out.push(line ? 'its words are never asked for' : 'the words it takes have no name and example');
  if (example && TOLD[language]?.test(example)) out.push('its example is not one that someone could have written');
  const trade = TRADE[language]?.exec(words.join(' '))?.[0];
  if (trade) out.push(`"${trade}" is a word of the trade`);
  return out;
}

test('a message says what was given, and leaves out what was not', () => {
  const say = '做一条「{title}」：{gist}。[{ask}：{line}。][用上{files}。]';
  const card = { title: '生日祝福', gist: '气球和照片', ask: '想说的话' };
  assert.equal(sentence(say, card), '做一条「生日祝福」：气球和照片。');
  assert.equal(sentence(say, { ...card, line: ' 小米 25 岁 ', files: '这 3 张照片' }), '做一条「生日祝福」：气球和照片。想说的话：小米 25 岁。用上这 3 张照片。');
  assert.equal(sentence(say, { ...card, line: ' ' }), '做一条「生日祝福」：气球和照片。');
  /* a sentence that ends itself is not ended twice, and a question has no colon after it */
  assert.equal(sentence(say, { ...card, line: '小米 25 岁啦！' }), '做一条「生日祝福」：气球和照片。想说的话：小米 25 岁啦！');
  assert.equal(sentence('{title}.[ {ask}: {line}.]', { title: 'A photo alive', ask: 'How should it move?', line: 'She smiles' }), 'A photo alive. How should it move? She smiles.');
  /* what was given is never read as a pattern of its own */
  assert.equal(sentence('给{line}做一条祝福。', { line: '[小米] {gist}' }), '给[小米] {gist}做一条祝福。');
});

test('the link in what an app shares is found among its words, and whose it is', () => {
  assert.equal(linkIn('7.43 复制打开抖音，看看【小林的作品】 https://v.douyin.com/aB3_x/ 01/24 nDu:/'), 'https://v.douyin.com/aB3_x/');
  assert.equal(linkIn('看这个：https://www.youtube.com/watch?v=abc&t=3，很好看'), 'https://www.youtube.com/watch?v=abc&t=3');
  assert.equal(linkIn('我没有链接'), '');
  const from = { 'https://v.douyin.com/aB3_x/': 'douyin', 'http://xhslink.com/a/1': 'rednote', 'https://b23.tv/1': 'bilibili', 'https://youtu.be/abc': 'youtube', 'https://vm.tiktok.com/1/': 'tiktok', 'https://twitter.com/a/status/1': 'x', 'https://www.example.com/v': 'example.com', 'not a link': '' };
  for (const [link, site] of Object.entries(from)) assert.equal(siteOf(link), site, link);
  assert.equal(siteOf('https://notyoutube.com/v'), 'notyoutube.com', 'a host that only ends like it');
});

test('a page is given by its address, or as its text', () => {
  assert.equal(pageIn(' https://example.com/post '), 'https://example.com/post');
  assert.equal(pageIn('Worth a read: https://example.com/post (from the app)'), 'https://example.com/post');
  const text = `${'A long story. '.repeat(20)}More at https://example.com/post`;
  assert.equal(pageIn(text), text);
  assert.equal(pageIn('Only a few words'), 'Only a few words');
});

test('an address stands apart from what is written round it', () => {
  assert.equal(apart('照着https://v.douyin.com/aB3_x/给我做一条。', 'https://v.douyin.com/aB3_x/'), '照着 https://v.douyin.com/aB3_x/ 给我做一条。');
  assert.equal(apart('Make me a video like https://x.com/a, but about this: my shop.', 'https://x.com/a'), 'Make me a video like https://x.com/a , but about this: my shop.');
  assert.equal(apart('照着这段视频给我做一条。', ''), '照着这段视频给我做一条。');
});

test('every card keeps to the rules in every language it is shown in', () => {
  for (const scene of SCENES) {
    assert.ok(Object.keys(scene.words).length, `${scene.id} is shown in no language`);
    for (const language of languages) assert.deepEqual(troubles(scene, language), [], `${scene.id} in ${language}`);
  }
});

test('a card is for every language, or for one place\'s own custom', () => {
  for (const scene of SCENES) assert.ok([1, languages.length].includes(Object.keys(scene.words).length), `${scene.id}: ${Object.keys(scene.words)}`);
});

test('each card has an id a skill can have, a topic of its kind, and a name no other has', () => {
  assert.equal(new Set(SCENES.map((s) => s.id)).size, SCENES.length);
  for (const scene of SCENES) {
    assert.match(scene.id, /^[a-z]+(?:-[a-z]+)*$/);
    assert.ok((TOPICS[scene.kind] as readonly string[]).includes(scene.topic), `${scene.id}: ${scene.topic} is no topic of ${scene.kind}`);
    if (scene.instead) sceneOf(scene.instead);
  }
  for (const language of languages) {
    const titles = SCENES.flatMap((s) => s.words[language]?.[0] ?? []);
    assert.deepEqual(titles.filter((title, i) => titles.indexOf(title) !== i), [], language);
  }
});

test('a kind is told by what one starts with', () => {
  for (const scene of SCENES) {
    const asks = asksOf(scene);
    assert.ok(asks.length >= 1 && asks.length <= 3, `${scene.id} asks for ${asks.length}`);
    assert.equal(new Set(asks).size, asks.length, `${scene.id} asks for the same thing twice`);
    if (scene.kind === 'edit') assert.ok(scene.needs === 'footage' || scene.needs === 'sound', `${scene.id}: there is a recording of one's own to edit`);
    if (scene.kind === 'effect') assert.equal(scene.needs, 'photo', `${scene.id}: an effect is made of one photo`);
    if (scene.kind === 'remake') assert.equal(scene.needs, 'video', `${scene.id}: there is a video it is like`);
    if (scene.kind === 'film') assert.notEqual(scene.needs, 'footage', `${scene.id}: a film is made, not cut`);
  }
  assert.equal(templateScene({ cid: 'template/beat-cut', name: { en: 'Beat cut' } }).needs, 'pictures');
});

test('no kind and no topic is bare, whoever reads and whatever the day', () => {
  for (const day of DAYS) for (const language of languages) {
    const cards = cardsOn(day, language);
    for (const kind of KINDS) {
      if (kind === 'template') continue;
      const topics: readonly string[] = TOPICS[kind];
      for (const topic of topics) assert.ok(cards.some((scene) => scene.kind === kind && scene.topic === topic), `${kind}/${topic} in ${language} on ${day.toDateString()}`);
    }
  }
  assert.deepEqual(without(home, KINDS.flatMap((kind) => [`kind_${kind}`, `have_${kind}`, `brief_${kind}`, `about_${kind}`, `say_${kind}`])), []);
  assert.deepEqual(without(home, Object.values(TOPICS).flat().map((topic) => `topic_${topic}`).filter((name) => name !== 'topic_follow')), []);
});

test('the days a card is for', () => {
  assert.deepEqual(['2026-11-30', '2026-12-01', '2027-01-06', '2027-01-07'].map((day) => within(NEW_YEAR_DAYS, on(day))), [false, true, true, false]);
  assert.deepEqual(['2027-05-01', '2027-05-09', '2027-05-10'].map((day) => within({ from: 501, to: 509 }, on(day))), [true, true, false]);
  assert.equal(offered({ days: { ...NEW_YEAR_DAYS, only: true } }, on('2027-07-20')), false);
  assert.equal(offered({ days: NEW_YEAR_DAYS }, on('2027-07-20')), true, 'it can be made all year, and is the season\'s in its days');
});

test('New Year cards follow the home season, with ordinary reviews and templates available all year', () => {
  const template = templateScene({ cid: 'template/new-year', name: { en: 'New Year' } });
  for (const date of ['2026-11-30', '2026-12-01', '2026-12-25', '2027-01-01', '2027-01-06', '2027-01-07']) {
    const day = on(date);
    const active = date >= '2026-12-01' && date <= '2027-01-06';
    for (const scene of [sceneOf('my-year'), sceneOf('year-review'), template]) {
      assert.ok(offered(scene, day), scene.id);
      assert.equal(inSeason(scene, day), active, `${scene.id} on ${date}`);
    }
    for (const language of languages) {
      const cards = cardsOn(day, language);
      const wishes = cards.filter(({ id }) => id === 'new-year-wishes' || id === 'nengajo');
      assert.deepEqual(wishes.map(({ id }) => id), active ? [language === 'ja' ? 'nengajo' : 'new-year-wishes'] : []);
      assert.ok(!cards.some(({ id }) => id === 'spring-festival' || id === 'seollal'));
    }
  }
  assert.ok(cardsOn(on('2027-01-10'), 'zh-CN').some(({ id }) => id === 'spring-festival'));
});

test('Christmas cards stay off Chat in every language, including their former holiday dates', () => {
  const retired = ['christmas-card', 'santa-letter', 'santa-at-home', 'reyes-magos'];
  for (const language of languages) for (const day of [on('2026-11-20'), on('2026-12-25'), ...DAYS]) {
    assert.deepEqual(cardsOn(day, language).filter(({ id }) => retired.includes(id)), [], `${language} on ${day.toDateString()}`);
  }
});

test('a place\'s own custom stands where everyone\'s would, for those who read its language', () => {
  for (const scene of SCENES.filter((one) => one.instead)) {
    const [language] = Object.keys(scene.words) as Language[];
    const day = DAYS.find((one) => offered(scene, one));
    assert.ok(day, `${scene.id} is never offered on a day looked at here`);
    const theirs = cardsOn(day, language!).map(({ id }) => id);
    assert.ok(theirs.includes(scene.id) && !theirs.includes(scene.instead!), scene.id);
    const other = languages.find((one) => one !== language)!;
    assert.ok(!cardsOn(day, other).some(({ id }) => id === scene.id), `${scene.id} in ${other}`);
  }
});

test('the popular are in the order they are wanted: by need, by how fast that grows, and by the time of year', () => {
  for (const { id, want: [need, heat] } of SCENES) assert.ok(need >= 1 && need <= 100 && heat >= -1 && heat <= 1, `${id}: ${need}, ${heat}`);
  const card = (need: number, heat = 0, days?: Scene['days']): Pick<Scene, 'want' | 'days'> => ({ want: [need, heat], ...(days ? { days } : {}) });
  const [day, july] = [on('2026-12-16'), on('2027-07-20')];
  assert.ok(wanted(card(60, 0.5), day) > wanted(card(80), day), 'what rises fast goes before what is needed a little more');
  assert.ok(wanted(card(60, 0, NEW_YEAR_DAYS), day) > wanted(card(80), day) && wanted(card(60, 0, NEW_YEAR_DAYS), july) < wanted(card(80), july), 'the season\'s goes first in its season alone');
  assert.deepEqual([whyWanted(card(60, 0.5, NEW_YEAR_DAYS), day), whyWanted(card(60, 0.5, NEW_YEAR_DAYS), july), whyWanted(card(90, 0.1), day)], ['season', 'rising', 'always']);
  assert.deepEqual(without(home, ['why_season', 'why_rising']), []);
  for (const language of languages) {
    const first = byWanted(cardsOn(day, language), day).slice(0, 12);
    const seasonal = first.filter((scene) => inSeason(scene, day)).map(({ id }) => id);
    assert.ok(seasonal.includes('my-year') && seasonal.includes(language === 'ja' ? 'nengajo' : 'new-year-wishes'), `${language}: ${seasonal}`);
  }
});

test('among the popular is something to do whatever one starts with', () => {
  for (const day of DAYS) for (const language of languages) {
    const first = byWanted(cardsOn(day, language), day).slice(0, 12);
    for (const kind of ['edit', 'effect', 'film', 'remake'] as const) assert.ok(first.some((scene) => scene.kind === kind), `${kind} in ${language} on ${day.toDateString()}: ${first.map(({ id }) => id)}`);
  }
});

test('files brought with nothing said are shown cards that take them', () => {
  const brought: Record<Exclude<HeldAs, 'nothing'>, string[]> = { photo: ['a.jpg'], pictures: ['a.jpg', 'b.mp4'], footage: ['a.mp4'], sound: ['a.mp3'], file: ['a.pdf'] };
  for (const [as, names] of Object.entries(brought) as [keyof typeof brought, string[]][]) {
    const files = names.map((name) => ({ key: name, name, kind: heldKind(name), path: `/${name}`, file: null, url: null }));
    assert.equal(heldAs(files), as);
    for (const language of languages) {
      const cards = madeOf(cardsOn(DAYS[5]!, language), as, DAYS[5]!);
      assert.ok(cards.length >= 2, `${as} in ${language}: ${cards.length}`);
      for (const scene of cards) assert.equal(Object.values(placed(asksOf(scene), {}, files)).flat().length, files.length, `${scene.id} has no place for ${names}`);
    }
  }
  assert.deepEqual(madeOf(SCENES, 'nothing', DAYS[0]!), []);
  const ofOne = madeOf(SCENES, 'photo', DAYS[5]!);
  assert.equal(ofOne.findIndex((scene) => scene.needs === 'pictures') > ofOne.findLastIndex((scene) => scene.needs === 'photo'), true, 'what one photo is all it needs goes first');
});

test('what there is to choose is chosen already, and each choice has its words', () => {
  for (const id of Object.keys(PICKS) as PickId[]) assert.deepEqual(without(picks, [id, ...(id === 'language' ? [] : PICKS[id].map((choice) => `${id}_${choice}`))]), [], id);
  for (const scene of SCENES) for (const language of languages) {
    const first = pickedFirst(scene, language);
    for (const id of picksOf(scene)) assert.ok(choicesOf(id, language).includes(first[id]!), `${scene.id}: ${id} begins as ${first[id]}`);
    for (const id of Object.keys(scene.start ?? {})) assert.ok(picksOf(scene).includes(id as PickId), `${scene.id} begins with a ${id} there is no choosing`);
    if (scene.spread) assert.ok(scene.look, `${scene.id} is spread into looks it does not have`);
  }
  for (const language of languages) assert.ok(!choicesOf('language', language).includes(language), 'a video is never put into the language that is read already first');
  assert.equal(languageSaid('en', 'zh-CN'), new Intl.DisplayNames(['zh-CN'], { type: 'language' }).of('en'));
  assert.equal(languageSaid('fr', 'es'), 'Francés');
});

test('a sample has the shape of what will be made', () => {
  const film = { kind: 'film', shape: 'tall' } as const, effect = { kind: 'effect' } as const;
  assert.equal(ratioOf(film, {}), 9 / 16);
  assert.equal(ratioOf(film, { shape: 'square' }), 1, 'as it is picked');
  assert.equal(ratioOf(effect, {}, 4 / 3), 4 / 3, 'as the photo given is');
  assert.equal(ratioOf(effect, {}, 5), 16 / 9, 'no wider than a film is');
  assert.equal(ratioOf({ kind: 'edit', wide: true }, { shape: 'tall' }), 16 / 10, 'two beside each other');
});

test('a file with a name of its own is asked for by it everywhere', () => {
  assert.deepEqual(CALLED.flatMap((called) => without(home, ['ask_', 'drop_', 'fits_', 'pick_'].map((of) => of + called))), []);
  const called = new Set(SCENES.flatMap((scene) => scene.calls ?? []));
  assert.deepEqual(CALLED.filter((one) => !called.has(one)), [], 'one no card asks for');
  for (const scene of SCENES) if (scene.calls) assert.ok(asksOf(scene).some((ask) => ask !== 'line' && ask !== 'page'), `${scene.id} names a file it does not take`);
});

test('what is drawn of a card is there: its act, its pictures, and the words in it', () => {
  const sample = new URL('../components/chat-home/sample/', import.meta.url);
  const source = readFileSync(new URL('acts.tsx', sample), 'utf8'), frame = readFileSync(new URL('Sample.tsx', sample), 'utf8');
  const acts = new Set([...source.slice(source.indexOf('export const ACTS')).matchAll(/^ {2}(\w+): \(/gm)].map(([, act]) => act!));
  const pictures = new Set(readdirSync(new URL('pictures', sample)).flatMap((name) => (name.endsWith('.webp') ? [name.slice(0, -5)] : [])));
  const shown = new Set<string>();
  for (const { id, shows: [act, ...of] } of SCENES) {
    assert.ok(acts.has(act), `${id}: no act is called ${act}`);
    for (const name of of) { assert.ok(pictures.has(name), `${id}: no picture is called ${name}`); shown.add(name); }
  }
  const said = [...source.matchAll(/\b(?:say|said|ours)\('(\w+)'\)/g)].map(([, word]) => word!);
  assert.ok(said.length > 40);
  assert.deepEqual(without(drawn, said), []);
  const ofOurs = [...(/OF_OURS = new Set\(\[([^\]]*)\]/.exec(frame)?.[1] ?? '').matchAll(/'(\w+)'/g)].map(([, word]) => `own_${word}`);
  assert.ok(ofOurs.length > 5);
  assert.deepEqual(without(drawn, ofOurs), []);
  /* every picture is of some use */
  assert.deepEqual([...pictures].filter((name) => !shown.has(name) && !new RegExp(`'${name}'`).test(source)), []);
});

test('what a card gets wrong is said', () => {
  const card = (words: Scene['words'][Language], rest: Partial<Scene> = {}): Scene => ({ id: 'x', kind: 'film', topic: 'people', needs: 'line', want: [1, 0], shows: ['wishes'], ...rest, words: { 'zh-CN': words! } });
  assert.deepEqual(troubles(card(['一张卡', '做出来是这样', '谁', '小米']), 'zh-CN'), []);
  assert.match(troubles(card(['一张名字长得放不下去的卡片', '做出来是这样', '谁', '小米']), 'zh-CN').join(), /2 to 12/);
  assert.match(troubles(card(['一张卡', '你的照片动起来', '谁', '小米']), 'zh-CN').join(), /told to nobody/);
  assert.match(troubles(card(['一张卡', '做出来是这样。', '谁', '小米']), 'zh-CN').join(), /no full stop/);
  assert.match(troubles(card(['一张卡', '做出来是这样']), 'zh-CN').join(), /no name and example/);
  assert.match(troubles(card(['一张卡', '做出来是这样', '谁', '小米'], { needs: 'photo' }), 'zh-CN').join(), /never asked for/);
  assert.match(troubles(card(['一张卡', '做出来是这样', '谁', '例如小米']), 'zh-CN').join(), /someone could have written/);
  assert.match(troubles(card(['一张卡', '写好提示词', '谁', '小米']), 'zh-CN').join(), /word of the trade/);
});
