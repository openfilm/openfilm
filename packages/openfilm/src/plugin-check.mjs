// @ts-check
/**
 * A plugin or a skill checked by the one standard (openfilm.schema.json, src/plugin-rules.mjs), the same for OpenFilm's
 * own and anyone's: as it is installed (src/skills.mjs addSkills, studio/server/skill-catalog.mjs installSkill) and
 * before it is shared (`openfilm publish`, src/publish-cli.mjs).
 *
 * - A plugin (`plugin.json`, Agent Plugins): its manifest read (its `$schema`, its name), its version, and OpenFilm's part
 *   (`extensions["dev.openfilm"]`) by the schema; each of its skills' SKILL.md named as its folder is.
 * - A skill (`SKILL.md`): its name, and its `openfilm.json` by the same schema.
 * - Either: the OpenFilm it needs (`engines.openfilm`), met by this one; its MCP servers, as far as they read.
 *
 * `errors` keep it from being installed: it is no plugin or skill as written, it needs a later OpenFilm, or what it may
 * reach cannot be held to (its network permission, or the service it brings: where its key goes). `warnings` are what OpenFilm leaves out of it as it reads it (a
 * field it does not know, a later OpenFilm's perhaps; one not written as it must be): it is installed anyway, as a code
 * editor installs an extension with a field it does not know. Before it is shared, both must be put right.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { checkJson } from './json-schema.mjs';
import { readManifest, readMcpServers } from './plugin-manifest.mjs';
import { atLeast, isName, isVersion } from './plugin-rules.mjs';
import { serviceOf } from './service-manifest.mjs';

/** The standard: what OpenFilm reads of a plugin or a skill. */
export const PLUGIN_STANDARD = JSON.parse(readFileSync(new URL('../openfilm.schema.json', import.meta.url), 'utf8'));
/** This OpenFilm's version, which a plugin's `engines.openfilm` is met by. */
const OPENFILM = /** @type {string} */ (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);

const readJson = (/** @type {string} */ file) => { try { return { value: JSON.parse(readFileSync(file, 'utf8')) }; } catch (e) { return { error: /** @type {Error} */ (e).message }; } };
/** A SKILL.md's front matter `name`, as written (null: none). @param {string} file */
function skillName(file) {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  const head = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const line = /^name:[ \t]*(.*)$/m.exec(head)?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
  return line || null;
}

/**
 * OpenFilm's part of a manifest, checked: by the schema, what the schema does not name (said, and left out), and the
 * OpenFilm it needs. @param {unknown} part @param {string} where how it is named in what is said
 * @param {string} openfilm @param {{ errors: string[], warnings: string[] }} out
 */
function checkPart(part, where, openfilm, out) {
  if (part === undefined) return;
  if (!part || typeof part !== 'object' || Array.isArray(part)) { out.warnings.push(`${where}: is not an object, and is left out`); return; }
  const fields = /** @type {Record<string, unknown>} */ (part);
  const known = PLUGIN_STANDARD.properties ?? {};
  for (const key of Object.keys(fields)) if (!Object.hasOwn(known, key)) out.warnings.push(`${where}.${key}: OpenFilm does not know it, and leaves it out`);
  for (const line of checkJson(fields, PLUGIN_STANDARD)) {
    const said = `${where}.${line}`;
    /* what it may reach is held to as it says: said wrong, it cannot be (its network permission; the service it brings,
       whose key the door sends to its hosts and nowhere else) */
    if (line.startsWith('permissions.network') || /^service\b/.test(line)) out.errors.push(said);
    else out.warnings.push(`${said} (left out)`);
  }
  if (fields.service !== undefined) {
    const read = serviceOf(fields.service);
    if ('problem' in read && !out.errors.some((e) => e.startsWith(`${where}.service`))) out.errors.push(`${where}.service: ${read.problem}`);
  }
  const least = /** @type {{ openfilm?: unknown } | undefined} */ (fields.engines)?.openfilm;
  const version = typeof least === 'string' ? /^>=\s*(.+)$/.exec(least)?.[1] : null;
  if (version && isVersion(version) && !atLeast(openfilm, version)) out.errors.push(`${where}.engines.openfilm: it needs OpenFilm ${version} or later (this is ${openfilm})`);
}

