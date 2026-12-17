import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordProblem, problemsFile } from '../../src/problems.mjs';
import { diagnosticsName, exportDiagnostics, turnLogForFile } from './diagnostics.mjs';

const TURN = [
  { t: 1, kind: 'prompt', agent: 'codex', text: 'make my secret film', meta: { model: '6.1 Sol' }, session: { agentInfo: { name: 'codex-acp', version: '1.13.1' } }, opened: { program: '/x/codex', adapter: '@agentclientprotocol/codex-acp' } },
  { t: 2, kind: 'sent', prompt: [{ type: 'text', text: 'make my secret film' }] },
  { t: 3, kind: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'a reply about the secret' } } },
  { t: 4, kind: 'update', update: { sessionUpdate: 'notice', severity: 'warning', title: 'Reconnecting... 2/5' } },
  { t: 4.1, kind: 'update', update: { sessionUpdate: 'tool_call', toolCallId: 'c1', title: "List files in 'secret'", name: 'exec_command', kind: 'read', status: 'in_progress', rawInput: { command: 'ls secret' } } },
  { t: 4.2, kind: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'failed', name: 'exec_command', rawOutput: { formatted_output: 'secret.txt', exit_code: 2 } } },
  { t: 4.3, kind: 'permission', params: { toolCall: { title: 'Delete secret' } } },
  { t: 4.4, kind: 'question', message: 'Which secret?' },
  { t: 5, kind: 'done', ok: false, error: 'Codex stopped while answering without saying why.' },
].map((e) => JSON.stringify(e)).join('\n');

/** What a zip's entries hold, each inflated when it was deflated (its text is, zip.mjs), one after another as text. @param {string} file */
function zipText(file) {
  const buf = readFileSync(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = buf.readUInt32LE(end + 16);
  const texts = [];
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const local = buf.readUInt32LE(at + 42);
    const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const bytes = buf.subarray(data, data + buf.readUInt32LE(at + 20));
    texts.push((buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(bytes) : bytes).toString('utf8'));
    at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return texts.join('\n');
}

test("a turn's log goes in as how it went, without what was said unless asked", () => {
  const kept = turnLogForFile(TURN, false);
  assert.doesNotMatch(kept, /secret/);
  assert.match(kept, /Reconnecting\.\.\. 2\/5/);
  assert.match(kept, /without saying why/);
  const prompt = JSON.parse(kept.split('\n')[0]);
  assert.deepEqual([prompt.kind, prompt.model, prompt.program, prompt.words], ['prompt', '6.1 Sol', '/x/codex', '(left out)']);
  const steps = kept.split('\n').map((l) => JSON.parse(l)).filter((e) => e.update?.toolCallId);
  assert.deepEqual(steps.map((e) => e.update), [
    { sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'exec_command', kind: 'read', status: 'in_progress' },
    { sessionUpdate: 'tool_call_update', toolCallId: 'c1', name: 'exec_command', status: 'failed', exitCode: 2 },
  ]);
  assert.match(kept, /"kind":"permission","words":"\(left out\)"/);
  assert.equal(turnLogForFile(TURN, true), TURN);
});

test('the diagnostic file: the report, the problems, the logs, the failed turns, and Codex\'s own log around its problem', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-diagnostics-'));
  const home = join(root, 'home');
  const appLogs = join(root, 'app-logs');
  const project = join(root, 'Film');
  const codexHome = join(root, 'codex');
  for (const dir of [join(home, 'logs'), appLogs, join(project, '.openfilm', 'logs'), codexHome]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(home, 'logs', 'studio.log'), 'listening\nexport failed: no codec\n');
  writeFileSync(join(appLogs, 'updates.log'), '{"status":"current"}\n');
  const log = join(project, '.openfilm', 'logs', 'local-abc.jsonl');
  writeFileSync(log, TURN);
  const at = new Date('2026-10-18T13:13:15Z');
  recordProblem({ area: 'agent', agent: 'Codex', agentId: 'codex', step: 'session/prompt', what: 'Codex stopped while answering without saying why.', project, log, ownLogs: codexHome }, { file: problemsFile(home), now: at });

  /* Codex's log database, as Codex keeps it */
  let sqlite = null;
  try { sqlite = await import('node:sqlite'); } catch { /* a Node without it: that part is left out */ }
  if (sqlite) {
    const db = new sqlite.DatabaseSync(join(codexHome, 'logs_2.sqlite'));
    db.exec('CREATE TABLE logs (id INTEGER PRIMARY KEY, ts INTEGER, ts_nanos INTEGER, level TEXT, target TEXT, feedback_log_body TEXT)');
    const add = db.prepare('INSERT INTO logs (ts, ts_nanos, level, target, feedback_log_body) VALUES (?, 0, ?, ?, ?)');
    const s = Math.floor(at.getTime() / 1000);
    add.run(s - 10, 'ERROR', 'codex_models_manager', 'failed to refresh available models: request timed out');
    add.run(s - 5, 'INFO', 'codex_http_client', 'using system root certificates');
    add.run(s - 3600, 'ERROR', 'codex_core', 'an hour before');
    db.close();
  }

  const made = await exportDiagnostics({ report: 'OpenFilm doctor\n✓ Node', folder: join(root, 'out'), home, appLogs, crashes: null, usage: null, now: new Date('2026-10-18T14:00:00Z') });
  assert.equal(made.path, join(root, 'out', diagnosticsName(new Date('2026-10-18T14:00:00Z'))));
  assert.deepEqual(made.files.filter((f) => f !== 'agents/codex.txt'), ['report.txt', 'problems.jsonl', 'logs/studio/studio.log', 'logs/app/updates.log', 'turns/local-abc.jsonl']);
  const zip = zipText(made.path);
  assert.match(zip, /OpenFilm doctor/);
  assert.match(zip, /export failed: no codec/);
  assert.match(zip, /Reconnecting\.\.\. 2\/5/);
  assert.doesNotMatch(zip, /secret/, 'no words of the turn');
  if (sqlite) {
    assert.ok(made.files.includes('agents/codex.txt'));
    assert.match(zip, /request timed out/);
    assert.doesNotMatch(zip, /system root certificates|an hour before/, 'only warnings and errors, around the problem');
  }
});

