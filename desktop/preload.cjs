const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('telemostDesktop', {
  openExternal: (url) => ipcRenderer.invoke('telemost:open-external', url),
  showWindow: () => ipcRenderer.invoke('telemost:show-window'),
});