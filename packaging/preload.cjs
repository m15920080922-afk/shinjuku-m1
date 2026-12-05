const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shinjukuKeybinds', {
  load: () => ipcRenderer.sendSync('keybinds:load'),
  save: json => ipcRenderer.sendSync('keybinds:save', json),
});
