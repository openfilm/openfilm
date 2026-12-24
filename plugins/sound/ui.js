// Both modules are the page's own. Use the same Cut registry as the open editor.
import { register } from 'openfilm/workbench/sound';
import { cut } from 'openfilm/workbench/cut';

export function activate({ plugin }) {
  register(plugin, cut);
}
