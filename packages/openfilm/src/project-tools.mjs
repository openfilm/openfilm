// Infrastructure for local project inspectors. Editors are optional for offline checks.
// Only fixed tools can start an editor. Filenames supplied by a client are never commands.
import { execFile, spawn } from 'node:child_process';
import { access, mkdtemp, open, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, normalize } from 'node:path';
import { createInterface } from 'node:readline';
import { requireTrusted } from './windows-program.mjs';
export { requireWindowsProgram, signedWindowsEditor } from './windows-program.mjs';

export function localPath(value) {
  if (typeof value !== 'string' || !isAbsolute(value) || /[\0\r\n]/.test(value) ||
      /^[\\/]{2}/.test(value) || (process.platform === 'win32' &&
        (!/^[A-Za-z]:[\\/]/.test(value) || value.slice(2).includes(':')))) {
    throw new Error('Use an absolute local path.');
  }
  return normalize(value);
}

export async function readText(path, maxBytes = 4 * 1024 * 1024) {
  const file = localPath(await realpath(localPath(path)));
  const fd = await open(file, 'r');
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size > maxBytes) throw new Error('Expected a regular file of at most ' + maxBytes + ' bytes.');
    // Bound reads even if another process appends data after stat().
    const data = Buffer.alloc(info.size);
    let used = 0;
    while (used < data.length) {
      const { bytesRead } = await fd.read(data, used, data.length - used, used);
      if (!bytesRead) throw new Error('File changed during inspection.');
      used += bytesRead;
    }
    return data.toString('utf8').replace(/^\uFEFF/, '');
  } finally {
    await fd.close();
  }
}

async function isFile(file) {
  try { return (await stat(localPath(file))).isFile(); } catch { return false; }
}

// One version directory per installation. Order numerically so 5.10 follows 5.9.
export async function versions(parent, prefix, ...tail) {
  if (!parent) return [];
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => entry.name).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((name) => join(parent, name, ...tail));
}

async function detect(spec) {
  const { variable, executable } = spec;
  const matches = spec.matchesExecutable ?? ((name) => name.toLowerCase() === executable.toLowerCase());
  const override = process.env[variable];
  const options = process.platform !== 'win32' ? [] : override ? [override] : await spec.paths();
  const candidates = [];
  for (const candidate of new Set(options)) {
    if (!matches(basename(candidate)) || !await isFile(candidate)) continue;
    const app = localPath(await realpath(candidate));
    if (!matches(basename(app))) continue;
    if (!candidates.includes(app)) candidates.push(app);
  }
  const app = candidates[0] ?? null;
  const gui = app && join(dirname(app), typeof spec.gui === 'function' ? spec.gui(basename(app)) : spec.gui);
  const verification = spec.inspectExecutable
    ? app ? await spec.inspectExecutable(app) : { signature: null, version: null, trusted: false }
    : undefined;
  return { app, candidates, gui: gui && await isFile(gui) ? gui : null, verification };
}

async function reportOf(file, spec) {
  if (extname(localPath(file)).toLowerCase() !== '.json') throw new Error('Expected an editor report ending in .json.');
  const text = await readText(file);
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Invalid editor report JSON.'); }
  if (data?.connector !== spec.id) throw new Error('Expected a report from ' + spec.id + '.');
  if (typeof data.error === 'string' && data.error) throw new Error(data.error.slice(0, 1000));
  if (!spec.valid(data)) throw new Error('Incomplete ' + spec.id + ' report. Export it again from the editor.');
  return data;
}

/** How long an ended program is waited for before the call answers without it. */
const ENDING_MS = 10_000;

/**
 * End a background program and everything it started: the console launchers of several editors only start the real one.
 * Settles once it is gone.
 */
export async function end(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const late = setTimeout(resolve, ENDING_MS);
    child.once('exit', () => { clearTimeout(late); resolve(); });
    if (process.platform !== 'win32') return child.kill('SIGKILL');
    const program = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    const alone = () => { if (child.exitCode === null) child.kill(); };
    spawn(program, ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      .on('error', alone).on('exit', (code) => { if (code !== 0) alone(); });
  });
}

