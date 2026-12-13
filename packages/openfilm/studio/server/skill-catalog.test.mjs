import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { approvedWords, trustKeysForTests, trustedWords } from '../../src/trust.mjs';
import { revokedNow, findSkill, listSkills, offeredSkills, pluginRuns, pluginTrusted, setPluginRuns, setSkillOn, skillsOff, trustedNow, usableSkills } from '../../src/skills.mjs';
import { setSharedPref, sharedPref } from '../../src/locations.mjs';
import { autoUpdateSkills, autoUpdates, communitySources, compareVersions, entrySharers, entrySources, fetchEntry, hostedCommit, indexEntries, replaceSkill, replacements, rollbackSkill, setAutoUpdate, setCommunitySources, skillVersions, skillsReplaced, updateAdds, catalogSkills, installSkill, installedStanding, manifestFiles, readCatalog, readDiscover, refreshCatalog, uninstallSkill } from './skill-catalog.mjs';

/** A fake GitHub: its API lists a folder's files at a commit, its raw host sends each, whatever the repository. `repos[commit]` → { path: text } */
async function github(/** @type {Record<string, Record<string, string>>} */ commits) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const tree = /^\/repos\/[\w.-]+\/[\w.-]+\/git\/trees\/([0-9a-f]{40})(?:%3A|:)(.+)$/.exec(url.pathname);
    if (tree) {
      const files = commits[tree[1]];
      const folder = decodeURIComponent(tree[2]);
      if (!files) { res.writeHead(404).end('{}'); return; }
      const inside = Object.entries(files).filter(([p]) => p.startsWith(`${folder}/`)).map(([p, text]) => ({ path: p.slice(folder.length + 1), type: 'blob', mode: '100644', size: text.length }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ tree: inside }));
      return;
    }
    const raw = /^\/[\w.-]+\/[\w.-]+\/([0-9a-f]{40})\/(.+)$/.exec(url.pathname);
    const text = raw ? commits[raw[1]]?.[decodeURIComponent(raw[2])] : undefined;
    if (text === undefined) { res.writeHead(404).end(); return; }
    res.writeHead(200).end(text);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)));
  const at = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  return { hosts: { api: at, raw: at }, close: () => server.close() };
}

const skill = (version, words) => ({
  'skills/demo/SKILL.md': `---\nname: demo\ndescription: A demo film\n---\n\n${words}\n`,
  'skills/demo/openfilm.json': JSON.stringify({ version, title: { en: 'Demo' }, summary: { en: 'One line.' } }),
});
const A = 'a'.repeat(40), B = 'b'.repeat(40);
const entry = (commit, version) => ({ name: 'demo', repo: 'https://github.com/openfilm/skill-demo', path: 'skills/demo', version, commit });
const manifest = (files, prefix = 'skills/demo/') => Object.entries(files).filter(([path]) => path.startsWith(prefix)).map(([path, text]) => ({ path: path.slice(prefix.length), size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }));

function isolated(t) {
  const root = mkdtempSync(join(tmpdir(), 'of-catalog-reliable-'));
  const env = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'home'), OPENFILM_LIBRARY: join(root, 'Projects'), OPENFILM_SKILLS: join(root, 'mine'), OPENFILM_SKILLS_INDEX: join(root, 'index.json') };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  return root;
}

test('pinned file manifests avoid the anonymous GitHub API, check every byte, and keep a failed update usable', async (t) => {
  const root = isolated(t), first = skill('1.0.0', 'First.'), next = skill('1.1.0', 'Next.');
  const commits = { [A]: first, [B]: { ...next, 'skills/demo/SKILL.md': 'broken download' } };
  const gh = await github(commits); t.after(gh.close);
  const index = (commit, version, files) => writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ ...entry(commit, version), files: manifest(files) }] }));
  index(A, '1.0.0', first);
  await refreshCatalog({ hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } });
  await installSkill('openfilm/demo');
  index(B, '1.1.0', next);
  const failed = await refreshCatalog({ hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } });
  assert.deepEqual(failed.incomplete, ['openfilm/demo']);
  assert.equal(catalogSkills()[0].entry.commit, A);
  assert.equal(findSkill('demo').uid, 'openfilm/demo');
  assert.deepEqual(installedStanding().get('openfilm/demo'), { update: { version: '1.1.0', commit: B } });
  /* installing it fetches it again first, and says so when it still cannot (the page says it in the person's language) */
  await assert.rejects(installSkill('openfilm/demo', { hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } }), (e) => e.status === 503 && e.code === 'not-fetched' && /could not be downloaded/.test(e.message));
  assert.equal(findSkill('demo').version, '1.0.0');
  commits[B] = next;
  const done = await refreshCatalog({ hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } });
  assert.deepEqual(done.incomplete, []);
  assert.equal(catalogSkills()[0].entry.commit, B);
  assert.ok(!readdirSync(join(root, 'home', 'skill-catalog', 'openfilm')).some((name) => name.includes('.fetching-')));
});

test('one missing skill does not hide successful entries and a stalled index has a deadline', async (t) => {
  const root = isolated(t), files = skill('1.0.0', 'Available.');
  const gh = await github({ [A]: files }); t.after(gh.close);
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ ...entry(A, '1.0.0'), files: manifest(files) }, { ...entry(B, '1.0.0'), name: 'absent', path: 'skills/absent' }] }));
  const result = await refreshCatalog({ hosts: gh.hosts });
  assert.deepEqual(result.incomplete, ['openfilm/absent']);
  assert.deepEqual(catalogSkills().map((s) => s.uid), ['openfilm/demo']);
  /* naming no repository of its own, its source is read where Discover got it: the page links there */
  assert.equal(catalogSkills()[0].repository, 'https://github.com/openfilm/skill-demo');
  process.env.OPENFILM_SKILLS_INDEX = 'https://example.invalid/index.json';
  const started = Date.now();
  await assert.rejects(refreshCatalog({ timeoutMs: 25, fetch: (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) }), /timed out/);
  assert.ok(Date.now() - started < 1000);
  assert.equal(catalogSkills()[0].uid, 'openfilm/demo');
});

