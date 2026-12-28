// Expose only the configured way to name the target. The same restriction applies
// to direct calls that bypass tools/list.
/** @typedef {NonNullable<import('openfilm/connectors').Local['target']>} Target */

/** @param {any[]} tools @param {Target} [target] */
export function targetTools(tools, target) {
  if (!target) return tools;
  const { key, exclude } = target;
  return tools.flatMap((tool) => {
    const schema = tool.inputSchema;
    if (schema?.properties?.[key]?.type !== 'string') return [];
    const properties = { ...schema.properties };
    for (const name of exclude) delete properties[name];
    const required = [...new Set([...(schema.required ?? []), key])];
    return [{ ...tool, inputSchema: { ...schema, properties, required } }];
  });
}

/** @param {unknown} input @param {Target} [target] */
export function targetError(input, target) {
  if (!target) return null;
  const { key, exclude } = target;
  const args = /** @type {Record<string, unknown>} */ (input);
  const value = args?.[key];
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\p{Cc}\p{Cf}]/u.test(value)) {
    return `Identify the target with a single explicit "${key}" name.`;
  }
  if (exclude.some((k) => Object.hasOwn(args, k))) return `Use only "${key}" to select the target. Omit ${exclude.join(', ')}.`;
  return null;
}
