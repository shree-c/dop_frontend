import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Custom APIs for renderer
const api = {
  dop: {
    startLogin: (agentId: string, password: string, requestId?: string) =>
      ipcRenderer.invoke('dop:startLogin', { agentId, password, requestId }),
    refetchCaptcha: (requestId?: string) => ipcRenderer.invoke('dop:refetchCaptcha', { requestId }),
    recognizeCaptcha: (captchaBase64: string) => ipcRenderer.invoke('dop:recognizeCaptcha', { captchaBase64 }),
    submitCaptcha: (captcha: string, requestId?: string) => ipcRenderer.invoke('dop:submitCaptcha', { captcha, requestId }),
    getCachedWorkspaceData: () => ipcRenderer.invoke('dop:getCachedWorkspaceData'),
    getAccounts: (requestId?: string) => ipcRenderer.invoke('dop:getAccounts', { requestId }),
    getReports: (requestId?: string) => ipcRenderer.invoke('dop:getReports', { requestId }),
    createReportPdfs: (referenceIds: string[]) => ipcRenderer.invoke('dop:createReportPdfs', { referenceIds }),
    paySelected: (accountNumbers: string[], requestId?: string) =>
      ipcRenderer.invoke('dop:paySelected', { accountNumbers, requestId }),
    updateAslaas: (accountNumber: string, aslaasNumber: string, requestId?: string) =>
      ipcRenderer.invoke('dop:updateAslaas', { accountNumber, aslaasNumber, requestId }),
    updateSelectedAslaasRandom: (accountNumbers: string[], requestId?: string) =>
      ipcRenderer.invoke('dop:updateSelectedAslaasRandom', { accountNumbers, requestId }),
    getSavedCredentials: () => ipcRenderer.invoke('dop:getSavedCredentials'),
    resetState: () => ipcRenderer.invoke('dop:resetState'),
    cancelRequest: (requestId: string) => ipcRenderer.invoke('dop:cancelRequest', { requestId }),
    onProgress: (callback: (data: { label: string }) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: { label: string }) => callback(data)
      ipcRenderer.on('dop:progress', listener)
      return () => ipcRenderer.off('dop:progress', listener)
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