test("the app's crash reports go in: its own processes', the last two weeks', without the machine's identifiers", async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-diagnostics-'));
  const crashes = join(root, 'DiagnosticReports');
  mkdirSync(crashes, { recursive: true });
  const now = new Date('2026-12-11T12:00:00Z');
  const home = homedir().split('/').join('\\/');
  /* a report as macOS writes it: a line of JSON, then the report's JSON */
  const ips = (bundle, coalition, extra = '') => `{"app_name":"x","bundleID":"${bundle}","bug_type":"309"}\n{\n  "crashReporterKey" : "626EA853-6E09-47A2",\n  "storeInfo" : {"deviceIdentifierForVendor":"0DFBB335-6AE3","thirdParty":true},\n  "coalitionName" : "${coalition}",\n  "procPath" : "${home}\\/Applications\\/OpenFilm.app\\/Contents\\/MacOS\\/OpenFilm",\n  "exception" : {"type":"EXC_BREAKPOINT","signal":"SIGTRAP"},\n  "threads" : [{"triggered":true,"name":"CrBrowserMain"${extra}}]\n}\n`;
  const put = (name, text, at) => { writeFileSync(join(crashes, name), text); utimesSync(join(crashes, name), at, at); };
  put('OpenFilm-2026-12-11-192522.ips', ips('dev.openfilm.desktop', 'dev.openfilm.desktop'), new Date('2026-12-11T11:25:22Z'));
  put('OpenFilm Helper (Renderer)-2026-12-09-101010.ips', ips('dev.openfilm.desktop.helper.Renderer', 'dev.openfilm.desktop'), new Date('2026-12-09T10:10:10Z'));
  put('Electron Helper-2026-12-10-035431.ips', ips('com.github.Electron.helper', 'dev.openfilm.desktop.dev'), new Date('2026-12-10T08:54:31Z'));
  put('Safari-2026-12-11-090000.ips', ips('com.apple.Safari', 'com.apple.Safari'), new Date('2026-12-11T09:00:00Z'));
  put('OpenFilm-2026-11-01-090000.ips', ips('dev.openfilm.desktop', 'dev.openfilm.desktop'), new Date('2026-11-01T09:00:00Z'));
  put('OpenFilm-2026-12-08-090000.crash', 'Process:  OpenFilm [123]\nIdentifier:  dev.openfilm.desktop\nAnonymous UUID:  1BF44CCF-123B\nSleep/Wake UUID:  35641AFC-5FFF\n\nThread 0 Crashed:: CrBrowserMain\n', new Date('2026-12-08T09:00:00Z'));
  put('OpenFilm-notes.txt', 'dev.openfilm.desktop', new Date('2026-12-11T09:00:00Z'));

  const made = await exportDiagnostics({ report: 'r', folder: join(root, 'out'), home: join(root, 'home'), appLogs: null, crashes, usage: null, now });
  assert.deepEqual(made.files.filter((f) => f.startsWith('crashes/')), [
    'crashes/OpenFilm-2026-12-11-192522.ips', 'crashes/Electron Helper-2026-12-10-035431.ips',
    'crashes/OpenFilm Helper (Renderer)-2026-12-09-101010.ips', 'crashes/OpenFilm-2026-12-08-090000.crash',
  ], "the app's, OpenFilm Dev's and its helpers', newest first; not another app's, nor one older than two weeks");
  const zip = zipText(made.path);
  assert.match(zip, /CrBrowserMain/);
  assert.match(zip, /"crashReporterKey" : "\(hidden\)"/);
  assert.match(zip, /"deviceIdentifierForVendor":"\(hidden\)"/);
  assert.match(zip, /Anonymous UUID:  \(hidden\)/);
  assert.doesNotMatch(zip, /626EA853|0DFBB335|1BF44CCF|35641AFC/);
  assert.doesNotMatch(zip, new RegExp(home.replace(/[\\/]/g, '\\$&')), 'the home folder as the JSON writes it');
  assert.match(zip, /"procPath" : "~\\\/Applications/);
});

