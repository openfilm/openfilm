import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOUBAO_TONES_3, doubaoVoices, parseDoubaoVoices3 } from './doubao-voices.mjs';
import { TTS3_SAMPLES } from '../doubao-samples.mjs';

const tuanziSample = `${TTS3_SAMPLES}upload_4bedf8ea04e52978d56b00d358f397ca.wav`;
const doc3 = `\ufeff# **豆包语音合成模型3.0音色列表**
## 通用场景
|<br>**场景**<br> |<br>**音色名称**<br> |<br>**voice_type**<br> |<br>**语种/方言**<br> |<br>**支持能力**<br> |<br>**试听音频**<br> |<br>**特殊标签**<br> |
|---|---|---|---|---|---|---|
|通用场景 |团子 3.0 |multi_female_tuanzi_v3_uranus_bigtts |中文 |指令遵循、跨语种、情感标签 |[团子 3.0.wav](${tuanziSample})<br> | |
|通用场景 |Jamie 3.0 |multi_male_jamie_v3_uranus_bigtts |英语（美式口音） |指令遵循、跨语种 |[Jamie 3.0.wav](https://example.com/jamie.wav)<br> | |
## 趣味口音
|趣味口音 |安逸川妹 3.0 |multi_female_sichuandialectfemalevoicedb_3_v3_uranus_bigtts |四川话 |情感标签 |[x.mp3](${TTS3_SAMPLES}upload_x.mp3)<br> |抖音同款,剪映同款 |
|教学场景 |Jamie 3.0 |multi_male_jamie_v3_uranus_bigtts |英语（美式口音） |指令遵循、跨语种 | | |
|通用场景 |Vivi 2.0 |zh_female_vv_uranus_bigtts |中文 |指令遵循 | | |
`;

test('TTS 3.0\'s list: its own voices only, a voice in two scenes once, its language, and a recording only from its folder', () => {
  const voices = parseDoubaoVoices3(doc3);
  assert.deepEqual(voices.map((v) => [v.id, v.name, v.language, v.gender]), [
    ['multi_female_tuanzi_v3_uranus_bigtts', '团子 3.0', 'zh', 'f'], ['multi_male_jamie_v3_uranus_bigtts', 'Jamie 3.0', 'en', 'm'],
    ['multi_female_sichuandialectfemalevoicedb_3_v3_uranus_bigtts', '安逸川妹 3.0', 'zh', 'f'],
  ]);
  assert.equal(voices[0].sampleSource, tuanziSample);
  assert.equal(voices[0].sample, 'voices/doubao/multi_female_tuanzi_v3_uranus_bigtts.wav');
  assert.equal(voices[1].sampleSource, null, 'a recording outside its folder is not taken');
  assert.deepEqual(voices[1].tags, ['通用场景', '指令遵循', '跨语种', '教学场景']);
  assert.equal(voices[2].description, '四川话 · 情感标签');
  assert.ok(voices[2].tags.includes('剪映同款'));
  assert.throws(() => parseDoubaoVoices3('# 音色列表\n## **"豆包语音合成模型2.0" 音色列表**\n'), /TTS 3\.0 voice list.*existing catalog was kept/);
});

test('a refresh reads TTS 3.0\'s public list alone, without credentials, and keeps a recording only where it answers', async () => {
  const requests = [];
  const voices = await doubaoVoices(async (url, init = {}) => {
    requests.push({ url, init });
    if (url === DOUBAO_TONES_3) return new Response(doc3);
    return url === tuanziSample
      ? new Response(null, { status: 200, headers: { 'content-type': 'audio/x-wav' } })
      : new Response(null, { status: 404 });
  });
  assert.deepEqual(voices.map((v) => [v.sample, v.sampleSource]), [
    ['voices/doubao/multi_female_tuanzi_v3_uranus_bigtts.wav', tuanziSample], [null, null], [null, null],
  ]);
  assert.deepEqual(requests.map(({ url }) => url).sort(), [DOUBAO_TONES_3, tuanziSample, `${TTS3_SAMPLES}upload_x.mp3`].sort());
  assert.ok(requests.every(({ init }) => !init.headers), 'public metadata and recordings need no account credentials');
});

test('a list that did not come stops a refresh, and the catalog is kept', async () => {
  await assert.rejects(doubaoVoices(async () => new Response('<html>offline</html>')), /TTS 3\.0 voice list/);
  await assert.rejects(doubaoVoices(async () => new Response('', { status: 503 })), /answered 503.*existing catalog was kept/);
});