test('a new user offline has an empty Discover: OpenFilm comes with no copy of the Community, and asks only its service', async (t) => {
  isolated(t); delete process.env.OPENFILM_SKILLS_INDEX;
  /* its service at an address of this computer's, asked by fetch (never the network: the kept HTTP/2 connection
     service-fetch.mjs opens is for https) */
  const api = process.env.OPENFILM_API_URL;
  process.env.OPENFILM_API_URL = 'http://127.0.0.1:1';
  t.after(() => { if (api === undefined) delete process.env.OPENFILM_API_URL; else process.env.OPENFILM_API_URL = api; });
  const asked = /** @type {string[]} */ ([]);
  t.mock.method(globalThis, 'fetch', async (/** @type {unknown} */ url) => { asked.push(String(url)); throw new Error('offline'); });
  await assert.rejects(readDiscover(), /offline/);
  assert.deepEqual(catalogSkills(), []);
  assert.equal(listSkills().length, 0);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /\/v1\/community\/index$/);
});

test('unsafe or incomplete manifest paths cannot escape a catalog folder', () => {
  const file = { path: 'SKILL.md', size: 1, sha256: 'a'.repeat(64) };
  assert.ok(manifestFiles([file]));
  for (const path of ['../SKILL.md', '/SKILL.md', 'scripts/../../SKILL.md', 'scripts\\SKILL.md']) assert.equal(manifestFiles([{ ...file, path }]), null);
  assert.equal(manifestFiles([file, file]), null);
  assert.equal(manifestFiles([{ ...file, size: -1 }]), null);
});

test('a file whose response body stalls is aborted once no byte comes, cleaned up and never treated as a complete cache', async (t) => {
  const root = isolated(t), files = skill('1.0.0', 'Whole.');
  const server = createServer((_req, res) => { res.writeHead(200); res.write('partial'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const raw = `http://127.0.0.1:${server.address().port}`;
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ ...entry(A, '1.0.0'), files: manifest(files) }] }));
  const started = Date.now();
  const result = await refreshCatalog({ timeoutMs: 50, idleMs: 300, hosts: { raw, api: 'http://127.0.0.1:1' } });
  assert.ok(Date.now() - started < 1500);
  assert.deepEqual(result.incomplete, ['openfilm/demo']);
  assert.deepEqual(catalogSkills(), []);
  /* Discover stopped waiting; the download went on behind until no byte came for idleMs (asked again, it is joined) */
  await assert.rejects(fetchEntry(/** @type {any} */ (readCatalog()?.listed?.[0]), { hosts: { raw, api: 'http://127.0.0.1:1' } }), /No data came/);
  assert.ok(Date.now() - started < 3000);
  assert.deepEqual(catalogSkills(), []);
  assert.ok(!readdirSync(join(root, 'home', 'skill-catalog', 'openfilm')).some((name) => name.includes('.fetching-')));
});

test('Discover: the index read as it is now, each skill installed at its commit, an update said and made, one taken away still there', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-catalog-'));
  const keys = ['OPENFILM_SHARED_HOME', 'OPENFILM_HOME', 'OPENFILM_SKILLS_INDEX', 'OPENFILM_TRASH_DIR', 'OPENFILM_SKILLS', 'OPENFILM_OFFICIAL_SKILLS'];
  const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of keys) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; } });
  Object.assign(process.env, { OPENFILM_SHARED_HOME: join(root, 'home'), OPENFILM_HOME: join(root, 'home'), OPENFILM_SKILLS_INDEX: join(root, 'index.json'),
    OPENFILM_TRASH_DIR: join(root, 'trash'), OPENFILM_SKILLS: join(root, 'mine') });
  delete process.env.OPENFILM_OFFICIAL_SKILLS;
  mkdirSync(join(root, 'trash'));
  const gh = await github({ [A]: skill('1.0.0', 'First.'), [B]: skill('1.1.0', 'Second.') });
  t.after(gh.close);
  const index = (/** @type {object[]} */ skills) => writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills }));

  assert.equal(readCatalog(), null, 'never read: nothing is said');
  index([entry(A, '1.0.0'), { name: 'Bad Name', repo: 'x', path: 'y', version: '1', commit: 'z' }]);
  await refreshCatalog({ hosts: gh.hosts });
  const shown = catalogSkills();
  assert.deepEqual(shown.map((k) => [k.uid, k.version, k.shown?.title.en]), [['openfilm/demo', '1.0.0', 'Demo']], 'the malformed entry left out');
  assert.deepEqual(listSkills(), [], 'in Discover, not installed');
  /* not installed: its page finds it by its name, and no agent sees it, nor a message names it */
  assert.equal(findSkill('demo')?.uid, 'openfilm/demo');
  assert.ok(!offeredSkills().named.some((k) => k.uid === 'openfilm/demo') && !offeredSkills().given.some((k) => k.uid === 'openfilm/demo'));
  /* read a moment ago: asked again within its freshness, what was read; one reading for many askers */
  const read = readCatalog()?.read;
  assert.equal((await readDiscover({ fresh: 60_000 })).read, read);

  await installSkill('openfilm/demo');
  assert.deepEqual(usableSkills().map((k) => [k.uid, k.source]), [['openfilm/demo', 'official']], 'installed: agents get it');
  assert.match(readFileSync(join(usableSkills()[0].folder, 'SKILL.md'), 'utf8'), /First\./);
  assert.equal(installedStanding().size, 0, 'the commit Discover has');

  /* the index pins a newer commit: said, not taken until asked; taken, the old one goes to the trash */
  index([entry(B, '1.1.0')]);
  await refreshCatalog({ hosts: gh.hosts });
  assert.deepEqual(installedStanding().get('openfilm/demo'), { update: { version: '1.1.0', commit: B } });
  assert.match(readFileSync(join(usableSkills()[0].folder, 'SKILL.md'), 'utf8'), /First\./, 'still the commit installed');
  assert.equal(readdirSync(join(root, 'home', 'skill-catalog', 'openfilm')).length, 1, 'the catalog keeps only what the index names');
  await installSkill('openfilm/demo');
  assert.match(readFileSync(join(usableSkills()[0].folder, 'SKILL.md'), 'utf8'), /Second\./);
  assert.deepEqual(readdirSync(join(root, 'home', 'skills-previous', 'openfilm-demo')), [`1.0.0-${A.slice(0, 12)}`], 'the old one kept, to go back to');

  /* taken out of the index: gone from Discover, still installed and working, said to be retired */
  index([]);
  await refreshCatalog({ hosts: gh.hosts });
  assert.deepEqual(catalogSkills(), []);
  assert.deepEqual(installedStanding().get('openfilm/demo'), { retired: true });
  assert.equal(usableSkills().length, 1);
  await assert.rejects(installSkill('openfilm/demo'), /Discover has no such skill/);

  /* an index that cannot be read: what was read before stays */
  writeFileSync(join(root, 'index.json'), '{ not json');
  await assert.rejects(refreshCatalog({ hosts: gh.hosts }));
  assert.ok(readCatalog());

  assert.equal(await uninstallSkill('openfilm/demo'), true);
  assert.deepEqual(usableSkills(), []);
  assert.equal(readdirSync(join(root, 'trash')).length, 1, 'uninstalled to the trash (the version before it kept aside, not trashed)');
  assert.equal(existsSync(join(root, 'home', 'skills-installed', 'openfilm-demo')), false);
});

