import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keptJson } from './community-kept.mjs';
import { keepSocialIn, readPublicProfile, socialCounts } from './community-share.mjs';
import { communityStats, keepStatsIn } from './community-stats.mjs';

const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-kept-'));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
};

/* the service, answering only when let go: what is answered before it does was kept */
const held = (answers) => {
  const asked = [];
  /** @type {Array<() => void>} */
  const waiting = [];
  const get = async (url) => {
    const at = String(url).replace(/^https:\/\/[^/]+/, '');
    asked.push(at);
    await new Promise((go) => waiting.push(() => go(undefined)));
    return answers[at] ? Response.json(answers[at]) : Response.json({ message: 'not here' }, { status: 404 });
  };
  return { get, asked, letGo: () => { for (const go of waiting.splice(0)) go(); } };
};

test('a kept file: the last written kept whole, nothing or anything unreadable read as nothing', async () => {
  const { dir, done } = folder();
  try {
    const file = join(dir, 'cache', 'x.json');
    const kept = keptJson(file);
    assert.equal(kept.read(), null);
    kept.write({ n: 1 });
    kept.write({ n: 2 });
    await kept.flush();
    assert.deepEqual(keptJson(file).read(), { n: 2 });
    writeFileSync(file, '{ not json');
    assert.equal(keptJson(file).read(), null);
  } finally { done(); }
});

test('counts and makers read in the last run are answered at once, read again behind, and kept anew', async () => {
  const { dir, done } = folder();
  const vars = ['OPENFILM_API_URL'];
  const before = new Map(vars.map((name) => [name, process.env[name]]));
  process.env.OPENFILM_API_URL = 'https://service.test';
  try {
    mkdirSync(dir, { recursive: true });
    const lin = { name: 'lin', displayName: 'Lin', avatar: null };
    writeFileSync(join(dir, 'community-counts.json'), JSON.stringify({ items: { 'example:lin/one': { likes: 5, comments: 1 } } }));
    writeFileSync(join(dir, 'community-makers.json'), JSON.stringify({ profiles: { lin, 'Not A Name!': { name: 'x' } } }));
    const write = keepSocialIn(dir);

    const cloud = held({
      '/v1/community/social': { items: { 'example:lin/one': { likes: 6, comments: 1 } } },
      '/v1/community/profiles/lin': { profile: { ...lin, displayName: 'Lin Q' } },
    });
    /* answered before the service is: what was kept */
    assert.deepEqual(await socialCounts({ fetch: cloud.get }), { 'example:lin/one': { likes: 5, comments: 1 } });
    assert.deepEqual(await readPublicProfile('lin', { fetch: cloud.get }), { profile: lin, reached: true });
    assert.deepEqual(cloud.asked.sort(), ['/v1/community/profiles/lin', '/v1/community/social']);
    /* the service answers: what it said, kept for the next run */
    cloud.letGo();
    await new Promise((go) => setTimeout(go, 20));
    assert.deepEqual(await socialCounts({ fetch: cloud.get }), { 'example:lin/one': { likes: 6, comments: 1 } });
    assert.equal((await readPublicProfile('lin', { fetch: cloud.get })).profile?.displayName, 'Lin Q');
    await write();
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'community-counts.json'), 'utf8')), { items: { 'example:lin/one': { likes: 6, comments: 1 } } });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'community-makers.json'), 'utf8')).profiles, { lin: { ...lin, displayName: 'Lin Q' } });

    /* a maker never read before is waited for */
    const fresh = held({ '/v1/community/profiles/wen': { profile: { name: 'wen', displayName: 'Wen', avatar: null } } });
    const reading = readPublicProfile('wen', { fetch: fresh.get });
    await new Promise((go) => setTimeout(go, 5));
    fresh.letGo();
    assert.equal((await reading).profile?.displayName, 'Wen');
  } finally {
    for (const [name, value] of before) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    done();
  }
});

test('install counts read in the last run are answered at once and kept anew', async () => {
  const { dir, done } = folder();
  try {
    writeFileSync(join(dir, 'community-stats.json'), JSON.stringify({ stats: { 'openfilm/replicate': { installs: 12 }, 'bad uid': { installs: 3 } } }));
    const write = keepStatsIn(dir);
    let answered = 0;
    const get = async () => { answered += 1; return Response.json({ stats: { 'openfilm/replicate': { installs: 13 } } }); };
    assert.deepEqual(await communityStats({ fetch: get }), { 'openfilm/replicate': { installs: 12 } });
    await new Promise((go) => setTimeout(go, 20));
    assert.equal(answered, 1);
    assert.deepEqual(await communityStats({ fetch: get }), { 'openfilm/replicate': { installs: 13 } });
    await write();
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'community-stats.json'), 'utf8')), { stats: { 'openfilm/replicate': { installs: 13 } } });
  } finally { done(); }
});