// The report is generated in a fresh directory. Never reuse output after a failed or interrupted invocation.
export async function runEditor(spec, app, { args, cwd, env = {}, exitMessage }, signal, timeout = 240_000) {
  if (!app) throw new Error('Cannot find ' + spec.executable + '. Install the editor on Windows, or set ' + spec.variable + ' to its full path.');
  if (!Array.isArray(args) || !args.every((s) => typeof s === 'string')) throw new Error('Invalid editor arguments.');
  signal.throwIfAborted();
  if (spec.inspectExecutable) requireTrusted(app, await spec.inspectExecutable(app));
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-report-'));
  const file = join(dir, 'inspection.json');
  try {
    const childEnv = { ...process.env, ...env, OPENFILM_REPORT: file };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    const limit = AbortSignal.timeout(timeout);
    const stop = AbortSignal.any([signal, limit]);
    await new Promise((resolve, reject) => {
      const stopped = () => new Error(signal.aborted ? 'Editor inspection cancelled.' :
        spec.executable + ' timed out. Check activation and close any dialogs.');
      const cancel = () => { void end(child).then(() => reject(stopped())); };
      const child = execFile(app, args, {
        env: childEnv, cwd: cwd ? localPath(cwd) : dir, shell: false, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
      }, (err, stdout, stderr) => {
        stop.removeEventListener('abort', cancel);
        if (stop.aborted) return reject(stopped());
        if (!err) return resolve();
        const tail = exitMessage?.(stdout, stderr) || (stderr.trim() || stdout.trim()).slice(-1000);
        reject(new Error(spec.executable + ' failed (' + (err.code ?? err.signal) + '). ' +
          (tail || 'Check activation, any startup dialogs and the editor log.')));
      });
      stop.addEventListener('abort', cancel, { once: true });
      child.stdin?.end();
    });
    if (!await isFile(file)) throw new Error('Editor exited without producing a report. Check the license, project and editor log.');
    return await reportOf(file, spec);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

const schema = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export function inspector(spec) {
  let busy = false;
  const batch = spec.tools.some((tool) => !tool.readOnly && !tool.offline);
  const actions = [
    { name: 'editor_status', title: 'Check local editor paths', readOnly: true,
      description: 'Locate the Windows editor and any supported inspection scripts. Does not start an editor or verify a license.',
      inputSchema: schema({}), run: async (_, ctx) => ({
        connector: spec.id, platform: process.platform, editor: ctx.gui,
        batch: batch && ctx.verification?.trusted !== false ? ctx.app : null, candidates: ctx.candidates,
        ...ctx.verification,
        ...(ctx.script && { script: ctx.script }), ...(spec.editorScript && { editorScript: spec.editorScript }),
        override: spec.variable, licenseChecked: false,
        mode: !ctx.app ? 'offline_only' : ctx.verification?.trusted === false ? 'untrusted_executable' : 'executable_found',
      }) },
    ...(spec.report === false ? [] : [{ name: 'read_editor_report', title: 'Read an editor snapshot', readOnly: true,
      description: 'Read a JSON snapshot made by this connector inside the editor. A snapshot may be older than current edits.',
      inputSchema: schema({ file: { type: 'string', description: 'Absolute path to the local JSON report.' } }),
      run: async ({ file }) => ({ source: 'saved_report', file: localPath(file), report: await reportOf(file, spec) }) }]),
    ...spec.tools,
  ];
  const tools = actions.map(({ name, description, title, inputSchema, readOnly }) =>
    ({ name, title, description, inputSchema, annotations: { title, readOnlyHint: readOnly === true } }));
  const call = async (name, args = {}, signal = new AbortController().signal) => {
    const tool = actions.find((a) => a.name === name);
    if (!tool) throw new Error('Unknown tool.');
    if (!args || typeof args !== 'object' || Array.isArray(args) ||
        Object.keys(args).some((key) => !Object.hasOwn(tool.inputSchema.properties, key)) ||
        tool.inputSchema.required?.some((key) => !Object.hasOwn(args, key))) throw new Error('Invalid or missing arguments for ' + name + '.');
    if (tool.readOnly) {
      const location = name === 'editor_status' ? await detect(spec) : {};
      return tool.run(args, { ...location, script: spec.script, signal });
    }
    if (busy) throw new Error('An editor inspection is already in progress. Wait for it to finish.');
    busy = true;
    try {
      // An offline export still writes files. Keep the normal approval hint and
      // serialization, but don't require an editor or give the tool a launcher.
      if (tool.offline) return await tool.run(args, { signal });
      const location = await detect(spec);
      if (!location.app) throw new Error('Cannot find ' + spec.executable + '. Install the editor on Windows, or set ' + spec.variable + ' to its full path.');
      if (spec.inspectExecutable) requireTrusted(location.app, location.verification);
      await access(spec.script);
      const run = (options) => {
        const selected = options.app ?? location.app;
        if (!location.candidates.includes(selected)) throw new Error('Unrecognized editor executable.');
        return runEditor(spec, selected, options, signal);
      };
      return await tool.run(args, { ...location, script: spec.script, signal, runEditor: run });
    } finally { busy = false; }
  };
  return { tools, call };
}

// MCP stdio uses one JSON-RPC message per line. Match replies by id even for concurrent disk reads.
export function serve(spec) {
  const { tools, call } = inspector(spec);
  const pending = new Map();
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (id, message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...message }) + '\n');
  const cancel = () => { for (const controller of pending.values()) controller.abort(); };
  input.on('close', cancel);
  process.on('SIGTERM', () => { cancel(); input.close(); });
  input.on('line', async (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { send(null, { error: { code: -32700, message: 'Invalid JSON' } }); return; }
    const { id, method, params } = msg ?? {};
    if (method === 'notifications/cancelled') pending.get(params?.requestId)?.abort();
    if (id === undefined) return;
    if (method === 'initialize') {
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
      send(id, { result: { protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {} }, serverInfo: { name: spec.id, version: '1.0.0' },
        instructions: 'Local project inspection. Call editor_status before using batch tools. Only open trusted projects. Reports are snapshots.' } });
    } else if (method === 'ping') send(id, { result: {} });
    else if (method === 'tools/list') send(id, { result: { tools } });
    else if (method === 'tools/call') {
      if (pending.has(id) || pending.size >= 32) return send(id, { error: { code: -32600, message: 'Duplicate or excessive in-flight requests.' } });
      const controller = new AbortController();
      pending.set(id, controller);
      try {
        const text = JSON.stringify(await call(params?.name, params?.arguments, controller.signal));
        if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new Error('Report too large. Narrow the inspection.');
        send(id, { result: { content: [{ type: 'text', text }] } });
      } catch (error) {
        send(id, { result: { isError: true, content: [{ type: 'text', text: String(error.message ?? error).slice(0, 1600) }] } });
      } finally { pending.delete(id); }
    } else send(id, { error: { code: -32601, message: 'Unknown method.' } });
  });
}
