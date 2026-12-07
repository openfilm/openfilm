import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCaptionTrack, streamCaptions } from './film-captions.ts';

/** The Community's media as a player meets it: answers by address. */
function media(files: Record<string, string>) {
  const asked: string[] = [];
  const was = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    asked.push(String(url));
    const body = files[String(url)];
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  }) as typeof fetch;
  return { asked, restore: () => { globalThis.fetch = was; } };
}

const base = 'https://media.test/films/mika/rain/v3/';
const master = ['#EXTM3U', '#EXT-X-VERSION:7',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="cc",NAME="中文",LANGUAGE="zh-CN",DEFAULT=YES,AUTOSELECT=YES,URI="subs/0.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="cc",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="subs/1.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,SUBTITLES="cc"', 'v0/index.m3u8', ''].join('\n');
const list = (name: string) => `#EXTM3U\n#EXT-X-TARGETDURATION:42\n#EXTINF:42.000,\n${name}\n#EXT-X-ENDLIST\n`;

test('the captions a stream names as HLS subtitles: each one\'s file by its own playlist, in order, with its language and name', async (t) => {
  const net = media({ [`${base}captioned.m3u8`]: master, [`${base}subs/0.m3u8`]: list('0.vtt'), [`${base}subs/1.m3u8`]: list('1.vtt') });
  t.after(net.restore);
  assert.deepEqual(await streamCaptions(`${base}captioned.m3u8`), [
    { src: `${base}subs/0.vtt`, lang: 'zh-CN', label: '中文' },
    { src: `${base}subs/1.vtt`, lang: 'en', label: 'English' },
  ]);
});

test('a stream that names none, or a playlist that cannot be read, gives none of it', async (t) => {
  const net = media({ [`${base}master.m3u8`]: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv0/index.m3u8\n', [`${base}captioned.m3u8`]: master, [`${base}subs/1.m3u8`]: list('1.vtt') });
  t.after(net.restore);
  assert.deepEqual(await streamCaptions(`${base}master.m3u8`), []);
  assert.deepEqual((await streamCaptions(`${base}captioned.m3u8`)).map((c) => c.lang), ['en']);
  assert.deepEqual(await streamCaptions(`${base}gone.m3u8`), []);
});

test('a track read: its cues, its regions by id, its STYLE; one not there is none', async (t) => {
  const vtt = 'WEBVTT\n\nREGION\nid:main\nwidth:100%\nlines:3\nregionanchor:50%,100%\nviewportanchor:50%,94%\n\nSTYLE\n::cue { color: #ffe600; }\n\nc1\n00:00:00.200 --> 00:00:01.800 region:main align:center\n<00:00:00.200>Rain <00:00:00.700>again\n';
  const net = media({ [`${base}subs/0.vtt`]: vtt });
  t.after(net.restore);
  const read = await readCaptionTrack(`${base}subs/0.vtt`);
  assert.equal(read?.cues.length, 1);
  assert.deepEqual([read?.cues[0]?.start, read?.cues[0]?.end, read?.cues[0]?.settings], [0.2, 1.8, 'region:main align:center']);
  assert.deepEqual([...(read?.regions.keys() ?? [])], ['main']);
  assert.match(read?.css ?? '', /::cue \{ color: #ffe600; \}/);
  assert.equal(await readCaptionTrack(`${base}subs/9.vtt`), null);
});
