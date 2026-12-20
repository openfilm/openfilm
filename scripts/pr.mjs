import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const template = readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');

export function prArgs(args) {
  const { values } = parseArgs({ args, options: {
    title: { type: 'string', short: 't' },
    body: { type: 'string', short: 'b' },
    base: { type: 'string', short: 'B' },
    head: { type: 'string', short: 'H' },
    draft: { type: 'boolean', short: 'd' },
  } });
  const command = ['pr', 'create', '--body', values.body ?? template];
  if (values.title) command.push('--title', values.title);
  else command.push('--fill');
  if (values.base) command.push('--base', values.base);
  if (values.head) command.push('--head', values.head);
  if (values.draft) command.push('--draft');
  return command;
}

if (import.meta.main) {
  const result = spawnSync('gh', prArgs(process.argv.slice(2)), { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
