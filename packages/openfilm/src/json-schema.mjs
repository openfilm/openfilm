// @ts-check
/**
 * A value checked against a JSON Schema, for the keywords OpenFilm's own schemas use (openfilm.schema.json): `type`,
 * `const`, `enum`, `$ref` (within the schema), `oneOf`, `properties`, `required`, `additionalProperties`,
 * `propertyNames`, `maxProperties`, `items`, `minItems`, `maxItems`, `uniqueItems`, `minLength`, `maxLength`, `pattern`,
 * `minimum` and `maximum`. What it finds wrong is said in a line each, with where (`tab.title`, `blocks[2].edge`). A keyword it does
 * not know is not checked. Pure, so `node --test` runs it.
 */

/** @typedef {{ [key: string]: any }} Schema */

/** @param {unknown} v */
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
/** @param {unknown} v @param {string} type */
const isType = (v, type) => (type === 'number' ? typeof v === 'number' && Number.isFinite(v) : type === 'integer' ? Number.isInteger(v) : typeOf(v) === type);
/** @param {unknown} a @param {unknown} b @returns {boolean} */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** @param {string} at @param {string} key */
const under = (at, key) => (at ? `${at}.${key}` : key);
/** The schema a `$ref` names, `#/…` within the root. @param {Schema} root @param {string} ref @returns {Schema} */
function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`a $ref outside the schema: ${ref}`);
  return ref.slice(2).split('/').reduce((node, part) => {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    return node && typeof node === 'object' && Object.hasOwn(node, key) ? node[key] : undefined;
  }, root) ?? {};
}

/**
 * What is wrong with `value` by `schema` (none: it is right), each a line.
 * @param {unknown} value @param {Schema} schema @param {{ root?: Schema, at?: string }} [where]
 * @returns {string[]}
 */
export function checkJson(value, schema, { root = schema, at = '' } = {}) {
  /** @type {string[]} */
  const out = [];
  const say = (/** @type {string} */ what) => out.push(`${at || 'it'}: ${what}`);
  if (!schema || typeof schema !== 'object') return out;
  if (schema.$ref) return checkJson(value, resolveRef(root, schema.$ref), { root, at });
  if ('const' in schema && !same(value, schema.const)) { say(`must be ${JSON.stringify(schema.const)}`); return out; }
  if (Array.isArray(schema.enum) && !schema.enum.some((/** @type {unknown} */ e) => same(e, value))) { say(`must be one of ${schema.enum.map((/** @type {unknown} */ e) => JSON.stringify(e)).join(', ')}`); return out; }
  if (Array.isArray(schema.oneOf)) {
    const fits = schema.oneOf.map((/** @type {Schema} */ s) => checkJson(value, s, { root, at }));
    const right = fits.filter((f) => !f.length).length;
    if (right !== 1) {
      if (right > 1) { say('fits more than one of the shapes it may have'); return out; }
      /* what is wrong is said by the shape of its kind (an object's, for an object), the one that fits best among them */
      const kind = (/** @type {Schema} */ s) => {
        const own = s.$ref ? resolveRef(root, s.$ref) : s;
        return 'const' in own ? typeOf(own.const) === typeOf(value) : own.type ? [].concat(own.type).some((/** @type {string} */ t) => isType(value, t)) : true;
      };
      const ofKind = fits.filter((_, i) => kind(schema.oneOf[i]));
      out.push(...(ofKind.length ? ofKind : fits).reduce((a, b) => (b.length < a.length ? b : a)));
      return out;
    }
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((/** @type {string} */ t) => isType(value, t))) { say(`must be ${types.join(' or ')}, not ${typeOf(value)}`); return out; }
  }
  if (typeof value === 'string') {
    if (Number.isInteger(schema.minLength) && [...value].length < schema.minLength) say(`must be at least ${schema.minLength} characters`);
    if (Number.isInteger(schema.maxLength) && [...value].length > schema.maxLength) say(`must be at most ${schema.maxLength} characters`);
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern, 'u').test(value)) say(`${JSON.stringify(value.length > 60 ? `${value.slice(0, 60)}…` : value)} is not written as it must be`);
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) say(`must be at least ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) say(`must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) say(`must have at least ${schema.minItems}`);
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) say(`must have at most ${schema.maxItems}`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) say('has one twice');
    if (schema.items) value.forEach((item, i) => out.push(...checkJson(item, schema.items, { root, at: `${at}[${i}]` })));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const object = /** @type {Record<string, unknown>} */ (value);
    for (const key of Array.isArray(schema.required) ? schema.required : []) if (!Object.hasOwn(object, key)) say(`must have ${key}`);
    if (Number.isInteger(schema.maxProperties) && Object.keys(object).length > schema.maxProperties) say(`must have at most ${schema.maxProperties}`);
    for (const [key, v] of Object.entries(object)) {
      if (schema.propertyNames) {
        const named = checkJson(key, schema.propertyNames, { root, at: under(at, key) });
        if (named.length) { out.push(`${under(at, key)}: is not a name it may have`); continue; }
      }
      const own = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
      if (own) out.push(...checkJson(v, own, { root, at: under(at, key) }));
      else if (schema.additionalProperties === false) out.push(`${under(at, key)}: is not one it may have`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') out.push(...checkJson(v, schema.additionalProperties, { root, at: under(at, key) }));
    }
  }
  return out;
}
