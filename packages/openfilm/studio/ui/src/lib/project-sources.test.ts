import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SourceError, createSpeedMeter, examplesCollapsed, fetchErrorKey, followFetch, formatBytes, formatSeconds, looksLikeRepoUrl,
  pathCrumbs, secondsLeft, setExamplesCollapsed, seenSkills, sourcesApi, type FetchJob,
  SKILLS_CHANGED, watchSkills, seenCatalog, type SkillEntry, forgetListReads, LIST_FRESH_MS,
} from './project-sources.ts';
import { formatSkillSize } from './byte-sizes.ts';
import { listsGrew } from './community-live.ts';

test('older skills responses cannot erase a refreshed catalog or overwrite its newer list', async (t) => {
  const pending: Array<(r: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => pending.push(resolve)));
  const old = sourcesApi.skills('catalog-race'), latest = sourcesApi.skills('catalog-race');
  const skill = { uid: 'openfilm/available', name: 'available', description: '', source: 'official', scripts: 0 };
  pending[1](new Response(JSON.stringify({ skills: [skill], catalog: { read: '2026-11-08T12:00:00Z' } })));
  await latest;
  pending[0](new Response(JSON.stringify({ skills: [], catalog: null })));
  await old;
  assert.deepEqual(seenSkills('catalog-race'), [skill]);
  assert.equal(seenCatalog(), '2026-11-08T12:00:00Z');
});

test('a skills response that breaks after its headers keeps the last list and reports a failed refresh', async (t) => {
  const skill = { uid: 'openfilm/cached', name: 'cached', description: '', source: 'official', scripts: 0 };
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ skills: [skill] })));
  await sourcesApi.skills('broken-body');
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.error(new DOMException('The response body stalled.', 'TimeoutError')); },
  })));
  assert.deepEqual(await sourcesApi.skills('broken-body'), [skill]);
  assert.deepEqual(seenSkills('broken-body'), [skill]);
  await assert.rejects(sourcesApi.readDiscover(), /body stalled/);
});

test('cover edits update cached personal skills, preserve project overrides, and retain state on failure', async (t) => {
  const mine = { uid: 'local/cover-edit', name: 'cover-edit', description: '', source: 'mine', scripts: 0, cover: '/old.png' };
  const project = { ...mine, uid: 'project/cover-edit', source: 'project' };
  const requests: Array<{ path: string; method: string; body?: string }> = [];
  t.mock.method(globalThis, 'fetch', async (path: string, opts: RequestInit = {}) => {
    requests.push({ path, method: String(opts.method ?? 'GET'), body: opts.body as string | undefined });
    if (opts.method === 'PUT') return new Response(JSON.stringify({ cover: '/new.png' }));
    if (opts.method === 'DELETE') return new Response(JSON.stringify({ cover: null }));
    return new Response(JSON.stringify({ skills: path.includes('override') ? [project] : [mine] }));
  });
  await sourcesApi.skills('personal');
  await sourcesApi.skills('override');
  assert.equal(await sourcesApi.setSkillCover(mine.uid, 'data:image/png;base64,test', 'personal'), '/new.png');
  assert.deepEqual(requests.at(-1), { path: '/api/skills/local%2Fcover-edit/cover?project=personal', method: 'PUT', body: '{"cover":"data:image/png;base64,test"}' });
  assert.equal(seenSkills('personal')?.[0]?.cover, '/new.png');
  assert.equal(seenSkills('override')?.[0]?.cover, '/old.png');
  t.mock.method(globalThis, 'fetch', async () => new Response('{"error":"not saved"}', { status: 400 }));
  await assert.rejects(sourcesApi.setSkillCover(mine.uid, null, 'personal'), /not saved/);
  assert.equal(seenSkills('personal')?.[0]?.cover, '/new.png');
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async (_path: string, opts: RequestInit) => {
    assert.equal(opts.method, 'DELETE');
    assert.equal(opts.body, undefined);
    return new Response('{"cover":null}');
  });
  assert.equal(await sourcesApi.setSkillCover(mine.uid, null, 'personal'), null);
  assert.equal(seenSkills('personal')?.[0]?.cover, undefined);
});

