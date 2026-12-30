/** Per-account files live with the app, independently of Studio's port and of the project folder. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unpackSocialDraft } from 'openfilm/kernel/social-profiles';

const validKey = key => typeof key === 'string' && /^(accounts|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(key);

export function socialStore(dataDir) {
  function folder(owner) {
    if (typeof owner !== 'string' || !owner || owner.length > 1024) throw new TypeError('Invalid owner');
    return join(dataDir, 'creator-studio', 'v1', createHash('sha256').update(owner).digest('hex'));
  }
  // All tabs go through this single main process. Serialize reads with compare-and-swap writes.
  let tail = Promise.resolve();
  const enqueue = run => {
    const operation = tail.then(run);
    tail = operation.then(() => {}, () => {});
    return operation;
  };
  // The same completed export can be opened in two different project windows before either sees the other's draft.
  const index = new Map();
  const identity = source => source && JSON.stringify([source.path, source.bytes, source.modified]);
  async function readAll(owner) {
    const dir = folder(owner);
    const entries = await readdir(dir).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    const result = {};
    const files = new Map();
    for (const entry of entries) {
      const key = entry.slice(0, -5);
      if (entry.endsWith('.json') && validKey(key)) {
        result[key] = await readFile(join(dir, entry), 'utf8');
        const { source } = JSON.parse(result[key]);
        if (source) files.set(key, identity(source));
      }
    }
    index.set(owner, files);
    return result;
  }
  return {
    read: (owner, key) => enqueue(async () => {
      if (!validKey(key)) throw new TypeError('Invalid record');
      const row = JSON.parse(await readFile(join(folder(owner), key + '.json'), 'utf8'));
      return key === 'accounts' ? row : unpackSocialDraft(row);
    }),
    load: owner => enqueue(() => readAll(owner)),
    save: ({ owner, key, previous, json }) => enqueue(async () => {
      const dir = folder(owner);
      if (!validKey(key) || !Number.isSafeInteger(previous) || previous < 0) throw new TypeError('Invalid record');
      const file = join(dir, key + '.json');
      const before = await readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return null; throw e; });
      if ((before === null ? 0 : JSON.parse(before).revision) !== previous) return false;
      if (json === null) {
        if (!previous || key === 'accounts') return false;
        await rm(file);
        index.get(owner)?.delete(key);
        return true;
      }
      if (typeof json !== 'string' || json.length > 32 * 1024 * 1024) throw new RangeError('Invalid record size');
      const after = JSON.parse(json);
      if (after.revision !== previous + 1 || (key === 'accounts' ? !Array.isArray(after.accounts) : after.id !== key)) throw new TypeError('Invalid revision');
      if (key !== 'accounts') unpackSocialDraft(after); // Validate every reference before writing.
      const version = identity(after.source);
      if (version && previous === 0) {
        if (!index.has(owner)) await readAll(owner);
        if ([...index.get(owner).values()].includes(version)) return false;
      }
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const temp = join(dir, randomUUID() + '.tmp');
      try {
        await writeFile(temp, json, { mode: 0o600, flush: true });
        await rename(temp, file);
        if (version) index.get(owner)?.set(key, version);
      } finally {
        await rm(temp, { force: true });
      }
      return true;
    }),
  };
}

export function registerSocialStoreIpc({ ipcMain, fromPage, dataDir }) {
  const store = socialStore(dataDir);
  ipcMain.handle('desktop:social:load', (event, owner) => {
    if (!fromPage(event)) throw new Error('Not a Studio page');
    return store.load(owner);
  });
  ipcMain.handle('desktop:social:save', (event, args) => {
    if (!fromPage(event)) throw new Error('Not a Studio page');
    return store.save(args);
  });
  return store;
}
