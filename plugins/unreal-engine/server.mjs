import { join } from 'node:path';
import { serve } from 'openfilm/project-tools';
import { editorPaths, tools } from './tools.mjs';
import { script } from './session.mjs';

serve({
  id: 'unreal-engine', tools, script: join(import.meta.dirname, 'openfilm_inspect.py'),
  editorScript: script,
  variable: 'UNREAL_EDITOR_CMD', executable: 'UnrealEditor-Cmd.exe', gui: 'UnrealEditor.exe',
  paths: editorPaths,
  valid: (r) => r.job_id ? /^[a-f0-9]{32}$/.test(r.job_id) && typeof r.project === 'string' &&
    (r.action === 'render_shot' ? Number.isInteger(r.frames) && r.frames > 0 : Array.isArray(r.actors) && Array.isArray(r.bindings)) :
    typeof r.sequence === 'string' && typeof r.project === 'string' &&
    Number.isInteger(r.frame_rate?.numerator) && r.frame_rate.numerator > 0 &&
    Number.isInteger(r.frame_rate.denominator) && r.frame_rate.denominator > 0 &&
    Array.isArray(r.cuts) && Array.isArray(r.camera_bindings),
});
