import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_SERVICES, localServices, modelsAt, ownNetwork } from './local-models.mjs';

test('the person\'s own machines: this computer, or a private address or .local name on their network; nowhere else (#674)', () => {
  for (const [address, where] of [
    ['http://localhost:11434/v1', 'computer'], ['http://127.0.0.1:1234/v1', 'computer'], ['http://[::1]:8000', 'computer'], ['https://models.localhost', 'computer'],
    ['http://10.1.2.3:8000/v1', 'network'], ['http://172.16.0.1/v1', 'network'], ['http://172.31.255.1/v1', 'network'], ['http://192.168.1.20:11434/v1', 'network'],
    ['http://gpu-box.local:8000/v1', 'network'], ['http://[fd00::12]:8000/v1', 'network'],
    ['https://api.openai.com/v1', null], ['http://172.32.0.1/v1', null], ['http://8.8.8.8/v1', null], ['http://local/v1', null], ['http://localhost.example.com', null],
    ['ftp://127.0.0.1', null], ['', null], ['192.168.1.20:11434', null],
  ]) assert.equal(ownNetwork(address), where, address);
});

/** A fetch answering only `routes` (`url` → body, or a function of the request's body), refusing every other address. */
const answering = (routes, asked = []) => async (url, init = {}) => {
  asked.push(url);
  const route = routes[url];
  if (route === undefined) throw new TypeError('fetch failed');
  const body = typeof route === 'function' ? route(JSON.parse(init.body)) : route;
  return typeof body === 'string'
    ? new Response(body, { status: 200, headers: { 'content-type': 'text/html' } })
    : new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};

test('the model services running on this computer are found at their own addresses, each named as its models say (#674)', async () => {
  assert.deepEqual(LOCAL_SERVICES.map((s) => s.baseUrl), ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:1234/v1', 'http://127.0.0.1:8000/v1', 'http://127.0.0.1:8080/v1']);
  const fetch = answering({
    'http://127.0.0.1:11434/v1/models': { object: 'list', data: [{ id: 'qwen2.5vl:7b', owned_by: 'library' }, { id: 'llama3.1:8b', owned_by: 'library' }] },
    'http://127.0.0.1:8000/v1/models': '<html>a site being made</html>',
    'http://127.0.0.1:8080/v1/models': { data: [{ id: 'Qwen/Qwen2.5-VL-7B-Instruct', owned_by: 'vllm' }] },
  });
  assert.deepEqual(await localServices({ fetch }), [
    { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: ['qwen2.5vl:7b', 'llama3.1:8b'] },
    { name: 'vLLM', baseUrl: 'http://127.0.0.1:8080/v1', models: ['Qwen/Qwen2.5-VL-7B-Instruct'] },
  ]);
  assert.deepEqual(await localServices({ fetch: answering({}) }), [], 'none running');
  const rapid = answering({ 'http://127.0.0.1:8000/v1/models': { object: 'list', data: [{ id: 'qwen3.5-4b-4bit', owned_by: 'rapid-mlx' }] } });
  assert.deepEqual(await localServices({ fetch: rapid }), [{ name: 'Rapid-MLX', baseUrl: 'http://127.0.0.1:8000/v1', models: ['qwen3.5-4b-4bit'] }],
    'Rapid-MLX on vLLM\'s default address');
});

test('the models at an address on the person\'s own machines, said not to read pictures where the service says so; nothing is asked of anywhere else (#674)', async () => {
  const ollama = answering({
    'http://192.168.1.20:11434/v1/models': { data: [{ id: 'qwen2.5vl:7b' }, { id: 'llama3.1:8b' }, { id: 'old:1b' }] },
    'http://192.168.1.20:11434/api/show': ({ model }) => (model === 'old:1b' ? {} : { capabilities: model === 'qwen2.5vl:7b' ? ['completion', 'vision'] : ['completion', 'tools'] }),
  });
  assert.deepEqual(await modelsAt({ format: 'chat', baseUrl: 'http://192.168.1.20:11434/v1/', fetch: ollama }),
    [{ id: 'qwen2.5vl:7b' }, { id: 'llama3.1:8b', pictures: false }, { id: 'old:1b' }], 'one whose service says nothing is not said either way');
  const studio = answering({
    'http://127.0.0.1:1234/v1/models': { data: [{ id: 'gemma-3-4b' }, { id: 'qwen2.5-coder' }, { id: 'nomic-embed' }] },
    'http://127.0.0.1:1234/api/v0/models': { data: [{ id: 'gemma-3-4b', type: 'vlm' }, { id: 'qwen2.5-coder', type: 'llm' }, { id: 'nomic-embed', type: 'embeddings' }] },
  });
  assert.deepEqual(await modelsAt({ format: 'responses', baseUrl: 'http://127.0.0.1:1234/v1', fetch: studio }),
    [{ id: 'gemma-3-4b' }, { id: 'qwen2.5-coder', pictures: false }, { id: 'nomic-embed', pictures: false }]);
  const rapid = answering({
    'http://127.0.0.1:8000/v1/models': { data: [
      { id: 'qwen3.5-4b-4bit', owned_by: 'rapid-mlx', capabilities: ['text', 'vision', 'tools'] },
      { id: 'qwen3-4b-4bit', owned_by: 'rapid-mlx', capabilities: ['text', 'tools'] },
      { id: 'qwen3-reranker', owned_by: 'rapid-mlx', capabilities: ['rerank'] },
      { id: 'unsaid', owned_by: 'rapid-mlx', capabilities: [] },
      { id: 'other', owned_by: 'someone', capabilities: ['text'] },
    ] },
  });
  assert.deepEqual(await modelsAt({ format: 'chat', baseUrl: 'http://127.0.0.1:8000/v1', fetch: rapid }),
    [{ id: 'qwen3.5-4b-4bit' }, { id: 'qwen3-4b-4bit', pictures: false }, { id: 'qwen3-reranker', pictures: false }, { id: 'unsaid' }, { id: 'other' }],
    'Rapid-MLX says it with each model; another owner\'s list is not read for it');
  const anthropic = answering({ 'http://127.0.0.1:11434/v1/models': { data: [{ id: 'm' }] } });
  assert.deepEqual(await modelsAt({ format: 'anthropic', baseUrl: 'http://127.0.0.1:11434', fetch: anthropic }), [{ id: 'm' }], 'the Anthropic format\'s own path');
  const asked = [];
  assert.equal(await modelsAt({ format: 'chat', baseUrl: 'https://api.openai.com/v1', fetch: answering({}, asked) }), null);
  assert.deepEqual(asked, [], 'no request leaves the person\'s own machines');
  assert.equal(await modelsAt({ format: 'chat', baseUrl: 'http://127.0.0.1:9/v1', fetch: answering({}) }), null, 'nothing there');
});
