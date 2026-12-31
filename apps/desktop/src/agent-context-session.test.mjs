// One way for every agent (agent-context.mjs through agents.mjs), shown with someone else's: a fake agent speaking ACP is
// told OpenFilm's guidance and the whole context with its first message, nothing more while nothing changes, a note when
// a plugin is turned off, all again after it compacted its conversation, and only what changed when another session
// takes the conversation up again.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

/* which plugins are on is read from a scratch Studio home, never the person's; no skills of theirs */
process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-ctx-home-'));
delete process.env.OPENFILM_SHARED_HOME;
process.env.OPENFILM_OFFICIAL_SKILLS = mkdtempSync(join(tmpdir(), 'of-ctx-installed-'));
const { AgentSession, setChosenPaths } = await import('./agents.mjs');
const { registerChatIpc } = await import('./chat-ipc.mjs');

/** A fake agent: each prompt's blocks kept; a conversation taken up again by its id; "compact now" compacts it. */
function fakeAgent(dir) {
  const prompts = join(dir, 'prompts.jsonl');
  const program = join(dir, 'agent.mjs');
  writeFileSync(program, `
    import { createInterface } from 'node:readline';
    import { appendFileSync } from 'node:fs';
    const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
    const update = (sessionId, u) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } });
    createInterface({ input: process.stdin }).on('line', (line) => {
      const r = JSON.parse(line);
      if (r.method === 'initialize') send({ jsonrpc: '2.0', id: r.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } }, authMethods: [] } });
      if (r.method === 'session/new') send({ jsonrpc: '2.0', id: r.id, result: { sessionId: 'conversation-1' } });
      if (r.method === 'session/resume') send({ jsonrpc: '2.0', id: r.id, result: {} });
      if (r.method === 'session/prompt') {
        appendFileSync(${JSON.stringify(prompts)}, JSON.stringify(r.params.prompt) + '\\n');
        const last = r.params.prompt.at(-1).text;
        if (last === 'cancel' || last === 'silent') return send({ jsonrpc: '2.0', id: r.id, result: { stopReason: last === 'cancel' ? 'cancelled' : 'end_turn' } });
        const text = r.params.prompt.map((b) => b.text ?? '').join('\\n');
        if (/compact now/.test(text)) update(r.params.sessionId, { sessionUpdate: 'notice', severity: 'info', title: 'Context compacted', description: 'Conversation compacted.' });
        update(r.params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } });
        setTimeout(() => send({ jsonrpc: '2.0', id: r.id, result: { stopReason: 'end_turn' } }), 20);
      }
    });
  `);
  return { program, prompts: () => (existsSync(prompts) ? readFileSync(prompts, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}

test('an agent is told all with its first message, nothing while nothing changes, a note after a switch, all again after a compaction, and what changed when taken up again', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ctx-'));
  const cwd = join(dir, 'film');
  const prefsHome = join(dir, 'studio');
  mkdirSync(cwd);
  mkdirSync(prefsHome);
  const agent = fakeAgent(dir);
  setChosenPaths({ kimi: agent.program });
  const handlers = new Map();
  const { projectFiles } = registerChatIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, projects: async () => [cwd], turns: {}, log: () => {},
  });
  const filesAt = (turnId) => handlers.get('desktop:chat:snapshot')({}, { project: cwd, turnId });
  const skills = { dataDir: join(dir, 'data'), prefsHome, mine: join(dir, 'mine'), projectFiles };
  const said = (n) => agent.prompts()[n];
  const session = new AgentSession({ agent: 'kimi', cwd, skills });
  try {
    await session.start();
    let stopped = false;
    const pending = session.prompt([{ type: 'text', text: 'too early' }], { isStopped: () => stopped });
    stopped = true;
    assert.equal(await pending, 'cancelled');
    await session.prompt([{ type: 'text', text: 'hello' }]);
    assert.equal(said(0).length, 2, 'what it is told, then the person\'s message');
    assert.match(said(0)[0].text, /^<openfilm_instructions>\n# OpenFilm\n/, 'it has no place of its own for the guidance: with the first message');
    assert.match(said(0)[0].text, /<\/openfilm_instructions>\n\n<openfilm_context>\nThe project's folder, where you work: /);
    assert.match(said(0)[0].text, /- `openfilm\/film`: /);
    assert.match(said(0)[0].text, /- `openfilm\/canvas`/);
    assert.match(said(0)[0].text, /\nThese are not in any skill tool of your own/, 'an outside agent may have one, which fails on OpenFilm\'s skills');
    assert.deepEqual(said(0)[1], { type: 'text', text: 'hello' });
    await session.prompt([{ type: 'text', text: 'again' }]);
    assert.deepEqual(said(1), [{ type: 'text', text: 'again' }], 'nothing changed: nothing told');
    writeFileSync(join(prefsHome, 'prefs.json'), JSON.stringify({ plugins: { canvas: false } }));
    await session.prompt([{ type: 'text', text: 'and now' }]);
    assert.deepEqual(said(2), [{ type: 'text', text: 'and now' }], 'turned off: not named, nothing else changed, nothing told');
    await session.prompt([{ type: 'text', text: 'compact now' }]);
    await session.prompt([{ type: 'text', text: 'after' }]);
    assert.match(said(4)[0].text, /^<openfilm_instructions>[\s\S]*<openfilm_context>/, 'compacted: all again, the guidance too');
    assert.doesNotMatch(said(4)[0].text, /openfilm\/canvas/, 'as it is now');
    await filesAt('first');
    assert.equal(projectFiles(dir, 'first'), undefined, 'a turn in a different project');
    assert.equal(projectFiles(cwd, 'other'), undefined, 'another turn');
    await session.prompt([{ type: 'text', text: '把三个镜头剪成一支短片' }], { turnId: 'first' });
    assert.deepEqual(said(5), [
      { type: 'text', text: '把三个镜头剪成一支短片' },
      { type: 'text', text: '<openfilm_reply_language>回复语言：中文。写给对方看的每一句都用中文，第一句也是。</openfilm_reply_language>' },
    ], 'the language to answer in, after the person\'s words');
  } finally {
    session.close();
    await session.ended();
  }
  /* the canvas on again while no session was open; the conversation taken up again by another session */
  writeFileSync(join(prefsHome, 'prefs.json'), JSON.stringify({ plugins: {} }));
  const again = new AgentSession({ agent: 'kimi', cwd, skills, resume: 'conversation-1' });
  try {
    const info = await again.start();
    assert.equal(info.resumed, true);
    mkdirSync(join(cwd, 'assets'));
    writeFileSync(join(cwd, 'assets', 'new.mp4'), 'new footage');
    await filesAt('second');
    await again.prompt([{ type: 'text', text: 'back' }], { turnId: 'second' });
    assert.match(said(6)[0].text, /^<openfilm_context_note>\nSince you were last told:\n\nSkills given now, or changed[^\n]*\n- `openfilm\/canvas`/, 'only what changed');
    assert.doesNotMatch(said(6)[0].text, /openfilm_instructions|<openfilm_context>/);
    assert.match(said(6)[0].text, /assets\/new\.mp4/);
    await filesAt('third');
    await again.prompt([{ type: 'text', text: 'and again' }], { turnId: 'third' });
    assert.deepEqual(said(7), [{ type: 'text', text: 'and again' }]);
    writeFileSync(join(cwd, 'notes.md'), 'new note');
    await filesAt('fourth');
    assert.equal(await again.prompt([{ type: 'text', text: 'cancel' }], { turnId: 'fourth' }), 'cancelled');
    await filesAt('fifth');
    await assert.rejects(again.prompt([{ type: 'text', text: 'silent' }], { turnId: 'fifth' }), { code: 'empty-turn' });
    await filesAt('sixth');
    await again.prompt([{ type: 'text', text: 'continue' }], { turnId: 'sixth' });
    for (const index of [8, 9, 10]) assert.match(said(index)[0].text, /notes\.md/, 'not counted until delivered');
  } finally {
    again.close();
    await again.ended();
    setChosenPaths({});
    rmSync(dir, { recursive: true, force: true });
  }
});
