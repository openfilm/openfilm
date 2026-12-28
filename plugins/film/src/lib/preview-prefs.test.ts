import assert from 'node:assert/strict';
import { test } from 'node:test';

const values = new Map<string, string>();
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
};
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });

test('safe-area preference defaults off, restores every mode and rejects unknown stored values', async () => {
  const prefs = await import('./preview-prefs.ts');
  assert.equal(prefs.readPreviewPrefs().safeArea, 'off');
  for (const mode of ['both', 'action', 'title', 'off'] as const) {
    prefs.writeSafeAreaMode(mode);
    assert.equal(prefs.readPreviewPrefs().safeArea, mode);
    assert.equal(values.get('openfilm.preview.safeArea'), mode);
  }

  values.set('openfilm.preview.safeArea', 'title');
  const restored = await import('./preview-prefs.ts?restored');
  assert.equal(restored.readPreviewPrefs().safeArea, 'title');
  values.set('openfilm.preview.safeArea', 'not-a-mode');
  const invalid = await import('./preview-prefs.ts?invalid');
  assert.equal(invalid.readPreviewPrefs().safeArea, 'off');
});

test('safe-area preference still works for this session without localStorage', async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('storage unavailable'); } });
  const prefs = await import('./preview-prefs.ts?memory');
  prefs.writeSafeAreaMode('action');
  assert.equal(prefs.readPreviewPrefs().safeArea, 'action');
});