test('an open skills gallery reloads the current project after an addition and stops when closed', async (t) => {
  const events = new EventTarget();
  const lists: SkillEntry[][] = [];
  const paths: string[] = [];
  let skills: SkillEntry[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    paths.push(path);
    return new Response(JSON.stringify({ skills }));
  });
  const stop = watchSkills('film 1', (list) => lists.push(list), events);
  await new Promise(setImmediate);
  assert.deepEqual(lists, [[]]);
  skills = [{ name: 'new-skill', description: 'Added', source: 'mine', scripts: 0 }];
  events.dispatchEvent(new Event(SKILLS_CHANGED));
  await new Promise(setImmediate);
  assert.deepEqual(lists.at(-1), skills);
  assert.deepEqual(paths, ['/api/skills?project=film%201', '/api/skills?project=film%201']);
  stop();
  events.dispatchEvent(new Event(SKILLS_CHANGED));
  await new Promise(setImmediate);
  assert.equal(paths.length, 2);
});

test('a pre-addition request or closed gallery cannot publish a stale list', async (t) => {
  const events = new EventTarget();
  const pending: Array<(response: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => pending.push(resolve)));
  const lists: SkillEntry[][] = [];
  const stop = watchSkills(null, (list) => lists.push(list), events);
  events.dispatchEvent(new Event(SKILLS_CHANGED));
  const added: SkillEntry[] = [{ name: 'added', description: '', source: 'mine', scripts: 0 }];
  pending[1]!(new Response(JSON.stringify({ skills: added })));
  await new Promise(setImmediate);
  pending[0]!(new Response(JSON.stringify({ skills: [] })));
  await new Promise(setImmediate);
  assert.deepEqual(lists, [added]);
  events.dispatchEvent(new Event(SKILLS_CHANGED));
  stop();
  pending[2]!(new Response(JSON.stringify({ skills: [] })));
  await new Promise(setImmediate);
  assert.deepEqual(lists, [added]);
});

test('a list that did not come is read again later, until it comes, and not once the gallery is closed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lists: SkillEntry[][] = [], skill: SkillEntry = { name: 'late', description: '', source: 'mine', scripts: 0 };
  let reads = 0, comes = false;
  t.mock.method(globalThis, 'fetch', async () => { reads++; if (!comes) throw new TypeError('no answer'); return new Response(JSON.stringify({ skills: [skill] })); });
  const turn = () => new Promise(setImmediate);
  const stop = watchSkills('late', (list) => lists.push(list), new EventTarget());
  await turn();
  assert.deepEqual([reads, lists], [1, [[]]]);
  t.mock.timers.tick(2000);
  await turn();
  assert.equal(reads, 2);
  comes = true;
  t.mock.timers.tick(2000);
  assert.equal(reads, 2, 'later each time');
  t.mock.timers.tick(2000);
  await turn();
  assert.deepEqual([reads, lists.at(-1)], [3, [skill]]);
  t.mock.timers.tick(120_000);
  assert.equal(reads, 3, 'once it came it is not asked for again');
  stop();
  comes = false;
  const closed = watchSkills('closed', () => {}, new EventTarget());
  await turn();
  closed();
  t.mock.timers.tick(120_000);
  assert.equal(reads, 4);
});

test('what looks like a repository address enables "Get"', () => {
  assert.ok(looksLikeRepoUrl('https://github.com/openfilm/examples/tree/main/one-prompt'));
  assert.ok(looksLikeRepoUrl('  github.com/openfilm/examples '));
  assert.ok(looksLikeRepoUrl('https://gitlab.com/group/film'));
  assert.ok(!looksLikeRepoUrl('https://github.com/openfilm'));
  assert.ok(!looksLikeRepoUrl('https://example.com/a/b'));
  assert.ok(!looksLikeRepoUrl(''));
});

