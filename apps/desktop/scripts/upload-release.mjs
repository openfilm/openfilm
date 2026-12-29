#!/usr/bin/env node
/**
 * A desktop release into the downloads bucket, whole and checked, before anyone is offered it:
 *
 *   node apps/desktop/scripts/upload-release.mjs <folder> --version <v> [--later linux-x64] [--dry-run]
 *
 * --later: Linux's build comes afterwards. The rest goes up without it, and the whole folder again once it is there
 * adds it; until then openfilm.dev has no release for Linux.
 *
 * <folder> holds the release as the desktop workflow gathers it: every target's installers and update archives, their
 * .blockmap, and each target's feed under its own name (latest-mac-arm64.yml, latest-win-x64.yml, latest-linux-x64.yml).
 * Each file a feed lists must be there with the size and SHA-512 the feed gives. They go to desktop/<v>/<name>, with
 * their SHA-512 kept beside them (x-amz-meta-sha512); a file already there is left when it has the same bytes and
 * refused when it has others (a version is never rebuilt: release a higher one). desktop/<v>/release.json goes last:
 * it lists every file, and a release without it is not whole. Nobody is offered it until desktop/channels.json names
 * it (the OpenFilm cloud's `pnpm desktop:publish`, which openfilm.dev's /download/ reads).
 *
 * The bucket through its S3 API with the AWS CLI: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (a token for
 * that bucket alone), OPENFILM_DOWNLOADS_BUCKET (openfilm-downloads unless set). Nothing here prints them.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/* no Intel Mac since 0.5.7: openfilm.dev keeps Intel Macs on 0.5.6, the last release built for them */
export const TARGETS = ['mac-arm64', 'win-x64', 'linux-x64'];
const KINDS = /\.(dmg|zip|exe|deb|AppImage|blockmap|yml)$/;
const TYPES = {
  dmg: 'application/x-apple-diskimage', zip: 'application/zip', exe: 'application/vnd.microsoft.portable-executable',
  deb: 'application/vnd.debian.binary-package', AppImage: 'application/vnd.appimage', yml: 'text/yaml; charset=utf-8',
  blockmap: 'application/octet-stream',
};

/** What a feed says: its version and its files (name, size, SHA-512 in base64), from electron-builder's YAML. */
export function readFeed(text) {
  const version = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)?.[1];
  const files = [];
  for (const m of text.matchAll(/^\s*-\s+url:\s*['"]?([^'"\s]+)['"]?\s*\n\s+sha512:\s*['"]?([^'"\s]+)['"]?\s*\n\s+size:\s*(\d+)/gm)) {
    files.push({ name: m[1], sha512: m[2], size: Number(m[3]) });
  }
  return { version, files };
}

export async function sha512Of(file) {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('base64');
}

/**
 * The release in a folder, checked: every target's feed naming this version, each file a feed lists there with its
 * size and SHA-512. Returns the files to upload (feeds last, so a release is never seen offering what is not there yet).
 * `later`: targets whose build is still to come, which may be missing.
 */
export async function checkRelease(folder, version, later = []) {
  const names = readdirSync(folder).filter((n) => KINDS.test(n) && statSync(join(folder, n)).isFile());
  const problems = [];
  const listed = new Map();
  for (const target of TARGETS) {
    const feedName = `latest-${target}.yml`;
    if (!names.includes(feedName)) {
      // Never treat a partially copied Linux release as a deferred one.
      const deferred = target === 'linux-x64' && later.includes(target) &&
        !names.some(name => /\.(?:AppImage|deb)(?:\.blockmap)?$|^latest-linux.*\.yml$/i.test(name));
      if (!deferred) problems.push(`no ${feedName}`);
      continue;
    }
    const feed = readFeed(readFileSync(join(folder, feedName), 'utf8'));
    if (feed.version !== version) problems.push(`${feedName} is for ${feed.version ?? 'no version'}, not ${version}`);
    if (!feed.files.length) problems.push(`${feedName} lists no files`);
    for (const f of feed.files) listed.set(f.name, f);
  }
  const files = [];
  for (const name of names) {
    const path = join(folder, name);
    const size = statSync(path).size;
    const sha512 = await sha512Of(path);
    const want = listed.get(name);
    if (want && (want.size !== size || want.sha512 !== sha512)) problems.push(`${name} is not the file its feed lists (size or SHA-512)`);
    files.push({ name, path, size, sha512 });
  }
  for (const name of listed.keys()) if (!names.includes(name)) problems.push(`${name} is in a feed and not in the folder`);
  files.sort((a, b) => Number(a.name.endsWith('.yml')) - Number(b.name.endsWith('.yml')) || a.name.localeCompare(b.name));
  return { files, problems };
}

