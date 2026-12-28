// Preloaded only in the Node programs run by check-command-lines.mjs.
// Keep background version checks offline, including clients using undici.
const { syncBuiltinESMExports } = require('node:module');
function deny() {
  process.stderr.write('OPENFILM_QA_OFFLINE\n');
  throw Object.assign(new Error('Offline check'), { code: 'ENETUNREACH' });
}
require('node:net').Socket.prototype.connect = deny;
require('node:http').request = deny;
require('node:https').request = deny;
globalThis.fetch = async () => deny();
syncBuiltinESMExports();
