import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OWN_TOOLS, picturesOf, Refused } from '../../packages/openfilm/src/mcp-tools.mjs';
import { checkJson } from '../../packages/openfilm/src/json-schema.mjs';

/** A project with a film, a file outside it, and each tool called in it. */
function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-mcp-tools-')));
  const film = join(root, 'film');
  mkdirSync(join(film, '.openfilm'), { recursive: true });
  mkdirSync(join(film, 'assets'));
  writeFileSync(join(film, '.openfilm', 'id'), 'abcdefghijkl');
  writeFileSync(join(film, 'film.html'), '<section>\n  <video src="a.mp4"></video>\n  <video src="b.mp4"></video>\n</section>\n');
  writeFileSync(join(root, 'secret.txt'), 'outside');
  const call = (name, input = {}, at = film) => {
    const tool = OWN_TOOLS.find((t) => t.name === name);
    assert.deepEqual(checkJson(input, tool.input), [], `${name} takes it`);
    return tool.run(input, { cwd: at, project: at, run: 'openfilm', say: () => {}, enter: () => {} });
  };
  return { root, film, call, done: () => rmSync(root, { recursive: true, force: true }) };
}
const refused = (/** @type {RegExp} */ why) => (/** @type {Error} */ e) => { assert.ok(e instanceof Refused, String(e)); assert.match(e.message, why); return true; };

test('the project\'s files are listed, read, written and changed; the tools\' own folders are left out', async () => {
  const { film, call, done } = project();
  try {
    assert.deepEqual((await call('list_files')).lines, ['film.html  81 bytes']);
    assert.deepEqual((await call('write_file', { path: 'scenes/title.html', content: '<h1>Hi</h1>\n' })).lines, ['Written: scenes/title.html']);
    assert.deepEqual((await call('write_file', { path: 'scenes/title.html', content: '<h1>Hello</h1>\n' })).lines, ['Written over: scenes/title.html']);
    assert.deepEqual((await call('list_files', { folder: 'scenes' })).lines, ['scenes/title.html  15 bytes']);
    assert.equal((await call('read_file', { path: 'film.html' })).lines.join('\n'), readFileSync(join(film, 'film.html'), 'utf8'));
    assert.deepEqual((await call('read_file', { path: 'film.html', from: 2, lines: 1 })).lines, ['  <video src="a.mp4"></video>', '(lines 2 to 2 of 5)']);
    await call('edit_file', { path: 'film.html', edits: [{ old: 'a.mp4', new: 'c.mp4' }, { old: '<video', new: '<video muted', all: true }] });
    assert.equal(readFileSync(join(film, 'film.html'), 'utf8'), '<section>\n  <video muted src="c.mp4"></video>\n  <video muted src="b.mp4"></video>\n</section>\n');
  } finally { done(); }
});

test('changes to a file are all made or none, and one that could be meant for two places is not guessed', async () => {
  const { film, call, done } = project();
  try {
    const before = readFileSync(join(film, 'film.html'), 'utf8');
    await assert.rejects(call('edit_file', { path: 'film.html', edits: [{ old: 'a.mp4', new: 'c.mp4' }, { old: 'gone.mp4', new: 'x' }] }), refused(/edit 2: `old` is not in film\.html as written: read it again\. Nothing was changed/));
    await assert.rejects(call('edit_file', { path: 'film.html', edits: [{ old: '<video', new: '<audio' }] }), refused(/in film\.html 2 times/));
    assert.equal(readFileSync(join(film, 'film.html'), 'utf8'), before);
  } finally { done(); }
});

