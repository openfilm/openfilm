// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = await mkdtemp(join(tmpdir(), 'openfilm-seen-'));
for (const [name, dir] of [['HOME', 'home'], ['SHARED_HOME', 'shared'], ['LIBRARY', 'projects'], ['SAVED', 'saved'], ['TRASH_DIR', 'trash']]) process.env[`OPENFILM_${name}`] = join(home, dir);
await mkdir(join(home, 'saved'), { recursive: true });
const { librarySeen, seenIn, seenLike, seenOf, seenThings, seenWords, thingsNamed } = await import('./library-seen.mjs');
const { catalogListing } = await import('./asset-library.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** A print: like another's as far as its numbers are. */
const print = (/** @type {number[]} */ ...numbers) => Buffer.from(new Int8Array(numbers)).toString('base64');
/** What was seen already, as it is kept, so that nothing has to be looked at. */
const SEEN = {
  'saved/IMG_1.jpg': { is: { beach: 82, ocean: 70, outdoor: 90, blue_sky: 88 }, p: print(100, 10, 0) },
  'saved/IMG_2.jpg': { is: { birthday_cake: 88, cake: 91, cake_regular: 91, candle: 60 }, p: print(0, 100, 10) },
  'saved/IMG_3.jpg': { is: { cat: 90, adult_cat: 88, animal: 93, feline: 90, sofa: 45 }, p: print(5, 0, 100) },
  'saved/IMG_4.jpg': { is: { train: 90, train_real: 88, sign: 60 }, says: 'OPEN 24 HOURS 营业中', p: print(-90, 5, 5) },
  'saved/IMG_5.jpg': { is: { ice_cream: 77, dessert: 80 }, p: print(0, -90, 20) },
  'saved/IMG_6.jpg': { is: { beach: 60, dog: 71, canine: 71 }, p: print(95, 20, 5) },
  'saved/MVI_7.mp4': { at: { sunset_sunrise: [[18000, 30000, 74]], beach: [[2000, 3000, 40], [14500, 23500, 86]], umbrella: [[5000, 9000, 55]] }, p: print(-100, 0, 40) },
};
/** @type {any[]} */
const FILES = Object.keys(SEEN).map((path, i) => ({ path, kind: path.endsWith('.mp4') ? 'video' : 'image', size: 1000 + i, mtime: 1_760_000_000_000 + i }));
writeFileSync(join(home, 'saved', '.openfilm-seen.json'), JSON.stringify({ version: 1, files: Object.fromEntries(FILES.map((file) => [file.path, { s: file.size, m: file.mtime, .../** @type {any} */ (SEEN)[file.path] }])) }));
const found = async (/** @type {string} */ q, lang = 'zh-CN') => (await seenIn(q, FILES, lang)).shown.map(({ path }) => path.replace(/^saved\/|\.\w+$/g, ''));

test('a photo is found by what is in it, a clip by the moment it is', async () => {
  assert.deepEqual(await seenIn('海边', FILES, 'zh-CN'), {
    shown: [{ path: 'saved/MVI_7.mp4', at: 14500, until: 23500, all: [[2000, 3000], [14500, 23500]] }, { path: 'saved/IMG_1.jpg' }, { path: 'saved/IMG_6.jpg' }],
    left: 0, of: 7,
  });
  /* all of it has to be there: at once, in a clip */
  assert.deepEqual((await seenIn('海边的日落', FILES, 'zh-CN')).shown, [{ path: 'saved/MVI_7.mp4', at: 18000, until: 23500, all: [[18000, 23500]] }]);
  assert.deepEqual(await found('海边的狗'), ['IMG_6']);
  assert.deepEqual(await found('猫 海边'), []);
  /* by a longer word it is in, and not by what nothing is called */
  assert.deepEqual(await found('生日'), ['IMG_2']);
  assert.deepEqual(await found('下雨的街道'), []);
  assert.deepEqual(await found('张三丰'), []);
  assert.deepEqual(await found('  '), []);
});

test('it is asked for in each language as it is said there: several words with one name, more than one of it, its accents left out', async () => {
  assert.deepEqual(await found('ice cream', 'en'), ['IMG_5']);
  assert.deepEqual(await found('ice', 'en'), []);
  assert.deepEqual(await found('a dog on the beach', 'en'), ['IMG_6']);
  assert.deepEqual(await found('beaches', 'en'), ['MVI_7', 'IMG_1', 'IMG_6']);
  assert.deepEqual(await found('umbr', 'en'), ['MVI_7'], 'as it is typed');
  assert.deepEqual(await found('rain', 'en'), [], 'no train');
  assert.deepEqual(await found('tarta de cumpleaños', 'es'), ['IMG_2']);
  assert.deepEqual(await found('tarta de cumpleanos', 'es'), ['IMG_2']);
  assert.deepEqual(await found('perro en la playa', 'es'), ['IMG_6']);
  assert.deepEqual(await found('ビーチの犬', 'ja'), ['IMG_6']);
  assert.deepEqual(await found('해변에서 강아지', 'ko'), ['IMG_6']);
  /* in another language than the app's too */
  assert.deepEqual(await found('cat'), ['IMG_3']);
  assert.deepEqual(await found('猫', 'en'), ['IMG_3']);
});

test('words that can be read in a picture find it, from where a word begins', async () => {
  assert.deepEqual(await found('open', 'en'), ['IMG_4']);
  assert.deepEqual(await found('营业'), ['IMG_4']);
  assert.deepEqual(await found('ours', 'en'), []);
});

test('what there is to look for is told in one\'s language, with how many show it and the clearest of them', async () => {
  const { words, left, of } = await seenWords(FILES, 'zh-CN');
  assert.deepEqual([left, of], [0, 7]);
  assert.deepEqual(words.find((one) => one.word === '海边'), { word: '海边', n: 3, path: 'saved/MVI_7.mp4', at: 14500 });
  /* nothing nearly every picture has, and not two words for the same photo */
  assert.deepEqual(words.filter((one) => ['天空', '蓝天', '动物', '户外'].includes(one.word)), []);
  assert.equal(words.filter((one) => one.path === 'saved/IMG_2.jpg').length, 1);
  assert.ok((await seenWords(FILES, 'ja')).words.some((one) => one.word === '海辺'));
  assert.ok((await seenWords(FILES, 'en')).words.some((one) => one.word === 'train'));
});

test('and what each shows, the surest first, things with one name as one', async () => {
  const { things, files, left, of } = await seenThings(FILES, 'zh-CN');
  assert.deepEqual([left, of], [0, 7]);
  const said = (/** @type {string} */ path) => (files[`saved/${path}`] ?? []).map((i) => things[i].word);
  assert.deepEqual(said('IMG_1.jpg'), ['海边', '海']);
  assert.deepEqual(said('IMG_6.jpg'), ['狗', '海边']);
  /* at its best in a clip */
  assert.deepEqual(said('MVI_7.mp4'), ['海边', '日落', '雨伞']);
  /* a cake and a cake of one kind, a cat and a grown one: once each, and both are asked for by it */
  assert.equal(new Set(said('IMG_2.jpg')).size, said('IMG_2.jpg').length);
  const cat = things.find((one) => one.word === '猫');
  assert.equal(cat?.dear, true);
  assert.ok(things.every((one) => one.id !== 'animal' && one.id !== 'sofa'));
  assert.ok((await seenThings(FILES, 'en')).things.some((one) => one.word === 'beach' && one.id === 'beach'));
});

test('of one of them, all it shows, by what each is called', async () => {
  const words = async (/** @type {string} */ path, lang = 'zh-CN') => (await seenOf(FILES, `saved/${path}`, lang)).things.map((one) => one.word);
  assert.deepEqual((await words('IMG_1.jpg')).slice(0, 2), ['海边', '海']);
  assert.deepEqual(await words('IMG_6.jpg', 'en'), ['dog', 'beach']);
  assert.equal(new Set(await words('IMG_3.jpg')).size, (await words('IMG_3.jpg')).length);
  assert.deepEqual(await seenOf(FILES, 'saved/nowhere.jpg', 'en'), { things: [], left: false });
});

test('those that look like one: a photo by itself, a clip by what is in it at that moment', async () => {
  assert.deepEqual((await seenLike('saved/IMG_1.jpg', FILES)).map((one) => one.path), ['saved/IMG_6.jpg', 'saved/MVI_7.mp4']);
  assert.deepEqual((await seenLike('saved/MVI_7.mp4', FILES, 16000)).map((one) => one.path), ['saved/IMG_1.jpg', 'saved/IMG_6.jpg']);
  assert.deepEqual(await seenLike('saved/nowhere.jpg', FILES), []);
});

test('a file moved or named anew is known as it was', async () => {
  const moved = FILES.map((file) => (file.path === 'saved/IMG_3.jpg' ? { ...file, path: 'saved/Cats/the cat.jpg' } : file));
  const { left, seen } = await librarySeen(moved);
  assert.equal(left, 0);
  assert.equal(seen.get('saved/Cats/the cat.jpg')?.is?.cat, 90);
  assert.equal(seen.has('saved/IMG_3.jpg'), false);
});

test('every language has a name for every thing', () => {
  const names = JSON.parse(readFileSync(fileURLToPath(new URL('../../library/seen-words.json', import.meta.url)), 'utf8'));
  const things = Object.keys(names['zh-CN']);
  /* and for each colour (library-colours.mjs) */
  assert.deepEqual([things.filter((thing) => thing.startsWith('color_')).length, things.length], [12, 1303 + 12]);
  for (const lang of ['zh-CN', 'es', 'ja', 'ko']) {
    assert.deepEqual(Object.keys(names[lang]).sort(), [...things].sort(), lang);
    for (const [thing, said] of Object.entries(names[lang])) assert.match(/** @type {string} */ (said), /^[^\s_|]\S*( [^\s_|]\S*)*$/, `${lang} ${thing}`);
  }
  /* in English most go by what the Mac calls them */
  assert.deepEqual(Object.keys(names.en).filter((thing) => !things.includes(thing)), []);
  const source = readFileSync(fileURLToPath(new URL('./library-seen.mjs', import.meta.url)), 'utf8');
  for (const list of ['WIDE', 'DEAR']) {
    const said = new RegExp(`const ${list} = new Set\\('([^']+)'`).exec(source)?.[1].split(' ') ?? [];
    assert.ok(said.length > 50, list);
    assert.deepEqual(said.filter((thing, i) => !things.includes(thing) || said.indexOf(thing) !== i), [], list);
  }
});

const mac = process.platform === 'darwin' ? spawnSync('ffmpeg', ['-version']).status !== 0 && 'ffmpeg is not installed' : 'only a Mac looks by itself';
test('a Mac looks at them by itself, one after another, and keeps what it saw', { skip: mac, timeout: 240_000 }, async () => {
  const pictures = fileURLToPath(new URL('../ui/src/components/chat-home/sample/pictures/', import.meta.url));
  const at = (/** @type {string} */ name) => join(home, 'saved', name);
  copyFileSync(join(pictures, 'beach.webp'), at('DSC_1.webp'));
  copyFileSync(join(pictures, 'latte.webp'), at('DSC_2.webp'));
  writeFileSync(at('DSC_3.jpg'), 'not a picture');
  /* four seconds of a beach, then four of a cake */
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-t', '4', '-i', join(pictures, 'beach.webp'), '-loop', '1', '-t', '4', '-i', join(pictures, 'cake.webp'),
    '-filter_complex', '[0]scale=640:480,setsar=1,fps=25[a];[1]scale=640:480,setsar=1,fps=25[b];[a][b]concat=n=2', '-pix_fmt', 'yuv420p', at('DSC_4.mp4')]);
  const files = async () => (await catalogListing('saved', 'all')).files.filter((file) => /DSC_/.test(file.path));
  /** @type {Awaited<ReturnType<typeof seenIn>>} */
  let now = { shown: [], left: 1, of: 0 };
  for (const end = Date.now() + 200_000; now.left && Date.now() < end;) { now = await seenIn('蛋糕', await files(), 'zh-CN'); if (now.left) await new Promise((done) => { setTimeout(done, 250); }); }
  assert.deepEqual([now.left, now.of], [0, 4]);
  const cake = now.shown.find((one) => one.path === 'saved/DSC_4.mp4');
  assert.ok(cake?.at !== undefined && Math.abs(cake.at - 4000) <= 1000, JSON.stringify(now.shown));
  const beach = (await seenIn('beach', await files(), 'en')).shown;
  assert.deepEqual(beach.map((one) => one.path).sort(), ['saved/DSC_1.webp', 'saved/DSC_4.mp4']);
  assert.ok(Number(beach.find((one) => one.at !== undefined)?.until) <= 5000, JSON.stringify(beach));
  assert.deepEqual((await seenIn('コーヒー', await files(), 'ja')).shown.map((one) => one.path), ['saved/DSC_2.webp']);
  /* the picture that is in the clip is like that moment of it */
  assert.equal((await seenLike('saved/DSC_1.webp', await files()))[0]?.path, 'saved/DSC_4.mp4');
  /* moved: it is not looked at again */
  await mkdir(at('Sea'));
  await rename(at('DSC_1.webp'), at('Sea/DSC_1.webp'));
  assert.deepEqual((await librarySeen(await files())).left, 0);
  /* what is on a disk that is away is not waited for */
  const away = [...await files(), { path: 'saved/Disk/DSC_9.jpg', kind: 'image', size: 5, mtime: 5 }];
  await librarySeen(away);
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal((await librarySeen(away)).left, 0);
});

