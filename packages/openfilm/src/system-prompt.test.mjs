import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { systemPrompt } from './system-prompt.mjs';
import { join } from 'node:path';
import { PLUGINS } from './plugins.mjs';
import { readManifest } from './plugin-manifest.mjs';
import { pluginsDir } from './plugins-dir.mjs';

test('the system prompt is a few lines: where the agent is, that skills say how, and in the app how to be with the person and spend their requests', () => {
  for (const where of ['terminal', 'app']) {
    const prompt = systemPrompt(where);
    /* in the app it also says how to work (act once you know enough, calls in one step, a change looked at once), as an
       agent harness's own prompt does: the app's own agent has no other */
    assert.ok(prompt.split(/\s+/).length < (where === 'app' ? 500 : 140), `${where}: ${prompt.split(/\s+/).length} words`);
    /* an agent in a terminal is someone's own: how it talks with them is not OpenFilm's to say */
    assert.equal(prompt.split('Reply in the language').length - 1, where === 'app' ? 1 : 0);
    assert.match(prompt, /`openfilm skill <name>…` prints them, several at once\. A skill's folder/);
    assert.ok(!prompt.includes('openfilm skills'), 'no search: every skill on is listed');
    assert.ok(!prompt.includes('<!--'), 'the marks of the file are not part of it');
  }
});

test('it holds nothing of any one kind of work: no plugin\'s file, command or name, no command but the ones that reach the skills and Studio', () => {
  /* what the plugins here declare (their manifests): the files they open, their actions' command words, their ids */
  const said = PLUGINS.flatMap((p) => [`\`${p.id}\``, `openfilm ${p.id}`, ...(p.opens ?? []).filter((f) => !/[*?]/.test(f)),
    ...Object.entries(readManifest(join(pluginsDir(), p.id))?.manifest?.openfilm?.actions ?? {}).flatMap(([name]) => [`openfilm ${p.id} ${name}`])]);
  for (const where of ['terminal', 'app']) {
    const prompt = systemPrompt(where);
    for (const word of said) {
      assert.ok(!prompt.includes(word), `${where}: ${word}`);
    }
    assert.deepEqual([...new Set(prompt.match(/`openfilm[^`]*`/g))].sort(), [
      ...(where === 'terminal' ? ['`openfilm <command> --help`', '`openfilm open <folder>`'] : []), '`openfilm skill <name>…`',
    ].sort());
  }
});

test('an agent in a terminal is told how Studio is opened; one in the app, that it is open beside it', () => {
  assert.match(systemPrompt('terminal'), /`openfilm open <folder>` starts Studio on a project/);
  assert.ok(!systemPrompt('terminal').includes('already open beside this chat'));
  assert.match(systemPrompt('app'), /Studio is open beside this chat/);
  assert.match(systemPrompt('app'), /Write only there, except a skill they ask for\. .*<local_references>.*outside the project\. Keep originals untouched\./);
  assert.ok(!systemPrompt('terminal').includes('<local_references>'));
  /* in the app Studio is never opened: not a word of how it is */
  assert.ok(!systemPrompt('app').includes('openfilm open'));
  assert.ok(!systemPrompt('app').includes('starts Studio on a project'));
  /* a text of another's with the same marks is read the same way */
  assert.equal(systemPrompt('app', 'A\n\n<!-- in a terminal -->\nT\n\n<!-- in the app -->\nP\n\n<!-- everywhere -->\nE\n'), 'A\n\nP\n\nE\n');
});

test('a skill the person asks for is made in their skills folder, theirs in every project, and `openfilm` says where that is', () => {
  /* made in a project's skills/, it was in no other project, and gone from the composer after each change to it
     (reported 2026-12-14): the person's folder is where one goes, the project's only when they ask (src/skills.mjs mineLine) */
  for (const where of ['terminal', 'app']) assert.match(systemPrompt(where), /copy what the work uses into the project\. Make a skill they ask for in their skills folder\.\n$/);
  const cli = fileURLToPath(new URL('../bin/openfilm.mjs', import.meta.url));
  const mine = join(fileURLToPath(new URL('.', import.meta.url)), 'no-such-skills-folder');
  for (const agent of ['', 'app:c1']) {
    const out = spawnSync(process.execPath, [cli], { encoding: 'utf8', env: { ...process.env, OPENFILM_AGENT: agent, OPENFILM_SKILLS: mine, OPENFILM_NO_UPDATE_CHECK: '1' } }).stdout;
    assert.match(out, new RegExp(`\\n\\nThe person's skills folder, where a skill they ask you to make goes \\(a folder of its own, for every project; one they want kept with this film alone goes in the project's \`skills/\`\\): ${mine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`), agent || 'terminal');
  }
});

test('in the app it says how the person points at Studio and how to point back; what follows `#` is each skill\'s', () => {
  assert.match(systemPrompt('app'), /comes as numbered links after their message/);
  assert.match(systemPrompt('app'), /Point back with Markdown links to the project's files/);
  assert.ok(!systemPrompt('terminal').includes('numbered links'), 'a terminal has no chat to point in');
  for (const where of ['terminal', 'app']) assert.ok(!/#t=|xywh|#s\d/.test(systemPrompt(where)), `${where}: the film's links are the film skill's`);
});

test("`openfilm --help` in the app leaves out what is never run there, opening Studio and updating it, and keeps rendering (for a person whose Export failed)", () => {
  const cli = fileURLToPath(new URL('../bin/openfilm.mjs', import.meta.url));
  const help = (agent) => spawnSync(process.execPath, [cli, '--help'], {
    encoding: 'utf8', env: { ...process.env, OPENFILM_AGENT: agent, OPENFILM_RUN: 'openfilm', OPENFILM_NO_UPDATE_CHECK: '1' },
  }).stdout;
  const app = help('app:c1'), terminal = help('');
  for (const command of ['openfilm open', 'openfilm update']) {
    assert.ok(terminal.includes(command), `terminal: ${command}`);
    assert.ok(!app.includes(command), `app: ${command}`);
  }
  for (const text of [app, terminal]) {
    /* each plugin's actions under its name, from the manifests */
    assert.match(text, /^ {2}openfilm film <action> … +look, render, export, history, track, captions, markers$/m);
    assert.match(text, /^ {2}openfilm media <action> … +get$/m);
    assert.match(text, /^ {2}openfilm <plugin> <action> --help /m);
    assert.ok(!/openfilm (look|render|get)\b|transition/.test(text), 'no old words (they are gone), no transitions');
  }
});
