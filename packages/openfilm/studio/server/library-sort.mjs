// @ts-check
/**
 * Where the files that lie in no folder yet would go, and what those that only have a number could be called (studio/ui
 * components/library-page Sort). This computer thinks of it by itself: from when they were taken, what they show
 * (library-seen.mjs) and the films they are in. It says only what it is sure of, each with why, and is silent about the
 * rest; nothing is moved or named before the person presses it.
 *
 * What goes by one name (a photo with its raw file, a live photo with its clip) is one thing here: it goes to one place
 * and is given one name.
 */
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { catalogListing, filmsUsing } from './asset-library.mjs';
import { cleanName, readable } from './files.mjs';
import { activeFileSpace } from './file-spaces.mjs';
import { keepFact, keptFacts, libraryFacts } from './library-facts.mjs';
import { isOf, librarySeen, thingsNamed, wordsIn } from './library-seen.mjs';
import { listProjects } from './projects.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';

/** @typedef {import('./library-facts.mjs').Listed} Listed @typedef {import('./library-facts.mjs').Known} Known @typedef {import('./library-seen.mjs').Seen} Seen */
/**
 * `shoot`: taken with what is in there; `named`: it is called what they show (`word`); `like`: they look like what is in
 * there; `day`: taken one after another; `film`: all in the same film (`word`, its name).
 * @typedef {'shoot' | 'named' | 'like' | 'day' | 'film'} Why
 */
/** `to`: a folder there is; null: a new one, called `name`. @typedef {{ to: string | null, name: string, files: string[], why: { is: Why, word?: string }[] }} Home */
/** `name`: with its ending; `and`: the files that go by the same name as it, with theirs. @typedef {{ path: string, name: string, and?: [path: string, name: string][] }} Called */
/** One thing: the file it is told by, all that go by its name, when it was taken (0: not known for certain). @typedef {{ lead: Listed, all: Listed[], dir: string, when: number, seen?: Seen | undefined, print?: Print | undefined, length: number }} One */
/** @typedef {{ at: Int8Array, long: number }} Print */

/** Taken within this of what is in a folder, a file is of the same shoot. */
const SAME_SHOOT = 20 * 60e3;
/** A pause longer than this ends a shoot. */
const PAUSE = 3 * 3600e3;
/** So many of one shoot are worth a folder of their own, and so many of one film. */
const A_SHOOT = 3;
const A_FILM = 2;
/** How alike two pictures are when they are of the same thing, and when several are (library-seen `alike`; two different photos of a library stay under 0.75). */
const VERY_LIKE = 0.85;
const LIKE = 0.8;
/** How surely (of 100) a thing has to be seen to go by it, and one that nearly every picture has. */
const SURE = 60;
const SURE_OF_WIDE = 90;
/** So much of what speaks for a folder has to speak for the same one. */
const AGREED = 0.8;
/** A folder of so few days is of what happened then: what was taken on another day only looks like it. */
const DAYS = 5 * 86400e3;
/** Of a folder's pictures so many are looked at. */
const OF_A_FOLDER = 40;
/** So long is waited for what is still being read (ms): asked again, it is thought of anew. */
const PATIENCE = 3000;
/** No more than so many are thought of at a time, the newest: more once those are put away. */
const AT_A_TIME = 600;

const ASIDE = /^saved\/OpenFilm (Brands|Packs)\//;
/** What a camera or a phone calls its files: the file's own time is when it was taken. */
const SHOT = /^(IMG|_?MG_|_?DS[CF]|DSCN|GOPR|G[HX]\d|DJI|MVI|MOV|VID|PXL|HDR|[CPR]\d{4}|\d{8}[_-]\d{6})/i;
/**
 * A name nobody gave: a camera's, a phone's or a messenger's own with a number, or a date and a time, and nothing more.
 * 1.jpg, 2.jpg are someone's order, and `DSC_0012-Edit` was worked on: both stay.
 */
const NUMBERED = /^(?:(?:img|_?mg|_?dsc[fn]?|gopr|g[hx]|dji|mvi|mov|vid|pxl|hdr|pano|burst|[cpr]|mmexport|微信(?:图片|视频)|whatsapp (?:image|video)|screen ?shot|screen recording|截屏|屏幕截图|录屏)[\s_-]*e?(?=\d)|(?=\d{8}[_-]?\d{4}))(?:\d|[\s_.:()~-]|at|am|pm|上午|下午)*$/i;