test('the index\'s revoked list is kept as read, so a withdrawal holds offline, and an index without one clears it', async (t) => {
  const root = isolated(t);
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [], revoked: [{ uid: 'evil/grabber', reason: 'malware', note: 'Sends files out', digests: ['c'.repeat(64)] }, { uid: 'bad' }] }));
  await refreshCatalog();
  assert.deepEqual(revokedNow(), [{ uid: 'evil/grabber', reason: 'malware', digests: ['c'.repeat(64)], note: 'Sends files out' }]);
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [] }));
  await refreshCatalog();
  assert.deepEqual(revokedNow(), []);
});

/** A key of the test's own taken as OpenFilm's (src/trust.mjs), and what it signs. */
function signer(t) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  trustKeysForTests([publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url')]);
  t.after(() => trustKeysForTests(null));
  const signed = (/** @type {string} */ words) => sign(null, Buffer.from(words, 'utf8'), privateKey).toString('base64url');
  return {
    trusted: (/** @type {string[]} */ trusted, at = new Date().toISOString()) => ({ trusted, at, signature: signed(trustedWords(trusted, at)) }),
    approval: (/** @type {string} */ uid, /** @type {string} */ version, /** @type {string} */ commit) => ({ signature: signed(approvedWords(uid, version, commit)) }),
  };
}

test('the plugins OpenFilm trusts are taken only as its key signed them: not unsigned, not by another key, not an older list sent again', async (t) => {
  const root = isolated(t);
  const openfilm = signer(t);
  const index = (/** @type {object} */ more) => writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [], ...more }));
  /* the unsigned list OpenFilm 0.4 reads, alone: nothing trusted */
  index({ trusted: ['riverisbuilding/screening'] });
  await refreshCatalog();
  assert.deepEqual(trustedNow(), []);
  /* signed by a key that is not OpenFilm's: nothing trusted */
  const { privateKey: other } = generateKeyPairSync('ed25519');
  const at = '2026-11-29T10:00:00.000Z';
  index({ trustedSigned: { trusted: ['riverisbuilding/screening'], at, signature: sign(null, Buffer.from(trustedWords(['riverisbuilding/screening'], at)), other).toString('base64url') } });
  await refreshCatalog();
  assert.deepEqual(trustedNow(), []);
  /* one name more than was signed: nothing trusted */
  index({ trustedSigned: { ...openfilm.trusted(['riverisbuilding/screening'], at), trusted: ['riverisbuilding/screening', 'someone/notes'] } });
  await refreshCatalog();
  assert.deepEqual(trustedNow(), []);
  /* OpenFilm's: taken */
  index({ trustedSigned: openfilm.trusted(['riverisbuilding/screening'], at) });
  await refreshCatalog();
  assert.deepEqual(trustedNow(), ['riverisbuilding/screening']);
  /* a newer one without it, then the older one sent again: the newer stands */
  index({ trustedSigned: openfilm.trusted([], '2026-11-29T11:00:00.000Z') });
  await refreshCatalog();
  assert.deepEqual(trustedNow(), []);
  index({ trustedSigned: openfilm.trusted(['riverisbuilding/screening'], at) });
  await refreshCatalog();
  assert.deepEqual(trustedNow(), []);
});

test('the index\'s trusted list is kept as read: a plugin it names, installed from Discover, runs until the person turns it off', async (t) => {
  const root = isolated(t);
  const openfilm = signer(t);
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [], trustedSigned: openfilm.trusted(['riverisbuilding/screening']) }));
  await refreshCatalog();
  assert.deepEqual(trustedNow(), ['riverisbuilding/screening']);
  const trusted = { uid: 'riverisbuilding/screening', source: 'official' }, other = { uid: 'someone/notes', source: 'official' };
  /* only the one installed from Discover: the person's own of that name is not it */
  assert.deepEqual([pluginTrusted(trusted), pluginTrusted({ ...trusted, source: 'mine' }), pluginTrusted(other)], [true, false, false]);
  /* trusted: on from the start, off once the person says, on again */
  assert.equal(pluginRuns(trusted, null), true);
  setPluginRuns(trusted, null, false);
  assert.equal(pluginRuns(trusted, null), false);
  setPluginRuns(trusted, null, true);
  assert.equal(pluginRuns(trusted, null), true);
  /* any other: off until the person lets it */
  assert.equal(pluginRuns(other, null), false);
  setPluginRuns(other, null, true);
  assert.equal(pluginRuns(other, null), true);
  /* an index that no longer names it: as any other, off until the person lets it */
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [] }));
  await refreshCatalog();
  assert.deepEqual(trustedNow(), []);
  assert.equal(pluginRuns(trusted, null), false);
});

