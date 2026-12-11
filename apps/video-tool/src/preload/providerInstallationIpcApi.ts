import type { IpcRenderer } from 'electron'

import {
  type AddManagedProviderModelRequest,
  type ManagedProviderModelPublicDto,
  PROVIDER_INSTALLATION_IPC_CHANNELS,
  type RemoveManagedProviderModelsRequest,
  type RestoreManagedProviderModelRequest,
  type RestoreManagedProviderModelResultPublicDto,
} from '../shared/providerInstallationContracts'
import { CANVAS_ACCEPTANCE_IPC_CHANNEL, MEDIA_IPC_CHANNELS, type VideoToolApi } from '../shared/video'

type ProviderInstallationMethods = Pick<
  VideoToolApi,
  | 'listProviderRuntimeCatalog'
  | 'listProviderInstallationDefinitions'
  | 'listProviderInstallations'
  | 'getProviderInstallationEditorData'
  | 'upsertProviderInstallation'
  | 'setProviderInstallationEnabled'
  | 'inspectProviderInstallationRemoval'
  | 'removeProviderInstallation'
  | 'removeManagedProviderModel'
  | 'removeManagedProviderModels'
  | 'testProviderInstallation'
  | 'syncProviderModels'
  | 'previewProviderModels'
  | 'cancelProviderModelPreview'
  | 'renameManagedProviderModel'
  | 'addSelectedProviderModels'
  | 'listManagedProviderModels'
  | 'setManagedProviderModelEnabled'
  | 'setDefaultManagedProviderModel'
  | 'provisionCanvasAcceptanceFixture'
>

export type ProviderInstallationIpcApi = ProviderInstallationMethods &
  Readonly<{
    addManagedProviderModel: (request: AddManagedProviderModelRequest) => Promise<ManagedProviderModelPublicDto>
    restoreManagedProviderModel: (
      request: RestoreManagedProviderModelRequest,
    ) => Promise<RestoreManagedProviderModelResultPublicDto>
  }>

export const createProviderInstallationIpcApi = (ipcRenderer: IpcRenderer): ProviderInstallationIpcApi => ({
  listProviderRuntimeCatalog: () =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.listProviderRuntimeCatalog) as ReturnType<
      VideoToolApi['listProviderRuntimeCatalog']
    >,
  listProviderInstallationDefinitions: () =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.listProviderInstallationDefinitions) as ReturnType<
      VideoToolApi['listProviderInstallationDefinitions']
    >,
  listProviderInstallations: () =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.listProviderInstallations) as ReturnType<
      VideoToolApi['listProviderInstallations']
    >,
  getProviderInstallationEditorData: (request) =>
    ipcRenderer.invoke(PROVIDER_INSTALLATION_IPC_CHANNELS.getProviderInstallationEditorData, request),
  upsertProviderInstallation: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.upsertProviderInstallation, request) as ReturnType<
      VideoToolApi['upsertProviderInstallation']
    >,
  setProviderInstallationEnabled: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.setProviderInstallationEnabled, request) as ReturnType<
      VideoToolApi['setProviderInstallationEnabled']
    >,
  inspectProviderInstallationRemoval: (request) =>
    ipcRenderer.invoke(PROVIDER_INSTALLATION_IPC_CHANNELS.inspectProviderInstallationRemoval, request),
  removeProviderInstallation: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.removeProviderInstallation, request) as Promise<void>,
  removeManagedProviderModel: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.removeManagedProviderModel, request) as Promise<void>,
  removeManagedProviderModels: (request: RemoveManagedProviderModelsRequest) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.removeManagedProviderModels, request) as Promise<void>,
  previewProviderModels: (request) =>
    ipcRenderer.invoke(PROVIDER_INSTALLATION_IPC_CHANNELS.previewProviderModels, request),
  cancelProviderModelPreview: (request) =>
    ipcRenderer.invoke(PROVIDER_INSTALLATION_IPC_CHANNELS.cancelProviderModelPreview, request),
  renameManagedProviderModel: (request) =>
    ipcRenderer.invoke(PROVIDER_INSTALLATION_IPC_CHANNELS.renameManagedProviderModel, request),
  addSelectedProviderModels: (request) =>
    ipcRenderer.invoke(PROVIDER_INSTALLATION_IPC_CHANNELS.addSelectedProviderModels, request),
  addManagedProviderModel: (request) =>
    ipcRenderer.invoke(
      PROVIDER_INSTALLATION_IPC_CHANNELS.addManagedProviderModel,
      request,
    ) as Promise<ManagedProviderModelPublicDto>,
  restoreManagedProviderModel: (request) =>
    ipcRenderer.invoke(
      PROVIDER_INSTALLATION_IPC_CHANNELS.restoreManagedProviderModel,
      request,
    ) as Promise<RestoreManagedProviderModelResultPublicDto>,
  testProviderInstallation: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.testProviderInstallation, request) as ReturnType<
      VideoToolApi['testProviderInstallation']
    >,
  syncProviderModels: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.syncProviderModels, request) as ReturnType<
      VideoToolApi['syncProviderModels']
    >,
  listManagedProviderModels: () =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.listManagedProviderModels) as ReturnType<
      VideoToolApi['listManagedProviderModels']
    >,
  setManagedProviderModelEnabled: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.setManagedProviderModelEnabled, request) as ReturnType<
      VideoToolApi['setManagedProviderModelEnabled']
    >,
  setDefaultManagedProviderModel: (request) =>
    ipcRenderer.invoke(MEDIA_IPC_CHANNELS.setDefaultManagedProviderModel, request) as ReturnType<
      VideoToolApi['setDefaultManagedProviderModel']
    >,
  provisionCanvasAcceptanceFixture: () =>
    ipcRenderer.invoke(CANVAS_ACCEPTANCE_IPC_CHANNEL) as ReturnType<VideoToolApi['provisionCanvasAcceptanceFixture']>,
})
