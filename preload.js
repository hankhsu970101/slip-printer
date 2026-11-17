'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(ch, ...a) {
  const r = await ipcRenderer.invoke(ch, ...a);
  if (!r.ok) throw new Error(r.error);
  return r.v;
}
const fn = ch => (...a) => call(ch, ...a);

contextBridge.exposeInMainWorld('api', {
  init: fn('init'), setLocal: fn('local:set'),
  chooseDir: fn('dir:choose'), dirStatus: fn('dir:status'), useDir: fn('dir:use'), openDir: fn('dir:open'),
  list: fn('store:list'), put: fn('store:put'), create: fn('store:create'), del: fn('store:del'), months: fn('store:months'),
  draftGet: fn('draft:get'), draftPut: fn('draft:put'),
  printers: fn('printers'), print: fn('print'), pdf: fn('pdf'),
  openFile: fn('file:open'), saveFile: fn('file:save'),
  checkUpdate: fn('update:check'), runUpdate: fn('update:run')
});