/**
 * The plugin or skill in `folder`, checked. `kind` null: it is neither.
 * @param {string} folder @param {{ openfilm?: string }} [options] `openfilm`: the version to check `engines` against
 * @returns {{ kind: 'plugin' | 'skill' | null, name: string | null, errors: string[], warnings: string[] }}
 */
export function checkPlugin(folder, { openfilm = OPENFILM } = {}) {
  /** @type {{ errors: string[], warnings: string[] }} */
  const out = { errors: [], warnings: [] };
  const read = readManifest(folder);
  if (read) {
    if (!read.manifest) return { kind: 'plugin', name: null, errors: read.problems.length ? read.problems : ['its manifest does not read'], warnings: [] };
    const { manifest } = read;
    out.warnings.push(...read.problems.map((p) => `${p}`));
    if (manifest.version !== undefined && !isVersion(manifest.version)) out.warnings.push(`version: ${JSON.stringify(manifest.version)} is no version (1.2.3), and is left out`);
    checkPart(manifest.from === 'agent-plugins' ? manifest.openfilm : undefined, 'extensions["dev.openfilm"]', openfilm, out);
    for (const skill of manifest.skills) {
      const said = skillName(join(folder, 'skills', skill, 'SKILL.md'));
      if (said !== skill) out.warnings.push(`skills/${skill}/SKILL.md: its name is ${said == null ? 'not said' : JSON.stringify(said)}, and is taken as ${JSON.stringify(skill)}, its folder's`);
    }
    mcpProblems(folder, out);
    return { kind: 'plugin', name: manifest.name, ...out };
  }
  const skillFile = join(folder, 'SKILL.md');
  if (!existsSync(skillFile)) return { kind: null, name: null, errors: ['there is no plugin.json or SKILL.md: it is not a plugin or a skill'], warnings: [] };
  const name = skillName(skillFile);
  if (!isName(name)) out.warnings.push(`SKILL.md: its name is ${name == null ? 'not said' : JSON.stringify(name)}: a name is lowercase letters and digits, words joined by single hyphens (it is taken as its folder's, ${JSON.stringify(basename(folder))}, made one)`);
  if (existsSync(join(folder, 'openfilm.json'))) {
    const json = readJson(join(folder, 'openfilm.json'));
    if ('error' in json) out.warnings.push(`openfilm.json: it does not read (${json.error}), and is left out`);
    else checkPart(json.value, 'openfilm.json', openfilm, out);
  }
  mcpProblems(folder, out);
  return { kind: 'skill', name, ...out };
}

/** Its MCP servers that do not read, said. @param {string} folder @param {{ warnings: string[] }} out */
function mcpProblems(folder, out) {
  for (const file of ['.mcp.json', 'mcp.json']) {
    if (!existsSync(join(folder, file))) continue;
    const json = readJson(join(folder, file));
    if ('error' in json) { out.warnings.push(`${file}: it does not read (${json.error})`); continue; }
    const named = Object.keys(/** @type {{ mcpServers?: Record<string, unknown> }} */ (json.value)?.mcpServers ?? {});
    const kept = Object.keys(readMcpServers(folder) ?? {});
    for (const name of named) if (!kept.includes(name)) out.warnings.push(`${file}: the server ${JSON.stringify(name)} is not one OpenFilm can run (a remote one at an https address, or a program), and is left out`);
  }
}

/**
 * Throws when the plugin or skill in `folder` is not to be installed (its `errors`), saying each; its warnings are let be.
 * @param {string} folder @param {string} [what] how it is named in what is said
 */
export function assertInstallable(folder, what = basename(folder)) {
  const checked = checkPlugin(folder);
  if (checked.errors.length) throw Object.assign(new Error(`${what} is not installed: ${checked.errors.join('; ')}.`), { status: 422, problems: checked.errors });
  return checked;
}