test('nothing is read or written outside the project, by a path or by a link, nor in the tools\' folders', async () => {
  const { root, film, call, done } = project();
  try {
    for (const path of ['../secret.txt', join(root, 'secret.txt')]) {
      await assert.rejects(call('read_file', { path }), refused(/outside the project/));
      await assert.rejects(call('write_file', { path, content: 'x' }), refused(/outside the project/));
    }
    for (const path of ['.openfilm/id', '.git/config', 'assets/.hidden']) await assert.rejects(call('write_file', { path, content: 'x' }), refused(/begin with a dot/));
    if (process.platform !== 'win32') {
      symlinkSync(root, join(film, 'way-out'));
      symlinkSync(join(root, 'secret.txt'), join(film, 'secret.txt'));
      await assert.rejects(call('read_file', { path: 'secret.txt' }), refused(/link to outside/));
      await assert.rejects(call('write_file', { path: 'secret.txt', content: 'x' }), refused(/link to outside/));
      await assert.rejects(call('write_file', { path: 'way-out/new/file.txt', content: 'x' }), refused(/link to outside/));
      await assert.rejects(call('edit_file', { path: 'way-out/secret.txt', edits: [{ old: 'outside', new: 'in' }] }), refused(/link to outside/));
      /* a sibling whose name begins as the project's is no part of it */
      mkdirSync(join(root, 'film 2'));
      await assert.rejects(call('write_file', { path: '../film 2/x.txt', content: 'x' }), refused(/outside the project/));
    }
    assert.equal(readFileSync(join(root, 'secret.txt'), 'utf8'), 'outside');
  } finally { done(); }
});

test('in one of its timelines the files are still the whole project\'s', async () => {
  const { film, call, done } = project();
  try {
    const tall = join(film, 'timelines', 'Tall');
    mkdirSync(tall, { recursive: true });
    writeFileSync(join(tall, 'film.html'), '<section></section>\n');
    assert.ok((await call('list_files', {}, tall)).lines.includes('timelines/Tall/film.html  20 bytes'));
    assert.match((await call('read_file', { path: 'film.html' }, tall)).lines.join('\n'), /a\.mp4/);
  } finally { done(); }
});

test('without a project each says to open one; a recording is not read as text; a picture is shown', async () => {
  const { film, call, done } = project();
  try {
    await assert.rejects(OWN_TOOLS.find((t) => t.name === 'read_file').run({ path: 'film.html' }, { cwd: film, project: null, run: 'openfilm', say: () => {}, enter: () => {} }), refused(/No project is open yet/));
    writeFileSync(join(film, 'assets', 'a.mp4'), 'x');
    await assert.rejects(call('read_file', { path: 'assets/a.mp4' }), refused(/is a recording/));
    writeFileSync(join(film, 'data.bin'), Buffer.from([1, 0, 2]));
    await assert.rejects(call('read_file', { path: 'data.bin' }), refused(/not a text file/));
    const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    writeFileSync(join(film, 'assets', 'dot.png'), dot);
    const shown = await call('read_file', { path: 'assets/dot.png' });
    assert.deepEqual(shown.pictures, [join(film, 'assets', 'dot.png')]);
    assert.deepEqual(await picturesOf(shown.pictures), [{ type: 'image', mimeType: 'image/png', data: dot.toString('base64') }]);
    await assert.rejects(call('read_file', { path: 'film.html', from: 99 }), refused(/^film\.html has 5 lines\.$/));
  } finally { done(); }
});

test('large pictures are shown smaller, all of one answer under the megabyte some hosts take; one that cannot be read is said', async () => {
  const { film, done } = project();
  try {
    const large = join(film, 'large.png');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=3000x2000,noise=alls=60:allf=t', '-frames:v', '1', large]);
    for (const files of [[large], Array(8).fill(large)]) {
      const shown = await picturesOf(files);
      assert.ok(shown.every((p) => p.type === 'image' && p.mimeType === 'image/jpeg' && Buffer.from(p.data, 'base64').length > 5000));
      assert.ok(JSON.stringify(shown).length < 1_000_000);
    }
    const none = join(film, 'none.png');
    const [said] = await picturesOf([none]);
    assert.equal(said.type, 'text');
    assert.ok(said.text.startsWith(`${none} could not be shown: `));
  } finally { done(); }
});

