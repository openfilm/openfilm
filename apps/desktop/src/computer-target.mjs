// Resolve the native identity before granting access to a desktop application.
import { linuxApplications, linuxOperation } from './linux-accessibility.mjs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

// Inspect running GUI applications without launching anything or interpolating model input into a command.
// Send a bundle ID on macOS, executable name on Windows, and PID on Linux.
const mac = `
ObjC.import('AppKit')
const apps = $.NSWorkspace.sharedWorkspace.runningApplications
const rows = []
for (let i = 0; i < apps.count; i++) {
  const a = apps.objectAtIndex(i)
  if (Number(a.activationPolicy) !== 0 || a.isTerminated) continue
  const bundle = ObjC.unwrap(a.bundleIdentifier)
  rows.push({ name: ObjC.unwrap(a.localizedName), pid: Number(a.processIdentifier), bundle,
    ambiguous: !bundle || Number($.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundle).count) !== 1,
    path: ObjC.unwrap(a.executableURL.path),
    started: String(a.launchDate.timeIntervalSince1970 || '') })
}
JSON.stringify(rows)`;

// The upstream Windows policy checks the executable name. Keep that check, and reject
// ambiguous names and competing window title matches before passing name.exe.
const windows = `
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$all = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 })
$apps = @($all | Where-Object { $_.Path -and $_.StartTime } | ForEach-Object {
  $app = $_
  $exe = $app.ProcessName + '.exe'
  $other = $all.Where({ $_.Id -ne $app.Id -and ($_.ProcessName -eq $app.ProcessName -or
    $_.MainWindowTitle.IndexOf($exe, [StringComparison]::OrdinalIgnoreCase) -ge 0) })
  @{name=$app.ProcessName; executable=$exe; pid=$app.Id; path=$app.Path;
    started=$app.StartTime.Ticks.ToString(); ambiguous=($other.Count -gt 0)}
})
ConvertTo-Json -InputObject $apps -Compress`;

const execute = promisify(execFile);
/** @param {string} query @param {AbortSignal} signal */
export async function resolveApplication(query, signal) {
  const options = { signal, timeout: 5000, windowsHide: true };
  let apps;
  try {
    if (process.platform === 'linux') apps = await linuxApplications(signal);
    else {
      const result = process.platform === 'darwin' ? await execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', mac], options)
        : await execute(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
          ['-NoProfile', '-NonInteractive', '-Command', windows], options);
      apps = JSON.parse(result.stdout);
    }
  } catch {
    signal.throwIfAborted();
    throw new Error(process.platform === 'linux' ? 'Cannot verify running applications. Check Python 3, PyGObject and AT-SPI 2.' : 'Cannot verify running applications.');
  }
  const wanted = query.trim().toLowerCase();
  const matches = apps.filter(a => /^\d+$/.test(wanted) ? String(a.pid) === wanted :
    a.name?.toLowerCase() === wanted || a.bundle?.toLowerCase() === wanted || a.executable?.toLowerCase() === wanted);
  const app = matches[0];
  if (!app) return;
  if (matches.length !== 1 || app.ambiguous || (process.platform === 'darwin' &&
    (!/^[a-z0-9-][a-z0-9.-]*\.[a-z0-9-]+$/i.test(app.bundle) || /\.app$/i.test(app.bundle)))) {
    throw new Error('Cannot uniquely identify this running application. Check the application and its PID.');
  }
  return app;
}

// Bind directly to the OS accessibility service on Linux. Only element operations
// are exposed. There is no desktop screenshot or global pointer/keyboard channel.
const element_index = { type: 'integer', description: 'The number in brackets from the current app tree.' };
function control(name, description, properties, required = []) {
  return { name, description, inputSchema: { type: 'object', properties: {
    app: { type: 'string', description: 'Exact running app name or PID.' }, ...properties,
  }, required: ['app', ...required], additionalProperties: false } };
}
const atspi = {
  name: 'AT-SPI 2',
  command: '/usr/bin/python3 -I · PyGObject (AT-SPI 2)',
  tools: [
    control('get_app_state', 'Read the app’s accessibility tree and element numbers.', {
      max_tree_depth: { type: 'integer', minimum: 1, maximum: 24 },
      max_tree_nodes: { type: 'integer', minimum: 1, maximum: 800 },
    }),
    control('click', 'Invoke an element’s primary action.', { element_index }, ['element_index']),
    control('set_value', 'Replace an editable text field’s contents.', { element_index, value: { type: 'string' } }, ['element_index', 'value']),
    control('perform_secondary_action', 'Invoke a named action listed for an element.',
      { element_index, action: { type: 'string' } }, ['element_index', 'action']),
  ],
  probe: linuxApplications, call: linuxOperation,
};

const isComputer = def => def.id === 'computer' || def.local?.package?.name === '@opensymph/open-computer-use';

// A cached connection or an older manifest must never expose the unrestricted desktop server.
export function targetPolicyValid(def, platform = process.platform) {
  if (!isComputer(def)) return true;
  // A third-party manifest cannot opt itself into the host's native desktop service.
  if (platform === 'linux' && (def.external || def.id !== 'computer' || def.local?.package?.name !== '@opensymph/open-computer-use')) return false;
  const target = def.local?.target;
  return !def.here && target?.scope === 'application' && target.key === 'app' && !!def.local.tools?.length
    && ['window', 'window_id', 'click_method'].every(key => target.exclude?.includes(key));
}

/** @param {import('./connectors.mjs').ConnectorDef} def @param {string} [platform] */
export function targetOf(def, platform = process.platform) {
  const target = def.local?.target;
  if (!isComputer(def) || target?.scope !== 'application') return target;
  if (platform === 'win32') return { ...target, exclude: [...target.exclude, 'input_method'] };
  if (platform === 'linux') return { ...target, native: atspi };
  return target;
}