const nameIn = (/** @type {string} */ path) => path.slice(path.lastIndexOf('/') + 1);
const dirOf = (/** @type {string} */ path) => path.slice(0, path.lastIndexOf('/'));
const stemOf = (/** @type {string} */ name) => name.replace(/\.[^.]*$/, '');
const pictured = (/** @type {Listed} */ file) => file.kind === 'image' || file.kind === 'video';

/** @type {WeakMap<Seen, Print>} */
const prints = new WeakMap();
/** @param {Seen | undefined} seen @returns {Print | undefined} */
function printOf(seen) {
  if (!seen?.p) return undefined;
  let print = prints.get(seen);
  if (!print) {
    const bytes = Buffer.from(seen.p, 'base64');
    const at = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length);
    print = { at, long: Math.sqrt(at.reduce((sum, v) => sum + v * v, 0)) };
    prints.set(seen, print);
  }
  return print;
}
/** @param {Print} a @param {Print} b */
function likeness(a, b) {
  if (!a.long || !b.long || a.at.length !== b.at.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.at.length; i += 1) dot += a.at[i] * b.at[i];
  return dot / (a.long * b.long);
}

/** The files as things, each told by its picture. @param {readonly Listed[]} files @param {Map<string, Known>} known @param {Map<string, Seen>} seen @returns {One[]} */
function thingsAmong(files, known, seen) {
  /** @type {Map<string, Listed[]>} */
  const by = new Map();
  for (const file of files) { const key = stemOf(file.path).toLowerCase(); const list = by.get(key); if (list) list.push(file); else by.set(key, [file]); }
  return [...by.values()].map((all) => {
    const lead = all.find((file) => file.kind === 'image' && seen.get(file.path)?.p) ?? all.find((file) => seen.get(file.path)?.p) ?? all.find(pictured) ?? all[0];
    const facts = known.get(lead.path);
    const its = seen.get(lead.path);
    return { lead, all, dir: dirOf(lead.path), when: facts?.t ?? (SHOT.test(nameIn(lead.path)) && pictured(lead) ? lead.mtime : 0), seen: its, print: printOf(its), length: facts?.d ?? 0 };
  });
}

/**
 * The folder most of what speaks (`votes`) speaks for; of a trip with a folder a day, the trip. Null: they do not agree.
 * @param {Map<string, number>} votes @param {ReadonlySet<string>} folders @returns {string | null}
 */
function agreed(votes, folders) {
  const all = [...votes.values()].reduce((sum, n) => sum + n, 0);
  let up = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  for (; folders.has(up); up = dirOf(up)) if ([...votes].reduce((sum, [dir, n]) => sum + (dir === up || dir.startsWith(`${up}/`) ? n : 0), 0) >= all * AGREED) return up;
  return null;
}

/** @param {readonly One[]} placed taken at a known time, in order @param {number} when */
function around(placed, when) {
  let [from, to] = [0, placed.length];
  while (from < to) { const mid = (from + to) >> 1; if (placed[mid].when < when - SAME_SHOOT) from = mid + 1; else to = mid; }
  /** @type {Map<string, number>} */
  const votes = new Map();
  for (let i = from; i < placed.length && placed[i].when <= when + SAME_SHOOT; i += 1) votes.set(placed[i].dir, (votes.get(placed[i].dir) ?? 0) + 1);
  return votes;
}

/** Whether one shows all that a folder is named after. @param {One} one @param {readonly Set<string>[]} things @returns {string | null} the thing it goes by */
function showsNamed(one, things) {
  const its = new Map(isOf(one.seen ?? /** @type {Seen} */ ({ s: 0, m: 0 }), one.length).map((is) => [is.thing, is]));
  /** @type {string | null} */
  let by = null;
  for (const set of things) {
    const best = [...set].flatMap((thing) => its.get(thing) ?? []).filter((is) => is.sure >= (is.wide ? SURE_OF_WIDE : SURE)).sort((a, b) => b.sure - a.sure)[0];
    if (!best) return null;
    by ??= best.thing;
  }
  return by;
}

/* ── what they are called ──────────────────────────────────────────────── */

/**
 * Things that go together as one: of these the first that is seen about as surely as any is said, and only one. So a kind
 * comes before what it is a kind of (an avocado is said, not fruit), but for dogs, whose breed is guessed at.
 */
