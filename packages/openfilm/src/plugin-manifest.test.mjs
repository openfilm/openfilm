import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION, isPluginFolder, MCP_SCHEMA, PLUGIN_SCHEMA, readManifest, readMcpServers, skillsIn } from './plugin-manifest.mjs';

/** A folder with these files (path → contents; an object is written as JSON). */
async function folder(files) {
  const dir = await mkdtemp(join(tmpdir(), 'of-manifest-'));
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), typeof contents === 'string' ? contents : JSON.stringify(contents));
  }
  return dir;
}

test('an Agent Plugins manifest: its fields, OpenFilm\'s namespace, and its skills read from skills/', async () => {
  const dir = await folder({
    'plugin.json': {
      $schema: PLUGIN_SCHEMA, name: 'grade', version: '1.2.0', description: 'Color grading', author: { name: 'Ana', email: 'a@example.com', x: 1 },
      license: 'MIT', keywords: ['color', 3], extensions: { [EXTENSION]: { title: { en: 'Grade' }, workbench: 'grade' }, 'com.other.client': { anything: true } },
      surprise: 'left out',
    },
    'skills/grade/SKILL.md': '---\nname: grade\ndescription: x\n---\n',
    'skills/notes/README.md': 'not a skill: no SKILL.md',
    'skills/deep/inner/SKILL.md': 'too deep: not looked for',
  });
  try {
    const { manifest, problems } = readManifest(dir);
    assert.deepEqual(manifest, {
      name: 'grade', version: '1.2.0', description: 'Color grading', license: 'MIT', author: { name: 'Ana', email: 'a@example.com' },
      keywords: ['color'], openfilm: { title: { en: 'Grade' }, workbench: 'grade' }, skills: ['grade'], from: 'agent-plugins',
    });
    assert.deepEqual(problems, ['plugin.json has a field Agent Plugins does not: surprise (left out)']);
    assert.ok(isPluginFolder(dir));
    assert.deepEqual(skillsIn(dir), ['grade']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('what the specification says a client must refuse is refused, saying why; the rest is left out and said', async () => {
  const cases = [
    [{ name: 'x' }, /\$schema/],
    [{ $schema: 'https://example.com/other.json', name: 'x' }, /\$schema/],
    [{ $schema: PLUGIN_SCHEMA, name: 'Has Caps' }, /name/],
    [{ $schema: PLUGIN_SCHEMA, name: 'a--b' }, /name/],
    [{ $schema: PLUGIN_SCHEMA }, /name/],
  ];
  for (const [json, why] of cases) {
    const dir = await folder({ 'plugin.json': json });
    try {
      const read = readManifest(dir);
      assert.equal(read?.manifest, null, JSON.stringify(json));
      assert.match(read.problems.join('\n'), why);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
  const dir = await folder({ 'plugin.json': { $schema: PLUGIN_SCHEMA, name: 'ok', extensions: { [EXTENSION]: 'not an object' } } });
  try {
    const read = readManifest(dir);
    assert.deepEqual([read.manifest?.openfilm, read.problems], [{}, [`extensions["${EXTENSION}"] is not an object (left out)`]]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a Claude Code or Codex plugin is read for what it gives any agent; a bare skill is no plugin', async () => {
  const claude = await folder({ '.claude-plugin/plugin.json': { name: 'helper', description: 'Helps', author: 'Someone' }, 'skills/help/SKILL.md': '---\nname: help\n---\n', '.mcp.json': { mcpServers: { docs: { type: 'http', url: 'https://mcp.example.com/mcp' } } } });
  const skill = await folder({ 'SKILL.md': '---\nname: lone\n---\n', 'openfilm.json': { title: { en: 'Lone' } } });
  try {
    const { manifest } = readManifest(claude);
    assert.deepEqual([manifest.name, manifest.from, manifest.author, manifest.skills, manifest.openfilm], ['helper', 'claude', { name: 'Someone' }, ['help'], {}]);
    assert.deepEqual(readMcpServers(claude), { docs: { type: 'http', url: 'https://mcp.example.com/mcp' } });
    assert.equal(readManifest(skill), null);
    assert.equal(isPluginFolder(skill), false);
  } finally { await rm(claude, { recursive: true, force: true }); await rm(skill, { recursive: true, force: true }); }
});

test('MCP servers: Agent Plugins\' mcp.json first, its folder put in for ${PLUGIN_ROOT}; what is not one is left out', async () => {
  const dir = await folder({
    'mcp.json': { $schema: MCP_SCHEMA, mcpServers: {
      notion: { type: 'streamable-http', url: 'https://mcp.notion.com/mcp', headers: { 'X-A': 'b', n: 1 } },
      local: { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/server.mjs', 7], env: { CACHE: '${PLUGIN_DATA}/cache' }, cwd: './work' },
      plain: { type: 'streamable-http', url: 'http://insecure.example.com' },
      app: { type: 'streamable-http', url: 'http://127.0.0.1:3845/mcp' },
      'Bad Name': { type: 'stdio', command: 'x' },
    } },
    '.mcp.json': { mcpServers: { ignored: { type: 'http', url: 'https://example.com' } } },
  });
  try {
    assert.deepEqual(readMcpServers(dir, { data: '/data/x' }), {
      notion: { type: 'http', url: 'https://mcp.notion.com/mcp', headers: { 'X-A': 'b' } },
      local: { type: 'stdio', command: 'node', args: [`${dir}/server.mjs`], env: { CACHE: '/data/x/cache' }, cwd: join(dir, 'work') },
    }, 'an app\'s server on this computer is left out of anyone else\'s');
    /* OpenFilm's own may name one (Figma's), at this computer's own address alone */
    assert.deepEqual(Object.keys(readMcpServers(dir, { here: true }) ?? {}), ['notion', 'local', 'app']);
    for (const url of ['http://localhost:3845/mcp', 'http://127.0.0.1/mcp', 'http://127.0.0.1:3845@evil.example/mcp', 'http://127.0.0.1.evil.example:80/mcp', 'http://192.168.1.2:3845/mcp']) {
      const other = await folder({ 'mcp.json': { $schema: MCP_SCHEMA, mcpServers: { app: { type: 'streamable-http', url } } } });
      try { assert.equal(readMcpServers(other, { here: true }), null, url); } finally { await rm(other, { recursive: true, force: true }); }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
