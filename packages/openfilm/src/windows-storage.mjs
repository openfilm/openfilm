// @ts-check
// Optional Windows read scheduling hints. No project paths or hardware IDs cross
// the PowerShell boundary. Never wait for a snapshot to start a probe or a frame.
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { join } from 'node:path';

/** @typedef {{kind:'ssd'|'hdd'|'network'|'unknown', device:string}} Storage */
/** @type {Storage} */
const unknown = { kind: 'unknown', device: 'unknown' };
/** @type {Storage} */
const network = { kind: 'network', device: 'network' };

// Join a partition to its disk number, then match the *unique ID* of the
// physical medium. Never assume a physical device index equals a disk number.
// MSFT_PhysicalDisk.MediaType 3 = HDD, 4 = SSD. Leave arrays and unknown media alone.
const query = [
  "$ErrorActionPreference='Stop'",
  "[IO.DriveInfo]::GetDrives() | ForEach-Object { if ($_.DriveType -eq 4) { 'N '+$_.Name[0] } }",
  "$ns='root/Microsoft/Windows/Storage'",
  '$physical=Get-CimInstance -Namespace $ns -ClassName MSFT_PhysicalDisk -Property UniqueId,MediaType',
  '$volumes=Get-CimInstance -Namespace $ns -ClassName MSFT_Partition -Property DiskNumber,DriveLetter',
  'foreach ($d in Get-CimInstance -Namespace $ns -ClassName MSFT_Disk -Property Number,UniqueId) {',
  '  if (!$d.UniqueId) { continue }',
  '  $m=@($physical | Where-Object UniqueId -eq $d.UniqueId)',
  '  if ($m.Count -ne 1 -or $m[0].MediaType -notin 3,4) { continue }',
  '  foreach ($v in $volumes) {',
  "    if ($v.DiskNumber -eq $d.Number -and $v.DriveLetter -match '^[A-Z]$') {",
  '      "$($m[0].MediaType) $($d.Number) $($v.DriveLetter)"',
  '    }',
  '  }',
  '}',
].join('\n');

/** @param {string} text @param {(letter:string) => Promise<number>} volume */
export async function storageMap(text, volume) {
  /** @type {Map<string, Storage>} */
  const drives = new Map();
  /** @type {Map<number, Storage>} */
  const devices = new Map();
  for (const line of text.trim().split(/\r?\n/)) {
    const row = /^(?:N|([34]) (\d+)) ([A-Z])$/.exec(line);
    if (!row) continue;
    const [, type, number, letter] = row;
    drives.set(letter, drives.has(letter) ? unknown : !type ? network :
      { kind: type === '3' ? 'hdd' : 'ssd', device: 'disk:' + number });
  }
  await Promise.all([...drives].map(async ([letter, storage]) => {
    if (storage === network || storage === unknown) return;
    // stat.dev follows file junctions to the target volume. Only stat known
    // local roots, never touch a network share just to collect hints.
    const dev = await volume(letter).catch(() => 0);
    if (dev) devices.set(dev, devices.has(dev) ? unknown : storage);
  }));
  return { drives, devices };
}

/** @param {string} file A resolved Windows path, or pass stat.dev to follow junctions.
 * @param {number|undefined} dev @param {Awaited<ReturnType<typeof storageMap>>} [map] */
export function storageOf(file, dev, map) {
  const path = file.replaceAll('/', '\\');
  if (/^\\\\(?:\?\\UNC\\)?[^?.\\][^\\]*\\[^\\]+/i.test(path)) return network;
  const letter = /^(?:\\\\\?\\)?([a-z]):\\/i.exec(path)?.[1].toUpperCase();
  const drive = letter && map?.drives.get(letter);
  if (drive === network) return network;
  if (dev !== undefined) return map?.devices.get(dev) ?? unknown;
  return drive || unknown;
}

/** @type {Awaited<ReturnType<typeof storageMap>>|undefined} */
let snapshot;
/** @type {Promise<void>|undefined} */
let pending;
let expires = 0;

export function warmWindowsStorage() {
  if (pending) return pending;
  if (process.platform !== 'win32' || performance.now() < expires) return Promise.resolve();
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  pending = new Promise((resolve) => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', query],
      { windowsHide: true, timeout: 3500, maxBuffer: 16384 }, (error, stdout) => resolve(error ? '' : stdout));
  }).then(text => storageMap(text, async letter => (await stat(letter + ':\\')).dev))
    .then(map => { snapshot = map; })
    .catch(() => { snapshot = undefined; })
    .finally(() => {
      expires = performance.now() + (snapshot?.drives.size ? 120_000 : 30_000);
      pending = undefined;
    });
  return pending;
}

/** @param {string} file @param {number} [dev] */
export function windowsStorage(file, dev) {
  return storageOf(file, dev, performance.now() < expires ? snapshot : undefined);
}

/** Refill by physical disk so a slow share or a mechanical drive cannot
 * monopolise all slots. Only known SSDs are eligible for more than four.
 * @template T
 * @param {T[]} items @param {(item:T) => Storage|Promise<Storage>} storage
 * @param {(item:T) => Promise<void>} probe
 * @param {number} [cores] @param {number} [free] */
export async function probeByDisk(items, storage, probe, cores = availableParallelism(), free = freemem()) {
  const limit = Math.max(1, Math.min(8, Math.floor(cores / 2), Math.floor((free / 2 ** 20 - 512) / 128)));
  /** @typedef {{items:T[],next:number,active:number,limit:number}} Group */
  /** @type {Map<string,Group>} */
  const groups = new Map();
  /** @type {Group[]} */
  const buckets = [];
  /** @type {Promise<void>[]} */
  const workers = [];
  let cursor = 0, failed = false, busy = 0, index = 0;
  /** @type {unknown} */
  let failure;
  /** @param {unknown} error */
  const fail = error => { if (!failed) { failed = true; failure = error; } };
  const run = async () => {
    busy++;
    while (!failed) {
      let group;
      for (let i = 0; i < buckets.length; i++) {
        const next = buckets[cursor++ % buckets.length];
        if (next.next < next.items.length && next.active < next.limit) { group = next; break; }
      }
      if (!group) break;
      group.active++;
      try { await probe(group.items[group.next++]); }
      catch (error) { fail(error); }
      finally { group.active--; }
    }
    busy--;
  };
  // Start local probes as metadata arrives. Don't hold a whole batch waiting
  // for the last network stat, or enqueue an unbounded number of fs requests.
  const scan = async () => {
    while (!failed && index < items.length) {
      const item = items[index++];
      const reading = storage(item);
      const { kind, device } = reading instanceof Promise ? await reading : reading;
      if (failed) break;
      let group = groups.get(device);
      if (!group) {
        const lanes = { hdd: 1, network: 2, unknown: 4, ssd: 8 }[kind];
        group = { items: [], next: 0, active: 0, limit: lanes };
        groups.set(device, group);
        buckets.push(group);
      }
      group.items.push(item);
      if (busy < limit && group.active < group.limit) workers.push(run());
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, () => scan().catch(fail)));
  await Promise.all(workers);
  if (failed) throw failure;
}