const ALIKE = [
  'birthday_cake wedding_cake cheesecake cupcake cake cake_regular candy candy_other', 'beach shore ocean sand', 'crosswalk alley street storefront', 'cityscape skyscraper tower', 'train_station train_real train railroad track_rail',
  'streetcar tramway railroad', 'sailboat cruise_ship yacht boat harbour', 'sportscar car suv jeep convertible', 'snowman skiing snowboarding snow blizzard', 'sneaker shoes', 'fireplace fire flame',
  'margarita mojito martini cocktail red_wine white_wine sparkling_wine wine beer', 'wedding_dress bride groom wedding ceremony', 'concert singer performance crowd', 'kitten cat adult_cat', 'coffee coffee_bean', 'forest jungle ferns evergreen',
  'sunflower rose tulip lily orchid daisy carnation chrysanthemum dahlia daffodil marigold bouquet blossom flower_arrangement flower', 'night_sky moon', 'waterfall river', 'lightning thunderstorm storm', 'laptop computer_monitor computer_keyboard computer',
  'mountain cliff canyon', 'garden greenhouse', 'library bookshelf book', 'escalator stairs', 'pizza pepperoni', 'guitar ukulele', 'lantern lamp lamppost', 'ramen spaghetti pasta soup', 'bagel croissant white_bread bread', 'steak sausage bacon grilled_chicken fried_chicken meat',
  'avocado banana strawberry blueberry raspberry blackberry cranberry cherry grape peach pear apple mango papaya pineapple watermelon cantaloupe honeydew melon lemon lime oranges grapefruit mandarine citrus_fruit kiwi coconut pomegranate fig lychee durian persimmon apricot plum nectarine guava passionfruit starfruit berry fruit',
  'tomato carrot broccoli cucumber corn potato pumpkin eggplant bell_pepper onion garlic lettuce spinach asparagus cauliflower mushroom radish beet celery zucchini pepper_veggie vegetable', 'sushi lobster crab oyster salmon shellfish_prepared shellfish seafood',
  'dog retriever poodle corgi bulldog husky beagle collie pug chihuahua dachshund pomeranian terrier spaniel german_shepherd australian_shepherd sheepdog hound bichon malamute schnauzer rottweiler doberman dalmatian greyhound pitbull mastiff setter vizsla weimaraner newfoundland saint_bernard bernese_mountain jack_russell_terrier basenji basset ridgeback irish_wolfhound malinois',
  'penguin peacock flamingo owl swan parrot parakeet cockatoo eagle gull pigeon hummingbird bird',
].map((line) => line.split(' '));
const NEARLY = 12;
/** What stands in a picture, or is worn in it, and is not what it is of; and what no picture is called on a guess. */
const BESIDE = new Set(('lamp lamppost light_bulb armchair sofa chaise bench cabinet closet curtain pillow bedding vase washbasin suit necktie bowtie jacket jeans hoodie scarf gown sunglasses backpack purse handbag jug bucket cord clock banner street_sign '
  + 'license_plate rim tire wheel roof deck railroad track_rail stairs portal crate basket_container straw_drinking nightclub casino hospital grave toilet_seat syringe cigarette cigar smoking_item diaper crutch wheelchair skull skeleton swimsuit sunbathing tattoo').split(' '));
/** How surely the first of a name has to be seen, and one that people do not look for. */
const SAID = 66;
const SAID_OF_LITTLE = 72;

/** What one is of, in two words at the most; '' when it can not be said. @param {One} one @param {(thing: string) => string} word */
export function saidOf(one, word) {
  if (!one.seen) return '';
  const its = isOf(one.seen, one.length).filter(({ thing, sure, wide }) => !wide && !BESIDE.has(thing) && sure >= SURE);
  const sure = new Map(its.map((is) => [is.thing, is.sure]));
  /** @type {string[]} */
  const said = [];
  const gone = new Set();
  const worth = (/** @type {typeof its[number]} */ is) => is.sure + (is.dear ? 10 : 0);
  for (const is of [...its].sort((a, b) => worth(b) - worth(a))) {
    if (gone.has(is.thing) || (said.length ? !is.dear : is.sure < (is.dear ? SAID : SAID_OF_LITTLE))) continue;
    const kin = ALIKE.filter((list) => list.includes(is.thing));
    const own = kin[0]?.find((thing) => (sure.get(thing) ?? 0) >= is.sure - NEARLY) ?? is.thing;
    for (const list of kin) for (const thing of list) gone.add(thing);
    const name = word(own);
    if (said.some((had) => had.includes(name) || name.includes(had))) continue;
    said.push(name);
    if (said.length === 2) break;
  }
  const all = said.join(' ');
  return all.charAt(0).toLocaleUpperCase() + all.slice(1);
}

