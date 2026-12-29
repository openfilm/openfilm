// The same schema drives both MCP discovery and validation before any engine or filesystem work.
const text = (description, pattern, maxLength = 512) => ({ type: 'string', description, maxLength, ...(pattern && { pattern }) });
const number = (minimum, maximum, type = 'number') => ({ type, minimum, maximum });
const int = (min, max) => number(min, max, 'integer');
const array = (items, minItems, maxItems) => ({ type: 'array', items, minItems, maxItems });
const object = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required });
const vector = (description, min = -1e7, max = 1e7) => ({ ...array(number(min, max), 3, 3), description });
const name = text('Unique actor label in this level.', '^[^\\u0000-\\u001f/\\\\:*?"<>|]+$', 96);
const frame = int(0, 999999);

export function shotSchemas(options) {
  const project = text(options.project ?? 'Absolute local project directory.', undefined, 1024);
  const targets = options.targets ?? { scene: text(options.scene) };
  const transform = {
    location: vector(options.location ?? 'World X, Y, Z in meters.'),
    rotation: vector(options.rotation ?? 'X, Y and Z Euler angles in degrees.', -36000, 36000),
    scale: vector('Scale factors on X, Y and Z.', -10000, 10000),
  };
  const actor = object({
    name, kind: { type: 'string', enum: options.kinds },
    ...options.fields, ...transform, intensity: number(0, 1e9),
    color: { ...array(int(0, 255), 3, 3), description: 'sRGB color for a basic shape or light.' },
    focal_length: { ...number(4, 1000), description: 'Camera focal length in mm.' },
    keys: { ...array(object({ frame, ...transform }, ['frame', 'location']), 0, 4096),
      description: 'Replace this actor’s transform animation. Frames increase from zero. Omit to preserve the track.' },
  }, ['name', 'kind']);
  const session = text('Use the session from open_editor. Omit for a separate background command.', '^[a-f0-9]{32}$');
  const shot = { project, session, ...targets };
  const actors = array(actor, 1, 256);
  const cuts = { ...array(object({ frame, camera: name }, ['frame', 'camera']), 1, 1024),
    description: 'Replace direct cuts. Start at frame zero in ascending order. Each camera is an actor label.' };
  const frames = int(1, 1000000);
  const fps = object({ numerator: int(1, 240000), denominator: int(1, 10000) }, ['numerator', 'denominator']);
  const required = ['project', ...Object.keys(targets)];
  return {
    create_project: object({ project, engine: text(options.engine ?? 'Installed editor version.', options.versionPattern) }, ['project']),
    open_editor: object({ project }, ['project']),
    close_editor: object({ project, session }, ['project', 'session']),
    create_shot: object({ ...shot, actors, cuts, frames, fps }, [...required, 'actors', 'cuts']),
    edit_shot: object({ ...shot, actors, cuts, frames }, required),
    inspect_shot: object(shot, required),
    render_shot: object({ ...shot, width: int(64, 8192), height: int(64, 8192),
      output: text('New absolute .mp4 file under the OpenFilm project’s assets folder.', undefined, 1024) },
    [...required, 'width', 'height', 'output']),
  };
}

function check(schema, value, path) {
  const invalid = () => { throw new Error('Invalid ' + path + '. Check the tool schema.'); };
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    for (const key of schema.required) if (!Object.hasOwn(value, key)) throw new Error('Missing ' + path + '.' + key);
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, key)) throw new Error('Unknown field ' + path + '.' + key);
      check(schema.properties[key], item, path + '.' + key);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems) invalid();
    value.forEach((item, i) => check(schema.items, item, path + '[' + i + ']'));
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || !value.trim() || value !== value.trim() || /[\0\r\n]/.test(value) ||
        value.length > schema.maxLength || (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) ||
        (schema.enum && !schema.enum.includes(value))) invalid();
  } else if (!Number.isFinite(value) || value < schema.minimum || value > schema.maximum ||
             (schema.type === 'integer' && !Number.isInteger(value))) invalid();
}

