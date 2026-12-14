const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mdoc', {
  search: (query) => ipcRenderer.invoke('mdoc:search', query),
  executeItem: (item) => ipcRenderer.invoke('mdoc:execute-item', item),
  executeCommand: (input) => ipcRenderer.invoke('mdoc:execute-command', input),
  submitPrompt: (value) => ipcRenderer.invoke('mdoc:submit-prompt', value),
  cancelAndDismiss: () => ipcRenderer.invoke('mdoc:cancel-dismiss'),
  refreshIndex: () => ipcRenderer.invoke('mdoc:refresh-index'),
  openConfig: () => ipcRenderer.invoke('mdoc:open-config'),
  getRunningApps: () => ipcRenderer.invoke('mdoc:running-apps'),
  focusApp: (pid) => ipcRenderer.invoke('mdoc:focus-app', pid),
  terminateApp: (pid, force) => ipcRenderer.invoke('mdoc:terminate-app', { pid, force }),
  showContextMenu: (payload) => ipcRenderer.send('mdoc:context-menu', payload),
  setIgnoreMouse: (ignore) => ipcRenderer.send('mdoc:ignore-mouse', ignore),

  onShow: (cb) => ipcRenderer.on('mdoc:show', (_, data) => cb(data)),
  onStateUpdate: (cb) => ipcRenderer.on('mdoc:state', (_, data) => cb(data)),
  onPrompt: (cb) => ipcRenderer.on('mdoc:prompt', (_, prompt) => cb(prompt)),
  onScriptStatus: (cb) => ipcRenderer.on('mdoc:script-status', (_, status) => cb(status)),
});
