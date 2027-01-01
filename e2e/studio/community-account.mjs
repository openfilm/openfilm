import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { accountId } from '../../packages/openfilm/studio/server/accounts.mjs';

const key = 'local-community-fixture';
const email = 'editor@example.test';

// Only for tests that also exercise Studio's own signed-in API routes.
export async function signedInStudio(scratch, saved) {
  const home = join(scratch, 'OPENFILM_HOME');
  assert.equal(process.env.OPENFILM_HOME, home);
  for (const name of ['OPENFILM_API_URL', 'OPENFILM_API_KEY', 'OPENFILM_COMMUNITY_URL', 'OPENFILM_COMMUNITY_LIBRARY_URL']) {
    if (!saved.has(name)) saved.set(name, process.env[name]);
    delete process.env[name];
  }
  process.env.OPENFILM_API_URL = process.env.OPENFILM_COMMUNITY_URL = 'http://127.0.0.1:1';
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'providers.json'), JSON.stringify({
    keys: { openfilm: key }, accounts: { openfilm: email },
  }), { mode: 0o600, flag: 'wx' });
}

/* A community profile alone is not a desktop sign-in. Both the fast account
   read and the later list of services must identify the same active session. */
export async function signedInDesktop(page, { catalog = false } = {}) {
  const account = { source: 'file', account: email, accountId: accountId(key), others: [] };
  const signingIn = { provider: null, error: null, errorFor: null };
  await page.route('**/api/providers/openfilm/account', route => route.fulfill({ json: { account, signingIn } }));
  await page.route('**/api/providers', async route => {
    // The tools on Home use Studio's model list even with a test account.
    const models = catalog ? (await (await route.fetch()).json()).catalog : undefined;
    return route.fulfill({ json: {
      providers: [{ id: 'openfilm', name: 'OpenFilm', verbs: [], models: {}, ...account }],
      signingIn, catalog: models,
    } });
  });
}
