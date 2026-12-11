import {
  GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS,
  type GenerationStorageMaintenanceIpcApi,
} from '../shared/ipc/generationStorageMaintenance'

export type GenerationStorageMaintenanceIpcRenderer = Readonly<{
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
}>

export const createGenerationStorageMaintenanceIpcApi = (
  ipcRenderer: GenerationStorageMaintenanceIpcRenderer,
): GenerationStorageMaintenanceIpcApi =>
  Object.freeze({
    getGenerationStorageMaintenanceSnapshot: () =>
      ipcRenderer.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.getSnapshot) as ReturnType<
        GenerationStorageMaintenanceIpcApi['getGenerationStorageMaintenanceSnapshot']
      >,
    createGenerationStorageBackup: (request) =>
      ipcRenderer.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.createBackup, request) as ReturnType<
        GenerationStorageMaintenanceIpcApi['createGenerationStorageBackup']
      >,
    verifyActiveGenerationStorage: () =>
      ipcRenderer.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.verifyActive) as ReturnType<
        GenerationStorageMaintenanceIpcApi['verifyActiveGenerationStorage']
      >,
    importGenerationStorageBackup: (request) =>
      ipcRenderer.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.importBackup, request) as ReturnType<
        GenerationStorageMaintenanceIpcApi['importGenerationStorageBackup']
      >,
    listGenerationStorageOrphanPlans: () =>
      ipcRenderer.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.listOrphanPlans) as ReturnType<
        GenerationStorageMaintenanceIpcApi['listGenerationStorageOrphanPlans']
      >,
    markGenerationStorageOrphans: (request) =>
      ipcRenderer.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.markOrphans, request) as ReturnType<
        GenerationStorageMaintenanceIpcApi['markGenerationStorageOrphans']
      >,
    sweepGenerationStorageOrphans: (request) =>
      ipcRenderer.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.sweepOrphans, request) as ReturnType<
        GenerationStorageMaintenanceIpcApi['sweepGenerationStorageOrphans']
      >,
  })
