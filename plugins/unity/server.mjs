import { join } from 'node:path';
import { serve, versions } from 'openfilm/project-tools';
import { tools } from './tools.mjs';
import { editorScript } from './studio.mjs';

serve({
  id: 'unity', tools, script: join(import.meta.dirname, 'OpenFilmInspect.cs'), editorScript,
  variable: 'UNITY_EDITOR_PATH', executable: 'Unity.exe', gui: 'Unity.exe',
  async paths() {
    const { ProgramFiles, LOCALAPPDATA } = process.env;
    const paths = [];
    for (const root of [ProgramFiles, LOCALAPPDATA && join(LOCALAPPDATA, 'Programs')].filter(Boolean)) {
      paths.push(...await versions(join(root, 'Unity', 'Hub', 'Editor'), '', 'Editor', 'Unity.exe'));
      paths.push(join(root, 'Unity', 'Editor', 'Unity.exe'));
    }
    return paths;
  },
  valid: (r) => typeof r.unityVersion === 'string' && typeof r.scene === 'string' && (r.job_id
    ? /^[a-f0-9]{32}$/.test(r.job_id) && typeof r.project === 'string' &&
      Array.isArray(r.actors) && Array.isArray(r.bindings) && Array.isArray(r.cuts)
    : Array.isArray(r.cameras) && Array.isArray(r.directors) && Array.isArray(r.animators)),
});
