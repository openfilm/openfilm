/** What the page that takes a video down (web-recorder.html) hands over: the parts as they come, and when that was all. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('over', {
  part: (bytes) => ipcRenderer.send('part', bytes),
  all: () => ipcRenderer.send('all'),
});