/** The first of a name that is free: 海边, 海边 2, 海边 3. @param {string} stem @param {Set<string>} taken small letters */
function free(stem, taken) {
  let name = stem;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${stem} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

/**
 * What those that only have a number could be called, in the order they were taken.
 * @param {readonly One[]} all @param {readonly One[]} numbered @param {(thing: string) => string} word @returns {Called[]}
 */
function calledAnew(all, numbered, word) {
  const now = new Set(numbered.map((one) => one.lead.path));
  /** @type {Map<string, Set<string>>} the names there are, folder by folder */
  const taken = new Map();
  const in_ = (/** @type {string} */ dir) => { let names = taken.get(dir); if (!names) taken.set(dir, names = new Set()); return names; };
  for (const one of all) if (!now.has(one.lead.path)) in_(one.dir).add(stemOf(nameIn(one.lead.path)).toLowerCase());
  return [...numbered].sort((a, b) => (a.when || a.lead.mtime) - (b.when || b.lead.mtime) || a.lead.path.localeCompare(b.lead.path, undefined, { numeric: true })).flatMap((one) => {
    const said = cleanName(saidOf(one, word));
    if (!said) return [];
    const stem = free(said, in_(one.dir));
    const as = (/** @type {Listed} */ file) => stem + nameIn(file.path).slice(stemOf(nameIn(file.path)).length);
    const rest = one.all.filter((file) => file !== one.lead);
    return [{ path: one.lead.path, name: as(one.lead), ...(rest.length ? { and: rest.map((file) => /** @type {[string, string]} */ ([file.path, as(file)])) } : {}) }];
  });
}

/* ── where they go ─────────────────────────────────────────────────────── */

/** @typedef {{ top: string, lang: string, word: (thing: string) => string, films: ReadonlyMap<string, readonly string[]>, filmName: (id: string) => string, named: ReadonlyMap<string, Set<string>[]>, now?: number }} About */

/**
 * @param {readonly One[]} loose @param {readonly One[]} placed what lies in the folders they may go to
 * @param {readonly string[]} folders those, the empty ones too @param {About} about @returns {Promise<Home[]>}
 */
async function homesFor(loose, placed, folders, { top, lang, word, films, filmName, named, now = Date.now() }) {
  /** @type {Map<string, Home>} */
  const homes = new Map();
  const put = (/** @type {One} */ one, /** @type {string | null} */ to, /** @type {string} */ name, /** @type {Why} */ is, /** @type {string} */ said = '') => {
    const at = to ?? folders.find((path) => path.toLowerCase() === `${top}/${name}`.toLowerCase()) ?? null;
    const key = at ?? `+${name.toLowerCase()}`;
    let home = homes.get(key);
    if (!home) homes.set(key, home = { to: at, name: at ? nameIn(at) : name, files: [], why: [] });
    home.files.push(...one.all.map((file) => file.path));
    if (!home.why.some((why) => why.is === is && (why.word ?? '') === said)) home.why.push({ is, ...(said ? { word: said } : {}) });
  };
  const there = new Set(folders);
  const timed = placed.filter((one) => one.when).sort((a, b) => a.when - b.when);
  /** @type {Map<string, One[]>} */
  const looks = new Map();
  for (const one of placed) if (one.print) { const list = looks.get(one.dir); if (list) list.push(one); else looks.set(one.dir, [one]); }
  /* of a folder with more, some from its beginning to its end */
  for (const [dir, list] of looks) if (list.length > OF_A_FOLDER) looks.set(dir, Array.from({ length: OF_A_FOLDER }, (_, i) => list[Math.floor((i * list.length) / OF_A_FOLDER)]));

  /** From when until when the pictures of a folder were taken. @type {Map<string, [number, number]>} */
  const spans = new Map();
  for (const { dir, when } of timed) { const span = spans.get(dir); if (span) span[1] = when; else spans.set(dir, [when, when]); }
  const anotherTime = (/** @type {One} */ one, /** @type {string} */ dir) => { const span = spans.get(dir); return Boolean(one.when && span && span[1] - span[0] < DAYS && (one.when < span[0] - DAYS / 2 || one.when > span[1] + DAYS / 2)); };

  /** @type {One[]} */
  const rest = [];
  let last = performance.now();
  for (const one of loose) {
    /* others have their turn */
    if (performance.now() - last > 12) { await new Promise((done) => { setImmediate(done); }); last = performance.now(); }
    const shoot = one.when ? agreed(around(timed, one.when), there) : null;
    if (shoot) { put(one, shoot, '', 'shoot'); continue; }
    /* how much each folder's likest looks like it */
    const near = one.print ? [...looks].flatMap(([dir, list]) => {
      const how = list.map((other) => likeness(/** @type {Print} */ (one.print), /** @type {Print} */ (other.print))).sort((a, b) => b - a).slice(0, 3);
      return how[0] >= 0.6 ? [{ dir, how }] : [];
    }).sort((a, b) => b.how[0] - a.how[0]) : [];
    const goes = [...named].flatMap(([dir, things]) => { const by = showsNamed(one, things); return by ? [{ dir, by }] : []; });
    /* two folders of that name: the one with more like it in it */
    const best = goes.length > 1 ? near.filter(({ dir }) => goes.some((go) => go.dir === dir)) : [];
    const go = goes.length === 1 ? goes[0] : best.length && best[0].how[0] - (best[1]?.how[0] ?? 0) >= 0.08 ? goes.find(({ dir }) => dir === best[0].dir) : undefined;
    if (go) { put(one, go.dir, '', 'named', word(go.by)); continue; }
    const [first, second] = near;
    if (first && (first.how[0] >= VERY_LIKE || first.how[1] >= LIKE) && first.how[0] - (second?.how[0] ?? 0) >= 0.08 && !anotherTime(one, first.dir)) { put(one, first.dir, '', 'like'); continue; }
    rest.push(one);
  }

  /* one after another, with no long pause: a shoot that has no folder yet */
  /** @type {Set<One>} */
  const done = new Set();
  /** @type {One[]} */
  let run = [];
  const close = () => {
    if (run.length >= A_SHOOT) {
      const day = new Date(run[0].when);
      const date = new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', ...(day.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) }).format(day);
      /** @type {Map<string, number>} */
      const shown = new Map();
      for (const one of run) for (const said of new Set(isOf(one.seen ?? /** @type {Seen} */ ({ s: 0, m: 0 }), one.length).filter(({ sure, wide }) => !wide && sure >= SURE).map(({ thing }) => word(thing)))) shown.set(said, (shown.get(said) ?? 0) + 1);
      const most = [...shown].sort((a, b) => b[1] - a[1])[0];
      const name = cleanName(most && most[1] >= run.length / 2 && most[1] > 1 ? `${date} ${most[0]}` : date);
      for (const one of run) { put(one, null, name, 'day'); done.add(one); }
    }
    run = [];
  };
  for (const one of rest.filter((each) => each.when).sort((a, b) => a.when - b.when)) {
    if (run.length && one.when - run[run.length - 1].when > PAUSE) close();
    run.push(one);
  }
  close();

  /* what is left and is in the same film */
  /** @type {Map<string, One[]>} */
  const by = new Map();
  for (const one of rest) {
    if (done.has(one)) continue;
    const its = new Set(one.all.flatMap((file) => films.get(file.path) ?? []));
    if (its.size === 1) { const [id] = its; by.set(id, [...(by.get(id) ?? []), one]); }
  }
  for (const [id, list] of by) {
    const name = cleanName(filmName(id));
    if (list.length >= A_FILM && name) for (const one of list) put(one, null, name, 'film', name);
  }
  return [...homes.values()].sort((a, b) => Number(!a.to) - Number(!b.to) || b.files.length - a.files.length);
}

/* ── asked for ─────────────────────────────────────────────────────────── */

/**
 * Those of them that only have a number. Never one in a folder that is only pointed at: its files are someone's
 * originals, and what else has them open knows them by their names. @param {readonly One[]} all @param {readonly string[]} pointed
 */
const numberedOnes = (all, pointed) => all.filter(({ lead }) => pictured(lead) && NUMBERED.test(stemOf(nameIn(lead.path))) && !pointed.some((at) => lead.path.startsWith(`${at}/`) || lead.path === at));

/** What was thought of last, and all that it was thought of from. @type {{ of: string, homes: Home[], names: Called[], later: number } | null} */
let thought = null;

/**
 * What the library thinks of: `homes` for what lies in no folder, or in the one things land in when nobody says where
 * (`inbox`); `names` for what only has a number, and `later`, how many more of those it has not looked at yet. `left` of
 * `of`: all the pictures it has not. `wait`: once more of them are; `look` false: by what is known already.
 * @param {{ lang?: string, inbox?: string, wait?: boolean, look?: boolean }} [o]
 * @returns {Promise<{ homes: Home[], names: Called[], later: number, left: number, of: number }>}
 */
export async function librarySorted({ lang = 'en', inbox = '', wait = false, look: looks = true } = {}) {
  const root = await libraryRoot();
  const { top, owns } = await activeFileSpace(root);
  const listing = await catalogListing('saved', 'all');
  // The visual index uses the full list to detect removed files. Only narrow its candidates.
  const every = /** @type {Listed[]} */ (listing.files);
  let look = await librarySeen(every, undefined, looks);
  for (let i = 0, had = look.left; wait && looks && look.left && had - look.left < 20 && i < 12; i += 1) { await new Promise((done) => { setTimeout(done, 400); }); look = await librarySeen(every); }
  const files = every.filter((file) => owns(file.path) && !ASIDE.test(file.path) && !file.saved);
  /* when each was taken: what was only moved or named anew is known already, and what just came in is waited for */
  const facts = await libraryFacts(every, PATIENCE, Object.keys(listing.links));
  const [known, films] = [await keptFacts(files), await filmsUsing(listing.catalog.items)];
  const from = createHash('sha1').update(JSON.stringify([lang, top, inbox, look.seen.size, films, listing.dirs, new Date().getFullYear()]));
  for (const file of files) { const one = known.get(file.path); from.update(`${file.path}\0${file.size}\0${file.mtime}\0${one?.t}\0${one?.f}\n`); }
  const of = from.digest('hex');
  if (thought?.of !== of) {
    const pointed = Object.keys(listing.links).filter(owns);
    /* one pointed at takes them when it is there, and on the library's own disk: to another they would only be copied */
    const disk = (await stat(root)).dev;
    const shut = (await Promise.all(pointed.map(async (path) => ((await stat(readable(root, libraryRel(path))).catch(() => null))?.dev === disk ? '' : path)))).filter(Boolean);
    const open = (/** @type {string} */ dir) => owns(dir) && dir !== top && dir !== inbox && !ASIDE.test(`${dir}/`) && !shut.some((path) => dir === path || dir.startsWith(`${path}/`));
    const all = thingsAmong(files, known, look.seen);
    const word = await wordsIn(lang);
    /* one that lies in a folder too is there already (library-looks.mjs tells of files kept twice) */
    const twice = new Set(all.filter((one) => open(one.dir)).flatMap((one) => known.get(one.lead.path)?.f ?? []));
    const loose = all.filter((one) => (one.dir === top || one.dir === inbox) && !twice.has(known.get(one.lead.path)?.f ?? '')).sort((a, b) => b.lead.mtime - a.lead.mtime).slice(0, AT_A_TIME);
    const folders = (listing.dirs ?? []).filter(open);
    /** @type {Map<string, Set<string>[]>} */
    const named = new Map();
    if (loose.length) for (const dir of folders) { const things = await thingsNamed(nameIn(dir), lang); if (things.length) named.set(dir, things); }
    const projects = new Map((loose.some((one) => films[one.lead.path]) ? await listProjects() : []).map((project) => [project.id, project.name]));
    const homes = loose.length ? await homesFor(loose, all.filter((one) => open(one.dir)), folders, { top, lang, word, films: new Map(Object.entries(films)), filmName: (id) => projects.get(id) ?? '', named }) : [];
    const numbered = numberedOnes(all, pointed);
    /* that its own time is when it was taken is known by its name alone: kept with it, for it may go by another next */
    for (const { lead, when } of numbered) if (when && !known.get(lead.path)?.t) keepFact(lead, { t: when });
    thought = { of, homes, names: calledAnew(all, numbered, word), later: look.left ? numbered.filter((one) => !one.seen).length : 0 };
  }
  return { homes: thought.homes, names: thought.names, later: thought.later, left: Math.max(look.left, facts.left), of: look.of };
}
