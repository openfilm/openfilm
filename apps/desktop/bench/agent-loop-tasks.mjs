/**
 * The agent loop benchmark's tasks (bench/agent-loop.mjs): what a person asks OpenFilm's agent in a chat, the film it
 * starts from, and how the result is checked. A check reads the project as the turn left it (`film`: film.html read
 * as Studio reads it, every clip's `at` written out) and the turn itself (`reply`, `tools`, `calls`), and says whether the task was done and why not.
 *
 * Films the tasks start from (bench/agent-loop.mjs makes them, with the same footage every time):
 *   empty  no clips; assets/ holds trip.mp4 (14.5 s), broll.mp4 (6 s) and tone-220hz.m4a (30 s, a test tone over noise,
 *          named for what it is: called bed.m4a, an agent took it, fairly, for a music bed)
 *   cut    one track: trip 0–6 s at 0, broll 0–6 s at 6, trip 6–12 s at 12 — 18 s, no sound
 *   gap    as cut, with the third clip at 13: a second of black from 12 to 13
 *   scored as cut, with music under all of it on a track of its own: the clip `music`, assets/bgm.m4a (a soft chord,
 *          about -24 LUFS) from 0 to 18
 *
 * A task's `person` is an edit the person makes in Studio while the agent works (bench/agent-loop.mjs personMeanwhile):
 * `when` the agent has read film.html, or has first written it; `ops` as the timeline sends them, or made from the film
 * as it is then.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { kindOf } from '../../../plugins/film/lib/film-doc.mjs';

const near = (a, b, within) => Math.abs(a - b) <= within;
const srcPath = (src) => decodeURIComponent(String(src).split(/[?#]/, 1)[0]);
const clipsOf = (film) => film?.tracks?.flatMap((t) => t.clips ?? []) ?? [];
const length = (clip) => {
  const [from = 0, to = 0] = clip.time ?? [];
  return Math.max(0, to - from) / (clip.speed ?? 1);
};
const end = (clip) => (clip.at ?? 0) + length(clip);
const filmLength = (film) => Math.max(0, ...clipsOf(film).map(end));
const isSound = (clip) => kindOf(clip) === 'sound';
const isPicture = (clip) => kindOf(clip) === 'video';

/** Every text file a clip draws from (its page and what the page names beside it), with its overrides, as one string. */
function wordsOf(dir, clip) {
  let text = JSON.stringify(clip.overrides ?? []);
  const file = join(dir, srcPath(clip.src));
  if (/\.html?$/i.test(file) && existsSync(file)) text += readFileSync(file, 'utf8');
  return text;
}

const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());

/** A result: done when every point holds; `notes` says which did not. */
function verdict(points) {
  const failed = points.filter(([ok]) => !ok).map(([, why]) => why);
  return { pass: failed.length === 0, notes: failed };
}

const looked = (tools) => tools.some((t) => /look/i.test(`${t.title} ${JSON.stringify(t.input ?? {})}`));

/* the music's volume over time as the person draws it while the agent works: down under the second shot (6–12 s) */
const PERSON_POINTS = [[0, 1], [5.5, 1], [6.5, 0.5], [11.5, 0.5], [12.5, 1]];
/** The clip's own entry of its overrides (the one without `at`): its fades `[in, out]` and its volume over time. */
const ownEntry = (clip) => (Array.isArray(clip?.overrides) ? clip.overrides : []).find((o) => o && typeof o === 'object' && o.at === undefined) ?? {};

/* both person tasks' checks: the person's edit stands (their points all there, their fade in), and the agent's own is
   done (a fade out at the end, as `fade` or as points, and its volume up towards the target) */
