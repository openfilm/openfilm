import { join } from 'node:path';
import { serve, versions } from 'openfilm/project-tools';
import { tools } from './tools.mjs';
import { editorScript } from './studio.mjs';

serve({
  id: 'houdini', tools, script: join(import.meta.dirname, 'openfilm_inspect.py'), editorScript,
  variable: 'HOUDINI_HYTHON', executable: 'hython.exe', gui: 'houdini.exe',
  async paths() {
    const { HFS, ProgramFiles } = process.env;
    const paths = HFS ? [join(HFS, 'bin', 'hython.exe')] : [];
    if (ProgramFiles) paths.push(...await versions(join(ProgramFiles, 'Side Effects Software'), 'Houdini ', 'bin', 'hython.exe'));
    return paths;
  },
  valid: (r) => r.job_id ? /^[a-f0-9]{32}$/.test(r.job_id) && typeof r.project === 'string' &&
    typeof r.scene === 'string' && Array.isArray(r.actors) && Array.isArray(r.bindings) && Array.isArray(r.cuts)
    : typeof r.source === 'string' && Number.isFinite(r.fps) && r.fps > 0 &&
    Array.isArray(r.frameRange) && r.frameRange.length === 2 && r.frameRange.every(Number.isFinite) &&
    Array.isArray(r.nodes) && Array.isArray(r.cacheTemplates),
});
