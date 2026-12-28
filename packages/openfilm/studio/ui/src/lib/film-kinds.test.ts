import { test } from 'node:test';
import assert from 'node:assert/strict';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { FILM_KIND_GROUPS, FILM_STYLES, filmGroups, filmKinds, groupsAmong, isPicked, kindsAmong, mainKind, pickKey, pickOf, STYLES, stylesAmong } from './film-kinds.ts';

const film = (category: string | null, categories?: string[], styles?: string[]) => ({ category, ...(categories ? { categories } : {}), ...(styles ? { styles } : {}) });

test('every group, kind and style has an id and a name of its own in each language', () => {
  const kinds = FILM_KIND_GROUPS.flatMap((g) => g.kinds);
  assert.deepEqual([FILM_KIND_GROUPS.length, kinds.length, FILM_STYLES.length], [7, 70, 18]);
  const ids = [...FILM_KIND_GROUPS.map((g) => g.group), STYLES, ...kinds, ...FILM_STYLES];
  assert.equal(new Set(ids).size, ids.length);
  for (const [language, words] of Object.entries({ en, zhCN, ja, ko, es })) {
    const cat = (words.gallery as unknown as { cat: Record<string, string> }).cat;
    assert.deepEqual(Object.keys(cat).sort(), [...ids].sort(), language);
    for (const list of [kinds, FILM_STYLES]) assert.equal(new Set(list.map((id) => cat[id])).size, list.length, `${language}: two are called the same`);
  }
});

test('a film is of its several kinds and their groups, the first its main one; one sorted before by the older word still is', () => {
  const both = film('music', ['animated-mv', 'essay', 'unheard-of'], ['3d']);
  assert.deepEqual([filmKinds(both), filmGroups(both), mainKind(both)], [['animated-mv', 'essay'], ['music', 'learning'], 'animated-mv']);
  assert.deepEqual([filmKinds(film('music-video')), filmGroups(film('music-video')), mainKind(film('music'))], [[], ['music'], 'music']);
  assert.deepEqual([mainKind(film('captions')), mainKind(film('ads')), mainKind(film('short')), mainKind(film(null))], ['kinetic-type', 'ads', null, null]);
});

test('films are picked by a group, a kind of it and a style, and only what some film has is offered', () => {
  const films = [film('music', ['lyric'], ['anime']), film('music', ['dance', 'vlog']), film('explainer', ['explainer'], ['3d', 'anime']), film('music')];
  const names = (key: string) => films.flatMap((f, i) => (isPicked(f, pickOf(key)) ? [i] : []));
  assert.deepEqual([names(''), names('music'), names('music/lyric'), names('music//anime'), names('life'), names(STYLES), names('styles//3d'), names('fan')], [[0, 1, 2, 3], [0, 1, 3], [0], [0], [1], [0, 2], [2], []]);
  assert.deepEqual([groupsAmong(films), groupsAmong([films[1]!])], [[STYLES, 'music', 'learning', 'life'], ['music', 'life']]);
  assert.deepEqual([kindsAmong(films, 'music'), stylesAmong(films, pickOf('music')), stylesAmong(films, pickOf('styles//3d'))], [['lyric', 'dance'], ['anime'], ['3d', 'anime']]);
});

test('a pick is kept as one word and read back; an older one, a kind or a style, leads to its place', () => {
  for (const key of ['', 'music', 'music/lyric', 'music//anime', 'music/lyric/anime', 'styles', 'styles//3d']) assert.equal(pickKey(pickOf(key)), key);
  assert.deepEqual([pickKey(pickOf('ads')), pickKey(pickOf('3d')), pickKey(pickOf('music/ads')), pickKey(pickOf('short')), pickKey(pickOf(null))], ['business/ads', 'styles//3d', 'music', '', '']);
});
