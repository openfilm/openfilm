import assert from 'node:assert/strict';
import { test } from 'node:test';
import { libraryVoicesOf } from 'openfilm/service';
import type { LibraryVoice } from 'openfilm/studio';
import { voiceChoices } from './choices.ts';
import { localVoices, pairedVoice, presenters, presetVoiceId, scriptLanguage } from './presenters.ts';

const [shuyan, aheng, xiaolu, teacher, host, shopping, lifestyle] = presenters;

test('the three new speakers lead the cast and existing presenter IDs stay in order', () => {
  assert.deepEqual(presenters.map(p => p.id), ['shuyan', 'aheng', 'xiaolu', 'qiaoan', 'chenyuan', 'xiaoman', 'zhouye']);
});

test('the script chooses the language, falling back to the UI locale for empty or numeric input', () => {
  assert.equal(scriptLanguage('  2026.12.23  ', 'ZH-CN'), 'zh');
  assert.equal(scriptLanguage('AI 2026', 'zh-CN'), 'zh');
  assert.equal(scriptLanguage('', 'es_ES'), 'es');
  assert.equal(scriptLanguage('我们用 OpenFilm 制作 AI 视频。', 'en-US'), 'zh');
  assert.equal(scriptLanguage('今日は映像の編集です。', 'zh-CN'), 'ja');
  assert.equal(scriptLanguage('안녕하세요. OpenFilm입니다.', 'en'), 'ko');
  assert.equal(scriptLanguage('¡Hola! ¿Cómo estás?', 'zh'), 'es');
  assert.equal(scriptLanguage('Bienvenidos a OpenFilm.', 'en'), 'es');
  assert.equal(scriptLanguage('Welcome to our video.', 'es'), 'en');
});

test('the local Kokoro service selects a Mandarin speaker only for its own model', () => {
  const voices = localVoices('ditto-local', 'kokoro-zh', 'zh-CN', key => 'name-' + key);
  assert.deepEqual(voices?.map(v => [v.name, v.gender]), [['name-shuyan', 'f'], ['name-aheng', 'm'], ['name-xiaolu', 'f']]);
  assert.equal(localVoices('other', 'kokoro-zh', 'zh', String), null);
  assert.deepEqual(presenters.map(p => presetVoiceId('ditto-local', p, 'zh-CN', 'kokoro-zh')),
    ['shuyan', 'aheng', 'xiaolu', 'shuyan', 'aheng', 'xiaolu', 'aheng']);
  assert.equal(presetVoiceId('ditto-local', shuyan, 'en', 'kokoro-zh'), '');
  assert.equal(presetVoiceId('ditto-local', shuyan, 'zh', 'other'), '');
  assert.equal(presetVoiceId('other', shuyan, 'zh', 'kokoro-zh'), '');
});

test('every preset has a real Chinese voice and sample, sharing only the second Inworld male voice', () => {
  for (const maker of ['doubao', 'cartesia', 'elevenlabs', 'inworld'] as const) {
    const voices = libraryVoicesOf(maker) as LibraryVoice[];
    const options = voiceChoices(voices, maker, 'zh-CN');
    const ids = presenters.map(presenter => {
      const voice = pairedVoice(options, presenter, 'zh');
      assert.ok(voice, maker);
      assert.equal(voice.id, presenter.zh[maker]);
      assert.equal(voice.gender, presenter.gender);
      assert.match(voice.language ?? '', /^zh/i);
      if (presenter === shuyan || presenter === aheng || presenter === xiaolu) {
        assert.match(voice.language ?? '', /^zh(-CN)?$/i);
      }
      assert.ok(voice.sample, voice.name);
      if (maker === 'doubao') assert.ok('sampleSource' in voice && voice.sampleSource, voice.name);
      return voice.id;
    });
    assert.equal(new Set(ids.slice(0, 3)).size, 3, maker);
    if (maker === 'inworld') {
      assert.equal(aheng.zh.inworld, lifestyle.zh.inworld);
      assert.equal(new Set(ids).size, presenters.length - 1);
    } else {
      assert.equal(new Set(ids).size, presenters.length, maker);
    }
    for (const lang of ['en', 'ja', 'ko', 'es']) {
      for (const presenter of presenters) {
        const matched = pairedVoice(options, presenter, lang);
        assert.equal(matched?.gender, presenter.gender);
        assert.equal(matched?.language?.slice(0, 2), lang);
      }
    }
  }
});

