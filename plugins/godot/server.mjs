import { join } from 'node:path';
import { serve } from 'openfilm/project-tools';
import { editorPaths, matchesExecutable, tools, validReport } from './tools.mjs';

serve({
  id: 'godot', tools, script: join(import.meta.dirname, 'openfilm_inspect.gd'),
  editorScript: join(import.meta.dirname, 'openfilm_editor.gd'),
  variable: 'GODOT_EDITOR', executable: 'Godot.exe', matchesExecutable,
  gui: name => name.replace(/_console\.exe$/i, '.exe'),
  paths: editorPaths,
  valid: report => validReport(report) || (report.source === 'batch' && /^[a-f0-9]{32}$/.test(report.job_id) &&
    typeof report.scene === 'string' && Array.isArray(report.actors) && Array.isArray(report.bindings) && Array.isArray(report.cuts)),
});
