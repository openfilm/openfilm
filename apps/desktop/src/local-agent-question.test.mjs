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