test('sizes and lengths as people read them', () => {
  assert.equal(formatBytes(0), '0 KB');
  assert.equal(formatBytes(51_452), '50 KB');
  assert.equal(formatBytes(12.4 * 1024 * 1024), '12.4 MB');
  assert.equal(formatBytes(1.25 * 1024 ** 3), '1.3 GB');
  assert.equal(formatBytes(Number.NaN), '0 KB');
  assert.equal(formatSeconds(89), '1:29');
  assert.equal(formatSeconds(5.6), '0:06');
});

test('projects and skill previews advance units at the first byte that rounds up', () => {
  for (const format of [formatBytes, formatSkillSize]) {
    assert.equal(format(1_048_063), '1023 KB');
    assert.equal(format(1_048_064), '1.0 MB');
    assert.equal(format(1_073_689_395), '1023.9 MB');
    assert.equal(format(1_073_689_396), '1.0 GB');
    assert.equal(format(1024 ** 3 - 1), '1.0 GB');
    assert.equal(format(1024 ** 3), '1.0 GB');
  }
});

test('only skill previews show a minimum of 1 KB', () => {
  assert.equal(formatBytes(1), '0 KB');
  assert.equal(formatSkillSize(1), '1 KB');
  assert.equal(formatSkillSize(0), '1 KB');
});

test('a download\'s speed is what came over the last few seconds; the time left follows from it', () => {
  const speed = createSpeedMeter(5000);
  assert.equal(speed(0, 0), null, 'nothing to go on yet');
  assert.equal(speed(500_000, 500), null, 'under a second');
  assert.equal(speed(1_000_000, 1000), 1_000_000);
  for (let s = 2; s <= 10; s++) speed(1_000_000 * s, s * 1000);
  /* it stalls: within the window the speed falls, it does not keep the old average */
  assert.equal(speed(10_000_000, 14_000), 1_000_000 * 1 / 5);
  assert.equal(speed(10_000_000, 16_000), 0);
  /* fewer bytes: another download, measured afresh */
  assert.equal(speed(0, 17_000), null);
  assert.equal(secondsLeft(2_000_000, 10_000_000, 1_000_000), 8);
  assert.equal(secondsLeft(2_000_000, null, 1_000_000), null, 'no total');
  assert.equal(secondsLeft(2_000_000, 10_000_000, 0), null, 'nothing coming');
});

test('breadcrumbs from the home folder, on macOS, Linux and Windows paths', () => {
  assert.deepEqual(pathCrumbs('/Volumes/work/Movies/Films', '/Volumes/work'), [
    { name: '~', path: '/Volumes/work' }, { name: 'Movies', path: '/Volumes/work/Movies' }, { name: 'Films', path: '/Volumes/work/Movies/Films' },
  ]);
  assert.deepEqual(pathCrumbs('/srv/me', '/srv/me', 'me'), [{ name: 'me', path: '/srv/me' }]);
  assert.deepEqual(pathCrumbs('D:\\work\\Videos', 'D:\\work').map((c) => c.path), ['D:\\work', 'D:\\work\\Videos']);
  /* a folder beside the root that starts with its name is not in it */
  assert.deepEqual(pathCrumbs('/Volumes/work/Films-old/x', '/Volumes/work/Films'), [{ name: '/Volumes/work/Films-old/x', path: '/Volumes/work/Films-old/x' }]);
});

test('each failure code has its own words; others say the server\'s message', () => {
  assert.equal(fetchErrorKey('not-a-project'), 'projects.fetch.error.notAProject');
  assert.equal(fetchErrorKey('access'), 'projects.fetch.error.access');
  assert.equal(fetchErrorKey('too-big'), 'projects.fetch.error.tooBig');
  assert.equal(fetchErrorKey('community-network'), 'projects.fetch.error.communityNetwork');
  assert.equal(fetchErrorKey('community-access'), 'projects.fetch.error.communityAccess');
  assert.equal(fetchErrorKey('remix-video'), 'projects.fetch.error.videoOnly');
  assert.equal(fetchErrorKey('remix-incomplete'), 'projects.fetch.error.incomplete');
  assert.equal(fetchErrorKey('failed'), null);
  assert.equal(fetchErrorKey(undefined), null);
});

