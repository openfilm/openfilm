import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstat, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { localPath } from 'openfilm/project-tools';
import { openSession, sessionRequest } from 'openfilm/project-studio';

export const script = join(import.meta.dirname, 'openfilm_studio.py');
const token = () => randomBytes(16).toString('hex');
const options = ['-nosplash', '-nop4', '-NoAnalytics', '-NoLiveCoding'];

export async function requireClosed(project, signal) {
  if (process.platform !== 'win32') return;
  // Check only the editor processes. No command lines leave PowerShell and no project data is interpolated.
  const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const check = [
    "$ErrorActionPreference='Stop'",
    'foreach ($p in Get-CimInstance Win32_Process -Filter "Name=\'UnrealEditor.exe\' OR Name=\'UnrealEditor-Cmd.exe\'") {',
    'if (!$p.CommandLine -or $p.CommandLine -notmatch "(?i)\\.uproject" -or $p.CommandLine.Contains("~") -or',
    '    $p.CommandLine.IndexOf([IO.Path]::GetFileName($env:OF_PROJECT), [StringComparison]::OrdinalIgnoreCase) -ge 0) { "busy"; break }',
    '}',
  ].join('\n');
  const { stdout } = await promisify(execFile)(ps, ['-NoProfile', '-NonInteractive', '-Command', check], {
    windowsHide: true, timeout: 15000, signal, env: { ...process.env, OF_PROJECT: project },
  });
  if (stdout.includes('busy')) throw new Error('A matching or unidentified Unreal project is already open. Use its editor session or close it before a batch command.');
}

export async function openEditor(project, app, signal) {
  const editor = join(dirname(app), 'UnrealEditor.exe');
  if (!(await lstat(editor)).isFile() || basename(await realpath(editor)).toLowerCase() !== 'unrealeditor.exe') {
    throw new Error('Missing matching UnrealEditor.exe.');
  }
  return openSession({ project, app: editor, cwd: dirname(project), signal,
    args: [project, '-ExecutePythonScript=' + script.replaceAll('\\', '/'), ...options],
    env: { OPENFILM_UE_INPUT: '' },
  });
}

async function batchRequest(request, app, ctx) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-ue-input-'));
  const input = join(dir, 'request.json');
  try {
    await writeFile(input, JSON.stringify(request), { flag: 'wx' });
    const args = request.action === 'render_shot'
      ? ['-ExecutePythonScript=' + script.replaceAll('\\', '/'), '-RenderOffscreen', '-windowed']
      : ['-run=pythonscript', "-script=__import__('runpy').run_path(__import__('os').environ['OPENFILM_UE_SCRIPT'])", '-nullrhi'];
    return await ctx.runEditor({
      app, args: [request.project, ...args, ...options, '-unattended', '-nosound', '-NoCrashDialog', '-stdout'],
      env: { OPENFILM_UE_SCRIPT: script, OPENFILM_UE_INPUT: input }, cwd: dirname(request.project),
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function requestShot(action, args, app, ctx) {
  const { session, ...fields } = args;
  const request = { ...fields, action, job_id: token() };
  const report = session ? await sessionRequest(session, request, ctx.signal) : await batchRequest(request, app, ctx);
  if (report.connector !== 'unreal-engine' || report.job_id !== request.job_id || report.action !== action ||
      report.source !== (session ? 'editor' : 'batch') || relative(args.project, localPath(report.project))) {
    throw new Error('Unexpected Unreal response. Verify the project before retrying.');
  }
  if (report.error) throw new Error(String(report.error).slice(0, 1500));
  return report;
}
