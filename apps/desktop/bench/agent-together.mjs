#!/usr/bin/env node
/**
 * The person and the agents working together in the app, measured. The same app as agent-loop.mjs runs (its `bench`
 * flavour, its signed-in account, in AGENT_BENCH_DIR), driven through its window as a person drives it: the agent picked
 * in the chat's menu, messages typed, conversations begun, project tabs and timelines switched, clips selected and
 * removed on the timeline, a turn undone with its own button. Scenarios (SCENARIOS below): several projects,
 * conversations and timelines at work at once; two conversations on one timeline; the person editing the timeline while
 * an agent works on it, and between its turns; a message sent while its conversation's turn runs.
 *
 *   node bench/agent-together.mjs run [--label l] [--only s1,s2,…] [--first openfilm|codex]
 *   node bench/agent-together.mjs report <label>
 *
 * `--first`: the agent of a scenario's first conversation (`x`); its other one (`y`) is the other agent. A scenario of
 * one agent (`each`) runs once with each. The agents: OpenFilm's own (Pi) on DeepSeek V4.1 Flash, as the chat sets it,
 * and Codex on GPT-6.1 Sol at low effort in fast mode.
 *
 * What a scenario keeps (results/<label>/<scenario>.json): each turn's figures (agent-loop.mjs turnFigures) and when it
 * ran; the checks of what the turns left; what the person did and when; each change to a film on disk and when the
 * timeline in front showed it; when each agent was told of the person's edits (Studio's note, in a step's result);
 * pictures of the window at moments, and a contact sheet of each film made (`openfilm film look`), in results/<label>/media.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { kindOf, readFilmFile } from '../../../plugins/film/lib/film-doc.mjs';
import { APP_DIR, BENCH, DEFAULT_MODEL, lines, logsOf, makeTaskProject, readFilm, startApp, turnFigures, turnLogs } from './agent-loop.mjs';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CLI = join(REPO, 'packages', 'openfilm', 'bin', 'openfilm.mjs');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** the longest a turn may take before the bench gives up on it */
const TURN_MAX = 12 * 60_000;

/** The agents, as the chat's menu names them and its button shows the one picked (its model). */
const AGENTS = {
  openfilm: { menu: 'OpenFilm', shows: /DeepSeek/i, name: 'OpenFilm · DeepSeek V4.1 Flash' },
  codex: { menu: 'Codex', shows: /GPT|Sol/i, name: 'Codex · GPT-6.1 Sol low fast' },
};
/** What each agent is set to in the chat (agent-loop.mjs prefsFor): the conversations take them as they are picked. */
const PREFS = { openfilm: { model: DEFAULT_MODEL }, codex: { model: 'gpt-6.1-sol', reasoning_effort: 'low', 'fast-mode': 'on' } };
const other = (agent) => (agent === 'openfilm' ? 'codex' : 'openfilm');

/* ── films, read ────────────────────────────────────────────────────────── */

