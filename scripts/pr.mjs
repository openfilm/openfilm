// The pull_request event has no client OS. Pass it to ci.yml in the same checkbox the web form uses.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const template = readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');
const checkbox = /^- \[[ x]\] Developed on Windows.*$/im;

export function prBody(body = template, platform = process.platform, wsl = process.env.WSL_DISTRO_NAME) {
  const windows = platform === 'win32' || (platform === 'linux' && wsl);
  const line = template.match(checkbox)[0].replace('[ ]', windows ? '[x]' : '[ ]');
  return checkbox.test(body) ? body.replace(checkbox, line) : body.trimEnd() + '\n\n' + line;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    title: { type: 'string', short: 't' },
    body: { type: 'string', short: 'b' },
    base: { type: 'string', short: 'B' },
    head: { type: 'string', short: 'H' },
    draft: { type: 'boolean', short: 'd' },
  } });
  const args = ['pr', 'create', '--body', prBody(values.body)];
  if (values.title) args.push('--title', values.title);
  else args.push('--fill');
  if (values.base) args.push('--base', values.base);
  if (values.head) args.push('--head', values.head);
  if (values.draft) args.push('--draft');
  const result = spawnSync('gh', args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
