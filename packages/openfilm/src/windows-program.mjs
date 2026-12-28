// Read Windows registrations and Authenticode metadata, never run the candidate.
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { win32 } from 'node:path';

const local = (path) => typeof path === 'string' && /^[a-z]:[\\/][^:"\0\r\n]+$/i.test(path);
const matches = (names, value) => typeof value === 'string' && names.some(name => name.toLowerCase() === value.toLowerCase());

// Pass data separately from the fixed commands. Both registry and file names can
// contain shell metacharacters. Keep service errors and certificate details local.
async function query(script, input) {
  const root = process.env.SystemRoot;
  if (process.platform !== 'win32' || !local(root)) return null;
  const shell = win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const setup = `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
  `;
  return new Promise(resolve => {
    execFile(shell, ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', setup + script], {
      windowsHide: true, timeout: 15000, maxBuffer: 64 * 1024,
      env: { ...process.env, OPENFILM_PROGRAM_QUERY: input },
    }, (error, stdout) => {
      if (error) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

async function registrations(names) {
  const entries = await query(String.raw`
    $paths = @(
      foreach ($name in (ConvertFrom-Json -InputObject $env:OPENFILM_PROGRAM_QUERY)) {
        try {
          [Microsoft.Win32.Registry]::GetValue(
            'HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\' + $name, '', $null)
        } catch { continue }
      }
    )
    ConvertTo-Json -InputObject $paths -Compress`, JSON.stringify(names));
  return registeredPaths(entries, names);
}

export function registeredPaths(entries, names) {
  if (!Array.isArray(entries)) return [];
  // Some installers quote the path in the default value. Never accept arguments.
  return entries.filter(value => typeof value === 'string')
    .map(value => value.trim().replace(/^"([^"]+)"$/, '$1'))
    .filter(file => local(file) && matches(names, win32.basename(file)));
}

async function inspectProgram(file, names, publishers) {
  const path = local(file) && matches(names, win32.basename(file)) ? await realpath(file).catch(() => null) : null;
  const data = path && path.toLowerCase() === win32.normalize(file).toLowerCase() && await query(`
    $file = $env:OPENFILM_PROGRAM_QUERY
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($file)
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    $signer = if ($signature.SignerCertificate) { $signature.SignerCertificate.GetNameInfo('SimpleName', $false) }
    [PSCustomObject]@{
      status = $signature.Status.ToString()
      publisher = $signer
      version = $info.FileVersion
      original = $info.OriginalFilename
    } | ConvertTo-Json -Compress`, path);
  return programStatus(data, names, publishers);
}

export function programStatus(data, names, publishers) {
  const { status = 'Unavailable', publisher = null, version = null, original } = data || {};
  // FileVersion and a certificate's name alone do not establish trust. Check the
  // signed filename too, so renaming a different executable cannot select it.
  const trusted = status === 'Valid' && publishers.includes(publisher) && matches(names, original);
  return { version, signature: { status, publisher }, trusted };
}

export function requireTrusted(file, info) {
  if (!info?.trusted || info.signature?.status !== 'Valid') {
    throw new Error('Cannot start ' + win32.basename(file) + '. Authenticode status is ' +
      (info?.signature?.status ?? 'Unavailable') + '. Verify the publisher and executable, or reinstall from the official installer.');
  }
  return file;
}

export async function requireWindowsProgram(file, names, publishers) {
  return requireTrusted(file, await inspectProgram(file, names, publishers));
}

export function signedWindowsEditor({ variable, names, publishers, standardPaths }) {
  return {
    variable, executable: names[0], gui: name => name,
    matchesExecutable: name => matches(names, name),
    async paths() {
      const { ProgramFiles, ProgramW6432, LOCALAPPDATA } = process.env;
      const userPrograms = LOCALAPPDATA && win32.join(LOCALAPPDATA, 'Programs');
      const paths = await registrations(names);
      for (const root of new Set([ProgramFiles, ProgramW6432, userPrograms].filter(local))) {
        paths.push(...await standardPaths(root, names));
      }
      return paths;
    },
    inspectExecutable: file => inspectProgram(file, names, publishers),
  };
}
