// @ts-check
/**
 * An action of a plugin someone made, run in a process of its own (src/actions.mjs runAction): `node action-run.mjs
 * <module> <export>`, its input and context as JSON on standard input, its answer as JSON in the last line of standard
 * output. What the action prints (console.log too) goes to standard error, said as it runs.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [file, exported = 'default'] = process.argv.slice(2);
const answer = (/** @type {unknown} */ value) => { process.stdout.write(`\n${JSON.stringify(value)}\n`); };
/* the action's own output is said, never taken for its answer */
console.log = (...args) => { process.stderr.write(`${args.map(String).join(' ')}\n`); };
try {
  const { input, context } = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const module = await import(pathToFileURL(/** @type {string} */ (file)).href);
  const fn = module[exported];
  if (typeof fn !== 'function') answer({ ok: false, lines: [`${file} exports no function ${exported}`] });
  else answer(await fn(input ?? {}, { ...context, say: (/** @type {string} */ line) => process.stderr.write(`${line}\n`) }));
} catch (e) {
  answer({ ok: false, lines: [e instanceof Error ? e.message : String(e)] });
}
