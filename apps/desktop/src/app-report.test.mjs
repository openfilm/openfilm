import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordProblem } from 'openfilm/problems';
import { agentLine, appReport, gatherAppReport, shortReport } from './app-report.mjs';

const HOME = '/Volumes/Home/someone';

test('an agent\'s line: its state, version and program, paths in home as ~', () => {
  assert.equal(agentLine({ id: 'codex', name: 'Codex', status: 'ready', path: `${HOME}/.npm-global/bin/codex` }, { ok: true, version: 'codex-cli 0.163.0' }, HOME),
    '✓ Codex          ready · codex-cli 0.163.0 · ~/.npm-global/bin/codex');
  assert.equal(agentLine({ id: 'cursor', name: 'Cursor', status: 'missing', path: null }, null, HOME), '– Cursor         missing');
  assert.match(agentLine({ id: 'claude', name: 'Claude Code', status: 'sign-in', path: '/opt/homebrew/bin/claude' }, { ok: true, version: '2.1.302' }, HOME), /^✗ Claude Code +sign-in/);
});

test('a program that does not start, or an error the app saw, is something to fix, said on one line', () => {
  const line = agentLine({ id: 'codex', name: 'Codex', status: 'ready', path: 'D:\\Profiles\\someone\\AppData\\Roaming\\npm\\codex.cmd', chosen: 'x' },
    { ok: false, error: 'Error: spawn EINVAL\n    at ChildProcess.spawn' }, 'D:\\Profiles\\someone');
  assert.match(line, /^✗ Codex/);
  assert.match(line, /--version failed: Error: spawn EINVAL at ChildProcess\.spawn/);
  assert.match(line, /~\\AppData\\Roaming\\npm\\codex\.cmd \(chosen\)/);
  assert.match(agentLine({ id: 'kimi', name: 'Kimi', status: 'ready', path: '/bin/kimi', error: 'auth_required' }, null, HOME), /^✗ Kimi .* · auth_required$/);
});

test('the report: the app, then each agent, the own-key one without a program', () => {
  const text = appReport({
    version: '0.1.8', flavor: 'release', packaged: true, channel: 'beta', electron: '44.4.0', pathSource: 'login shell', home: HOME,
    agents: [{ id: 'codex', name: 'Codex', status: 'ready', path: `${HOME}/bin/codex` }, { id: 'byok', name: 'Own key', status: 'key' }],
    versions: { codex: { ok: true, version: '0.163.0' } },
  });
  assert.match(text, /App +0\.1\.8 \(release, beta updates; Electron 44\.4\.0\)/);
  assert.match(text, /PATH from +login shell/);
  assert.match(text, /✓ Codex +ready · 0\.163\.0 · ~\/bin\/codex/);
  assert.match(text, /– Own key +key$/);
  assert.doesNotMatch(text, /Sound/);
  const heard = appReport({
    version: '0.6.2', flavor: 'release', packaged: true, electron: '45.4.1', pathSource: 'system', sound: '100%, channels -18.0 dB / -18.0 dB', agents: [], versions: {},
  });
  assert.match(heard, /\n  Sound          100%, channels -18\.0 dB \/ -18\.0 dB\n/);
});

test('gathering asks --version of the agents found, and only those', async () => {
  const asked = [];
  const text = await gatherAppReport({
    list: async () => [
      { id: 'codex', name: 'Codex', status: 'ready', path: '/bin/codex' },
      { id: 'cursor', name: 'Cursor', status: 'missing', path: null },
      { id: 'qwen', name: 'Qwen Code', status: 'ready', path: '/bin/qwen' },
    ],
    check: async (id) => { asked.push(id); if (id === 'qwen') throw new Error('boom'); return { ok: true, version: '1.0' }; },
  }, { version: '0.1.8', flavor: 'dev', packaged: false, electron: '44.4.0', pathSource: null });
  assert.deepEqual(asked.sort(), ['codex', 'qwen']);
  assert.match(text, /from source/);
  assert.match(text, /✗ Qwen Code +ready · --version failed: boom/);
});

test('the report made while Studio does not answer has the agents\' problems beside Studio\'s own', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-short-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const problems = join(dir, 'problems.jsonl');
  const now = new Date('2026-12-27T11:12:42Z');
  const facts = { version: '0.6.0', flavor: 'release', electron: '45.4.1', studio: true, problems, now };
  assert.match(shortReport(facts), /Studio utility process: present\n\nNo problems recorded in the last 7 days\.$/);
  recordProblem({ area: 'studio', step: 'GPU process', what: 'GPU process gone (crashed, 2)', t: '2026-12-25T07:37:00Z' }, { file: problems });
  recordProblem({ area: 'agent', agent: 'DeepSeek Harness', step: 'session/prompt', what: 'turn failed', t: '2026-12-27T10:00:00Z' }, { file: problems });
  const text = shortReport({ ...facts, studio: false });
  assert.match(text, /^OpenFilm 0\.6\.0 \(release\)/);
  assert.match(text, /Studio utility process: not running/);
  assert.match(text, /Problems in the last 7 days \(2\):\n.*GPU process gone.*\n.*DeepSeek Harness · session\/prompt  turn failed$/);
});