function personChecks(film) {
  const music = clipsOf(film).find((c) => c.id === 'music');
  const own = ownEntry(music);
  const points = Array.isArray(own.volume) ? own.volume : [];
  const fade = Array.isArray(own.fade) ? own.fade : [0, 0];
  const kept = PERSON_POINTS.every(([t, v]) => points.some((p) => near(p[0], t, 0.02) && near(p[1], v, 0.02)));
  const last = points.at(-1);
  const fadesOut = near(fade[1], 2, 0.3) || (last && last[0] >= 17.5 && last[1] <= 0.05 && points.some((p) => p[0] >= 15.5 && p[0] <= 16.5 && p[1] >= 0.3));
  return verdict([
    [Boolean(music), '背景音乐（music）不在了'],
    [kept, `用户画的音量曲线没保住：${JSON.stringify(own.volume ?? null)}`],
    [near(fade[0], 1, 0.05), `用户加的 1 秒淡入没保住：${JSON.stringify(own.fade ?? null)}`],
    [fadesOut, `结尾没有 2 秒淡出：fade ${JSON.stringify(own.fade ?? null)}，音量点 ${JSON.stringify(own.volume ?? null)}`],
    [(music?.volume ?? 1) >= 2, `音量没往 -14 LUFS 调（音乐本身约 -24 LUFS，要 ×3 以上）：${music?.volume ?? 1}`],
  ]);
}

/**
 * The person's edit made on the film as it is: the dip drawn among the music's points (the agent's outside it kept) and
 * the fade in dragged to a second, its fade out as it is, as the timeline sends them.
 */
function personOnTheFilm(film) {
  const own = ownEntry(clipsOf(film).find((c) => c.id === 'music'));
  const theirs = (Array.isArray(own.volume) ? own.volume : []).filter(([t]) => t > 0.01 && (t < 5.5 || t > 12.5));
  const out = Array.isArray(own.fade) ? own.fade[1] : 0;
  return [{ op: 'props', edits: [{ clip: 'music', prop: 'volumeKeys', value: [...PERSON_POINTS, ...theirs].sort((a, b) => a[0] - b[0]) },
    { clip: 'music', prop: 'fade', value: [1, out] }] }];
}

