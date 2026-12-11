import type { IpcRenderer } from 'electron'

import { NETWORK_CONFIGURATION_IPC_CHANNELS, type NetworkConfigurationIpcApi } from '../shared/ipc/networkConfiguration'

export const createNetworkConfigurationIpcApi = (
  ipcRenderer: Pick<IpcRenderer, 'invoke'>,
): NetworkConfigurationIpcApi => ({
  getNetworkConfiguration: () => ipcRenderer.invoke(NETWORK_CONFIGURATION_IPC_CHANNELS.get),
  saveNetworkConfiguration: (request) => ipcRenderer.invoke(NETWORK_CONFIGURATION_IPC_CHANNELS.save, request),
  testNetworkConfiguration: (request) => ipcRenderer.invoke(NETWORK_CONFIGURATION_IPC_CHANNELS.test, request),
  cancelNetworkConfigurationTest: (testId) => ipcRenderer.invoke(NETWORK_CONFIGURATION_IPC_CHANNELS.cancelTest, testId),
})
