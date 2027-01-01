import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

/* Load the chat's real TS module under node --test (written as JavaScript by TypeScript, which every Node can run, + the chat's '@/' alias). */
const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chatSrc = path.join(desktopDir, 'chat', 'src');

const mem = new Map();
const answerCalls = [];
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
globalThis.window = {
  localStorage: globalThis.localStorage,
  addEventListener() {},
  removeEventListener() {},
  openfilmDesktop: {
    localAgents: {
      answerQuestion: async (key, requestId, answers) => { answerCalls.push({ key, requestId, answers }); return { ok: true }; },
    },
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const base = path.join(chatSrc, specifier.slice(2));
      for (const cand of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return { url: pathToFileURL(cand).href, shortCircuit: true };
      }
    }
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      if (!fs.existsSync(base) || !fs.statSync(base).isFile()) {
        for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
          if (fs.existsSync(base + ext)) return { url: pathToFileURL(base + ext).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && (url.endsWith('.ts') || url.endsWith('.tsx'))) {
      const file = fileURLToPath(url);
      return { format: 'module', source: ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.ReactJSX } }).outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const run = await import('../chat/src/lib/local-agent-run.ts');
const { zhCN } = await import('../chat/src/i18n/locales/zh-CN.ts');

const questions = [{
  id: 'q1_6e4604cd',
  question: '这次你希望我把《还差一个》改到哪一步？第一版都会保留。',
  header: null,
  options: [
    { label: '先做一段「取景框追鼠标」的动画小样', description: '用约 10 秒试出新的光影、动作、笑点和声音，看完再决定整片。' },
    { label: '沿着「取景框追鼠标」直接做完整第二版', description: '保留圣诞合影的主题，重写中段，连同角色表演、画面和配乐一起调整。' },
  ],
  customId: null,
  multi: false,
}];

test('closing a question card (x) keeps the agent waiting and records closed-waiting, not skipped', async () => {
  answerCalls.length = 0;
  const turn = run.createLocalAgentTurn('local:close-test-1', 'minimax', 1);
  turn.ask('req-close-1', null, questions);
  assert.equal(turn.state.question?.closed ?? false, false);

  assert.equal(typeof run.closeLocalAgentQuestion, 'function');
  run.closeLocalAgentQuestion(turn.turnId);

  /* No answer is sent to the shell: the agent's elicitation stays open, so it must keep waiting. */
  assert.equal(answerCalls.length, 0);
  assert.ok(turn.state.question, 'the session is still waiting on the person');
  assert.equal(turn.state.question.closed, true);

  const row = turn.items.find((i) => i.kind === 'act' && i.act === 'chat.ask');
  assert.ok(row?.ask, 'question row still in the transcript');
  assert.equal(row.ask.status, 'closed');
  assert.notEqual(row.ask.status, 'skipped');
  assert.equal(row.pending, false);
  assert.equal(zhCN.turnAsk.closed, '已关闭，等你回复');

  /* Closing again is a no-op; when the turn eventually ends/stops, the pending card state clears. */
  run.closeLocalAgentQuestion(turn.turnId);
  assert.equal(answerCalls.length, 0);
  turn.seal();
  assert.equal(turn.state.question, null);
  assert.equal(turn.items.find(i => i.id === row.id)?.ask?.status, undefined);
});

test('answering a question normally still sends answers and marks the row answered', async () => {
  answerCalls.length = 0;
  const turn = run.createLocalAgentTurn('local:answer-test-1', 'minimax', 1);
  turn.ask('req-answer-1', null, questions);
  await run.answerLocalAgentQuestion(turn.turnId, { q1_6e4604cd: { label: questions[0].options[0].label } });
  /* not wired into turnByKey in a bare unit turn, so no shell call is expected here; the row/state must settle */
  const row = turn.items.find((i) => i.kind === 'act' && i.act === 'chat.ask');
  assert.equal(row?.ask?.status, 'answered');
  assert.equal(row?.ask?.answer, questions[0].options[0].label);
  assert.equal(turn.state.question, null);
});

const { toTraceLogItems } = await import('../chat/src/lib/agent-transcript.ts');
const { actGroupParts, answerStart, buildRuns, stepLabel, unfinished } = await import('../chat/src/lib/agent-activity-runs.ts');

test('assistant messages close on id, explicit phase or the closing chunk, not on a repeated token', () => {
  const turn = run.createLocalAgentTurn('local:paragraphs', 'openfilm', 1);
  const chunk = (messageId, text, _meta) => turn.apply({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text }, _meta });
  chunk('a', 'Checking');
  chunk('a', ' ');
  chunk('a', ' ');
  chunk('a', 'it.');
  chunk('a', '', { openfilm: { phase: 'commentary' } });
  assert.equal(turn.items[0].pending, false);
  chunk('b', 'One', { codex: { phase: 'commentary' } });
  chunk('c', 'Two', { jetbrains: { air: { phase: 'commentary' } } });
  chunk('c', 'Done', { jetbrains: { air: { phase: 'final_answer' } } });
  assert.deepEqual(turn.items.map(i => [i.text, i.phase, i.pending]), [
    ['Checking  it.', 'commentary', false], ['One', 'commentary', false], ['Two', 'commentary', false], ['Done', 'final_answer', true],
  ]);
  assert.equal(answerStart(toTraceLogItems(turn.items)), 3);
  turn.seal();
});