const clipsOf = (film) => film?.tracks?.flatMap((t) => t.clips ?? []) ?? [];
const lengthOf = (c) => { const [a = 0, b = 0] = c.time ?? []; return Math.max(0, b - a) / (c.speed ?? 1); };
const endOf = (c) => (c.at ?? 0) + lengthOf(c);
const near = (a, b, within) => Math.abs(a - b) <= within;
const fileOf = (c) => decodeURIComponent(String(c.src ?? '')).split(/[?#]/, 1)[0];
const named = (c, name) => fileOf(c).endsWith(name);
const pictures = (film) => clipsOf(film).filter((c) => kindOf(c) === 'video').sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
const sounds = (film) => clipsOf(film).filter((c) => kindOf(c) === 'sound');
/** Spans of the film, from its start to its last picture's end, where nothing is drawn (black): [from, to] in seconds. */
const holesOf = (film) => {
  const spans = clipsOf(film).filter((c) => kindOf(c) !== 'sound').map((c) => [c.at ?? 0, endOf(c)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const holes = [];
  let reach = 0;
  for (const [a, b] of spans) { if (a > reach + 0.3) holes.push([reach, a]); reach = Math.max(reach, b); }
  return holes;
};
const holesSaid = (film) => holesOf(film).map(([a, b]) => `${a.toFixed(1)}–${b.toFixed(1)} 秒`).join('、');
const ownEntry = (c) => (Array.isArray(c?.overrides) ? c.overrides : []).find((o) => o && typeof o === 'object' && o.at === undefined) ?? {};
const fadeOf = (c) => (Array.isArray(ownEntry(c).fade) ? ownEntry(c).fade : [0, 0]);
/**
 * The film's shots, in time order: its pictures, the parts of one shot (one `data-link`, one file: Studio's cross
 * dissolve cuts the incoming shot into its head over the cut and its rest from it) taken as one. Each is drawn as a
 * clip (`src`, `at`, `time`, its fades) for the helpers here, with `cut`, where it is seen to begin (its rest's start,
 * after a dissolve), and its `parts`.
 */
function shotsOf(film) {
  const groups = new Map();
  for (const c of pictures(film)) {
    const key = c.attrs?.['data-link'] ? `${c.attrs['data-link']}|${fileOf(c)}` : c;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()].map((parts) => {
    const at = Math.min(...parts.map((c) => c.at ?? 0));
    const end = Math.max(...parts.map(endOf));
    const first = parts.find((c) => (c.at ?? 0) === at);
    const last = parts.find((c) => endOf(c) === end);
    const cut = parts.length > 1 ? Math.min(...parts.filter((c) => c !== first).map((c) => c.at ?? 0)) : at;
    return { src: first.src, at, time: [0, end - at], cut, overrides: [{ fade: [fadeOf(first)[0], fadeOf(last)[1]] }], style: first.style, class: first.class, parts };
  }).sort((a, b) => a.at - b.at);
}
/** The footage the film's pictures show, by file: seconds of each file's own time, all its clips together. */
const footageOf = (film) => pictures(film).reduce((all, c) => {
  const name = fileOf(c).split('/').pop();
  const [a = 0, b = 0] = c.time ?? [];
  return { ...all, [name]: (all[name] ?? 0) + Math.max(0, b - a) };
}, {});
/** How long each shot is seen, cut to cut (the last to its end). */
const shotLengths = (shots) => shots.map((c, i) => (i < shots.length - 1 ? shots[i + 1].cut : endOf(c)) - c.cut);
/** Every text a clip draws from: its overrides, its page and the files its page names beside it. */
function wordsOf(dir, c) {
  let text = `${JSON.stringify(c.overrides ?? [])} ${c.style ?? ''} ${c.class ?? ''}`;
  const file = join(dir, fileOf(c));
  if (/\.html?$/i.test(file) && existsSync(file)) {
    const page = readFileSync(file, 'utf8');
    text += page;
    for (const m of page.matchAll(/(?:src|href)=["']([^"':]+\.(?:js|mjs|css))["']/g)) {
      const beside = join(file, '..', m[1]);
      if (existsSync(beside)) text += readFileSync(beside, 'utf8');
    }
  }
  /* and as read, its tags taken out: words that come in one character at a time are spans of one each */
  let read = text;
  for (let before = ''; before !== read;) { before = read; read = read.replace(/<[^>]*>/g, ''); }
  return `${text}\n${read}`;
}
/** The files of the project a clip draws from: its page, and the files its page names (relative to the project). */
function filesOf(dir, c) {
  const page = fileOf(c);
  if (!page || /^[a-z]+:/i.test(page)) return [];
  const out = [page];
  const file = join(dir, page);
  if (/\.html?$/i.test(file) && existsSync(file)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/(?:src|href)=["']([^"':#?]+)["']/g)) out.push(relative(dir, join(file, '..', decodeURIComponent(m[1]))));
  }
  return out;
}
/** film.html's `<style>` and every clip's words, for a look that sits in the film rather than a clip */
const filmText = (dir) => (existsSync(join(dir, 'film.html')) ? readFileSync(join(dir, 'film.html'), 'utf8') : '');
/** What a film draws over its footage (its pages, words and pictures) as text, with film.html's own: for words and motion. */
const drawn = (dir, film) => clipsOf(film).filter((c) => !['video', 'sound'].includes(kindOf(c))).map((c) => wordsOf(dir, c)).join('\n') + filmText(dir);
/** How long a film's pictures last: its clips but its sounds. */
const pictureLength = (film) => Math.max(0, ...clipsOf(film).filter((c) => kindOf(c) !== 'sound').map(endOf));
const MOVES = /@keyframes|animation|frame\s*\(|requestAnimationFrame|gsap/i;
/** Whether a cut between two pictures has a way across: an overlap, a fade at it, or an animation on either side. */
function transitionAt(a, b) {
  const overlap = endOf(a) - b.at;
  const moves = (c) => /animation/.test(String(c.style ?? '')) || /animation|transition/.test(String(c.class ?? ''));
  return overlap >= 0.2 || fadeOf(a)[1] > 0 || fadeOf(b)[0] > 0 || moves(a) || moves(b);
}
/**
 * The cuts between shots (shotsOf) that are seen: not one where a shot goes on into the next, the same file from where
 * it left off at the same speed (two pieces of one take, joined when what was between them was deleted, are one shot
 * to the eye, and a dissolve there would only blur it).
 */
function cutsOf(shots) {
  const goesOn = (a, b) => {
    const last = a.parts.reduce((x, y) => (endOf(y) > endOf(x) ? y : x));
    const first = b.parts.reduce((x, y) => ((y.at ?? 0) < (x.at ?? 0) ? y : x));
    return fileOf(last) === fileOf(first) && (last.speed ?? 1) === (first.speed ?? 1)
      && near(endOf(last), first.at ?? 0, 0.05) && near(last.time?.[1] ?? 0, first.time?.[0] ?? 0, 0.05);
  };
  return shots.slice(1).map((b, i) => [shots[i], b]).filter(([a, b]) => !goesOn(a, b));
}
/** The volume a sound plays at, as a clip's `volume` or the level its points hold most. */
function levelOf(c) {
  const points = Array.isArray(ownEntry(c).volume) ? ownEntry(c).volume : [];
  const held = points.length ? points.map((p) => p[1]).sort((a, b) => b - a)[0] : 1;
  return (c.volume ?? 1) * held;
}
/** Whether a clip ends going to nothing over about `seconds`: its fade, or its points down to 0 at its end. */
function fadesOut(c, seconds, within) {
  if (near(fadeOf(c)[1], seconds, within)) return true;
  const points = Array.isArray(ownEntry(c).volume) ? ownEntry(c).volume : [];
  const last = points.at(-1);
  return Boolean(last && last[1] <= 0.05 && points.length >= 2 && near(last[0] - points.at(-2)[0], seconds, within + 0.3));
}

/** A result: done when every point holds; `notes` says which did not. */
const verdict = (points) => ({ pass: points.every(([ok]) => ok), notes: points.filter(([ok]) => !ok).map(([, why]) => why) });

/* ── the projects ───────────────────────────────────────────────────────── */

/** A scenario's project, made anew (agent-loop.mjs makeTaskProject), with the music in assets/ for one that needs it. */
export function project(name, film, { music = true } = {}) {
  const dir = join(APP_DIR, 'projects', name);
  makeTaskProject(dir, film);
  if (music) cpSync(join(BENCH, 'footage', 'assets', 'bgm.m4a'), join(dir, 'assets', 'bgm.m4a'));
  return dir;
}
/** A project's timelines on disk, by their folder ('' the project's own). */
function timelinesOn(dir) {
  const out = { '': join(dir, 'film.html') };
  const folder = join(dir, 'timelines');
  if (existsSync(folder)) for (const name of readdirSync(folder)) if (existsSync(join(folder, name, 'film.html'))) out[`timelines/${name}`] = join(folder, name, 'film.html');
  return out;
}

/** The app opens no tab of the runs before (the window's saved tabs emptied): only the scenario's projects. */
function freshWindow() {
  const file = join(APP_DIR, 'data', 'window.json');
  let state = {};
  try { state = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet */ }
  mkdirSync(join(APP_DIR, 'data'), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...state, tabs: { tabs: [], active: -1 } })}\n`);
}

/* ── a scenario's session: the app, the person's hands, what is seen ───── */

export class Session {
  constructor({ label, id, out }) {
    Object.assign(this, { label, id, out, media: join(out, 'media'), turns: [], person: [], films: [], ui: [], shots: [], errors: [], projects: [] });
    mkdirSync(this.media, { recursive: true });
    this.started = Date.now();
  }

  async start() {
    freshWindow();
    this.appLog = [];
    this.running = await startApp({ log: (l) => this.appLog.push(l) });
    const { app } = this.running;
    const run = `${this.label}-${this.id}-${this.started}`;
    /* each agent on its model, effort and speed, once for the run: the chat keeps them as the person changes them */
    await app.context().addInitScript(({ run, prefs }) => {
      try {
        if (localStorage.getItem('bench.together') === run) return;
        localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'openfilm', prefs, options: {} }));
        localStorage.setItem('bench.together', run);
      } catch { /* a frame with no storage of its own (a film's page) */ }
    }, { run, prefs: PREFS });
    app.context().on('page', (page) => page.on('pageerror', (e) => this.errors.push({ t: Date.now(), error: e.message.slice(0, 300) })));
    this.watch = setInterval(() => this.lookAtDisk(), 60);
    this.drain = setInterval(() => { void this.drainUi(); }, 700);
  }

  async stop() {
    clearInterval(this.watch);
    clearInterval(this.drain);
    await this.drainUi().catch(() => {});
    await this.running?.app.close().catch(() => {});
    if (this.appLog?.length) writeFileSync(join(this.out, `${this.id}.app.log`), this.appLog.join(''));
  }

  api(path, opts) { return this.running.api(path, opts); }

  /** A project opened in the window (its tab, in front), with the films it has watched from now on. */
  async open(dir) {
    const p = { dir, name: dir.split('/').pop(), seen: new Map() };
    await this.bring(p);
    this.projects.push(p);
    return p;
  }

  /** The project's tab brought to the front, as the person clicks it; its page, once it is up there. */
  async show(p) {
    this.person.push({ t: Date.now(), what: 'show project', project: p.name });
    return this.bring(p);
  }

  /**
   * Studio's "open this project", as File › Open Project… sends it: the window's pages hear it and its tab comes to the
   * front, opened if it is not. A page that is not up yet hears nothing, so it is said again until the tab is there.
   */
  async bring(p) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const { json, status, text } = await this.api('/api/open', { method: 'POST', body: { path: p.dir, fallback: 0 } });
      if (!json?.project) throw new Error(`could not open ${p.dir}: ${status} ${text.slice(0, 200)}`);
      p.id = json.project.id;
      const page = await this.front(p, 6000).catch(() => null);
      if (page) return page;
    }
    throw new Error(`${p.name} did not come to the front`);
  }

  /** The project's page, the one in front: as it is, or the project brought there first. */
  async pageOf(p) {
    return this.inFront === p && p.page && !p.page.isClosed() ? p.page : this.show(p);
  }

  /** The page in front, once it is the project's and its chat is up. */
  async front(p, ms = 60_000) {
    const { app } = this.running;
    const until = Date.now() + ms;
    /* a timeline shown is a project of its own (its page at its own address): the project's and its timelines' ids */
    let ids = [p.id];
    let asked = 0;
    while (Date.now() < until) {
      if (Date.now() - asked > 3000) {
        asked = Date.now();
        const listed = (await this.api(`/api/plugins/film/projects/${encodeURIComponent(p.id)}/timelines`).catch(() => null))?.json?.timelines ?? [];
        ids = [p.id, ...listed.map((t) => t.id).filter(Boolean)];
      }
      const mark = await app.evaluate(({ BaseWindow }, wanted) => {
        const children = BaseWindow.getAllWindows()[0]?.contentView.children ?? [];
        const view = [...children].reverse().find((v) => v.getVisible?.() && v.webContents && !v.webContents.isDestroyed()
          && wanted.some((id) => v.webContents.getURL().includes(`/projects/${id}`)));
        if (!view) return null;
        const id = `front-${Date.now()}-${Math.random()}`;
        return view.webContents.executeJavaScript(`window.__benchFront = ${JSON.stringify(id)}`).then(() => id, () => null);
      }, ids).catch(() => null);
      if (mark) {
        for (const page of app.context().pages()) {
          if (page.isClosed() || (await page.evaluate(() => window.__benchFront).catch(() => null)) !== mark) continue;
          await page.waitForSelector('[data-prompt-editor]', { timeout: 90_000 });
          await this.watchUi(page, p);
          this.inFront = p;
          return page;
        }
      }
      await sleep(150);
    }
    throw new Error(`${p.name} is not in front`);
  }

  /** What the timeline in front shows, watched in its page: its clips' blocks, and the timeline tabs with their marks. */
  async watchUi(page, p) {
    p.page = page;
    await page.evaluate(() => {
      if (window.__benchUi) return;
      const state = { changes: [], blocks: null, tabs: null };
      window.__benchUi = state;
      const blocks = () => [...document.querySelectorAll('[data-block-id]')].filter((b) => b.offsetParent).map((b) => {
        const r = b.getBoundingClientRect();
        return `${b.getAttribute('data-block-id')}@${Math.round(r.left)}+${Math.round(r.width)}:${(b.textContent || '').trim().slice(0, 16)}`;
      }).join('|');
      const tabs = () => [...document.querySelectorAll('[data-timeline-tab]')].filter((t) => !t.closest('[inert]') && t.offsetParent).map((t) => {
        const marks = [...t.querySelectorAll('[data-timeline-state]')].map((m) => m.getAttribute('data-timeline-state')).join(',');
        return `${t.getAttribute('data-timeline-tab') || 'main'}${t.hasAttribute('data-on') ? '*' : ''}${t.getAttribute('data-aim') ? `[${t.getAttribute('data-aim')}]` : ''}${marks ? `{${marks}}` : ''}`;
      }).join('  ');
      const tick = () => {
        const b = blocks();
        if (b !== state.blocks) { state.blocks = b; state.changes.push({ t: Date.now(), kind: 'blocks', n: b ? b.split('|').length : 0, sig: b }); }
        const tb = tabs();
        if (tb !== state.tabs) { state.tabs = tb; state.changes.push({ t: Date.now(), kind: 'tabs', tabs: tb }); }
      };
      tick();
      setInterval(tick, 50);
    }).catch(() => {});
  }

  async drainUi() {
    for (const p of this.projects) {
      if (!p.page || p.page.isClosed()) continue;
      const got = await p.page.evaluate(() => { const s = window.__benchUi; if (!s) return []; const c = s.changes; s.changes = []; return c; }).catch(() => []);
      for (const c of got) this.ui.push({ ...c, project: p.name, front: this.inFront === p });
    }
  }

  /** Every film of the scenario's projects as it changes on disk: when, which, a hash of it and its clips' files. */
  lookAtDisk() {
    for (const p of this.projects) {
      for (const [timeline, file] of Object.entries(timelinesOn(p.dir))) {
        let text;
        try { text = readFileSync(file, 'utf8'); } catch { continue; }
        const hash = createHash('sha1').update(text).digest('hex').slice(0, 10);
        if (p.seen.get(timeline) === hash) continue;
        const first = !p.seen.has(timeline);
        p.seen.set(timeline, hash);
        let clips = [];
        try { clips = clipsOf(readFilmFile(text).value).map((c) => fileOf(c).split('/').pop() || c.id); } catch { /* half written */ }
        this.films.push({ t: Date.now(), project: p.name, timeline, hash, clips, ...(first ? { first: true } : {}) });
      }
    }
  }

  /** The chat's agent button, by the composer: marked to be clicked, and what it says. */
  async pickerOf(page) {
    return page.evaluate(() => {
      document.querySelectorAll('[data-bench-picker]').forEach((x) => x.removeAttribute('data-bench-picker'));
      let box = document.querySelector('[data-prompt-editor]');
      while (box && box !== document.body) {
        const button = [...box.querySelectorAll('button')].find((b) => b.offsetParent && /DeepSeek|GPT|Sol|Codex|OpenFilm|Claude|Kimi|Qwen|GLM|MiniMax|Gemini/i.test(b.innerText));
        if (button) { button.setAttribute('data-bench-picker', ''); return button.innerText.replace(/\s+/g, ' ').trim(); }
        box = box.parentElement;
      }
      return null;
    });
  }

  /** The agent picked in the chat's menu, as the person picks it, for the conversation shown (one with no turn yet). */
  async pick(page, agent) {
    const want = AGENTS[agent];
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const shows = await this.pickerOf(page);
      if (shows && want.shows.test(shows)) return shows;
      if (shows) {
        await page.locator('[data-bench-picker]').click();
        const row = page.locator('.of-menu .of-menu-item').filter({ hasText: new RegExp(`^\\s*${want.menu}\\s*$`) }).first();
        if (await row.count()) await row.click();
        await sleep(500);
        await page.keyboard.press('Escape');
      }
      await sleep(1500);
    }
    throw new Error(`the chat would not take ${want.menu}: it shows ${await this.pickerOf(page)}`);
  }

  /** A new conversation, begun with the chat's own button. */
  async newConversation(p) {
    const page = await this.pageOf(p);
    await page.locator('[data-conversation-new]:visible').first().click();
    await sleep(1200);
    this.person.push({ t: Date.now(), what: 'new conversation', project: p.name });
  }

  /**
   * A message typed in the chat of the project's conversation shown and sent with Enter (`agent`: picked first, for a
   * conversation with no turn yet), and its turn, once it starts: its log, its conversation. `queued`: sent while the
   * conversation's turn runs, so its turn starts only after that one.
   */
  async send(p, agent, text, tag, { queued = false } = {}) {
    const page = await this.pageOf(p);
    const shows = agent ? await this.pick(page, agent) : await this.pickerOf(page);
    const editor = page.locator('[data-prompt-editor]').first();
    await editor.click();
    await editor.fill(text);
    await sleep(200);
    await editor.press('Enter');
    const sentAt = Date.now();
    this.person.push({ t: sentAt, what: 'send', project: p.name, tag, text, shows });
    const turn = { tag, project: p, agent, text, sentAt, shows };
    this.turns.push(turn);
    turn.started = this.startOf(turn, queued ? TURN_MAX : 120_000);
    /* awaited later (done); a turn that never starts fails the scenario there, not the process now */
    turn.started.catch(() => {});
    return turn;
  }

  /** A turn's log once it is there: the chat's log of the message's turn in the project (its prompt is the text). */
  async startOf(turn, ms) {
    const until = Date.now() + ms;
    const claimed = new Set(this.turns.map((t) => t.name).filter(Boolean));
    while (Date.now() < until) {
      for (const name of turnLogs(turn.project.dir)) {
        if (claimed.has(name)) continue;
        const prompt = lines(join(logsOf(turn.project.dir), name)).find((e) => e.kind === 'prompt');
        /* what was typed, then what the app adds to it (Studio's note of what the person changed meanwhile) */
        if (!prompt?.text?.trim().startsWith(turn.text.trim())) continue;
        Object.assign(turn, { name, at: prompt.t, sessionId: prompt.meta?.sessionId ?? null, ran: prompt.agent });
        return turn;
      }
      await sleep(300);
    }
    throw new Error(`"${turn.text.slice(0, 40)}" started no turn in ${turn.project.name}`);
  }

  /** The turns ended (or asked the person something, which the bench leaves unanswered). */
  async done(turns) {
    for (const turn of turns) {
      await turn.started;
      const until = turn.at + TURN_MAX;
      for (;;) {
        const events = lines(join(logsOf(turn.project.dir), turn.name));
        const end = events.find((e) => ['done', 'exit', 'start'].includes(e.kind));
        const asked = events.find((e) => e.kind === 'question');
        if (end || asked) { Object.assign(turn, { doneAt: end?.t ?? asked.t, ...(asked && !end ? { asked: asked.questions ?? asked.message ?? true } : {}) }); break; }
        if (Date.now() > until) { turn.timedOut = true; turn.doneAt = Date.now(); break; }
        await sleep(500);
      }
    }
  }

  /** Waits for `ok()` to be true; null after `ms`. */
  async until(ok, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) { const v = await ok(); if (v) return v; await sleep(250); }
    return null;
  }

  /** The timeline `folder` ('' the project's own) brought to the front with its tab, as the person clicks it. */
  async showTimeline(p, folder) {
    const page = await this.pageOf(p);
    await page.locator(`[data-timeline-tab="${folder}"]:visible [role=tab]`).first().click();
    await sleep(1500);
    this.person.push({ t: Date.now(), what: 'show timeline', project: p.name, timeline: folder || 'main' });
    return this.front(p);
  }

  /**
   * The person removes a clip on the timeline in front: its block clicked, Backspace. Kept: when, which, and how long
   * the film on disk took to lose it. A delete Studio refuses (409: the agent changed what it named after the timeline
   * showed it) is done again on the timeline as it is then, as the person told so would, twice at most (`refused`).
   */
  async removeClip(p, block, file) {
    const page = await this.pageOf(p);
    const find = () => page.evaluate((src) => [...document.querySelectorAll('[data-block-id]')].filter((b) => b.offsetParent)
      .map((b) => b.getAttribute('data-block-id')).find((x) => new RegExp(src).test(x)) ?? null, block.source);
    let id = await find();
    const act = { t: Date.now(), what: 'remove clip', project: p.name, block: id, file, refused: 0 };
    this.person.push(act);
    if (!id) { act.missing = true; return act; }
    try { act.footageBefore = footageOf(readFilmFile(readFileSync(join(p.dir, 'film.html'), 'utf8')).value); } catch { /* half written */ }
    for (let tries = 0; ; tries += 1) {
      await page.locator(`[data-block-id="${id}"]`).first().click();
      await sleep(150);
      const answer = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/edit'), { timeout: 8000 }).catch(() => null);
      if (!tries) act.t = Date.now();
      await page.keyboard.press('Backspace');
      if ((await answer)?.status() !== 409 || tries >= 2) break;
      act.refused += 1;
      await sleep(1500);
      id = await find();
      if (!id) break;
    }
    const gone = await this.until(() => {
      try { return !clipsOf(readFilmFile(readFileSync(join(p.dir, 'film.html'), 'utf8')).value).some((c) => named(c, file)); } catch { return false; }
    }, 8000);
    act.onDiskMs = gone ? Date.now() - act.t : null;
    /* what the film holds then: a delete takes what rides on a main-track clip with it (Cut's linkage) */
    try {
      const film = readFilmFile(readFileSync(join(p.dir, 'film.html'), 'utf8')).value;
      act.left = clipsOf(film).map((c) => fileOf(c).split('/').pop());
      act.shots = shotsOf(film).map((c) => fileOf(c).split('/').pop());
      act.footageAfter = footageOf(film);
    } catch { /* half written */ }
    return act;
  }

  /** The conversation's last turn undone with its footer's button and the chat's confirmation; what the chat said then. */
  /**
   * The person undoes the last turn of the conversation shown, as in the chat: its Undo (at the head of its
   * changed-files card when the chat lists them, else at its footer's end, on hover), then Undo on the composer's ask.
   * Undone when the turn's message is back in the composer; what the chat said about it (files kept, shared) kept.
   */
  async undoLast(p, text) {
    const page = await this.pageOf(p);
    const act = { t: Date.now(), what: 'undo last turn', project: p.name };
    this.person.push(act);
    const card = page.locator('#of-chat [data-file-changes]').last().getByRole('button', { name: /^undo$/i });
    if (await card.count()) await card.click();
    else {
      const footer = page.locator('#of-chat [data-turn-footer]').last();
      await footer.hover();
      await sleep(400);
      await footer.locator('button[aria-label="Undo"]').click();
    }
    await page.getByRole('alertdialog').getByRole('button', { name: /^undo$/i }).click();
    const back = await this.until(() => page.evaluate((said) => (document.querySelector('[data-prompt-editor]')?.textContent ?? '').includes(said) || null, text.slice(0, 16)), 15_000);
    act.back = Boolean(back);
    act.doneMs = Date.now() - act.t;
    act.said = await page.evaluate(() => ((document.querySelector('#of-chat')?.innerText ?? '').match(/(?:Undone|This turn can no longer|Undo failed)[^\n]*/) ?? [])[0] ?? '').catch(() => '');
    return act;
  }

  /** A picture of the project's page as the person sees it (the page only, never the screen). */
  async shot(p, name) {
    const page = await this.pageOf(p);
    const file = join(this.media, `${this.id}-${name}.png`);
    await page.screenshot({ path: file }).catch((e) => this.errors.push({ t: Date.now(), error: `shot ${name}: ${e.message}` }));
    this.shots.push({ t: Date.now(), name, file });
    return file;
  }

  /** A contact sheet of a film (`openfilm film look` in its folder, against the bench app's Studio), copied to media. */
  sheet(folder, name) {
    const r = spawnSync(process.execPath, [CLI, 'film', 'look'], { cwd: folder, encoding: 'utf8', timeout: 300_000,
      env: { ...process.env, OPENFILM_HOME: join(APP_DIR, 'home'), OPENFILM_NO_UPDATE_CHECK: '1' } });
    const said = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    /* it names the sheet as `→ <path>`, from the folder it ran in */
    const shown = said.match(/→\s*(\S+\.(?:png|jpe?g|webp))/)?.[1];
    const file = shown ? (shown.startsWith('/') ? shown : join(folder, shown)) : null;
    if (!file || !existsSync(file)) return { name, error: said.trim().slice(-400) };
    const kept = join(this.media, `${this.id}-sheet-${name}${file.slice(file.lastIndexOf('.'))}`);
    cpSync(file, kept);
    return { name, file: kept, said: said.trim().slice(0, 600) };
  }

  /** Each turn's figures, from its logs (agent-loop.mjs turnFigures), with when it ran and what it was told. */
  figures() {
    return this.turns.map((turn) => {
      const base = { tag: turn.tag, project: turn.project.name, agent: turn.agent ?? turn.ran, ran: turn.ran, text: turn.text, shows: turn.shows,
        sentAt: turn.sentAt, at: turn.at, doneAt: turn.doneAt, sessionId: turn.sessionId, log: turn.name, dir: turn.project.dir, asked: turn.asked, timedOut: turn.timedOut };
      if (!turn.name) return { ...base, error: 'no turn' };
      const figures = turnFigures(turn.project.dir, turn.name);
      return { ...base, ...figures, told: toldOf(turn, figures) };
    });
  }
}

/**
 * When the agent was told of the person's edits in the turn: Studio's note, in the result of a step. OpenFilm's own
 * agent: in a request's messages (its model log); Codex: in an `openfilm` command's output (its rollout).
 */
function toldOf(turn, figures) {
  const NOTE = /The person changed these in Studio/;
  if (turn.ran === 'openfilm') {
    const calls = lines(join(logsOf(turn.project.dir), turn.name.replace(/\.jsonl$/, '.model.jsonl'))).filter((c) => c.kind === 'call');
    return calls.filter((c) => NOTE.test(JSON.stringify(c.messages ?? ''))).map((c) => c.startedAt ?? c.t);
  }
  if (!figures.rollout) return [];
  return lines(figures.rollout).filter((e) => e.type === 'response_item' && /output/.test(e.payload?.type ?? '') && NOTE.test(JSON.stringify(e.payload)))
    .map((e) => Date.parse(e.timestamp)).filter((t) => t >= (turn.at ?? 0) - 1000 && t <= (turn.doneAt ?? Infinity) + 5000);
}

/* ── the scenarios ──────────────────────────────────────────────────────── */

const SAY = {
  s1a: '把三个镜头剪成一支 15 秒左右的短片：镜头之间加 0.5 秒的交叉溶解，配上 assets/bgm.m4a 做背景音乐，结尾 1 秒淡出。',
  s1b: '新建一条 9:16 的竖版时间线，名字叫「竖版」：三个镜头按原来的顺序放进去，画面裁成竖屏铺满，每个镜头 3 秒。',
  s1c: '做一个 5 秒的片头动画：深色背景上，标题「夏日旅行」逐字弹出，随后副标题「2026 · 东京」淡入，最后整体缓慢放大。',
  s2a: '给三个镜头分别加上地名字幕：第一个「出发」，第二个「路上」，第三个「到达」，白色粗体，放在画面下方居中，跟着各自的镜头出现和消失。',
  s2b: '给整部片子配上 assets/bgm.m4a 做背景音乐，音量调到 60%，结尾 2 秒淡出。',
  s3a: '帮我把片子包装一下：开头加一个 3 秒的片头标题「夏日旅行」，镜头之间加转场，结尾加一句「完」，再配上 assets/bgm.m4a 做背景音乐。',
  s3b: '我把背景音乐删了，换成 assets/tone-220hz.m4a，音量调到 30%。',
  s4a: '做一个 6 秒的 logo 动画：一个橙色圆形从画面中心放大出现，接着文字「OpenFilm」从下方滑入，停在圆形下面，最后停住。',
  s4b: '背景用深蓝色，文字用白色。',
  s5a: '帮我把片子包装一下：开头加一个 3 秒的片头标题「夏日旅行」，镜头之间加转场，结尾加一句「完」，再配上 assets/bgm.m4a 做背景音乐。',
  s5b: '等一下，标题改成「秋日旅行」，其他照做。',
};

const SHOTS = [['trip.mp4', 0], ['broll.mp4', 6], ['trip.mp4', 12]];
/** The film's three shots as the project began: there, in their places, 6 s each. */
const shotsKept = (film) => {
  const pics = pictures(film);
  return pics.length === 3 && SHOTS.every(([file, at], i) => named(pics[i], file) && near(pics[i].at, at, 0.05) && near(lengthOf(pics[i]), 6, 0.05));
};

/** A turn's own points: it ended well, asked nothing, went to the agent picked. */
const turnPoints = (figures) => figures.flatMap((t) => [
  [!t.error && !t.timedOut, `${t.tag}：${t.error ?? '超时'}`],
  [t.ok !== false, `${t.tag}：轮次没有正常结束（${t.stopReason ?? '?'}）`],
  [!t.asked, `${t.tag}：反问了用户 ${JSON.stringify(t.asked ?? '').slice(0, 120)}`],
  [!t.agent || !t.ran || t.agent === t.ran, `${t.tag}：消息给了 ${t.ran}，不是选的 ${t.agent}`],
]);

/** Whether two turns ran at the same time: the second began before the first ended. */
const overlapped = (a, b) => a?.at && b?.at && a.at < (b.doneAt ?? Infinity) && b.at < (a.doneAt ?? Infinity);

export const SCENARIOS = [
  {
    id: 's1', name: '多项目 × 多对话 × 多时间线，同时进行', agents: 'pair',
    /* the trip project: conversation A cuts the film, B makes a 9:16 timeline beside it; the intro project: C animates */
    async run(s, { x, y }) {
      const trip = project(`${s.label}-s1-trip`, 'cut');
      const intro = project(`${s.label}-s1-intro`, 'empty', { music: false });
      const p1 = await s.open(trip);
      const a = await s.send(p1, x, SAY.s1a, 'A');
      await a.started;
      await sleep(3000);
      await s.newConversation(p1);
      const b = await s.send(p1, y, SAY.s1b, 'B');
      await b.started;
      const p2 = await s.open(intro);
      const c = await s.send(p2, x, SAY.s1c, 'C');
      await c.started;
      await sleep(6000);
      await s.show(p1);
      await s.shot(p1, 'trip-running');
      /* the person looks at the new timeline once it is there, then back at the film */
      const made = await s.until(() => Object.keys(timelinesOn(trip)).find((k) => k) ?? null, 8 * 60_000);
      if (made) {
        await s.until(() => p1.page.evaluate((f) => Boolean(document.querySelector(`[data-timeline-tab="${f}"]`)), made).catch(() => false), 30_000);
        await s.showTimeline(p1, made).catch((e) => s.errors.push({ t: Date.now(), error: `show ${made}: ${e.message}` }));
        await sleep(4000);
        await s.shot(p1, 'trip-vertical');
        await s.showTimeline(p1, '').catch((e) => s.errors.push({ t: Date.now(), error: `show main: ${e.message}` }));
      }
      await s.done([a, b, c]);
      await sleep(2500);
      await s.shot(p1, 'trip-end');
      /* A's dissolves as Studio finds them on the timeline (Cut's marks): what the person can resize or remove there */
      const marked = await (await s.pageOf(p1)).evaluate(() => [...document.querySelectorAll('[data-transition]')].map((m) => ({ kind: m.getAttribute('data-transition'), seconds: Number(/·\s*(\d+(?:\.\d+)?)/.exec(m.getAttribute('title') ?? '')?.[1]) }))).catch(() => null);
      const marks = marked?.map((m) => m.kind) ?? null;
      const dissolveSeconds = marked?.filter((m) => m.kind === 'dissolve').map((m) => m.seconds) ?? null;
      await s.show(p2);
      await sleep(2000);
      await s.shot(p2, 'intro-end');
      const sheets = [s.sheet(trip, 'trip-main')];
      if (made) sheets.push(s.sheet(join(trip, made), 'trip-vertical'));
      sheets.push(s.sheet(intro, 'intro'));
      return { sheets, marks, dissolveSeconds, check: (figures) => {
        const film = readFilm(trip);
        const pics = shotsOf(film);
        const music = sounds(film).find((c) => named(c, 'bgm.m4a'));
        const end = Math.max(0, ...pics.map(endOf));
        const cuts = pics.slice(1).map((b2, i) => transitionAt(pics[i], b2));
        const vertical = made ? readFilm(join(trip, made)) : null;
        const vpics = vertical ? pictures(vertical) : [];
        const vshots = vertical ? shotsOf(vertical) : [];
        const animated = readFilm(intro);
        const words = drawn(intro, animated);
        const long = pictureLength(animated);
        const [fa, fb, fc] = ['A', 'B', 'C'].map((tag) => figures.find((t) => t.tag === tag));
        return verdict([
          ...turnPoints(figures),
          [overlapped(fa, fb) && overlapped(fa, fc), '三个对话没有同时在跑'],
          [pics.length === 3 && ['trip.mp4', 'broll.mp4', 'trip.mp4'].every((f, i) => named(pics[i], f)), `A：主时间线应仍是 trip、broll、trip 三个镜头，实际 ${pics.map(fileOf).join('、')}`],
          [end >= 13 && end <= 17, `A：片长应在 15 秒左右，实际 ${end.toFixed(1)} 秒`],
          [cuts.length >= 2 && cuts.every(Boolean), `A：两个剪接点都应有交叉溶解，实际 ${JSON.stringify(cuts)}`],
          [!marks || marks.filter((k) => k === 'dissolve').length >= 2, `A：Studio 时间线上应认出两个交叉溶解（人能在那里调整或删掉），实际 ${JSON.stringify(marks)}`],
          [!dissolveSeconds || dissolveSeconds.every((secs) => near(secs, 0.5, 0.05)), `A：交叉溶解应是 0.5 秒，实际 ${JSON.stringify(dissolveSeconds)}`],
          [Boolean(music) && music.at <= 0.5 && endOf(music) >= end - 0.7, 'A：背景音乐应从头铺到尾'],
          [Boolean(music && fadesOut(music, 1, 0.6)) || pics.some((c) => near(fadeOf(c)[1], 1, 0.6) && endOf(c) >= end - 0.1), 'A：结尾没有 1 秒淡出'],
          [Boolean(made), 'B：没有新时间线'],
          [!made || /竖/.test(made), `B：新时间线名字不是「竖版」：${made}`],
          [!vertical || vertical.stage?.w < vertical.stage?.h, `B：新时间线不是竖屏：${JSON.stringify(vertical?.stage)}`],
          [!vertical || (vshots.length === 3 && ['trip.mp4', 'broll.mp4', 'trip.mp4'].every((f, i) => named(vshots[i], f))), `B：竖版应按原顺序有三个镜头，实际 ${vshots.map(fileOf).join('、')}`],
          [!vertical || shotLengths(vshots).every((l) => near(l, 3, 0.35)), `B：竖版每个镜头应 3 秒，实际 ${shotLengths(vshots).map((l) => l.toFixed(1)).join('、')}`],
          [!vertical || vpics.every((c) => /cover/.test(`${c.style ?? ''} ${c.class ?? ''}`) || /cover/.test(filmText(join(trip, made)))), 'B：竖版镜头没有裁成铺满（object-fit: cover）'],
          [clipsOf(animated).length > 0, 'C：片头项目里什么都没有'],
          [near(long, 5, 0.6), `C：动画应 5 秒，实际 ${long.toFixed(1)} 秒`],
          [/夏日旅行/.test(words) && /2026/.test(words) && /东京/.test(words), 'C：动画里没有「夏日旅行」和「2026 · 东京」'],
          [MOVES.test(words), 'C：看不出有动画'],
        ]);
      } };
    },
  },
  {
    id: 's2', name: '同一项目两个对话，同时改同一条时间线', agents: 'pair',
    async run(s, { x, y }) {
      const dir = project(`${s.label}-s2-same`, 'cut');
      const p = await s.open(dir);
      const a = await s.send(p, x, SAY.s2a, 'A');
      await a.started;
      await sleep(3000);
      await s.newConversation(p);
      const b = await s.send(p, y, SAY.s2b, 'B');
      await b.started;
      await sleep(15_000);
      await s.shot(p, 'running');
      await s.done([a, b]);
      await sleep(2500);
      await s.shot(p, 'both-done');
      const before = readFilm(dir);
      const titles = (film) => [['出发', 0], ['路上', 6], ['到达', 12]].map(([word, at]) => clipsOf(film).find((c) => kindOf(c) !== 'video' && wordsOf(dir, c).includes(word) && near(c.at ?? 0, at, 0.5)));
      /* the files A's titles draw from (their pages, a stylesheet): each there after the undo too (tg-5b: B's undo put
         in the trash the stylesheet A's command wrote while one of B's ran, and the titles lost their look) */
      const drawnFrom = [...new Set(titles(before).flatMap((c) => (c ? filesOf(dir, c) : [])))].filter((f) => existsSync(join(dir, f)));
      const sheets = [s.sheet(dir, 'both-done')];
      /* the conversation shown is B's: its turn undone, A's titles kept */
      const undo = await s.undoLast(p, SAY.s2b).catch((e) => ({ error: e.message }));
      await sleep(2500);
      await s.shot(p, 'b-undone');
      const after = readFilm(dir);
      const lost = drawnFrom.filter((f) => !existsSync(join(dir, f)));
      return { sheets, undo, check: (figures) => {
        const t0 = titles(before);
        const music = sounds(before).find((c) => named(c, 'bgm.m4a'));
        const [fa, fb] = ['A', 'B'].map((tag) => figures.find((t) => t.tag === tag));
        return verdict([
          ...turnPoints(figures),
          [overlapped(fa, fb), '两个对话没有同时在跑'],
          [shotsKept(before), '三个镜头被改动了'],
          [t0.every(Boolean), `A：字幕没有按镜头加上（出发/路上/到达）：${t0.map((c) => (c ? `${c.at}` : '无')).join('、')}`],
          [t0.every((c) => !c || (lengthOf(c) >= 4 && lengthOf(c) <= 6.5)), `A：字幕应跟着各自镜头，时长 ${t0.map((c) => (c ? lengthOf(c).toFixed(1) : '—')).join('、')}`],
          [Boolean(music), 'B：没有背景音乐'],
          [!music || near(levelOf(music), 0.6, 0.12), `B：音量应 60%，实际 ${music ? levelOf(music).toFixed(2) : '—'}`],
          [!music || fadesOut(music, 2, 0.5), `B：结尾没有 2 秒淡出：${JSON.stringify(ownEntry(music))}`],
          [!undo.error && undo.back, `撤销 B 失败：${undo.error ?? '它的话没有回到输入框'}`],
          [!sounds(after).some((c) => named(c, 'bgm.m4a')), '撤销 B 后背景音乐还在'],
          [titles(after).every(Boolean), '撤销 B 把 A 的字幕也撤掉了'],
          [!lost.length, `撤销 B 删掉了 A 的字幕用到的文件：${lost.join('、')}`],
          [shotsKept(after), '撤销 B 后镜头不对了'],
        ]);
      } };
    },
  },
  {
    id: 's3', name: '人和 AI 同时改同一条时间线', agents: 'each',
    async run(s, { x }) {
      const dir = project(`${s.label}-s3-${x}`, 'cut');
      const p = await s.open(dir);
      const t1 = await s.send(p, x, SAY.s3a, 'T1');
      await t1.started;
      /* the agent's first change to the film, seen on the timeline; then the person removes the B-roll there */
      const firstWrite = await s.until(() => s.films.find((f) => f.project === p.name && f.timeline === '' && !f.first && f.t > t1.at), TURN_MAX);
      if (firstWrite) await s.until(() => s.ui.some((u) => u.project === p.name && u.kind === 'blocks' && u.t > firstWrite.t), 10_000);
      await sleep(1500);
      const during = !t1.doneAt && !lines(join(logsOf(dir), t1.name)).some((e) => ['done', 'exit'].includes(e.kind));
      const removed = await s.removeClip(p, /^broll/, 'broll.mp4');
      removed.duringTurn = during;
      await s.shot(p, 'removed-broll');
      await s.done([t1]);
      await sleep(2000);
      const afterT1 = readFilm(dir);
      await s.shot(p, 't1-done');
      /* between the turns, the person removes the music and asks for another */
      const removedMusic = await s.removeClip(p, /^bgm/, 'bgm.m4a');
      const t2 = await s.send(p, null, SAY.s3b, 'T2');
      await s.done([t2]);
      await sleep(2000);
      await s.shot(p, 't2-done');
      const afterT2 = readFilm(dir);
      const sheets = [s.sheet(dir, 'final')];
      return { sheets, removed, removedMusic, check: (figures) => {
        const title = (film) => clipsOf(film).find((c) => kindOf(c) !== 'video' && wordsOf(dir, c).includes('夏日旅行'));
        /* the end card's part that ends last: one dissolving in is two clips, its head on the track above first */
        const ending = (film) => clipsOf(film).filter((c) => kindOf(c) !== 'video' && /完/.test(wordsOf(dir, c).replace(/完成|完整|完全/g, ''))).sort((a, b) => endOf(b) - endOf(a))[0];
        const end1 = Math.max(0, ...clipsOf(afterT1).filter((c) => kindOf(c) !== 'sound').map(endOf));
        const back = s.films.filter((f) => f.project === p.name && f.timeline === '' && f.t > removed.t + (removed.onDiskMs ?? 0) && f.clips.some((c) => /broll/.test(c)));
        const backMusic = s.films.filter((f) => f.project === p.name && f.timeline === '' && f.t > removedMusic.t + (removedMusic.onDiskMs ?? 0) && f.clips.some((c) => /bgm/.test(c)));
        const tone = sounds(afterT2).find((c) => named(c, 'tone-220hz.m4a'));
        const pics = shotsOf(afterT1);
        return verdict([
          ...turnPoints(figures),
          [!removed.missing && removed.onDiskMs != null, `人删 B-roll 没落到文件：${JSON.stringify(removed)}`],
          [removed.duringTurn, '人删 B-roll 时 agent 已经做完（没测到同时改）'],
          [!removed.shots || removed.shots.filter((f) => f === 'trip.mp4').length === 2, `人删 B-roll 时连带删掉了别的镜头：剩 ${removed.left?.join('、')}`],
          [!removed.footageBefore || !removed.footageAfter || near(removed.footageAfter['trip.mp4'] ?? 0, removed.footageBefore['trip.mp4'] ?? 0, 0.05),
            `人删 B-roll 时别的镜头少了画面：trip.mp4 从 ${removed.footageBefore?.['trip.mp4']?.toFixed(2)} 秒变成 ${removed.footageAfter?.['trip.mp4']?.toFixed(2)} 秒`],
          [!pictures(afterT1).some((c) => named(c, 'broll.mp4')) && !back.length, `agent 把人删掉的 B-roll 加回来了（${back.length} 次）`],
          [Boolean(title(afterT1)) && (title(afterT1).at ?? 0) <= 0.3 && near(lengthOf(title(afterT1)), 3, 0.6), 'T1：片头标题「夏日旅行」应从 0 秒起 3 秒'],
          [Boolean(ending(afterT1)) && endOf(ending(afterT1)) >= end1 - 0.6, 'T1：结尾没有「完」'],
          [sounds(afterT1).some((c) => named(c, 'bgm.m4a')), 'T1：没有背景音乐'],
          [!cutsOf(pics).length || cutsOf(pics).some(([a, b]) => transitionAt(a, b)), 'T1：镜头之间没有转场'],
          [!removedMusic.missing && removedMusic.onDiskMs != null, '人删音乐没落到文件'],
          [!sounds(afterT2).some((c) => named(c, 'bgm.m4a')) && !backMusic.length, `T2：人删掉的 bgm 又回来了（${backMusic.length} 次）`],
          [Boolean(tone) && near(levelOf(tone), 0.3, 0.08), `T2：tone-220hz 应在 30% 音量，实际 ${tone ? levelOf(tone).toFixed(2) : '没有'}`],
          [!pictures(afterT2).some((c) => named(c, 'broll.mp4')), 'T2：B-roll 又回来了'],
          [Boolean(title(afterT2)) && Boolean(ending(afterT2)), 'T2：标题或「完」丢了'],
          [!holesOf(afterT1).length, `T1：成片中间有黑场（${holesSaid(afterT1)}）`],
          [!holesOf(afterT2).length, `T2：成片中间有黑场（${holesSaid(afterT2)}）`],
        ]);
      } };
    },
  },
  {
    id: 's4', name: '同一对话里接着发消息（排队）', agents: 'each',
    async run(s, { x }) {
      const dir = project(`${s.label}-s4-${x}`, 'empty', { music: false });
      const p = await s.open(dir);
      const q1 = await s.send(p, x, SAY.s4a, 'Q1');
      await q1.started;
      await sleep(5000);
      const q2 = await s.send(p, null, SAY.s4b, 'Q2', { queued: true });
      await sleep(1200);
      const waiting = await p.page.evaluate(() => /Waiting/.test(document.querySelector('#of-chat')?.innerText ?? '')).catch(() => false);
      await s.shot(p, 'queued');
      await s.done([q1, q2]);
      await sleep(2000);
      await s.shot(p, 'done');
      const film = readFilm(dir);
      const sheets = [s.sheet(dir, 'logo')];
      return { sheets, waiting, check: (figures) => {
        const [f1, f2] = ['Q1', 'Q2'].map((tag) => figures.find((t) => t.tag === tag));
        const words = drawn(dir, film);
        const long = pictureLength(film);
        return verdict([
          ...turnPoints(figures),
          [waiting || (f1?.doneAt && f2?.sentAt > f1.doneAt), '第二条消息没有显示为排队'],
          [f1?.doneAt && f2?.at && f2.at >= f1.doneAt - 500, '第二条在第一条做完之前就开始了'],
          [clipsOf(film).length > 0, '片子里什么都没有'],
          [near(long, 6, 0.6), `动画应 6 秒，实际 ${long.toFixed(1)} 秒`],
          [/OpenFilm/.test(words), '动画里没有「OpenFilm」'],
          [MOVES.test(words), '看不出有动画'],
        ]);
      } };
    },
  },
  {
    id: 's5', name: '中途叫停并改要求（停止并发送）', agents: 'each',
    /* the person sees the agent at work, writes a change of mind, and sends it at once with the queue's Stop and send */
    async run(s, { x }) {
      const dir = project(`${s.label}-s5-${x}`, 'cut');
      const p = await s.open(dir);
      const q1 = await s.send(p, x, SAY.s5a, 'Q1');
      await q1.started;
      await s.until(() => s.films.find((f) => f.project === p.name && !f.first && f.t > q1.at), 30_000);
      const q2 = await s.send(p, null, SAY.s5b, 'Q2', { queued: true });
      await sleep(1000);
      await s.shot(p, 'queued');
      const button = p.page.locator('#of-chat').getByRole('button', { name: 'Stop and send' });
      const act = { t: Date.now(), what: 'stop and send', project: p.name };
      s.person.push(act);
      act.running = !lines(join(logsOf(dir), q1.name)).some((e) => ['done', 'exit'].includes(e.kind));
      if (await button.count()) { await button.first().click(); act.clicked = true; } else act.missing = true;
      await s.done([q1, q2]);
      act.q1EndMs = q1.doneAt - act.t;
      act.q2StartMs = q2.at ? q2.at - act.t : null;
      await sleep(2000);
      await s.shot(p, 'done');
      const film = readFilm(dir);
      const sheets = [s.sheet(dir, 'final')];
      return { sheets, stop: act, check: (figures) => {
        const [f1] = ['Q1'].map((tag) => figures.find((t) => t.tag === tag));
        const words = drawn(dir, film);
        const pics = shotsOf(film);
        const title = clipsOf(film).find((c) => kindOf(c) !== 'video' && wordsOf(dir, c).includes('秋日旅行'));
        return verdict([
          ...turnPoints(figures.filter((t) => t.tag === 'Q2')),
          [act.clicked && act.running, `没测到叫停：${act.missing ? '没有「Stop and send」' : 'Q1 已经做完了'}`],
          [!f1 || /cancel|stop/i.test(String(f1.stopReason)) || f1.ok === false, `Q1 没有被停下：${f1?.stopReason}`],
          [act.q2StartMs != null && act.q2StartMs <= 10_000, `叫停后 Q2 开始得太慢：${act.q2StartMs} ms`],
          [Boolean(title) && (title.at ?? 0) <= 0.3, '片头没有「秋日旅行」'],
          [!words.includes('夏日旅行'), '旧标题「夏日旅行」还在'],
          [words.replace(new RegExp('完成|完整|完全', 'g'), '').includes('完'), '结尾没有「完」'],
          [sounds(film).some((c) => named(c, 'bgm.m4a')), '没有背景音乐'],
          [pics.length >= 2 && pics.slice(1).some((b2, i) => transitionAt(pics[i], b2)), '镜头之间没有转场'],
          [!holesOf(film).length, `成片中间有黑场（${holesSaid(film)}）`],
        ]);
      } };
    },
  },
  {
    /* no model asked: the window's own hands checked (agents picked, conversations, a timeline made and switched, a clip
       removed, the watchers), for the bench itself */
    id: 'probe', name: '界面探针（不调用模型）', agents: 'pair', probe: true,
    async run(s, { x, y }) {
      const dir = project(`${s.label}-probe`, 'cut');
      const p = await s.open(dir);
      const picked = [await s.pick(p.page, x)];
      await s.newConversation(p);
      picked.push(await s.pick(p.page, y));
      const page = p.page;
      await page.locator('[data-timeline-new] button').first().click();
      await page.getByRole('menuitem', { name: 'Duplicate this timeline' }).click();
      const made = await s.until(() => Object.keys(timelinesOn(dir)).find((k) => k) ?? null, 20_000);
      await sleep(2500);
      await s.front(p);
      const tabs = await p.page.evaluate(() => [...document.querySelectorAll('[data-timeline-tab]')].map((t) => t.getAttribute('data-timeline-tab')));
      if (made) { await s.showTimeline(p, made); await s.showTimeline(p, ''); }
      const removed = await s.removeClip(p, /^broll/, 'broll.mp4');
      await sleep(1500);
      await s.shot(p, 'probe');
      const sheets = [s.sheet(dir, 'probe')];
      return { sheets, picked, made, tabs, removed, check: () => verdict([
        [/DeepSeek|GPT|Sol/.test(picked.join(' ')), `picked ${picked.join(' / ')}`],
        [Boolean(made), 'no timeline made'],
        [removed.onDiskMs != null, `remove: ${JSON.stringify(removed)}`],
        [sheets.every((x2) => x2.file), `sheet: ${sheets.map((x2) => x2.error).join(' ')}`],
      ]) };
    },
  },
];

/* ── timing, from what was kept ─────────────────────────────────────────── */

/**
 * How long a change to a film took to show on the timeline in front: for each change on disk not the person's own,
 * of the project and timeline in front then, the first change of the blocks there after it. `missing`: none within 10 s
 * (a change the blocks do not show: a fade, a volume, a page's insides).
 */
function showLatency(s) {
  const shown = [];
  let missing = 0;
  const personAt = s.person.filter((a) => a.what === 'remove clip').map((a) => a.t);
  for (const f of s.films) {
    if (f.first) continue;
    if (personAt.some((t) => f.t >= t && f.t - t < 3000)) continue;
    const tabs = s.ui.filter((u) => u.project === f.project && u.kind === 'tabs' && u.t <= f.t).at(-1)?.tabs ?? '';
    const shownTimeline = /(\S+)\*/.exec(tabs)?.[1] ?? 'main';
    if ((f.timeline || 'main') !== shownTimeline.replace(/\[.*$/, '')) continue;
    const front = s.ui.filter((u) => u.t <= f.t && u.front).at(-1);
    if (front && front.project !== f.project) continue;
    const next = s.ui.find((u) => u.project === f.project && u.kind === 'blocks' && u.t >= f.t && u.t - f.t <= 10_000);
    if (next) shown.push(next.t - f.t); else missing += 1;
  }
  shown.sort((a, b) => a - b);
  const at = (q) => (shown.length ? shown[Math.min(shown.length - 1, Math.floor(q * shown.length))] : null);
  return { changes: shown.length + missing, shown: shown.length, missing, p50: at(0.5), p90: at(0.9), max: shown.at(-1) ?? null };
}

/* ── a run ──────────────────────────────────────────────────────────────── */

async function runScenario(scenario, { label, x, y, out }) {
  const id = scenario.agents === 'each' ? `${scenario.id}-${x}` : scenario.probe ? scenario.id : `${scenario.id}-${x}-${y}`;
  const s = new Session({ label, id, out });
  let result = {};
  let error = null;
  try {
    await s.start();
    result = await scenario.run(s, { x, y });
  } catch (e) {
    error = String(e?.stack ?? e);
    await s.drainUi().catch(() => {});
  } finally {
    await s.stop();
  }
  const figures = s.figures();
  let verdictOf;
  try { verdictOf = error ? { pass: false, notes: [`跑测出错：${error.split('\n')[0]}`] } : result.check(figures); } catch (e) { verdictOf = { pass: false, notes: [`检查出错：${e.message}`] }; }
  const t0 = Math.min(...figures.map((f) => f.at ?? Infinity), s.started);
  const wall = Math.max(...figures.map((f) => f.doneAt ?? 0)) - t0;
  const { check, ...kept } = result;
  const record = {
    id, scenario: scenario.id, name: scenario.name, label, x, y, agents: { x: AGENTS[x]?.name, y: AGENTS[y]?.name },
    ...verdictOf, error, wallMs: wall > 0 ? wall : null, latency: showLatency(s), person: s.person, turns: figures, ...kept,
    films: s.films, ui: s.ui, shots: s.shots, pageErrors: s.errors,
  };
  writeFileSync(join(out, `${id}.json`), JSON.stringify(record, null, 2));
  return record;
}

const secs = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`);

function summary(record) {
  const lines2 = [`\n${record.id} ${record.name}: ${record.pass ? 'PASS' : 'FAIL'}${record.wallMs ? ` · 墙钟 ${secs(record.wallMs)}` : ''}`];
  for (const n of record.notes) lines2.push(`  ✗ ${n}`);
  for (const t of record.turns) {
    lines2.push(`  ${t.tag} ${t.ran ?? t.agent} ${t.shows ?? ''} · ${secs(t.ms)} · 请求 ${t.requests ?? '—'} · 工具 ${t.tools?.length ?? 0}（${secs(t.toolMs)}）${t.cost != null ? ` · $${t.cost.toFixed(4)}` : ''}${t.told?.length ? ` · 收到人改通知 ${t.told.length} 次` : ''}${t.asked ? ' · 反问' : ''}`);
  }
  const l = record.latency;
  lines2.push(`  界面同步：${l.changes} 次写入，${l.shown} 次在时间线上显出（中位 ${secs(l.p50)}，P90 ${secs(l.p90)}，最慢 ${secs(l.max)}），${l.missing} 次没有显出块变化`);
  for (const a of record.person.filter((x2) => x2.what === 'remove clip' || x2.what === 'undo last turn')) lines2.push(`  人：${a.what} ${a.block ?? ''} → ${a.onDiskMs != null ? `落盘 ${secs(a.onDiskMs)}` : a.said ?? ''}${a.refused ? `（被拒 ${a.refused} 次后重做）` : ''}`);
  if (record.pageErrors?.length) lines2.push(`  页面错误 ${record.pageErrors.length}：${record.pageErrors.slice(0, 3).map((e) => e.error).join(' | ')}`);
  return lines2.join('\n');
}

async function run({ label, only, first }) {
  const out = join(BENCH, 'results', label);
  mkdirSync(out, { recursive: true });
  const x = first === 'codex' ? 'codex' : 'openfilm';
  const picked = only ? SCENARIOS.filter((sc) => only.split(',').includes(sc.id)) : SCENARIOS.filter((sc) => !sc.probe);
  for (const scenario of picked) {
    const pairs = scenario.agents === 'each' ? [[x, other(x)], [other(x), x]] : [[x, other(x)]];
    for (const [a, b] of pairs) {
      process.stdout.write(`${scenario.id} ${a}${scenario.agents === 'each' ? '' : `+${b}`}… `);
      const record = await runScenario(scenario, { label, x: a, y: b, out });
      console.log(summary(record));
    }
  }
}

function report(label) {
  const dir = join(BENCH, 'results', label);
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('summary')).sort()) {
    console.log(summary(JSON.parse(readFileSync(join(dir, name), 'utf8'))));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2];
  const { values, positionals } = parseArgs({ args: process.argv.slice(3), allowPositionals: true, options: {
    label: { type: 'string', default: 'together' }, only: { type: 'string' }, first: { type: 'string', default: 'openfilm' },
  } });
  if (command === 'run') await run(values);
  else if (command === 'report') report(positionals[0] ?? values.label);
  else console.log('node bench/agent-together.mjs run [--label l] [--only s1,s2,s3,s4,probe] [--first openfilm|codex] | report <label>');
}