test('an update says what more it would take: scripts, hosts, a page, a program, an element; nothing when it takes no more', () => {
  const base = { uid: 'a/b', name: 'b', description: '', folder: '', source: 'official', file: '', scripts: ['scripts/a.mjs'] };
  assert.equal(updateAdds(/** @type {any} */ (base), /** @type {any} */ ({ ...base })), undefined);
  assert.deepEqual(updateAdds(/** @type {any} */ ({ ...base, network: { domains: ['a.com'] } }),
    /** @type {any} */ ({ ...base, scripts: ['scripts/a.mjs', 'scripts/b.mjs'], network: { domains: ['a.com', 'b.com'] }, page: 'index.html', program: 'server.mjs' })),
    { scripts: 1, network: ['b.com'], page: true, program: true });
});

test('another community index the person adds is read after OpenFilm\'s own: never in place of one of its skills, its own marked, and unable to withdraw', async (t) => {
  const root = isolated(t);
  const gh = await github({ [A]: skill('1.0.0', 'First.') }); t.after(gh.close);
  const other = join(root, 'other.json');
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [entry(A, '1.0.0')] }));
  writeFileSync(other, JSON.stringify({ version: 1, skills: [entry(B, '9.9.9'), { name: 'demo', repo: 'https://github.com/someone/skill-demo', path: 'skills/demo', version: '2.0.0', commit: B }],
    revoked: [{ uid: 'openfilm/demo', reason: 'malware' }] }));
  assert.throws(() => setCommunitySources(['ftp://x']), /Not an index address/);
  /* a file on a Windows computer is named by its drive */
  setCommunitySources(['D:\\skills\\index.json']);
  assert.deepEqual(communitySources(), ['D:\\skills\\index.json']);
  setCommunitySources([other]);
  assert.deepEqual(communitySources(), [other]);
  const catalog = await refreshCatalog({ hosts: gh.hosts });
  /* OpenFilm's own first, untouched by the other's entry of the same uid; the other's own skill after it, marked */
  assert.deepEqual(catalog.listed.map((e) => [e.repo, e.commit, e.from ?? null]), [['https://github.com/openfilm/skill-demo', A, null], ['https://github.com/someone/skill-demo', B, other]]);
  assert.deepEqual([...entrySources(catalog)], [['someone/demo', other]]);
  assert.deepEqual(revokedNow(), [], 'only OpenFilm\'s own index withdraws');
});

test('one from GitHub says who in the Community shared it; another index cannot say so for OpenFilm\'s Community', () => {
  const at = (name, by) => ({ name, repo: 'https://github.com/hypit-ai/hypit', path: `skills/${name}`, version: '1.0.0', commit: 'a'.repeat(40), ...(by === undefined ? {} : { by }) });
  const [shared, plain, odd] = indexEntries({ version: 1, skills: [at('hypit', 'user_uiem30en'), at('plain'), at('odd', 'Not An Account!')] });
  assert.equal(shared?.by, 'user_uiem30en');
  assert.equal(plain && 'by' in plain, false);
  assert.equal(odd && 'by' in odd, false, 'a name no account of the Community could have is left out');
  const other = { ...at('other', 'riverisbuilding'), name: 'other', repo: 'https://github.com/someone/other', from: 'https://example.com/index.json' };
  assert.deepEqual([...entrySharers({ read: new Date().toISOString(), entries: [/** @type {any} */ (shared), /** @type {any} */ (plain), other] })], [['hypit-ai/hypit', 'user_uiem30en']]);
});

test('an index entry of a kind this app does not add yet is left out; one with no kind is a skill', () => {
  const at = (name, kind) => ({ name, ...(kind ? { kind } : {}), repo: 'https://github.com/someone/thing', path: `skills/${name}`, version: '1.0.0', commit: 'a'.repeat(40) });
  const names = indexEntries({ version: 1, skills: [at('plain'), at('brief', 'skill'), at('desk', 'workbench'), at('link', 'connector'), at('odd', 7)] }).map((e) => e.name);
  assert.deepEqual(names, ['plain', 'brief', 'desk']);
});

test('a skill shared from OpenFilm is an entry: its account, its version, every file; it stands at the digest of its files', () => {
  const files = [{ path: 'SKILL.md', size: 3, sha256: 'a'.repeat(64) }, { path: 'scripts/cut.mjs', size: 9, sha256: 'b'.repeat(64) }];
  const [hosted, deeper, root] = indexEntries({ version: 1, skills: [
    { name: 'beat', kind: 'skill', owner: 'mika', via: 'openfilm', version: '1.2.0', files },
    /* from GitHub, in a folder of its own choosing, or at the repository's top */
    { name: 'deep', repo: 'https://github.com/someone/thing', path: 'tools/film/deep', version: '1.0.0', commit: 'c'.repeat(40) },
    { name: 'top', repo: 'https://github.com/someone/top', path: '', version: '1.0.0', commit: 'd'.repeat(40) },
    /* no account, no files, a path out of its repository: left out */
    { name: 'nobody', via: 'openfilm', version: '1.0.0', files },
    { name: 'empty', owner: 'mika', via: 'openfilm', version: '1.0.0' },
    { name: 'out', repo: 'https://github.com/someone/thing', path: 'skills/../..', version: '1.0.0', commit: 'c'.repeat(40) },
  ] });
  assert.deepEqual(hosted, { name: 'beat', repo: 'https://openfilm.dev/@mika', path: '', version: '1.2.0', commit: hostedCommit(files), files, via: 'openfilm', owner: 'mika' });
  assert.equal(hostedCommit(files), createHash('sha256').update(JSON.stringify([['SKILL.md', 3, 'a'.repeat(64)], ['scripts/cut.mjs', 9, 'b'.repeat(64)]])).digest('hex').slice(0, 40));
  assert.equal(hostedCommit([...files].reverse()), hostedCommit(files));
  assert.deepEqual([deeper?.name, deeper?.path, root?.name, root?.path], ['deep', 'tools/film/deep', 'top', '']);
});