test('a folder is for what can be seen only when all of its name says so, word for word', async () => {
  const isFor = async (/** @type {string} */ lang, /** @type {string[]} */ ...names) => Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await thingsNamed(name, lang)).map((set) => [...set].sort()[0]).join(' + ')])));
  assert.deepEqual(await isFor('zh-CN', '海边', '2025 海边', '日落的海边', '我的猫', '咖啡店拍摄', '生日', '猫'), { '海边': 'beach', '2025 海边': 'beach', '日落的海边': 'sunset_sunrise + beach', '我的猫': 'adult_cat', '咖啡店拍摄': 'coffee', '生日': 'birthday_cake', '猫': 'adult_cat' });
  /* 一天 is no sky, and what came from a phone is not of phones */
  for (const name of ['第一天', '京都旅行', '产品', '客户', '素材', '手机', '外婆家', '黑色', '2025', '']) assert.deepEqual(await thingsNamed(name, 'zh-CN'), [], name);
  assert.deepEqual(await isFor('en', 'Beach', 'My dogs 2025', 'Cat photos', 'Snow mountain'), { Beach: 'beach', 'My dogs 2025': 'dog', 'Cat photos': 'adult_cat', 'Snow mountain': 'snow + mountain' });
  for (const name of ['Day 1', 'Work', 'Trip to Kyoto', 'Client A', 'Phone', 'New folder']) assert.deepEqual(await thingsNamed(name, 'en'), [], name);
  assert.deepEqual([await isFor('es', 'Atardecer en la playa'), await isFor('ko', '고양이 사진'), await isFor('ja', '猫の写真')], [{ 'Atardecer en la playa': 'sunset_sunrise + beach' }, { '고양이 사진': 'adult_cat' }, { '猫の写真': 'adult_cat' }]);
});
