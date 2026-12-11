import { copyFile } from 'node:fs/promises'

import { dialog, shell } from 'electron'

import type { AudioArtifactStore } from './AudioArtifactStore'
import type { AudioGenerationRuntime } from './AudioGenerationRuntime'
import { registerAudioGenerationIpc, type AudioArtifactIpcActions } from './registerAudioGenerationIpc'

export const registerAudioGenerationDesktopIpc = (
  runtime: AudioGenerationRuntime,
  artifactStore: AudioArtifactStore,
  resolveAssetWaveform?: AudioArtifactIpcActions['resolveAssetWaveform'],
): void => {
  registerAudioGenerationIpc(runtime, {
    getArtifact: (artifactId) => artifactStore.get(artifactId),
    ...(resolveAssetWaveform ? { resolveAssetWaveform } : {}),
    copyFile,
    showSaveDialog: (dialogOptions) => dialog.showSaveDialog(dialogOptions),
    showItemInFolder: (filePath) => shell.showItemInFolder(filePath),
  })
}
