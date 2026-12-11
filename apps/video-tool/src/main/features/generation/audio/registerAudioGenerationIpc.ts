import { ipcMain } from 'electron'
import {
  AUDIO_GENERATION_V2_IPC_CHANNELS,
  type AudioGenerationEventsRequest,
  type AudioGenerationNodeViewRequest,
  type CancelAudioGenerationRequest,
  type PinAudioArtifactRequest,
  type ResumeAudioAutoSelectionRequest,
  type RetryAudioGenerationRequest,
  type RecoverAudioGenerationRequest,
} from '../../../../shared/ipc/audioGeneration'
import {
  type CanvasGenerationWireFailure,
  canvasGenerationFailureCode,
} from '../../../../shared/ipc/canvasGenerationFailure'
import type { StoredAudioArtifact } from './AudioArtifactStore'
import type { AudioGenerationRuntime } from './AudioGenerationRuntime'
import { AudioWaveformService, type AudioWaveformOriginal } from './AudioWaveformService'

export type AudioArtifactIpcActions = Readonly<{
  getArtifact: (artifactId: string) => Promise<StoredAudioArtifact | undefined>
  resolveAssetWaveform?: (assetId: string) => Promise<AudioWaveformOriginal | undefined>
  copyFile: (sourcePath: string, destinationPath: string) => Promise<void>
  showSaveDialog: (
    options: Readonly<{
      defaultPath: string
      filters: Array<{ name: string; extensions: string[] }>
    }>,
  ) => Promise<Readonly<{ canceled: boolean; filePath?: string }>>
  showItemInFolder: (filePath: string) => void
}>

