'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('startupSplash', {
  onState: (callback) => {
    const listener = (event, payload) => callback(payload)
    ipcRenderer.on('startup:state', listener)
    return () => ipcRenderer.removeListener('startup:state', listener)
  },
  openLogDir: () => ipcRenderer.invoke('startup:openLogDir'),
  openInstallDir: () => ipcRenderer.invoke('startup:openInstallDir'),
  retry: () => ipcRenderer.invoke('startup:retry'),
  resetLocalData: () => ipcRenderer.invoke('startup:resetLocalData'),
  exit: () => ipcRenderer.invoke('startup:exit'),
})