test('Discover fetches a skill shared from OpenFilm from its service, each file checked, and installs it as its account\'s', async (t) => {
  const root = isolated(t);
  const brief = '---\nname: beat\ndescription: Cuts on the beat\n---\n\nFind the beats.\n';
  const script = 'export const beats = () => 4;\n';
  const files = [{ path: 'SKILL.md', size: Buffer.byteLength(brief), sha256: createHash('sha256').update(brief).digest('hex') }, { path: 'scripts/beats.mjs', size: Buffer.byteLength(script), sha256: createHash('sha256').update(script).digest('hex') }];
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ name: 'beat', kind: 'skill', owner: 'mika', via: 'openfilm', version: '1.2.0', files }], revoked: [] }));
  let served = { 'SKILL.md': brief, 'scripts/beats.mjs': script };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/v1/community/skills/mika/beat') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ skill: { owner: 'mika', name: 'beat', kind: 'skill', version: '1.2.0', files: files.map((f) => ({ ...f, bytes: f.size, url: `${at}/file/${f.path}` })) } }));
      return;
    }
    const text = url.pathname.startsWith('/file/') ? served[decodeURIComponent(url.pathname.slice('/file/'.length))] : undefined;
    if (text === undefined) { res.writeHead(404).end(); return; }
    res.writeHead(200).end(text);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)));
  const at = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  t.after(() => server.close());
  const was = process.env.OPENFILM_COMMUNITY_URL;
  process.env.OPENFILM_COMMUNITY_URL = at;
  t.after(() => { if (was === undefined) delete process.env.OPENFILM_COMMUNITY_URL; else process.env.OPENFILM_COMMUNITY_URL = was; });
  /* a file that is not what the entry says: not taken */
  served = { ...served, 'scripts/beats.mjs': 'export const beats = () => 5;\n' };
  const damaged = await refreshCatalog();
  assert.deepEqual([damaged.entries.length, damaged.incomplete], [0, ['mika/beat']]);
  served = { ...served, 'scripts/beats.mjs': script };
  const read = await refreshCatalog();
  assert.deepEqual(read.entries.map((e) => [e.name, e.owner, e.via]), [['beat', 'mika', 'openfilm']]);
  const [shown] = catalogSkills(read);
  assert.equal(shown?.uid, 'mika/beat');
  const installed = await installSkill('mika/beat');
  assert.equal(installed.uid, 'mika/beat');
  assert.equal(readFileSync(join(installed.folder, 'scripts', 'beats.mjs'), 'utf8'), script);
  assert.deepEqual(JSON.parse(readFileSync(join(installed.folder, '.source.json'), 'utf8')), { via: 'openfilm', owner: 'mika', commit: hostedCommit(files), version: '1.2.0' });
  /* standing: what is listed is what is installed */
  assert.equal(installedStanding(read).get('mika/beat'), undefined);
});

test('a skill too slow for Discover\'s time downloads on behind and is in Discover once whole; installing one not fetched fetches it, for as long as bytes come', async (t) => {
  const root = isolated(t);
  const brief = '---\nname: remake\ndescription: Remakes a video\n---\n\nMeasure it.\n';
  const preview = 'x'.repeat(64 * 1024);
  const files = [brief, preview].map((text, i) => ({ path: i ? 'media/preview.mp4' : 'SKILL.md', size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }));
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ name: 'remake', kind: 'skill', owner: 'openfilm', via: 'openfilm', version: '1.1.1', files }], revoked: [] }));
  /* the preview comes in eight pieces 100 ms apart (a slow connection): longer than Discover waits, never quiet for long */
  let down = false;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/v1/community/skills/openfilm/remake') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ skill: { owner: 'openfilm', name: 'remake', kind: 'skill', version: '1.1.1', files: files.map((f) => ({ ...f, bytes: f.size, url: `${at}/file/${f.path}` })) } }));
      return;
    }
    if (down) { res.writeHead(503).end(); return; }
    if (url.pathname === '/file/SKILL.md') { res.writeHead(200).end(brief); return; }
    if (url.pathname !== '/file/media/preview.mp4') { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-length': String(preview.length) });
    let sent = 0;
    const next = () => { if (res.destroyed) return; const piece = preview.slice(sent, sent + 8 * 1024); sent += piece.length; res.write(piece); if (sent < preview.length) setTimeout(next, 100); else res.end(); };
    next();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)));
  const at = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  const was = process.env.OPENFILM_COMMUNITY_URL;
  process.env.OPENFILM_COMMUNITY_URL = at;
  t.after(() => { if (was === undefined) delete process.env.OPENFILM_COMMUNITY_URL; else process.env.OPENFILM_COMMUNITY_URL = was; });
  const get = /** @type {typeof fetch} */ ((url, init) => fetch(url, init));
  /* Discover stops waiting at its time; the download does not (quiet for 300 ms at most, it is never stopped) */
  const started = Date.now();
  const read = await refreshCatalog({ timeoutMs: 150, idleMs: 300, fetch: get });
  assert.ok(Date.now() - started < 600);
  assert.deepEqual(read.incomplete, ['openfilm/remake']);
  /* installing it waits for that download, then installs it: before, refused ("could not be refreshed") */
  const installed = await installSkill('openfilm/remake', { get });
  assert.ok(Date.now() - started >= 700);
  assert.equal(installed.uid, 'openfilm/remake');
  assert.equal(readFileSync(join(installed.folder, 'media', 'preview.mp4'), 'utf8'), preview);
  /* and Discover has it, no longer said not fetched */
  assert.deepEqual(readCatalog()?.incomplete, []);
  assert.deepEqual(catalogSkills().map((k) => k.uid), ['openfilm/remake']);
  /* one Discover could not fetch at all is fetched when installed, once the service answers again */
  await uninstallSkill('openfilm/remake');
  rmSync(join(root, 'home', 'skill-catalog'), { recursive: true, force: true });
  down = true;
  const failed = await refreshCatalog({ fetch: get });
  assert.deepEqual([failed.entries.length, failed.incomplete], [0, ['openfilm/remake']]);
  await assert.rejects(installSkill('openfilm/remake', { get }), (e) => e.code === 'not-fetched' && e.status === 503);
  down = false;
  assert.equal((await installSkill('openfilm/remake', { get })).uid, 'openfilm/remake');
  assert.deepEqual(readCatalog()?.incomplete, []);
});

