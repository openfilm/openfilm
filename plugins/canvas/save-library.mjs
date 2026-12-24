// @ts-check
/**
 * What `openfilm canvas save-library` takes and where each file is in the outer project (pure: actions.mjs does the
 * talking to Studio). Studio's save route reads a project's files from the outer project's folder (its root), whereas
 * a board read from a timeline's folder names files from that timeline (home.mjs naming.out); both are brought back to
 * the root's naming here so the save lands on the file the node shows.
 */
import { posix, relative, resolve, sep } from 'node:path';
import { intoProject } from './home.mjs';

/**
 * @typedef {{ files?: string[], nodes?: string[], into?: string, board?: string }} SaveLibraryPlan
 * @typedef {{ root: string, part: string, folder: string }} SaveLibraryHome
 */

/** One input check's message for bad arguments (the action answers usage / exit 2). @param {Record<string, any>} input @returns {SaveLibraryPlan} */
export function checkSaveLibraryInput(input) {
  const hasFiles = input.files !== undefined;
  const hasNodes = input.nodes !== undefined;
  if (hasFiles === hasNodes) throw new Error('give either files (project file paths) or nodes (canvas node ids), not both and not neither');
  const listOf = (/** @type {unknown} */ value, /** @type {string} */ name) => {
    if (!Array.isArray(value) || !value.length || value.length > 50 || value.some((v) => typeof v !== 'string' || !v)) {
      throw new Error(`${name} is a list of 1 to 50 non-empty strings`);
    }
    return value;
  };
  /** @type {SaveLibraryPlan} */
  const plan = {};
  if (hasFiles) plan.files = listOf(input.files, 'files');
  if (hasNodes) plan.nodes = listOf(input.nodes, 'nodes');
  if (input.board !== undefined) {
    if (typeof input.board !== 'string' || !input.board) throw new Error('board names a canvas by its id or name');
    plan.board = input.board;
  }
  if (input.into !== undefined) {
    if (typeof input.into !== 'string' || !input.into || input.into.includes('\\') || input.into.includes('\0')) {
      throw new Error('into is an existing folder of the library as saved/<folder>');
    }
    const parts = input.into.split('/');
    if (parts[0] !== 'saved' || parts.slice(1).some((p) => !p || p === '.' || p === '..')) {
      throw new Error(`into must be saved or saved/<folder> (an existing folder in the library), not ${input.into}`);
    }
    plan.into = input.into;
  }
  return plan;
}

/** A path kept inside the outer project, named from its root. @param {string} path @returns {string} */
function insideProjectName(path) {
  if (path.includes('\\')) throw new Error(`not a project-relative path: ${path}`);
  const norm = posix.normalize(path);
  if (!norm || norm === '.' || norm.startsWith('/') || norm === '..' || norm.startsWith('../')) {
    throw new Error(`path leaves the project: ${path}`);
  }
  return norm;
}

/**
 * The main-project-relative paths to save, in the order asked and each once. Throws (before anything is saved) when a
 * node is not on the board or has no file, or a path is not a file inside the project.
 * @param {SaveLibraryPlan} plan
 * @param {{ cwd: string, home: SaveLibraryHome, canvas?: { nodes?: any[] } }} where
 * @returns {string[]}
 */
export function saveLibraryProjectPaths(plan, { cwd, home, canvas }) {
  /** @type {string[]} */
  const paths = [];
  if (plan.files) {
    for (const given of plan.files) {
      paths.push(insideProjectName(relative(home.root, resolve(cwd, given)).split(sep).join('/')));
    }
  } else {
    const nodes = Array.isArray(canvas?.nodes) ? /** @type {any[]} */ (canvas?.nodes) : [];
    for (const id of plan.nodes ?? []) {
      const node = nodes.find((n) => n && typeof n === 'object' && n.id === id);
      if (!node) throw new Error(`node "${id}" is not on this canvas`);
      const p = typeof node.path === 'string' && node.cut !== true && !('group' in node) ? node.path : '';
      if (!p) throw new Error(`node "${id}" has no file to save (a note, group, cut or a node not made yet has none)`);
      paths.push(insideProjectName(intoProject(home.part, p)));
    }
  }
  return [...new Set(paths)];
}