const record = (value: unknown, allowed: readonly string[], label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object.`)
  const candidate = value as Record<string, unknown>
  if (Object.keys(candidate).some((key) => !allowed.includes(key))) {
    throw new TypeError(`${label} has an unknown field.`)
  }
  return candidate
}

const identifier = (value: unknown, label: string, maximum = 256): string => {
  if (
    typeof value !== 'string' ||
    !value ||
    value.trim() !== value ||
    value.length > maximum ||
    [...value].some((character) => {
      const codeUnit = character.charCodeAt(0)
      return codeUnit <= 0x1f || codeUnit === 0x7f
    })
  ) {
    throw new TypeError(`${label} is invalid.`)
  }
  return value
}

const nonNegativeRevision = (value: unknown, label: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new TypeError(`${label} is invalid.`)
  return value as number
}

const identifiers = <T extends object>(value: unknown, keys: readonly (keyof T & string)[], label: string): T => {
  const candidate = record(value, keys, label)
  return Object.fromEntries(keys.map((key) => [key, identifier(candidate[key], key)])) as T
}

export const registerAudioGenerationIpc = (
  runtime: AudioGenerationRuntime,
  artifactActions: AudioArtifactIpcActions,
): void => {
  const waveforms = new AudioWaveformService()
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.getWaveform, async (_event, value: unknown) => {
    if (typeof value !== 'string') {
      const request = record(value, ['kind', 'assetId'], 'Audio waveform source')
      if (request.kind !== 'asset') throw new TypeError('Audio waveform source kind is invalid.')
      const assetId = identifier(request.assetId, 'assetId')
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(assetId)) throw new TypeError('assetId is invalid.')
      const original = await artifactActions.resolveAssetWaveform?.(assetId).catch(() => undefined)
      return original ? waveforms.get(original) : { status: 'unavailable' }
    }
    const artifactId = identifier(value, 'artifactId', 128)
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(artifactId)) throw new TypeError('artifactId is invalid.')
    const artifact = await artifactActions.getArtifact(artifactId)
    return artifact ? waveforms.get(artifact) : { status: 'unavailable' }
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.getAvailability, () => runtime.getAvailability())
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, (_event, value: unknown) => {
    const request = identifiers<RetryAudioGenerationRequest>(value, ['commandId', 'sourceRunId'], 'Retry audio command')
    return runtime.retrySameSnapshot(request.sourceRunId, request.commandId).catch(
      (error: unknown): CanvasGenerationWireFailure => ({
        ok: false,
        error: {
          code: canvasGenerationFailureCode((error as { code?: unknown } | null)?.code) ?? 'audio_preparation_failed',
          retryable: false,
        },
      }),
    )
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.recoverResult, (_event, value: unknown) => {
    const request = identifiers<RecoverAudioGenerationRequest>(value, ['commandId', 'sourceRunId'], 'Recover audio result')
    return runtime.recoverResult(request.sourceRunId, request.commandId).catch(
      (): CanvasGenerationWireFailure => ({ ok: false, error: { code: 'audio_result_save_failed', retryable: false } }),
    )
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.cancel, (_event, value: unknown) => {
    const request = identifiers<CancelAudioGenerationRequest>(value, ['commandId', 'runId'], 'Cancel audio command')
    return runtime.cancel(request.runId, request.commandId)
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.getNodeView, (_event, value: unknown) => {
    const request = identifiers<AudioGenerationNodeViewRequest>(value, ['workflowId', 'nodeId'], 'Audio node query')
    return runtime.getNodeView(request.workflowId, request.nodeId)
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.readEvents, (_event, value: unknown) => {
    const request = record(value, ['workflowId', 'afterSequence', 'limit'], 'Audio event query')
    const afterSequence = nonNegativeRevision(request.afterSequence, 'afterSequence')
    if (
      request.limit !== undefined &&
      (!Number.isSafeInteger(request.limit) || (request.limit as number) < 1 || (request.limit as number) > 500)
    ) {
      throw new TypeError('Audio event query limit is invalid.')
    }
    return runtime.readEvents(
      identifier(request.workflowId, 'workflowId'),
      afterSequence,
      request.limit as AudioGenerationEventsRequest['limit'],
    )
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.pinArtifact, (_event, value: unknown) => {
    const request = record(
      value,
      ['commandId', 'workflowId', 'nodeId', 'runId', 'artifactId', 'expectedSelectionRevision'],
      'Pin audio artifact command',
    )
    return runtime.pinArtifact({
      commandId: identifier(request.commandId, 'commandId'),
      workflowId: identifier(request.workflowId, 'workflowId'),
      nodeId: identifier(request.nodeId, 'nodeId'),
      runId: identifier(request.runId, 'runId'),
      artifactId: identifier(request.artifactId, 'artifactId'),
      expectedSelectionRevision: nonNegativeRevision(request.expectedSelectionRevision, 'expectedSelectionRevision'),
    } satisfies PinAudioArtifactRequest)
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, (_event, value: unknown) => {
    const request = record(
      value,
      ['commandId', 'workflowId', 'nodeId', 'expectedSelectionRevision'],
      'Resume audio selection command',
    )
    return runtime.resumeAutoSelection({
      commandId: identifier(request.commandId, 'commandId'),
      workflowId: identifier(request.workflowId, 'workflowId'),
      nodeId: identifier(request.nodeId, 'nodeId'),
      expectedSelectionRevision: nonNegativeRevision(request.expectedSelectionRevision, 'expectedSelectionRevision'),
    } satisfies ResumeAudioAutoSelectionRequest)
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.downloadArtifact, async (_event, value: unknown) => {
    const artifactId = identifier(value, 'artifactId')
    const artifact = await artifactActions.getArtifact(artifactId)
    if (!artifact) throw new Error('Audio artifact is unavailable.')
    const extension = artifact.metadata.format
    const destination = await artifactActions.showSaveDialog({
      defaultPath: `${artifact.id}.${extension}`,
      filters: [{ name: `${extension.toUpperCase()} audio`, extensions: [extension] }],
    })
    if (destination.canceled || !destination.filePath) return { cancelled: true }
    await artifactActions.copyFile(artifact.filePath, destination.filePath)
    return { cancelled: false }
  })
  ipcMain.handle(AUDIO_GENERATION_V2_IPC_CHANNELS.revealArtifact, async (_event, value: unknown) => {
    const artifact = await artifactActions.getArtifact(identifier(value, 'artifactId'))
    if (!artifact) throw new Error('Audio artifact is unavailable.')
    artifactActions.showItemInFolder(artifact.filePath)
  })
}