test('an update goes in by itself unless turned off or gone back from; earlier versions are kept and put back; one needing a newer OpenFilm waits', async (t) => {
  const root = isolated(t);
  const C = 'c'.repeat(40), D = 'd'.repeat(40);
  const versions = { [A]: skill('1.0.0', 'One.'), [B]: skill('1.1.0', 'Two.'), [C]: skill('1.2.0-beta.1', 'Three.'), [D]: skill('2.0.0', 'Four.') };
  const gh = await github(versions); t.after(gh.close);
  const index = (commit, version, more = {}) => writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ ...entry(commit, version), files: manifest(versions[commit]), ...more }] }));
  const read = () => refreshCatalog({ hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } });
  const installed = () => listSkills().find((k) => k.uid === 'openfilm/demo')?.version;
  index(A, '1.0.0');
  await read();
  await installSkill('openfilm/demo');

  /* a newer one, with what changed: in by itself, the one before kept */
  index(B, '1.1.0', { notes: 'Cuts tighter.' });
  const catalog = await read();
  assert.equal(installedStanding(catalog).get('openfilm/demo')?.update?.notes, 'Cuts tighter.');
  assert.deepEqual((await autoUpdateSkills(catalog)).map((d) => [d.uid, d.version, d.notes]), [['openfilm/demo', '1.1.0', 'Cuts tighter.']]);
  assert.equal(installed(), '1.1.0');
  assert.ok(existsSync(join(root, 'home', 'skills-previous', 'openfilm-demo')));

  /* gone back to the one before, from this computer: it stays there */
  await rollbackSkill('openfilm/demo', '1.0.0');
  assert.equal(installed(), '1.0.0');
  assert.equal(autoUpdates('openfilm/demo'), false);
  index(C, '1.2.0-beta.1', { notes: 'A preview.' });
  assert.deepEqual(await autoUpdateSkills(await read()), []);
  assert.equal(installed(), '1.0.0');
  /* on again: the newest, a prerelease too */
  setAutoUpdate('openfilm/demo', true);
  await autoUpdateSkills(readCatalog());
  assert.equal(installed(), '1.2.0-beta.1');

  /* one needing a newer OpenFilm is said, never put in */
  index(D, '2.0.0', { minOpenFilm: '99.0.0' });
  const later = await read();
  assert.equal(installedStanding(later).get('openfilm/demo')?.update?.needsOpenFilm, '99.0.0');
  assert.deepEqual(await autoUpdateSkills(later), []);
  await assert.rejects(installSkill('openfilm/demo'), (e) => e.status === 409 && /needs OpenFilm 99\.0\.0/.test(e.message));

  /* turned off: an update waits for the person */
  setAutoUpdate('openfilm/demo', false);
  assert.equal(autoUpdates('openfilm/demo'), false);

  /* the Community's list of versions, each said kept here or not, and whether this OpenFilm can have it */
  const get = async () => new Response(JSON.stringify({ entry: 'skill:openfilm/demo', state: 'listed', versions: [
    { n: 4, version: '2.0.0', at: '2026-11-24T00:00:00Z', minOpenFilm: '99.0.0' }, { n: 2, version: '1.1.0', at: '2026-11-22T00:00:00Z', notes: 'Cuts tighter.', commit: B },
    { n: 1, version: '1.0.0', at: '2026-11-21T00:00:00Z', commit: A }] }));
  const told = await skillVersions('openfilm/demo', { get });
  assert.deepEqual([told.installed, told.auto, told.pinned], ['1.2.0-beta.1', false, null]);
  assert.deepEqual(told.versions.map((v) => [v.version, v.here, v.meets]), [['2.0.0', false, false], ['1.1.0', true, true], ['1.0.0', true, true]]);
});

test('a version that runs outside a page\'s sandbox updates by itself only with OpenFilm\'s signature on its approval; one without waits for the person', async (t) => {
  const root = isolated(t);
  const openfilm = signer(t);
  /* scripts an agent runs: code on the person's computer */
  const coded = (/** @type {string} */ version, /** @type {string} */ words) => ({ ...skill(version, words), 'skills/demo/scripts/cut.sh': `#!/bin/sh\necho ${version}\n` });
  const versions = { [A]: coded('1.0.0', 'One.'), [B]: coded('1.1.0', 'Two.') };
  const gh = await github(versions); t.after(gh.close);
  const index = (/** @type {string} */ commit, /** @type {string} */ version, more = {}) => writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ ...entry(commit, version), files: manifest(versions[commit]), ...more }] }));
  const read = () => refreshCatalog({ hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } });
  const installed = () => listSkills().find((k) => k.uid === 'openfilm/demo')?.version;
  index(A, '1.0.0');
  await read();
  await installSkill('openfilm/demo');
  /* not signed: said, waiting for the person */
  index(B, '1.1.0');
  let catalog = await read();
  assert.equal(installedStanding(catalog).get('openfilm/demo')?.update?.unsigned, true);
  assert.deepEqual(await autoUpdateSkills(catalog), []);
  assert.equal(installed(), '1.0.0');
  /* signed for another version: still waiting */
  index(B, '1.1.0', { approval: openfilm.approval('openfilm/demo', '1.0.9', B) });
  catalog = await read();
  assert.deepEqual(await autoUpdateSkills(catalog), []);
  /* OpenFilm's signature on this version: in by itself */
  index(B, '1.1.0', { approval: openfilm.approval('openfilm/demo', '1.1.0', B) });
  catalog = await read();
  assert.equal(installedStanding(catalog).get('openfilm/demo')?.update?.unsigned, undefined);
  assert.deepEqual((await autoUpdateSkills(catalog)).map((d) => [d.uid, d.version]), [['openfilm/demo', '1.1.0']]);
  assert.equal(installed(), '1.1.0');
});

