import type { IpcRenderer } from 'electron'

import { createDiagnosticsIpcApi } from './diagnosticsApi'
import { createGenerationStorageMaintenanceIpcApi } from './generationStorageMaintenanceApi'

export const createPreloadMaintenanceIpcApi = (ipcRenderer: IpcRenderer) => ({
  ...createDiagnosticsIpcApi(ipcRenderer),
  ...createGenerationStorageMaintenanceIpcApi(ipcRenderer),
})