test("the system's reports of the app's processes that wrote a great deal go in: the app's, its helpers', its ffmpeg's (#680)", async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-diagnostics-'));
  const usage = join(root, 'system');
  mkdirSync(usage, { recursive: true });
  const now = new Date('2026-12-15T12:00:00Z');
  /* a report as macOS writes it */
  const diag = (command, path, identifier) => `Date/Time:        2026-12-15 02:06:00.000 +0800\nEnd time:         2026-12-15 03:32:00.000 +0800\nOS Version:       macOS 27.2.1\nIncident Identifier: D11BDFA5-E995\n\nCommand:          ${command}\nPath:             ${path}\n${identifier ? `Identifier:       ${identifier}\n` : ''}Event:            disk writes\nAction taken:     none\nWrites:           8590.11 MB of file backed memory dirtied over 5160 seconds\n\nHeaviest stack for the target process:\n  94   pwrite + 8 (libsystem_kernel.dylib + 17456)\n`;
  const put = (name, text, at) => { writeFileSync(join(usage, name), text); utimesSync(join(usage, name), at, at); };
  put('OpenFilm_2026-12-15-033200_Mac.diag', diag('OpenFilm', '/Applications/OpenFilm.app/Contents/MacOS/OpenFilm', 'dev.openfilm.desktop'), new Date('2026-12-15T03:32:00Z'));
  put('ffmpeg_2026-12-15-020600_Mac.diag', diag('ffmpeg', '/Applications/OpenFilm.app/Contents/Resources/runtime/ffmpeg/ffmpeg'), new Date('2026-12-15T02:06:00Z'));
  put('Electron Helper_2026-12-13-052210_Mac.diag', diag('OpenFilm Helper', '/Users/USER/Desktop/*/OpenFilm Dev.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper', 'com.github.Electron.helper'), new Date('2026-12-13T05:22:10Z'));
  put('ffmpeg_2026-12-14-120000_Mac.diag', diag('ffmpeg', '/opt/homebrew/*/ffmpeg'), new Date('2026-12-14T12:00:00Z'));
  put('node_2026-12-14-120000_Mac.diag', diag('node', '/opt/homebrew/*/node'), new Date('2026-12-14T12:00:00Z'));
  put('OpenFilm_2026-11-20-090000_Mac.diag', diag('OpenFilm', '/Applications/OpenFilm.app/Contents/MacOS/OpenFilm', 'dev.openfilm.desktop'), new Date('2026-11-20T09:00:00Z'));
  put('OpenFilm-2026-12-15-033200.ips', '{"bundleID":"dev.openfilm.desktop"}\n', new Date('2026-12-15T03:32:00Z'));

  const made = await exportDiagnostics({ report: 'r', folder: join(root, 'out'), home: join(root, 'home'), appLogs: null, crashes: null, usage, now });
  assert.deepEqual(made.files.filter((f) => f.startsWith('usage/')), [
    'usage/OpenFilm_2026-12-15-033200_Mac.diag', 'usage/ffmpeg_2026-12-15-020600_Mac.diag', 'usage/Electron Helper_2026-12-13-052210_Mac.diag',
  ], "the app's, its ffmpeg's and OpenFilm Dev's helper's, newest first; not another ffmpeg's or node's, nor one older than two weeks, nor a crash");
  const zip = zipText(made.path);
  assert.match(zip, /8590\.11 MB of file backed memory dirtied/);
  assert.match(zip, /pwrite \+ 8/);
});
