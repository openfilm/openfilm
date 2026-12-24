import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentHints, doctor, formatReport, logTrouble, softwareRenderer, tidy } from '../../packages/openfilm/src/doctor.mjs';

test('a path under the home folder reads ~', () => {
  assert.equal(tidy('/Volumes/Home/someone/.openfilm', '/Volumes/Home/someone'), '~/.openfilm');
  assert.equal(tidy('/opt/homebrew/bin/node', '/Volumes/Home/someone'), '/opt/homebrew/bin/node');
});

test('the agent that ran it is told by its variables\' names, never their values', () => {
  const { agents, names } = agentHints({ CLAUDECODE: '1', CLAUDE_CODE_OAUTH_TOKEN: 'secret', PATH: '/bin', CODEX_SANDBOX: 'seatbelt' });
  assert.deepEqual(agents, ['Claude Code', 'Codex']);
  assert.deepEqual(names, ['CLAUDECODE', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_SANDBOX']);
  assert.ok(!JSON.stringify({ agents, names }).includes('secret'));
  assert.deepEqual(agentHints({ PATH: '/bin', TERM_PROGRAM: 'vscode' }).agents, []);
});

test('the log\'s errors: the last few, a repeated one once with its count', () => {
  const log = ['started', 'Error: spawn EBADF', 'Error: spawn EBADF', 'Error: spawn EBADF', 'ok', 'uncaught: boom', 'x'.repeat(400) + ' failed'].join('\n');
  const lines = logTrouble(log);
  assert.deepEqual(lines.slice(0, 2), ['Error: spawn EBADF (×3)', 'uncaught: boom']);
  assert.ok(lines[2].length <= 300 && lines[2].endsWith('…'));
  assert.equal(logTrouble(log, 1).length, 1);
});

test('a WebGL drawn in software is told apart from a graphics chip', () => {
  assert.equal(softwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'), true);
  assert.equal(softwareRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'), false);
  assert.equal(softwareRenderer(null), false);
});

test('the report lists each check, then what to fix', () => {
  const text = formatReport([{ label: 'Node', text: 'v22.18.0' }, { label: 'ffmpeg', text: 'not found on the PATH', problem: 'install ffmpeg' }]);
  assert.match(text, /✓ Node {4}v22\.18\.0/);
  assert.match(text, /✗ ffmpeg {2}not found on the PATH/);
  assert.match(text, /To fix:\n {2}ffmpeg: install ffmpeg/);
  assert.match(formatReport([{ label: 'Node', text: 'v22' }]), /Nothing to fix\./);
});

test('doctor: the report says how much the projects\' .openfilm folders hold', async () => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-doctor-usage-'));
  const projects = join(home, 'Projects');
  mkdirSync(join(projects, 'Alpha', '.openfilm', 'cache'), { recursive: true });
  writeFileSync(join(projects, 'Alpha', 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  writeFileSync(join(projects, 'Alpha', '.openfilm', 'cache', 'frame.bin'), Buffer.alloc(1_500_000));
  /* what a conversation keeps to undo its turns: links to the project's own media, no room of their own */
  mkdirSync(join(projects, 'Alpha', 'assets'));
  writeFileSync(join(projects, 'Alpha', 'assets', 'rec.mkv'), Buffer.alloc(5_000_000));
  for (const turn of ['1', '2']) {
    mkdirSync(join(projects, 'Alpha', '.openfilm', 'cache', 'turn-files', turn), { recursive: true });
    linkSync(join(projects, 'Alpha', 'assets', 'rec.mkv'), join(projects, 'Alpha', '.openfilm', 'cache', 'turn-files', turn, 'rec.mkv'));
  }
  mkdirSync(join(projects, 'Beta', '.openfilm'), { recursive: true });
  writeFileSync(join(projects, 'Beta', 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  writeFileSync(join(projects, 'Beta', '.openfilm', 'id'), 'beta');
  /* the versions, the conversations, and what undoing a turn alone holds: which of them grew is what a full disk asks */
  mkdirSync(join(projects, 'Beta', '.openfilm', 'history', 'media'), { recursive: true });
  writeFileSync(join(projects, 'Beta', '.openfilm', 'history', 'media', 'f'.repeat(64)), Buffer.alloc(4_000_000));
  mkdirSync(join(projects, 'Beta', '.openfilm', 'chat'));
  writeFileSync(join(projects, 'Beta', '.openfilm', 'chat', 'one.jsonl'), Buffer.alloc(2_000_000));
  mkdirSync(join(projects, 'Beta', '.openfilm', 'cache', 'turn-files', '3'), { recursive: true });
  writeFileSync(join(projects, 'Beta', '.openfilm', 'cache', 'turn-files', '3', 'gone.mp4'), Buffer.alloc(3_000_000));
  const before = { home: process.env.OPENFILM_HOME, library: process.env.OPENFILM_LIBRARY };
  process.env.OPENFILM_HOME = join(home, '.openfilm');
  process.env.OPENFILM_LIBRARY = projects;
  try {
    const report = await doctor({ studio: { origin: 'http://127.0.0.1:4848', version: '0.2.7' }, browser: false, network: false, home });
    assert.match(report.text, /Film files +10\.\d MB in 2 projects' \.openfilm folders \(versions 4\.\d MB, to undo turns 3\.\d MB, conversations 2\.\d MB, cache 1\.5 MB\)/);
    assert.ok(!report.text.includes(home), 'no full home path, and no project names');
  } finally {
    for (const [name, value] of [['OPENFILM_HOME', before.home], ['OPENFILM_LIBRARY', before.library]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test('doctor: the log\'s errors hide keys and email addresses, as the report promises', async () => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-doctor-log-'));
  const data = join(home, '.openfilm');
  mkdirSync(join(data, 'logs'), { recursive: true });
  writeFileSync(join(data, 'logs', 'studio.log'),
    'Error: request failed with Authorization: Bearer abcdefgh12345678 and sk-proj-ABCDEFGHIJKLMNOP from alice@example.com\n');
  const before = { home: process.env.OPENFILM_HOME, library: process.env.OPENFILM_LIBRARY };
  process.env.OPENFILM_HOME = data;
  process.env.OPENFILM_LIBRARY = join(home, 'Projects');
  try {
    const { text } = await doctor({ studio: { origin: 'http://127.0.0.1:4848', version: '0.3.0' }, browser: false, network: false, home });
    assert.match(text, /\(hidden\)/);
    assert.match(text, /\(key hidden\)/);
    assert.match(text, /\(email\)/);
    assert.ok(!text.includes('abcdefgh12345678'), 'no bearer token');
    assert.ok(!text.includes('sk-proj-'), 'no key');
    assert.ok(!text.includes('alice@example.com'), 'no email address');
    assert.ok(!text.includes(home), 'no full home path');
  } finally {
    for (const [name, value] of [['OPENFILM_HOME', before.home], ['OPENFILM_LIBRARY', before.library]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test('doctor: the folders and the log, paths under home as ~', async () => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-doctor-'));
  const data = join(home, '.openfilm');
  mkdirSync(join(data, 'logs'), { recursive: true });
  writeFileSync(join(data, 'logs', 'studio.log'), `2026-10-18T00:00:00Z Error: could not read ${join(home, 'film', 'film.html')}\n`);
  const before = { home: process.env.OPENFILM_HOME, library: process.env.OPENFILM_LIBRARY };
  process.env.OPENFILM_HOME = data;
  process.env.OPENFILM_LIBRARY = join(home, 'Projects');
  try {
    const report = await doctor({ env: { CODEX_SANDBOX: 'seatbelt' }, studio: { origin: 'http://127.0.0.1:4848', version: '0.1.7' }, browser: false, network: false, home });
    assert.match(report.text, /Run by +Codex \(CODEX_SANDBOX\)/);
    assert.match(report.text, /Studio +0\.1\.7 at http:\/\/127\.0\.0\.1:4848/);
    /* what ffmpeg does on the graphics chip here, or that it does it on the processor */
    if (/ffmpeg +\d/.test(report.text)) assert.match(report.text, /Hardware +ffmpeg encodes (with [^;]+|on the processor); decodes (with \S+|on the processor)\n/);
    assert.match(report.text, /Data +~[/\\]\.openfilm/);
    assert.match(report.text, /Projects +~[/\\]Projects \(not made yet\)/);
    assert.match(report.text, /Last errors in ~.*studio\.log:\n {2}.*could not read ~[/\\]film/);
    assert.ok(!report.text.includes(home), 'no full home path');
    assert.ok(!report.text.includes('seatbelt'), 'no variable values');
  } finally {
    for (const [name, value] of [['OPENFILM_HOME', before.home], ['OPENFILM_LIBRARY', before.library]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    rmSync(home, { recursive: true, force: true });
  }
});
