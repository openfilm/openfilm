import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRevealInLibrary, openInAssets, revealInProject, takeSent } from './library-reveal.ts';

test('a model follows only its voice into the current film', () => {
  const one = 'voice:elevenlabs/reader';
  openInAssets('voice', undefined, undefined, one, 'eleven_v4_turbo');
  assert.deepEqual(takeSent(), { category: 'voice', one, voiceModel: 'eleven_v4_turbo' });
  openInAssets('voice', undefined, undefined, one);
  assert.deepEqual(takeSent(), { category: 'voice', one });
});

test('the model survives opening an existing or newly created project and is consumed once', async t => {
  const data = new Map<string, string>();
  const location = { pathname: '/projects/current' };
  const storage = {
    setItem: (key: string, value: string) => data.set(key, value),
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => data.delete(key),
  };
  for (const [key, value] of Object.entries({ location, localStorage: storage })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  const reveal = { category: 'voice', one: 'o:mine', voiceModel: 'inworld-tts-2-flash' };
  revealInProject('new', reveal);
  const open = async () => {
    const unsubscribe = onRevealInLibrary(() => {});
    await Promise.resolve();
    unsubscribe();
    return takeSent();
  };
  assert.equal(await open(), null);
  location.pathname = '/projects/new';
  assert.deepEqual(await open(), reveal);
  assert.equal(await open(), null);
});
