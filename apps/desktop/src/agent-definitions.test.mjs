import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AGENT_DEFINITIONS, AGENT_IDS, OWN_AGENT_IDS, isAgentId, offeredOn } from './agent-definitions.mjs';
import { AGENTS } from './agents.mjs';
import { AGENT_PROGRAMS, AGENT_DOWNLOADS } from './agent-installation.mjs';
import { AGENT_IDS as rosterIds, AGENT_NAMES as rosterNames } from './agent-roster.mjs';

test('the desktop definitions cover exactly the existing launchers and discovery programs', () => {
  const own = [...OWN_AGENT_IDS].sort();
  assert.deepEqual(own, Object.keys(AGENTS).sort());
  assert.deepEqual(own, Object.keys(AGENT_PROGRAMS).sort());
  assert.deepEqual(own, Object.keys(AGENT_DOWNLOADS).sort());
  assert.deepEqual(AGENT_IDS.filter((id) => id !== 'openfilm' && id !== 'byok'), OWN_AGENT_IDS);
  assert.deepEqual(AGENT_IDS.slice(0, 3), ['codex', 'claude', 'openfilm']);
  for (const id of OWN_AGENT_IDS) {
    assert.equal(AGENT_DEFINITIONS[id].name, AGENTS[id].label);
    assert.equal(AGENT_DEFINITIONS[id].name, rosterNames[id]);
    assert.equal(AGENT_DEFINITIONS[id].install, AGENT_DOWNLOADS[id]);
    assert.equal(new URL(AGENT_DOWNLOADS[id]).protocol, 'https:');
  }
  assert.equal(AGENT_DEFINITIONS.byok.install, null);
  assert.equal(AGENT_DEFINITIONS.deepseek.install, 'https://www.deepseek.com/harness/');
});

test('the roster and installation API keep their existing metadata exports', () => {
  assert.equal(rosterIds, AGENT_IDS);
  assert.deepEqual(Object.keys(rosterNames), AGENT_IDS);
  assert.equal(rosterNames.byok, 'Own key');
});

test('agent id validation accepts own key and rejects unknown ids and inherited properties', () => {
  for (const id of AGENT_IDS) assert.equal(isAgentId(id), true);
  for (const value of [null, undefined, 0, {}, [], new String('codex'), '', 'unknown', 'Codex', '__proto__', 'constructor', 'toString']) {
    assert.equal(isAgentId(value), false);
  }
});

test("an agent built only for some computers is offered on those alone (Doubao CLI's npm package, AtomCode)", () => {
  for (const platform of ['darwin-arm64', 'win32-x64', 'linux-x64']) assert.equal(offeredOn('doubao', platform), true, platform);
  for (const platform of ['darwin-x64', 'win32-arm64', 'linux-arm64']) assert.equal(offeredOn('doubao', platform), false, platform);
  for (const platform of ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-arm64', 'linux-x64']) assert.equal(offeredOn('atomcode', platform), true, platform);
  assert.equal(offeredOn('atomcode', 'win32-arm64'), false);
  /* the others name no platform: every computer */
  for (const id of AGENT_IDS.filter((id) => id !== 'doubao' && id !== 'atomcode')) assert.equal(offeredOn(id, 'win32-arm64'), true, id);
});

test("every one of the person's own agents is in Settings, where it is switched on", () => {
  const section = readFileSync(new URL('../../../packages/openfilm/studio/ui/src/components/settings/AgentsSection.tsx', import.meta.url), 'utf8');
  const listed = [.../const OWN: readonly HostAgentId\[\] = \[([^\]]*)\]/.exec(section)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(listed.toSorted(), OWN_AGENT_IDS.toSorted());
});