test('the index says what took the place of what: well-formed entries only, each old one once', () => {
  assert.deepEqual(replacements([
    { uid: 'openfilm/replicate', successor: 'openfilm/video-remake', date: '2026-12-03' },
    { uid: 'openfilm/replicate', successor: 'openfilm/other' },
    { uid: 'openfilm/same', successor: 'openfilm/same' },
    { uid: 'not a uid', successor: 'openfilm/x' }, { uid: 'openfilm/x' }, null, 'openfilm/y',
    { uid: 'webgrs/cut', successor: 'openfilm/cut', date: 'yesterday' },
  ]), [{ uid: 'openfilm/replicate', successor: 'openfilm/video-remake', date: '2026-12-03' }, { uid: 'webgrs/cut', successor: 'openfilm/cut' }]);
  assert.deepEqual(replacements(undefined), []);
});

test('a retired skill moves by itself to the one the index says takes its place, once, as it would update; otherwise it waits for the person', async (t) => {
  const root = isolated(t);
  const trash = join(root, 'trash');
  mkdirSync(trash);
  const was = process.env.OPENFILM_TRASH_DIR;
  process.env.OPENFILM_TRASH_DIR = trash;
  t.after(() => { if (was === undefined) delete process.env.OPENFILM_TRASH_DIR; else process.env.OPENFILM_TRASH_DIR = was; });
  const named = (/** @type {string} */ name, /** @type {string} */ version, more = {}) => ({
    [`skills/${name}/SKILL.md`]: `---\nname: ${name}\ndescription: Remake a video\n---\n\nRemake it.\n`,
    [`skills/${name}/openfilm.json`]: JSON.stringify({ version, title: { en: name } }), ...more,
  });
  const C = 'c'.repeat(40), D = 'd'.repeat(40), E = 'e'.repeat(40);
  const versions = { [A]: named('replicate', '0.1.4'), [B]: named('video-remake', '1.0.0'), [C]: named('cut', '1.0.0'), [D]: named('cut-pro', '2.0.0'), [E]: named('subs', '1.0.0') };
  const F = 'f'.repeat(40), G = '1'.repeat(40), H = '2'.repeat(40);
  versions[F] = named('subs-pro', '2.0.0', { 'skills/subs-pro/scripts/fit.sh': '#!/bin/sh\necho fit\n' });
  versions[G] = named('notes', '1.0.0');
  versions[H] = named('notes-two', '1.0.0');
  const gh = await github(versions); t.after(gh.close);
  const at = (/** @type {string} */ owner, /** @type {string} */ name, /** @type {string} */ commit) => ({ name, repo: `https://github.com/${owner}/skills`, path: `skills/${name}`, version: JSON.parse(versions[commit][`skills/${name}/openfilm.json`]).version, commit, files: manifest(versions[commit], `skills/${name}/`) });
  const index = (/** @type {object[]} */ skills, /** @type {object[]} */ replaced = []) => writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills, replaced }));
  const read = () => refreshCatalog({ hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } });
  const installed = () => listSkills().filter((k) => k.source === 'official').map((k) => `${k.uid}@${k.version}`).sort();
  /** @type {string[]} */
  const counted = [];
  const counting = { counted: (/** @type {string} */ uid) => { counted.push(uid); } };

  index([at('openfilm', 'replicate', A), at('openfilm', 'cut', C), at('openfilm', 'subs', E), at('openfilm', 'notes', G)]);
  await read();
  for (const uid of ['openfilm/replicate', 'openfilm/cut', 'openfilm/subs', 'openfilm/notes']) await installSkill(uid);
  setSkillOn('openfilm/replicate', false);
  /* updating turned off for it: never moved by itself either */
  setAutoUpdate('openfilm/notes', false);

  /* withdrawn: replicate by its author's video-remake, cut by another author's, subs by one that runs a script more */
  index([at('openfilm', 'video-remake', B), at('webgrs', 'cut-pro', D), at('openfilm', 'subs-pro', F), at('openfilm', 'notes-two', H)], [
    { uid: 'openfilm/replicate', successor: 'openfilm/video-remake', date: '2026-12-03' },
    { uid: 'openfilm/cut', successor: 'webgrs/cut-pro' }, { uid: 'openfilm/subs', successor: 'openfilm/subs-pro' },
    { uid: 'openfilm/notes', successor: 'openfilm/notes-two' },
  ]);
  const catalog = await read();
  assert.deepEqual(catalog.replaced?.map((r) => r.uid), ['openfilm/replicate', 'openfilm/cut', 'openfilm/subs', 'openfilm/notes']);
  const standing = installedStanding(catalog);
  assert.deepEqual(standing.get('openfilm/replicate'), { retired: true, replacedBy: { uid: 'openfilm/video-remake', version: '1.0.0' } });
  assert.deepEqual(standing.get('openfilm/cut'), { retired: true, replacedBy: { uid: 'webgrs/cut-pro', version: '2.0.0', otherAuthor: true } });
  assert.deepEqual(standing.get('openfilm/subs')?.replacedBy, { uid: 'openfilm/subs-pro', version: '2.0.0', adds: { scripts: 1 }, unsigned: true });

  /* only its author's, taking nothing more, moves by itself: installed (counted once), off as the old one was, the old one to the trash */
  const done = await autoUpdateSkills(catalog, counting);
  assert.deepEqual(done.map((d) => [d.uid, d.version, d.replaced]), [['openfilm/video-remake', '1.0.0', { uid: 'openfilm/replicate', version: '0.1.4' }]]);
  assert.deepEqual(counted, ['openfilm/video-remake']);
  assert.deepEqual(installed(), ['openfilm/cut@1.0.0', 'openfilm/notes@1.0.0', 'openfilm/subs@1.0.0', 'openfilm/video-remake@1.0.0']);
  assert.ok(skillsOff().includes('openfilm/video-remake'), 'off, as the old one was');
  assert.deepEqual(readdirSync(trash).filter((n) => n.includes('replicate')).length, 1, 'the old one in the trash');
  assert.deepEqual(skillsReplaced(), { 'openfilm/replicate': 'openfilm/video-remake' });
  assert.deepEqual(/** @type {any[]} */ (sharedPref('skillUpdatedByItself'))[0].replaced, { uid: 'openfilm/replicate', version: '0.1.4' });

  /* put back from the trash: it stays, said retired with the one in its place installed already, never moved again by itself */
  const back = readdirSync(trash).find((n) => n.includes('replicate'));
  await import('node:fs/promises').then(({ rename }) => rename(join(trash, /** @type {string} */ (back)), join(root, 'home', 'skills-installed', 'openfilm-replicate')));
  assert.deepEqual(installedStanding(catalog).get('openfilm/replicate'), { retired: true, replacedBy: { uid: 'openfilm/video-remake', version: '1.0.0', installed: true } });
  assert.deepEqual(await autoUpdateSkills(catalog, counting), []);
  assert.ok(installed().includes('openfilm/replicate@0.1.4'));
  /* the person moves it: only the old one goes, nothing counted again */
  assert.deepEqual(await replaceSkill('openfilm/replicate', { catalog, ...counting }), { uid: 'openfilm/video-remake', version: '1.0.0', replaced: { uid: 'openfilm/replicate', version: '0.1.4' } });
  assert.deepEqual(counted, ['openfilm/video-remake']);
  assert.ok(!installed().includes('openfilm/replicate@0.1.4'));

  /* another author's, or one taking more, waits for the person; moved when they say */
  assert.deepEqual(await replaceSkill('openfilm/cut', { catalog, ...counting }), { uid: 'webgrs/cut-pro', version: '2.0.0', replaced: { uid: 'openfilm/cut', version: '1.0.0' } });
  assert.deepEqual(counted, ['openfilm/video-remake', 'webgrs/cut-pro']);
  assert.deepEqual(await autoUpdateSkills(catalog, counting), []);
  assert.deepEqual(installed(), ['openfilm/notes@1.0.0', 'openfilm/subs@1.0.0', 'openfilm/video-remake@1.0.0', 'webgrs/cut-pro@2.0.0']);
  /* nothing in its place: none to move to */
  await assert.rejects(replaceSkill('openfilm/video-remake', counting), (e) => e.status === 404);
});