const job = (over: Partial<FetchJob> = {}): FetchJob => ({ id: 'j', url: 'u', label: 'o/r', state: 'running', phase: 'lookup', percent: null, bytes: 0, total: null, ...over });
const now = () => Promise.resolve();

test('a fetch is followed until it is done, each state told', async () => {
  const answers = [job({ phase: 'download', bytes: 10 }), job({ phase: 'copy', bytes: 20 }), job({ state: 'done', project: { id: 'p' } })];
  const seen: string[] = [];
  const { done } = followFetch(job(), (j) => seen.push(`${j.state}:${j.phase}`), { get: async () => answers.shift()!, wait: now });
  assert.equal((await done)?.project?.id, 'p');
  assert.deepEqual(seen, ['running:lookup', 'running:download', 'running:copy', 'done:lookup']);
});

test('a job Studio no longer knows has ended; a few missed answers are waited out', async () => {
  let calls = 0;
  const flaky = async () => { calls += 1; if (calls < 3) throw new Error('down'); return job({ state: 'failed', code: 'not-a-project' }); };
  assert.equal((await followFetch(job(), () => {}, { get: flaky, wait: now }).done)?.code, 'not-a-project');
  const gone = async (): Promise<FetchJob> => { throw new SourceError('No such fetch.', 404, 'none'); };
  assert.equal((await followFetch(job(), () => {}, { get: gone, wait: now }).done)?.code, 'lost');
});

test('stopped, it tells nothing more', async () => {
  const seen: FetchJob[] = [];
  const follow = followFetch(job(), (j) => seen.push(j), { get: async () => job({ state: 'done' }), wait: now });
  follow.stop();
  assert.equal(await follow.done, null);
  assert.equal(seen.length, 1);
});

test('the examples\' fold is kept, and a storage that throws is no fold', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  assert.equal(examplesCollapsed(storage), false);
  setExamplesCollapsed(storage, true);
  assert.equal(examplesCollapsed(storage), true);
  setExamplesCollapsed(storage, false);
  assert.equal(examplesCollapsed(storage), false);
  assert.equal(examplesCollapsed({ getItem: () => { throw new Error('blocked'); } }), false);
  assert.equal(examplesCollapsed(null), false);
});

test('a length past an hour keeps its hours, as the timeline names it', () => {
  assert.equal(formatSeconds(3723), '1:02:03');
  assert.equal(formatSeconds(89), '1:29');
});

test('the films asked for together, or again a moment later, are read once; anew, or once the index changed, read again', async (t) => {
  forgetListReads();
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { asked.push(String(url)); return new Response(JSON.stringify({ examples: [] })); });
  await Promise.all([sourcesApi.examples(), sourcesApi.examples(), sourcesApi.featured(), sourcesApi.featured()]);
  await sourcesApi.examples();
  assert.deepEqual(asked, ['/api/examples', '/api/community/featured']);
  await sourcesApi.examples({ anew: true });
  assert.equal(asked.length, 3);
  listsGrew();
  await sourcesApi.featured();
  assert.equal(asked.length, 4);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + LIST_FRESH_MS + 1 });
  await sourcesApi.examples();
  assert.equal(asked.length, 5);
});

test('a list that could not be read answers what was seen and is asked for again the next time', async (t) => {
  forgetListReads();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls += 1; throw new TypeError('Failed to fetch'); });
  const [a, b] = await Promise.all([sourcesApi.featured(), sourcesApi.featured()]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  await sourcesApi.featured();
  assert.equal(calls, 2);
});

test('a late response cannot put the old featured order back', async (t) => {
  forgetListReads();
  const pending: Array<(r: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => pending.push(resolve)));
  const old = sourcesApi.featured();
  listsGrew();
  const current = sourcesApi.featured();
  pending[1]!(Response.json({ featured: { shelves: [], makers: ['new'] } }));
  await current;
  pending[0]!(Response.json({ featured: { shelves: [], makers: ['old'] } }));
  assert.deepEqual((await old).makers, ['new']);
  assert.deepEqual((await sourcesApi.featured()).makers, ['new']);
});