/** The bucket, through the AWS CLI with the token's keys (never on a command line, never printed). */
export function bucketOf(env = process.env) {
  const account = env.R2_ACCOUNT_ID?.trim();
  const id = env.R2_ACCESS_KEY_ID?.trim();
  const secret = env.R2_SECRET_ACCESS_KEY?.trim();
  if (!account || !id || !secret) throw new Error('R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are needed (a token for the downloads bucket)');
  const name = env.OPENFILM_DOWNLOADS_BUCKET?.trim() || 'openfilm-downloads';
  const endpoint = `https://${account}.r2.cloudflarestorage.com`;
  const awsEnv = {
    ...process.env, AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret, AWS_DEFAULT_REGION: 'auto', AWS_PAGER: '',
    /* R2 takes the checksums newer AWS CLIs add, but needs none */
    AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required', AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required',
  };
  const aws = (args, { allowMissing = false } = {}) => {
    const r = spawnSync('aws', [...args, '--endpoint-url', endpoint], { env: awsEnv, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.error) throw new Error(`the AWS CLI could not run: ${r.error.message}`);
    if (r.status !== 0) {
      if (allowMissing && /\b(404|Not Found|NoSuchKey)\b/.test(r.stderr)) return null;
      throw new Error(`aws ${args.slice(0, 2).join(' ')} failed: ${r.stderr.trim().split('\n').pop()}`);
    }
    return r.stdout;
  };
  return {
    name,
    /** an object's size and kept SHA-512, or null */
    head(key) {
      const out = aws(['s3api', 'head-object', '--bucket', name, '--key', key, '--output', 'json'], { allowMissing: true });
      if (out === null) return null;
      const h = JSON.parse(out);
      return { size: h.ContentLength, sha512: h.Metadata?.sha512 ?? null };
    },
    put(key, path, { type, sha512 } = {}) {
      aws(['s3', 'cp', path, `s3://${name}/${key}`, '--only-show-errors', '--no-progress',
        ...(type ? ['--content-type', type] : []), ...(sha512 ? ['--metadata', `sha512=${sha512}`] : [])]);
    },
    /** an object's text, or null */
    text(key) {
      const out = join(tmpdir(), `openfilm-downloads-${process.pid}-${Date.now()}`);
      if (aws(['s3api', 'get-object', '--bucket', name, '--key', key, out], { allowMissing: true }) === null) return null;
      try { return readFileSync(out, 'utf8'); } finally { unlinkSync(out); }
    },
    list(prefix, delimiter) {
      const out = aws(['s3api', 'list-objects-v2', '--bucket', name, '--prefix', prefix, ...(delimiter ? ['--delimiter', delimiter] : []), '--output', 'json']);
      const r = out.trim() ? JSON.parse(out) : {};
      return { keys: (r.Contents ?? []).map((c) => ({ key: c.Key, size: c.Size })), folders: (r.CommonPrefixes ?? []).map((p) => p.Prefix) };
    },
  };
}

const human = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`);

async function verifyReleaseSources(linuxLater, version) {
  const { checkDesktopRelease } = await import('../../../scripts/release-sources.mjs');
  return checkDesktopRelease(process.env.OPENFILM_SOURCE_CACHE, process.env.OPENFILM_PUBLIC_SOURCES, version, linuxLater);
}

/** Uploads a checked release; returns what was uploaded and what was there already. */
export async function uploadRelease(folder, version, bucket, {
  dryRun = false, log = console.log, commit = null, later = [], verifySources = verifyReleaseSources,
} = {}) {
  const { files, problems } = await checkRelease(folder, version, later);
  if (problems.length) throw new Error(`the release in ${folder} is not whole:\n  ${problems.join('\n  ')}`);
  // Use the same checked file list for the source gate and the subsequent upload.
  const linuxLater = later.includes('linux-x64') && !files.some(f => f.name === 'latest-linux-x64.yml');
  let sourceReview;
  if (!dryRun) {
    const { url, sha256 } = await verifySources(linuxLater, version) ?? {};
    if (!url?.endsWith('/' + version + '/REVIEW.json') || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw Error('Missing verified public source review for this version');
    }
    sourceReview = { url, sha256 };
  }
  const at = (name) => `desktop/${version}/${name}`;
  const plan = files.map((f) => {
    const there = bucket.head(at(f.name));
    if (there && (there.size !== f.size || there.sha512 !== f.sha512)) {
      throw new Error(`${at(f.name)} is already in ${bucket.name} with other bytes: a version is never rebuilt, release a higher one`);
    }
    return { ...f, there: Boolean(there) };
  });
  for (const f of plan) {
    if (f.there) { log(`  kept      ${f.name}`); continue; }
    log(`  ${dryRun ? 'would put' : 'put'}       ${f.name}  ${human(f.size)}`);
    if (!dryRun) {
      bucket.put(at(f.name), f.path, { type: TYPES[f.name.split('.').pop()], sha512: f.sha512 });
      const seen = bucket.head(at(f.name));
      if (!seen || seen.size !== f.size || seen.sha512 !== f.sha512) throw new Error(`${at(f.name)} is not what was sent`);
    }
  }
  const manifest = { version, ...(commit ? { commit } : {}), sourceReview, uploadedAt: new Date().toISOString(), files: files.map(({ name, size, sha512 }) => ({ name, size, sha512 })) };
  if (!dryRun) {
    const local = join(tmpdir(), `openfilm-release-${version}-${process.pid}.json`);
    writeFileSync(local, `${JSON.stringify(manifest, null, 2)}\n`);
    try { bucket.put(at('release.json'), local, { type: 'application/json' }); } finally { unlinkSync(local); }
  }
  log(`${dryRun ? 'would be' : 'is'} whole in ${bucket.name}: desktop/${version}/ (${plan.length} files, ${human(files.reduce((n, f) => n + f.size, 0))}); nobody is offered it until desktop/channels.json names it`);
  return { uploaded: plan.filter((f) => !f.there).map((f) => f.name), kept: plan.filter((f) => f.there).map((f) => f.name) };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { version: { type: 'string' }, 'dry-run': { type: 'boolean' }, commit: { type: 'string' }, later: { type: 'string' } } });
  const [folder] = positionals;
  /* a Mac's and Windows' are in every release that is published (the cloud's publish-desktop.mjs) */
  if (!folder || !values.version || (values.later !== undefined && values.later !== 'linux-x64')) {
    console.error('usage: node apps/desktop/scripts/upload-release.mjs <folder> --version <v> [--later linux-x64] [--dry-run] [--commit <sha>]');
    process.exit(2);
  }
  if (!values['dry-run'] && !process.env.OPENFILM_SOURCE_CACHE) {
    throw Error('Provide OPENFILM_SOURCE_CACHE before uploading.');
  }
  if (!values['dry-run'] && !process.env.OPENFILM_PUBLIC_SOURCES) {
    throw Error('Provide OPENFILM_PUBLIC_SOURCES before uploading.');
  }
  await uploadRelease(folder, values.version, bucketOf(), { dryRun: values['dry-run'], commit: values.commit ?? process.env.GITHUB_SHA ?? null, later: values.later ? [values.later] : [] });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
}
