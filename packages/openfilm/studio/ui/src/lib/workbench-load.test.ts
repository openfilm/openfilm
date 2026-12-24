import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import type { HtmlTagDescriptor } from 'vite';
import { workbenchImportMap, workbenchInputs } from '../../workbenches.ts';

test('only project URLs request the starting editor, while Home still has every workbench in the import map', () => {
  const bundle = Object.fromEntries(Object.keys(workbenchInputs()).map((name) => [name, {
    type: 'chunk', name, fileName: name + '.js', isEntry: true, imports: [],
  }]));
  const hook = workbenchImportMap().transformIndexHtml as { handler(html: string, context: { bundle: unknown }): HtmlTagDescriptor[] };
  const tags = hook.handler('', { bundle });
  const map = tags.find(tag => tag.attrs?.type === 'importmap');
  const { imports } = JSON.parse(String(map?.children));
  for (const id of ['cut', 'canvas', 'avatar', 'sound', 'screening']) {
    assert.equal(imports['openfilm/workbench/' + id], '/workbench-' + id + '.js');
  }
  assert.equal(tags.some(tag => tag.attrs?.rel === 'modulepreload'), false);
  const requested = (pathname: string) => {
    const links: string[] = [];
    for (const script of tags.filter(tag => tag.attrs?.['data-workbench'])) {
      const document = {
        currentScript: { dataset: { workbench: script.attrs?.['data-workbench'] } },
        createElement: () => ({}),
        head: { append: (link: { rel: string; href: string }) => { if (link.rel === 'modulepreload') links.push(link.href); } },
      };
      runInNewContext(String(script.children), { location: { pathname }, document });
    }
    return links;
  };
  assert.deepEqual(requested('/'), []);
  assert.deepEqual(requested('/projects'), []);
  assert.deepEqual(requested('/projects/example-id'), ['/workbench-cut.js']);
});