test('many changes to one file at once, by one agent and by two, are all there: none said made and lost', { timeout: 60_000 }, async () => {
  const { film, call, done } = project();
  const file = join(film, 'rows.txt');
  const rows = (/** @type {string} */ to) => Array.from({ length: 40 }, (_, i) => `row${i}=${to}`).join('\n');
  try {
    writeFileSync(file, rows('old'));
    await Promise.all(Array.from({ length: 40 }, (_, i) => call('edit_file', { path: 'rows.txt', edits: [{ old: `row${i}=old`, new: `row${i}=$& new` }] })));
    assert.equal(readFileSync(file, 'utf8'), rows('$& new'));
    /* each agent's host starts a server of its own */
    writeFileSync(file, rows('old'));
    const program = `const { OWN_TOOLS } = await import(process.argv[1]); const [film, odd] = process.argv.slice(2);
      const edit = OWN_TOOLS.find((t) => t.name === 'edit_file');
      await Promise.all(Array.from({ length: 40 }, (_, i) => i % 2 === Number(odd) && edit.run({ path: 'rows.txt', edits: [{ old: 'row' + i + '=old', new: 'row' + i + '=new' }] }, { cwd: film, project: film })));`;
    const ends = await Promise.all(['0', '1'].map((odd) => new Promise((end) => {
      spawn(process.execPath, ['--input-type=module', '-e', program, new URL('../../packages/openfilm/src/mcp-tools.mjs', import.meta.url).href, film, odd], { stdio: ['ignore', 'inherit', 'inherit'] }).on('exit', end);
    })));
    assert.deepEqual(ends, [0, 0]);
    assert.equal(readFileSync(file, 'utf8'), rows('new'));
  } finally { done(); }
});

test('a project\'s name stays in the projects folder', async () => {
  const { root, call, done } = project();
  const saved = process.env.OPENFILM_LIBRARY;
  process.env.OPENFILM_LIBRARY = join(root, 'films');
  try {
    for (const name of ['../escaped', 'a/../../escaped', '..', '   ']) await assert.rejects(call('open', { project: name }), refused(/is no name for a project/));
    assert.equal(existsSync(join(root, 'escaped')), false);
  } finally { if (saved === undefined) delete process.env.OPENFILM_LIBRARY; else process.env.OPENFILM_LIBRARY = saved; done(); }
});

test('files go to the trash, all named or none; of a link the link alone, never a folder, the tools\' files or one outside', async () => {
  const { root, film, call, done } = project();
  const was = process.env.OPENFILM_TRASH_DIR;
  process.env.OPENFILM_TRASH_DIR = join(root, 'trash');
  try {
    writeFileSync(join(film, 'assets', '字幕 lines.txt'), 'one');
    writeFileSync(join(film, 'notes.txt'), 'two');
    for (const [path, why] of /** @type {[string, RegExp][]} */ ([['../secret.txt', /outside the project/], ['.openfilm/id', /begin with a dot/], ['assets', /is a folder/], ['gone.txt', /There is no gone\.txt/], ['.', /which file/]])) {
      await assert.rejects(call('delete_file', { paths: ['notes.txt', path] }), refused(why));
    }
    assert.ok(existsSync(join(film, 'notes.txt')), 'one that may not go keeps the others');
    assert.deepEqual((await call('delete_file', { paths: ['assets/字幕 lines.txt', 'notes.txt', './notes.txt'] })).lines, ['In the trash: assets/字幕 lines.txt', 'In the trash: notes.txt']);
    assert.deepEqual([existsSync(join(film, 'notes.txt')), readFileSync(join(root, 'trash', 'notes.txt'), 'utf8')], [false, 'two']);
    if (process.platform !== 'win32') {
      symlinkSync(join(root, 'secret.txt'), join(film, 'assets', 'linked.txt'));
      mkdirSync(join(root, 'elsewhere'));
      writeFileSync(join(root, 'elsewhere', 'mine.txt'), 'mine');
      symlinkSync(join(root, 'elsewhere'), join(film, 'shared'));
      await assert.rejects(call('delete_file', { paths: ['shared/mine.txt'] }), refused(/outside the project/));
      await call('delete_file', { paths: ['assets/linked.txt'] });
      assert.deepEqual([existsSync(join(film, 'assets', 'linked.txt')), readFileSync(join(root, 'secret.txt'), 'utf8'), existsSync(join(root, 'elsewhere', 'mine.txt'))], [false, 'outside', true]);
    }
  } finally {
    if (was === undefined) delete process.env.OPENFILM_TRASH_DIR; else process.env.OPENFILM_TRASH_DIR = was;
    done();
  }
});