test('pending inputs move on delivery, ignore duplicate acknowledgements and never become part of an answer', () => {
  const turn = run.createLocalAgentTurn('local:delivery', 'openfilm', 1);
  const say = text => turn.apply({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  say('First');
  let delivered = 0;
  turn.onDelivery.set('a', () => delivered++);
  turn.input('a', 'Next', 'followUp');
  assert.equal(delivered, 0);
  say(' answer');
  turn.apply({ sessionUpdate: 'tool_call', toolCallId: 'check', title: 'Read', kind: 'read' });
  turn.input('a', 'Next');
  turn.input('a', 'Next', 'followUp');
  turn.input('a', 'Next');
  say('Second');
  turn.input('b', 'Adjust', 'steer');
  turn.input('b', 'Adjust');
  say('Third');
  turn.input('c', 'Pending', 'steer');
  turn.input('d', 'Check', 'unknown');
  assert.equal(delivered, 1);
  const crash = run.restingItems(turn.items);
  assert.equal(crash.find(item => item.text === 'Pending').inputState, 'unknown');
  assert.equal(crash.find(item => item.kind === 'act').outcome, 'interrupted');
  assert.equal(turn.items.find(item => item.text === 'Pending').inputState, 'steer');
  turn.interrupt();
  assert.deepEqual(turn.items.map(i => i.text ?? i.outcome), ['First answer', 'interrupted', 'Next', 'Second', 'Adjust', 'Third', 'Pending', 'Check']);
  assert.deepEqual(turn.items.filter(i => i.kind === 'input').map(i => i.inputState), [undefined, undefined, 'unsent', 'unknown']);
  assert.equal(answerStart(turn.items), 5);
  assert.ok(turn.items.every(item => !item.pending));
});

test('parallel calls settle independently, and a failed step is a step like any other, without tool data', () => {
  const turn = run.createLocalAgentTurn('local:parallel', 'openfilm', 1);
  const start = (id, title, rawInput) => turn.apply({ sessionUpdate: 'tool_call', toolCallId: id, kind: 'execute', title, rawInput });
  const end = (id, status) => turn.apply({ sessionUpdate: 'tool_call_update', toolCallId: id, status, rawOutput: 'private-output' });
  start('browser', 'Shell', { command: 'openfilm browser type private-value' });
  start('external', 'mcp__private__test', { server: 'private-server', tool: 'private-tool', arguments: { token: 'private-key' } });
  end('external', 'failed');
  end('external', 'completed');
  assert.equal(turn.items[0].pending, true);
  end('browser', 'failed');
  turn.apply({ sessionUpdate: 'tool_call', toolCallId: 'ask', title: 'Ask', kind: 'other' });
  turn.ask('ask', 'ask', questions);
  end('ask', 'failed');
  turn.apply({ sessionUpdate: 'tool_call_update', toolCallId: 'late', status: 'failed' });
  turn.seal();
  const rows = toTraceLogItems(turn.items);
  /* each has its row: the failed command, the external step, the question and the late one */
  assert.deepEqual(rows.map(row => row.outcome), ['failed', 'failed', 'failed', 'failed']);
  assert.ok(rows.every(row => !unfinished(row)));
  assert.deepEqual(buildRuns(rows).map(run => run.items.map(stepLabel)), [['act.command.run', 'activityStep.external'], ['activityStep.tool']]);
  /* a stopped step is told as such */
  assert.ok(unfinished({ kind: 'act', label: 'act.command.run', outcome: 'interrupted' }));
  const failed = { kind: 'act', label: 'act.command.run', outcome: 'failed' };
  assert.deepEqual(actGroupParts([failed, { ...failed, outcome: 'completed' }]), [{ label: 'act.command.run', count: 2 }]);
  assert.doesNotMatch(JSON.stringify(turn.items), /private/);
  assert.ok(rows.every(row => !row.detail && !row.pending));
});

test('only explicit determinate progress is shown, and completion settles the same tool row', () => {
  const turn = run.createLocalAgentTurn('local:progress', 'openfilm', 1);
  const update = (progress, status) => turn.apply({ sessionUpdate: 'tool_call_update', toolCallId: 'c', _meta: { openfilm: { progress } }, status });
  const rows = () => toTraceLogItems(turn.items);
  turn.apply({ sessionUpdate: 'tool_call', toolCallId: 'c', title: 'echo 80%', kind: 'execute' });
  update({ progress: 12 });
  update({ progress: 9, total: 0 });
  assert.equal(rows()[0].progress ?? null, null);
  update({ progress: 2, total: 5 });
  assert.equal(rows()[0].progress, 0.4);
  update(undefined, 'completed');
  turn.seal();
  assert.deepEqual(rows().map(row => [row.id, row.outcome, row.pending]), [['act:c', 'completed', false]]);
});

test('a reloaded session keeps confirmed answers and clears resolved requests only', async () => {
  const bridge = window.openfilmDesktop.localAgents;
  const turnId = 'local:replay-answers';
  bridge.onEvent = () => () => {};
  bridge.running = async () => [{
    key: 'k', agent: 'byok', cwd: '/demo', meta: { turnId, projectId: 'demo', sessionId: 's', turnNo: 1 },
    events: [
      { kind: 'question', requestId: 'q', questions },
      { kind: 'question-answer', requestId: 'wrong', answers: null },
      { kind: 'question-answer', requestId: 'q', answers: { [questions[0].id]: { text: 'Preview only' } } },
    ],
    done: null,
  }];
  const [recovered] = await run.recoverLocalAgentTurns('demo');
  assert.equal(recovered.turn.state.question, null);
  assert.equal(recovered.turn.items[0].ask.answer, 'Preview only');
});

test('every agent works in the chat with full access: by its session or its own switch, whatever was picked or configured', async () => {
  const { effectivePrefs } = await import('../chat/src/state/local-agent-store.ts');
  const { AGENTS, HARNESS_AGENTS } = await import('./agents.mjs');
  assert.deepEqual(effectivePrefs({}, 'codex'), { mode: 'agent-full-access' });
  assert.deepEqual(effectivePrefs({}, 'claude'), { mode: 'bypassPermissions' });
  assert.deepEqual(effectivePrefs({ codex: { mode: 'read-only', model: 'test' } }, 'codex'), { mode: 'agent-full-access', model: 'test' });
  const options = [{ id: 'model', category: 'model', currentValue: 'a', options: [{ value: 'a', name: 'A' }] }];
  assert.deepEqual(effectivePrefs({ claude: { model: 'a' } }, 'claude', null, options), { model: 'a', mode: 'bypassPermissions' });
  /* those with neither are answered yes when they ask (local-agents-ipc.mjs), or never ask */
  const answered = Object.keys(AGENTS).filter(id => !HARNESS_AGENTS.includes(id) && !AGENTS[id].full && !Object.keys(effectivePrefs({}, id)).length);
  assert.deepEqual(answered.sort(), ['antigravity', 'deepseek', 'hermes', 'kiro', 'mimo', 'muse', 'opencode', 'zcode']);
});