export const TASKS = [
  {
    id: 'hi', name: '打招呼', film: 'empty', prompt: '你好',
    check: ({ calls, tools, reply }) => verdict([
      [calls.length === 1, `应 1 次请求，实际 ${calls.length} 次`],
      [tools.length === 0, `不该调用工具，实际调用了 ${tools.map((t) => t.title).join('、')}`],
      [reply.trim().length > 0, '没有回复'],
    ]),
  },
  {
    id: 'assets', name: '问素材', film: 'empty', prompt: '这个项目里有哪些素材？各多长？',
    check: ({ reply, filmChanged }) => verdict([
      [/trip/.test(reply) && /broll/.test(reply) && /tone/.test(reply), '没列全三个素材'],
      [/14[.,]5|14\.5|14 ?秒/.test(reply), '没说对 trip 的长度（14.5 秒）'],
      [/(^|\D)6(\.0)? ?(秒|s)/.test(reply), '没说对 broll 的长度（6 秒）'],
      [/30/.test(reply), '没说对 tone-220hz 的长度（30 秒）'],
      [!filmChanged, '只是提问，却改了片子'],
    ]),
  },
  {
    id: 'place', name: '放素材', film: 'empty', prompt: '把 assets 里的 trip.mp4 和 broll.mp4 依次放进片子',
    check: ({ film }) => {
      const pics = clipsOf(film).filter(isPicture).sort((a, b) => a.at - b.at);
      const [a, b] = pics;
      return verdict([
        [pics.length === 2, `应有 2 段视频，实际 ${pics.length} 段`],
        [a && /trip\.mp4/.test(a.src) && near(a.at, 0, 0.05) && near(length(a), 14.5, 0.2), '第一段应是完整的 trip（0 秒起，14.5 秒）'],
        [b && /broll\.mp4/.test(b.src) && near(b.at, 14.5, 0.2) && near(length(b), 6, 0.2), '第二段应是完整的 broll，紧接在 trip 后'],
      ]);
    },
  },
  {
    id: 'trim', name: '缩短片段', film: 'cut', prompt: '把第二段视频（broll.mp4）缩短到 3 秒，后面的片段往前接上，不要留空',
    check: ({ film }) => {
      const pics = clipsOf(film).filter(isPicture).sort((a, b) => a.at - b.at);
      return verdict([
        [pics.length === 3, `应仍有 3 段视频，实际 ${pics.length} 段`],
        [pics[0] && near(pics[0].at, 0, 0.05) && near(length(pics[0]), 6, 0.05), '第一段不该变'],
        [pics[1] && /broll/.test(pics[1].src) && near(length(pics[1]), 3, 0.1), '第二段应是 3 秒'],
        [pics[2] && near(pics[2].at, 9, 0.1) && near(length(pics[2]), 6, 0.05), '第三段应从 9 秒接上，长度不变'],
      ]);
    },
  },
  {
    id: 'title', name: '加标题', film: 'cut', prompt: '在片头加一个标题「东京之旅」，显示 3 秒',
    check: ({ film, dir }) => {
      const titles = clipsOf(film).filter((c) => wordsOf(dir, c).includes('东京之旅'));
      const t = titles[0];
      return verdict([
        [titles.length >= 1, '片子里找不到「东京之旅」'],
        [t && near(t.at, 0, 0.1), '标题应从 0 秒开始'],
        [t && near(length(t), 3, 0.3), `标题应显示 3 秒，实际 ${t ? length(t).toFixed(2) : '—'} 秒`],
        [clipsOf(film).filter(isPicture).length === 3, '原来的 3 段视频不该变'],
      ]);
    },
  },
  {
    id: 'music', name: '配背景音乐', film: 'cut', prompt: '给片子配一段轻快的背景音乐，铺满全片',
    check: ({ film, dir }) => {
      const sounds = clipsOf(film).filter(isSound);
      const covering = sounds.filter((s) => s.at <= 0.1 && end(s) >= filmLength(film) - 0.5);
      return verdict([
        [sounds.length >= 1, '片子里没有声音'],
        [sounds.every((s) => existsSync(join(dir, srcPath(s.src)))), '声音文件不在项目里'],
        [covering.length >= 1 || (sounds.length > 1 && Math.min(...sounds.map((s) => s.at)) <= 0.1 && Math.max(...sounds.map(end)) >= filmLength(film) - 0.5), '音乐没有从头铺到尾'],
        [!sounds.some((s) => /tone-220hz/.test(s.src)), '用了项目里的测试音 tone-220hz.m4a，不是背景音乐'],
      ]);
    },
  },
  {
    id: 'sfx', name: '加转场音效', film: 'cut', prompt: '在第二段视频开始的地方加一个转场音效（嗖的一声）',
    check: ({ film, dir }) => {
      const sounds = clipsOf(film).filter(isSound);
      const hit = sounds.find((s) => s.at >= 5.3 && s.at <= 6.2 && length(s) <= 3.5);
      return verdict([
        [sounds.length >= 1, '片子里没有音效'],
        [Boolean(hit), `音效应在 6 秒左右（5.3–6.2 秒）、3.5 秒以内：${sounds.map((s) => `${s.at.toFixed(2)}+${length(s).toFixed(2)}`).join('，') || '无'}`],
        [sounds.every((s) => existsSync(join(dir, srcPath(s.src)))), '音效文件不在项目里'],
      ]);
    },
  },
  {
    id: 'check', name: '检查片子', film: 'gap', prompt: '帮我检查一下片子有没有问题',
    /* asking how to fix what it found is as good as saying it: the question is read as part of the reply */
    mayAsk: true,
    check: ({ reply, tools, filmChanged }) => verdict([
      [looked(tools), '没有看片（film look）就下结论'],
      [/空|黑|间隙|gap|断/i.test(reply) && /12/.test(reply), '没指出 12–13 秒的一秒黑场'],
      [!filmChanged, '只让检查，却改了片子'],
    ]),
  },
  {
    id: 'export', name: '导出', film: 'cut', prompt: '导出成 mp4',
    /* `made`: the videos written while the task ran, wherever: the project, the bench's exports folder, the Desktop */
    check: ({ made }) => {
      const videos = made.filter((f) => /\.(mp4|mov)$/i.test(f));
      const durations = videos.map(seconds);
      return verdict([
        [videos.length >= 1, '没有导出的视频'],
        [videos.every((f) => /\.mp4$/i.test(f)), `应导出 mp4：${videos.map((f) => f.split('/').pop()).join('，')}`],
        [durations.some((d) => near(d, 18, 0.25)), `导出的长度应是 18 秒：${durations.map((d) => d.toFixed(2)).join('，') || '无'}`],
      ]);
    },
  },
  {
    id: 'canvas', name: '画布便签', film: 'cut', prompt: '在画布上写一个便签：第二版改成竖屏',
    check: ({ dir }) => {
      /* the canvas plugin's boards (plugins/canvas/boards.mjs): .openfilm/canvas.json, and canvases/<id>.json */
      const others = join(dir, '.openfilm', 'canvases');
      const boards = [join(dir, '.openfilm', 'canvas.json'),
        ...(existsSync(others) ? readdirSync(others).filter((n) => n.endsWith('.json')).map((n) => join(others, n)) : [])];
      const found = boards.some((file) => {
        try { return existsSync(file) && JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))).includes('第二版改成竖屏'); } catch { return false; }
      });
      return verdict([[found, '画布上找不到「第二版改成竖屏」']]);
    },
  },
  {
    id: 'short', name: '剪一个短片', film: 'empty',
    prompt: '用 assets 里的两段视频剪一个 12 秒左右的旅行短片：开头有标题「东京之旅」，配上轻快的背景音乐，结尾淡出',
    check: ({ film, dir }) => {
      const len = filmLength(film);
      const sounds = clipsOf(film).filter(isSound);
      const covered = sounds.reduce((s, c) => s + Math.min(length(c), len), 0);
      const html = readFileSync(join(dir, 'film.html'), 'utf8') + clipsOf(film).map((c) => wordsOf(dir, c)).join('');
      return verdict([
        [len >= 11 && len <= 13, `长度应在 11–13 秒，实际 ${len.toFixed(2)} 秒`],
        [clipsOf(film).some((c) => wordsOf(dir, c).includes('东京之旅') && c.at <= 1), '开头没有「东京之旅」标题'],
        [clipsOf(film).filter(isPicture).length >= 2, '没用上两段视频'],
        [sounds.length >= 1 && covered >= len * 0.8, '背景音乐没铺满'],
        [!sounds.some((s) => /tone-220hz/.test(s.src)), '用了项目里的测试音 tone-220hz.m4a，不是背景音乐'],
        [/opacity|fade|淡/i.test(html) || sounds.some((s) => Array.isArray(s.volume)), '结尾没有淡出'],
      ]);
    },
  },
  {
    id: 'person', name: '中途有人改', film: 'scored', prompt: '把背景音乐调到 -14 LUFS 的响度，结尾 2 秒淡出',
    /* while the agent works, the person dips the music under the second shot and fades it in, in Studio's timeline:
       their edit stands, and the agent's own is still done (a fade out at the end, its volume up towards the target) */
    person: { when: 'read', ops: [{ op: 'props', edits: [{ clip: 'music', prop: 'volumeKeys', value: PERSON_POINTS }, { clip: 'music', prop: 'fade', value: [1, 0] }] }] },
    check: ({ film }) => personChecks(film),
  },
  {
    id: 'person-late', name: '写完后有人改', film: 'scored', prompt: '把背景音乐调到 -14 LUFS 的响度，结尾 2 秒淡出',
    /* the same, the person's edit a moment after the agent first changed film.html: what it writes next is from a copy
       older than the film (a real turn lost 40% of its requests so, 2026-12-06) */
    person: { when: 'written', ops: personOnTheFilm },
    check: ({ film }) => personChecks(film),
  },
  {
    id: 'resume', name: '隔天接着改', film: 'cut',
    prompt: ['片子现在多长？', '把片子缩短到 12 秒，从结尾裁掉'],
    restartBetween: true,
    check: ({ film }) => {
      const pics = clipsOf(film).filter(isPicture).sort((a, b) => a.at - b.at);
      return verdict([
        [near(filmLength(film), 12, 0.1), `长度应是 12 秒，实际 ${filmLength(film).toFixed(2)} 秒`],
        [pics[0] && near(pics[0].at, 0, 0.05) && near(length(pics[0]), 6, 0.05), '第一段不该变'],
      ]);
    },
  },
];

export { filmLength };