test('versions compare as numbers, a prerelease before its release', () => {
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
  assert.ok(compareVersions('1.2.0', '1.2.0-beta.1') > 0);
  assert.equal(compareVersions('1.2.0+7', '1.2.0'), 0);
});

test("a skill's page as a plugin's: what to say to use it, its highlights, and a recording of it at work in its folder", (t) => {
  const root = isolated(t);
  const make = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ look, /** @type {string[]} */ files = []) => {
    const folder = join(root, 'mine', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: A demo film\n---\n\nWords.\n`);
    for (const file of files) writeFileSync(join(folder, file), 'bytes');
    writeFileSync(join(folder, 'openfilm.json'), JSON.stringify({ title: { en: 'Demo' }, summary: { en: 'One line.' }, ...look }));
  };
  make('demo', {
    examples: { en: ['Make one like this.', { say: 'Break it down.', does: 'A report, shot by shot.' }, 7], not_a_language: ['No.'] },
    showcase: { highlights: { en: [{ icon: 'film', title: 'Measured', text: 'Every shot.' }, { icon: 'film', title: 'No line' }] }, keys: ['split'], video: { src: 'at-work.mp4', poster: 'at-work.jpg' } },
  }, ['at-work.mp4', 'at-work.jpg']);
  /* a recording that is not in its folder is none; a workbench's keys are no skill's */
  make('gone', { showcase: { keys: ['split'], video: { src: 'gone.mp4', poster: 'gone.jpg' } } });
  const skills = listSkills();
  const demo = skills.find((k) => k.name === 'demo');
  assert.deepEqual(demo?.examples, { en: ['Make one like this.', { say: 'Break it down.', does: 'A report, shot by shot.' }] });
  assert.deepEqual(demo?.showcase, { highlights: { en: [{ icon: 'film', title: 'Measured', text: 'Every shot.' }] }, video: { src: 'at-work.mp4', poster: 'at-work.jpg' } });
  const gone = skills.find((k) => k.name === 'gone');
  assert.ok(gone);
  assert.equal(gone.showcase, undefined);
  assert.equal(gone.examples, undefined);
});

test('a plugin the app shipped and moved to the Community, which the person had on, is installed from OpenFilm\'s entry of its name, once', async (t) => {
  const root = isolated(t);
  const versions = { [A]: skill('1.0.0', 'One.') };
  const gh = await github(versions); t.after(gh.close);
  writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, skills: [{ ...entry(A, '1.0.0'), files: manifest(versions[A]) }] }));
  const read = () => refreshCatalog({ hosts: { ...gh.hosts, api: 'http://127.0.0.1:1' } });
  /* had on while the app shipped it (`demo`); turned off (`gone`): left as it is; shipped still (`cut`): not touched */
  setSharedPref('plugins', { demo: true, gone: false, cut: false });
  const done = await autoUpdateSkills(await read(), { counted: () => {} });
  assert.deepEqual(done.map((d) => [d.uid, d.version]), [['openfilm/demo', '1.0.0']]);
  assert.ok(listSkills().some((k) => k.uid === 'openfilm/demo'));
  /* once: its word let go, so one removed later is not put back */
  assert.deepEqual(sharedPref('plugins'), { gone: false, cut: false });
  await uninstallSkill('openfilm/demo');
  assert.deepEqual(await autoUpdateSkills(await read(), { counted: () => {} }), []);
  assert.ok(!listSkills().some((k) => k.uid === 'openfilm/demo'));
});
