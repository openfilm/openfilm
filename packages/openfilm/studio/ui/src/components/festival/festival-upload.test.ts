import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canContinue, forgetFiles, keepFile, keptFile, largest, sendFile, smallest, type Slot } from './festival-upload.ts';

const film = (bytes: number, name = 'film.mp4') => new File([new Uint8Array(bytes).map((_, i) => i % 251)], name, { lastModified: 1 });
const ref = 'private:mp4:1:x';

/** A server that keeps parts as the real one does, behind a line that fails where the test says. */
function line(fails: (call: number, offset: number, bytes: number) => unknown = () => null) {
  const held = new Map<string, number>(), calls: Array<[number, number]> = [], waits: number[] = [];
  let whole = '';
  const on = {
    stopped: () => false,
    pause: async (ms: number) => { waits.push(ms); },
    progress: () => {},
    send: async (part: { upload: string; offset: string; total: string; data: string }) => {
      const offset = Number(part.offset), bytes = Buffer.from(part.data, 'base64').length;
      calls.push([offset, bytes]);
      const failure = fails(calls.length, offset, bytes);
      if (failure && failure !== 'answer lost') throw failure;
      const size = held.get(part.upload) ?? (offset ? undefined : 0);
      if (size === undefined) throw { code: 'upload_retry', status: 400 };
      const next = offset > size ? size : Math.max(size, offset + bytes);
      held.set(part.upload, next);
      if (failure) throw new TypeError('Failed to fetch');
      whole = part.upload;
      return { next, ...(next === Number(part.total) ? { ref } : {}) };
    },
  };
  return { on, held, calls, waits, last: () => whole };
}
function chosen(bytes: number): Slot {
  forgetFiles();
  keepFile('mika', 'film', 'work', film(bytes));
  return keptFile('mika', 'film', 'work')!;
}

test('a good line sends the whole file in growing parts, and a finished one is not sent again', async () => {
  const slot = chosen(10_000_000), { on, calls, waits } = line();
  assert.equal(await sendFile(slot, on), ref);
  assert.deepEqual(calls.map(([, bytes]) => bytes), [largest / 4, largest / 2, largest, largest, 10_000_000 - largest * 2.75]);
  assert.deepEqual(waits, []);
  assert.equal(await sendFile(slot, on), ref);
  assert.equal(calls.length, 5);
});

test('network errors, timeouts, busy and failing servers are waited out in smaller parts, then the file goes on', async () => {
  const errors = [new TypeError('Failed to fetch'), new DOMException('late', 'TimeoutError'), { code: 'network', status: 502 },
    { code: 'failed', status: 408 }, { code: 'upload_busy', status: 409 }, { code: 'failed', status: 429, retryAfter: 40 }];
  const slot = chosen(3_000_000);
  const { on, calls, waits } = line(call => call > 1 && call < 8 ? errors[call - 2] : null);
  assert.equal(await sendFile(slot, on), ref);
  assert.ok(calls.slice(1, 8).every(([offset]) => offset === largest / 4), 'the same place every time');
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 15_000, 40_000], 'and as long as the server asks for');
  assert.equal(calls[7]![1], smallest);
});

test('a part whose answer was lost is taken as sent', async () => {
  const slot = chosen(2_000_000);
  const { on, held, calls } = line(call => call === 2 ? 'answer lost' : null);
  assert.equal(await sendFile(slot, on), ref);
  assert.equal(held.size, 1, 'one upload');
  assert.equal(calls[2]![0], calls[1]![0]);
});

test('a line that stays bad pauses the upload, and sending again goes on from what is held', async () => {
  const slot = chosen(3_000_000);
  let down = false;
  const { on, calls, waits, held } = line(() => down ? new TypeError('Failed to fetch') : null);
  let sent = 0;
  await assert.rejects(sendFile(slot, { ...on, progress: () => { down = ++sent === 2; } }), { code: 'upload_paused' });
  assert.ok(canContinue('upload_paused'));
  assert.equal(waits.length, 8);
  const reached = slot.next;
  assert.ok(reached > 0);
  down = false;
  // The form was closed meanwhile: the same file, chosen again or found where it was left, is the same upload.
  keepFile('mika', 'film', 'work', film(3_000_000));
  assert.equal(keptFile('mika', 'film', 'work'), slot);
  const before = calls.length;
  assert.equal(await sendFile(slot, on), ref);
  assert.equal(calls[before]![0], reached);
  assert.equal(held.size, 1);
});

test('an upload the server gave up starts over by itself, but not for ever', async () => {
  const slot = chosen(2_000_000), { on, held, last } = line();
  const first = slot.upload;
  await assert.rejects(sendFile(slot, { ...on, stopped: () => slot.next > 0 }), { code: 'stopped' });
  held.clear();
  assert.equal(await sendFile(slot, on), ref);
  assert.notEqual(last(), first);
  const never = line(() => ({ code: 'upload_retry', status: 400 }));
  await assert.rejects(sendFile(chosen(100_000), never.on), { code: 'upload_paused' });
  assert.equal(never.calls.length, 3);
});

test('a refusal is said at once: a wrong film, a full account, the hourly limit, a signed-out account', async () => {
  for (const failure of [{ code: 'invalid_vibe', status: 400 }, { code: 'upload_storage_limit', status: 409 },
    { code: 'rate_limited', status: 429, retryAfter: 600 }, { code: 'not_open', status: 409 }, { code: 'sign-in' }]) {
    const { on, calls, waits } = line(() => failure);
    await assert.rejects(sendFile(chosen(100_000), on), { code: failure.code });
    assert.deepEqual([calls.length, waits.length], [1, 0]);
  }
});

test('files are kept per account, event and role, until they are sent, given up or the account changes', () => {
  forgetFiles();
  keepFile('mika', 'whale', 'work', film(10));
  assert.equal(keptFile('noor', 'whale', 'work'), undefined);
  assert.equal(keptFile('mika', 'whale', 'proof'), undefined);
  const { upload } = keptFile('mika', 'whale', 'work')!;
  keepFile('mika', 'whale', 'work', film(11));
  assert.notEqual(keptFile('mika', 'whale', 'work')!.upload, upload, 'another film is another upload');
  keepFile('mika', 'whale', 'work');
  assert.equal(keptFile('mika', 'whale', 'work'), undefined);
});
