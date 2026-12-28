import { dirname, extname, join } from 'node:path';
import { localPath, readText, requireWindowsProgram, signedWindowsEditor, versions } from 'openfilm/project-tools';
import sax from 'openfilm/project-xml';

const publishers = ['Adobe Inc.', 'Adobe Systems Incorporated'];
export const editorSpec = signedWindowsEditor({
  variable: 'AFTER_EFFECTS_PATH', names: ['AfterFX.exe'], publishers,
  standardPaths: (root, [name]) => versions(join(root, 'Adobe'), 'Adobe After Effects', 'Support Files', name),
});

export async function aerenderPath(app) {
  const file = join(dirname(localPath(app)), 'aerender.exe');
  return requireWindowsProgram(file, ['aerender.exe'], publishers);
}

export async function afterFXPath(app) {
  // The console launcher is signed with OriginalFilename=AfterFX.exe. Always
  // select the .com sibling, even when the GUI executable exists and is valid.
  const file = join(dirname(localPath(app)), 'AfterFX.com');
  return requireWindowsProgram(file, ['AfterFX.com', 'AfterFX.exe'], publishers);
}

const isText = (value) => typeof value === 'string';
const positive = (value) => Number.isFinite(value) && value > 0;

// Read the explicit XML subset only. In particular, SLay and CLay hold editor
// views, and strings inside effects or comments are not layer names.
function inspectXML(text) {
  if (/[\0\ufffd]/.test(text) || /<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new Error('Expected a UTF-8 .aepx without DTDs or custom entities.');
  }
  const parser = sax.parser(true, { strictEntities: true });
  const stack = [], compositions = [], references = [], warnings = [];
  let root = false, folder = false, records = 0, unresolved = 0;
  const invalid = () => { throw new Error('Invalid or unsupported After Effects XML project. Save a new UTF-8 .aepx copy.'); };
  parser.onerror = parser.ondoctype = parser.onsgmldeclaration = invalid;
  parser.onprocessinginstruction = ({ name, body }) => {
    if (name === 'xml' && /\bencoding\s*=/i.test(body) && !/\bencoding\s*=\s*["']utf-8["']/i.test(body)) invalid();
  };
  parser.onopentag = ({ name, attributes }) => {
    const parent = stack.at(-1);
    const node = { tag: name };
    if (!parent) {
      if (root || name !== 'AfterEffectsProject') invalid();
      root = true;
    } else if (parent.tag === 'AfterEffectsProject' && stack.length === 1 && name === 'Fold') {
      folder = node.folder = true;
    } else if (parent.item && name === 'Sfdr') {
      node.folder = true;
    } else if (parent.folder && name === 'Item') {
      node.item = { layers: [] };
    } else if (parent.item && name === 'cdta') {
      parent.item.composition = true;
    } else if (parent.item && name === 'Layr') {
      node.layer = {};
      parent.item.layers.push(node.layer);
    } else if (name === 'string' && (parent.item || parent.layer)) {
      const owner = parent.item ?? parent.layer;
      if (owner.name === undefined) {
        owner.name = '';
        node.owner = owner;
      }
    } else if (name === 'fileReference' && stack[1]?.folder) {
      if (attributes.fullpath) {
        const flag = attributes.target_is_folder;
        references.push({
          path: attributes.fullpath, platform: attributes.platform || null,
          folder: ['1', 'true'].includes(flag) ? true : ['0', 'false'].includes(flag) ? false : null,
        });
      } else unresolved++;
    }
    if ((node.item || node.layer || name === 'fileReference') && ++records > 50000) {
      throw new Error('Too many XML project records. Export a smaller project copy.');
    }
    if (stack.length >= 256) invalid();
    stack.push(node);
  };
  parser.ontext = parser.oncdata = (value) => {
    const owner = stack.at(-1)?.owner;
    if (owner) owner.name += value;
  };
  parser.onclosetag = () => {
    const { item } = stack.pop();
    if (item?.composition) {
      const layers = item.layers.map(({ name }) => ({ name: name || null }));
      compositions.push({ name: item.name || null, layerCount: layers.length, layers });
    }
  };
  parser.write(text).close();
  if (!root || !folder || stack.length) invalid();
  if (unresolved) warnings.push(unresolved + ' file references have no explicit full path.');
  if (compositions.some((c) => !c.name || c.layers.some((layer) => !layer.name))) {
    warnings.push('Names not stored explicitly in the XML are null. Export an editor snapshot for resolved names.');
  }
  return { compositions, references, warnings };
}

export function validReport(report) {
  const comp = report?.composition;
  const layers = report?.layers;
  if (report?.connector !== 'after-effects' || report.source !== 'editor' || !isText(report.editorVersion) ||
      !(report.project === null || isText(report.project)) || !isText(comp?.name) ||
      !positive(comp.width) || !positive(comp.height) || !positive(comp.duration) || !positive(comp.frameRate) ||
      !Number.isFinite(comp.time) || !Array.isArray(layers)) return false;
  const camera = comp.activeCameraIndex;
  if (camera !== null && (!Number.isInteger(camera) || layers[camera - 1]?.type !== 'camera')) return false;
  return layers.every((layer, i) => {
    const source = layer?.source;
    return layer?.index === i + 1 && isText(layer.name) && isText(layer.type) &&
      Number.isFinite(layer.inPoint) && Number.isFinite(layer.outPoint) &&
      typeof layer.enabled === 'boolean' && typeof layer.solo === 'boolean' && typeof layer.active === 'boolean' &&
      (source === null || (isText(source?.name) && ['composition', 'footage'].includes(source.type) &&
        (source.file === null || isText(source.file)) && typeof source.missing === 'boolean'));
  });
}

// AfterFX.exe -r runs in a potentially busy existing instance. These tools
// never launch the application or change the project's current time.
async function inspectScene({ file, time }) {
  file = localPath(file);
  if (extname(file).toLowerCase() !== '.json') throw new Error('Expected a .json report exported by OpenFilmInspect.jsx.');
  const text = await readText(file);
  let report;
  try { report = JSON.parse(text); } catch { throw new Error('Invalid After Effects report JSON.'); }
  if (!validReport(report)) throw new Error('Expected an active composition report from OpenFilmInspect.jsx.');
  const { composition, layers } = report;
  if (time !== undefined && (!Number.isFinite(time) || time < 0 || time >= composition.duration)) {
    throw new Error('Use a time in seconds from zero up to, but excluding, the composition duration.');
  }
  const captured = time === undefined || time === composition.time;
  if (captured) time = composition.time;
  const solo = layers.some((layer) => layer.solo);
  const candidates = layers.filter((layer) => captured ? layer.active :
    layer.enabled && (!solo || layer.solo) && time >= Math.min(layer.inPoint, layer.outPoint) &&
    time < Math.max(layer.inPoint, layer.outPoint));
  const camera = captured ? layers[composition.activeCameraIndex - 1] : candidates.find((layer) => layer.type === 'camera');
  return {
    source: 'saved_report', file, project: report.project, composition: composition.name, time,
    frameRate: composition.frameRate, frameIndex: Math.floor(time * composition.frameRate + 1e-9),
    selection: captured ? 'editor_snapshot' : 'timing_estimate',
    cameraIndex: camera?.index ?? null, cameraName: camera?.name ?? null,
    layers: candidates.map(({ index, name, type, inPoint, outPoint, source }) => ({ index, name, type, inPoint, outPoint, source })),
  };
}

export const tools = [
  {
    name: 'inspect_project', title: 'Inspect a saved After Effects XML project', readOnly: true,
    description: 'Read explicit composition names, layer records and file references from a saved UTF-8 .aepx. No binary .aep decoding, editor launch or access to referenced files.',
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Absolute local path to a saved .aepx XML copy.' },
    }, required: ['project'], additionalProperties: false },
    async run({ project }) {
      project = localPath(project);
      if (extname(project).toLowerCase() !== '.aepx') throw new Error('Save an After Effects XML copy (.aepx). Binary .aep projects cannot be inspected here.');
      return { source: 'aepx', project, ...inspectXML(await readText(project, 32 * 1024 * 1024)) };
    },
  },
  {
    name: 'inspect_scene', title: 'Inspect a composition snapshot at a time', readOnly: true,
    description: 'Read the captured active camera and layers in a JSX snapshot. At a different time estimate candidates from layer intervals, switches and solo state. No rendering or editor launch.',
    inputSchema: { type: 'object', properties: {
      file: { type: 'string', description: 'Absolute local path to a JSON report exported by OpenFilmInspect.jsx.' },
      time: { type: 'number', minimum: 0, description: 'Optional seconds from the composition start. Defaults to the captured playhead.' },
    }, required: ['file'], additionalProperties: false },
    run: inspectScene,
  },
];