export function validateShot(schemas, action, args) {
  check(schemas[action], args, action);
  if (Buffer.byteLength(JSON.stringify(args)) > 1024 * 1024) throw new Error('Split shot requests larger than 1 MiB.');
  if (!action.endsWith('_shot')) return;
  const create = action === 'create_shot';
  if (action === 'edit_shot' && !args.actors && !args.cuts) throw new Error('Supply actor changes or cuts.');
  if (!create && args.frames && !args.cuts) throw new Error('Include the full cut list when changing the frame count.');
  const rate = args.fps && args.fps.numerator / args.fps.denominator;
  if (rate && (rate < 1 || rate > 240)) throw new Error('Use a frame rate between 1 and 240 fps.');
  const names = new Map();
  function ordered(list = []) {
    const end = args.frames ?? (create ? 48 : Infinity);
    if (list.some((item, i) => item.frame >= end || (i > 0 && item.frame <= list[i - 1].frame))) {
      throw new Error('Use strictly increasing frame numbers within the shot.');
    }
  }
  for (const item of args.actors ?? []) {
    const label = item.name.toLowerCase();
    if (names.has(label) || label === 'of_sequence') throw new Error('Duplicate or reserved actor name ' + item.name);
    if (item.material && item.color) throw new Error('Choose a material or a color, not both.');
    const light = item.kind.endsWith('_light');
    const camera = item.kind === 'camera';
    if (create && item.kind === 'mesh' && !item.mesh) throw new Error('Supply a mesh asset path.');
    if (item.mesh && item.kind !== 'mesh' || item.focal_length !== undefined && !camera ||
        item.intensity !== undefined && !light || camera && item.color || (camera || light) && item.material) {
      throw new Error('Incompatible property for ' + item.kind + ' ' + item.name);
    }
    if (item.scale?.includes(0) || item.keys?.some(k => k.scale?.includes(0))) throw new Error('Use nonzero scale.');
    ordered(item.keys);
    names.set(label, item.kind);
  }
  ordered(args.cuts);
  if (args.cuts?.[0].frame !== undefined && args.cuts[0].frame !== 0) throw new Error('Start the first cut at frame zero.');
  if (create && args.cuts.some(c => !args.actors.some(a => a.kind === 'camera' && a.name === c.camera))) {
    throw new Error('Each cut must reference a camera in the shot.');
  }
  if (args.width % 2 || args.height % 2) throw new Error('H.264 output needs even width and height.');
}

const descriptions = {
  create_project: ['Create a new project', 'Create a new local project. Never choose an existing folder.'],
  open_editor: ['Open an editor session', 'Open the trusted project in a visible editor. Use the returned session for interactive calls.'],
  close_editor: ['End an editor session', 'End the session after saving or discarding unsaved changes.'],
  create_shot: ['Build a shot', 'Create a new scene, camera cuts and animation keys. Supply frame count and frame rate.'],
  edit_shot: ['Edit a shot', 'Save changes to the scene. Match actors by exact name and kind. Omitted keys and cuts preserve tracks.'],
  inspect_shot: ['Inspect a shot', 'Read objects, transform keys, cameras, frame rate and cut points.'],
  render_shot: ['Render a shot', 'Render the saved camera cuts with a GPU. Encode and check a new silent H.264 MP4 for OpenFilm.'],
};

export function shotTools(options, execute) {
  const schemas = shotSchemas(options);
  return Object.entries(descriptions).map(([name, [title, description]]) => ({
    name, title: options.editor + ' · ' + title, readOnly: false, inputSchema: schemas[name],
    description: description + ' Use only trusted projects. The editor may run project code.',
    async run(args, ctx) {
      validateShot(schemas, name, args);
      return execute(name, args, ctx);
    },
  }));
}