test('a smaller catalog still gets distinct voices when available and never receives an invented ID', () => {
  const voice = (id: string, gender: 'f' | 'm', language: string): LibraryVoice => ({
    id, gender, language, provider: 'test', name: id, age: null, tags: [], description: null, accent: null, sample: null,
  });
  const voices = [voice('a', 'f', 'zh-CN'), voice('b', 'f', 'zh'), voice('c', 'm', 'en'), voice('d', 'm', 'en-US')];
  assert.equal(pairedVoice([], teacher, 'zh'), undefined);
  assert.deepEqual([shuyan, xiaolu, teacher, shopping].map(p => pairedVoice(voices, p, 'zh')?.id), ['a', 'b', 'a', 'b']);
  assert.deepEqual([aheng, host, lifestyle].map(p => pairedVoice(voices, p, 'en')?.id), ['c', 'd', 'c']);
  assert.equal(pairedVoice([voices[0]], shopping, 'zh'), voices[0]);
  assert.equal(pairedVoice(voices, lifestyle, 'zh'), voices[0], 'script language takes priority');
  const jing = { ...voices[0], id: shopping.zh.inworld, provider: 'inworld' };
  const backup = { ...voices[1], provider: 'inworld' };
  assert.equal(pairedVoice([jing, backup], teacher, 'zh'), backup, 'a retired voice does not take another preset');
  assert.equal(pairedVoice([jing, backup], shopping, 'zh'), jing);
  const mei = { ...jing, id: teacher.zh.inworld };
  const alternate = { ...backup, id: 'alternate', tags: ['gentle'] };
  const reduced = [jing, mei, backup, alternate];
  assert.equal(pairedVoice(reduced, shuyan, 'zh'), alternate);
  assert.equal(pairedVoice(reduced, xiaolu, 'zh'), backup);
  assert.equal(pairedVoice(reduced, teacher, 'zh'), mei);
  assert.equal(pairedVoice(reduced, shopping, 'zh'), jing);
  const english = ['lively', 'education', 'friendly', 'reflective'].map(name => voice(name, 'f', 'en'));
  assert.deepEqual([shopping, xiaolu, teacher, shuyan].map(p => pairedVoice(english, p, 'en')?.id),
    ['lively', 'friendly', 'education', 'reflective']);
});

test('connector-only presets match supported models and languages and leave private IDs to the user', () => {
  const defaults = (maker: string, lang: string, model?: string) =>
    [shuyan, aheng, xiaolu].map(p => presetVoiceId(maker, p, lang, model));
  assert.deepEqual(defaults('azure', 'zh-CN'), ['zh-CN-XiaohanNeural', 'zh-CN-YunfengNeural', 'zh-CN-XiaomengNeural']);
  for (const lang of ['zh', 'en', 'es', 'ja', 'ko']) {
    const voices = presenters.map(p => presetVoiceId('azure', p, lang));
    assert.ok(voices.every(id => id.startsWith(lang + '-') && id.endsWith('Neural')));
    assert.equal(new Set(voices).size, presenters.length);
  }
  assert.deepEqual(defaults('google', 'zh', 'google/gemini-3.8-flash-tts'), ['Vindemiatrix', 'Achird', 'Aoede']);
  assert.deepEqual(defaults('mimo', 'zh', 'mimo/mimo-v2.5-tts'), ['茉莉', '白桦', '冰糖']);
  assert.deepEqual(defaults('mimo', 'en'), ['Mia', 'Dean', 'Chloe']);
  assert.deepEqual(defaults('groq', 'en', 'canopylabs/orpheus-v1-english'), ['diana', 'troy', 'hannah']);
  assert.deepEqual(defaults('google', 'zh', 'other-model'), ['', '', '']);
  assert.deepEqual(defaults('mimo', 'zh', 'other-model'), ['', '', '']);
  assert.equal(presetVoiceId('azure', teacher, 'zh-CN'), 'zh-CN-XiaoxiaoNeural');
  assert.equal(presetVoiceId('azure', lifestyle, 'en'), 'en-US-AndrewNeural');
  assert.equal(presetVoiceId('google', host, 'zh', 'google/gemini-3.8-flash-tts'), 'Charon');
  assert.equal(presetVoiceId('mimo', shopping, 'zh', 'mimo-v2.5-tts'), '冰糖');
  assert.equal(presetVoiceId('mimo', shopping, 'ja'), '');
  assert.equal(presetVoiceId('groq', lifestyle, 'en', 'groq/canopylabs/orpheus-v1-english'), 'austin');
  assert.equal(presetVoiceId('groq', host, 'en', 'canopylabs/orpheus-arabic-saudi'), '');
  assert.equal(presetVoiceId('groq', shopping, 'zh', 'canopylabs/orpheus-v1-english'), '');
  assert.equal(presetVoiceId('fishaudio', host, 'zh'), '');
});
