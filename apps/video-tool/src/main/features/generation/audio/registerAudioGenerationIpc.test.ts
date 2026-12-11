import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AUDIO_GENERATION_V2_IPC_CHANNELS } from '../../../../shared/ipc/audioGeneration'
import { type AudioArtifactIpcActions, registerAudioGenerationIpc } from './registerAudioGenerationIpc'
import { AudioWaveformService } from './AudioWaveformService'

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (_event: unknown, value: unknown) => unknown>()
  return {
    handlers,
    ipcMain: {
      handle: vi.fn((channel: string, handler: (_event: unknown, value: unknown) => unknown) =>
        handlers.set(channel, handler),
      ),
    },
  }
})

vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))

const runtime = {
  getAvailability: vi.fn(async () => ({ available: true, runtimeV2Enabled: true, reason: 'available' })),
  recoverResult: vi.fn(async () => undefined),
  retrySameSnapshot: vi.fn(async () => undefined),
  cancel: vi.fn(async () => undefined),
  getNodeView: vi.fn(async () => undefined),
  readEvents: vi.fn(async () => []),
  pinArtifact: vi.fn(async () => undefined),
  resumeAutoSelection: vi.fn(async () => undefined),
}
const artifact = {
  id: 'artifact-1',
  runId: 'run-1',
  filePath: 'C:\\managed\\artifact-1.mp3',
  fileUrl: 'hoodmagic-media://artifact/artifact-1',
  mimeType: 'audio/mpeg',
  sizeBytes: 4,
  contentHash: 'a'.repeat(64),
  contentIdentity: `sha256:${'a'.repeat(64)}`,
  metadata: { format: 'mp3' as const },
  createdAt: '2026-07-29T00:00:00.000Z',
}
const getArtifact = vi.fn<AudioArtifactIpcActions['getArtifact']>(async () => artifact)
const copyFile = vi.fn<AudioArtifactIpcActions['copyFile']>(async () => undefined)
const showSaveDialog = vi.fn<AudioArtifactIpcActions['showSaveDialog']>(async () => ({
  canceled: false,
  filePath: 'C:\\exports\\speech.mp3',
}))
const showItemInFolder = vi.fn<AudioArtifactIpcActions['showItemInFolder']>()
const artifactActions = { getArtifact, copyFile, showSaveDialog, showItemInFolder }

const invoke = async (channel: string, value: unknown): Promise<unknown> => {
  const handler = electron.handlers.get(channel)
  if (!handler) throw new Error(`Missing handler: ${channel}`)
  return handler({}, value)
}

describe('registerAudioGenerationIpc', () => {
  it('accepts only a bounded asset identity, resolves Main originals and keeps artifact requests unchanged', async () => {
    const resolveAssetWaveform = vi.fn(async () => ({ ...artifact, metadata: { durationMs: 1000 } }))
    const get = vi.spyOn(AudioWaveformService.prototype, 'get').mockResolvedValue({ status: 'ready', peaks: [0.25, 0.5], duration: 1 })
    try {
      registerAudioGenerationIpc(runtime as never, { ...artifactActions, resolveAssetWaveform })
      await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getWaveform, { kind: 'asset', assetId: 'asset-1' })).resolves.toEqual({ status: 'ready', peaks: [0.25, 0.5], duration: 1 })
      expect(resolveAssetWaveform).toHaveBeenCalledExactlyOnceWith('asset-1')
      expect(getArtifact).not.toHaveBeenCalled()
      await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getWaveform, 'artifact-1')
      expect(getArtifact).toHaveBeenCalledExactlyOnceWith('artifact-1')
      for (const payload of [
        { kind: 'asset', assetId: 'asset-1', path: 'C:/private.wav' },
        { kind: 'asset', assetId: 'https://remote.invalid/audio' },
        { kind: 'url', assetId: 'asset-1' }, { kind: 'asset', assetId: '../other' }, { kind: 'asset', assetId: 'a'.repeat(257) },
      ]) await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getWaveform, payload)).rejects.toThrow()
      expect(resolveAssetWaveform).toHaveBeenCalledOnce()
    } finally { get.mockRestore() }
  })
  it('rejects paths and URL-shaped waveform requests before resolving any file', async () => {
    registerAudioGenerationIpc(runtime as never, artifactActions)
    getArtifact.mockClear()
    for (const value of [
      'C:\\private\\audio.mp3',
      'https://remote.invalid/audio',
      { artifactId: 'a', path: 'secret' },
    ]) {
      await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getWaveform, value)).rejects.toThrow()
    }
    expect(getArtifact).not.toHaveBeenCalled()
  })
  beforeEach(() => {
    electron.handlers.clear()
    electron.ipcMain.handle.mockClear()
    vi.clearAllMocks()
    registerAudioGenerationIpc(runtime as never, artifactActions)
  })

  it('exposes global availability without requiring a workflow or existing audio node', async () => {
    await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getAvailability, undefined)).resolves.toEqual({
      available: true,
      runtimeV2Enabled: true,
      reason: 'available',
    })
    expect(runtime.getAvailability).toHaveBeenCalledOnce()
  })

  it('returns a safe structured retry failure while retaining strict input validation', async () => {
    runtime.retrySameSnapshot.mockRejectedValueOnce(
      Object.assign(new Error('private-secret-url'), { code: 'submission_unknown' }),
    )
    await expect(
      invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, { commandId: 'retry-safe', sourceRunId: 'run-1' }),
    ).resolves.toEqual({
      ok: false,
      error: { code: 'submission_unknown', retryable: false },
    })
    await expect(
      invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, {
        commandId: 'bad',
        sourceRunId: 'run-1',
        prompt: 'forbidden',
      }),
    ).rejects.toThrow('unknown field')
    expect(runtime.retrySameSnapshot).toHaveBeenCalledTimes(1)
  })

  it('recovers only by source identity and rejects renderer locators without calling generation', async () => {
    await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.recoverResult, { commandId: 'recover-1', sourceRunId: 'run-1' })
    expect(runtime.recoverResult).toHaveBeenCalledWith('run-1', 'recover-1')
    expect(runtime.retrySameSnapshot).not.toHaveBeenCalled()
    for (const field of ['url', 'path', 'apiKey', 'artifactId', 'prompt']) {
      await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.recoverResult,
        { commandId: 'recover-2', sourceRunId: 'run-1', [field]: 'private' })).rejects.toThrow('unknown field')
    }
    runtime.recoverResult.mockRejectedValueOnce(new Error('signed-url-private'))
    const failure = await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.recoverResult, { commandId: 'recover-3', sourceRunId: 'run-1' })
    expect(JSON.stringify(failure)).not.toContain('signed-url-private')
    expect(failure).toEqual({ ok: false, error: { code: 'audio_result_save_failed', retryable: false } })
  })
  it('does not register the retired renderer-controlled start channel', () => {
    expect(AUDIO_GENERATION_V2_IPC_CHANNELS).not.toHaveProperty('start')
    expect(electron.handlers.has('video-tool:generation:start-audio-v2')).toBe(false)
  })

  it('strictly forwards lifecycle, selection, and event queries', async () => {
    await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, {
      commandId: 'retry-1',
      sourceRunId: 'run-1',
    })
    await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.cancel, { commandId: 'cancel-1', runId: 'run-1' })
    await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getNodeView, {
      workflowId: 'workflow-1',
      nodeId: 'audio-1',
    })
    await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.readEvents, {
      workflowId: 'workflow-1',
      afterSequence: 7,
      limit: 25,
    })
    await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.pinArtifact, {
      commandId: 'pin-1',
      workflowId: 'workflow-1',
      nodeId: 'audio-1',
      runId: 'run-1',
      artifactId: 'artifact-1',
      expectedSelectionRevision: 3,
    })
    await invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, {
      commandId: 'auto-1',
      workflowId: 'workflow-1',
      nodeId: 'audio-1',
      expectedSelectionRevision: 4,
    })

    expect(runtime.retrySameSnapshot).toHaveBeenCalledWith('run-1', 'retry-1')
    expect(runtime.cancel).toHaveBeenCalledWith('run-1', 'cancel-1')
    expect(runtime.getNodeView).toHaveBeenCalledWith('workflow-1', 'audio-1')
    expect(runtime.readEvents).toHaveBeenCalledWith('workflow-1', 7, 25)
    expect(runtime.pinArtifact).toHaveBeenCalledWith(expect.objectContaining({ artifactId: 'artifact-1' }))
    expect(runtime.resumeAutoSelection).toHaveBeenCalledWith(expect.objectContaining({ expectedSelectionRevision: 4 }))
  })

  it.each([
    [AUDIO_GENERATION_V2_IPC_CHANNELS.cancel, { commandId: 'cancel-1', runId: 'run-1', extra: true }],
    [AUDIO_GENERATION_V2_IPC_CHANNELS.readEvents, { workflowId: 'workflow-1', afterSequence: 0, limit: 501 }],
    [
      AUDIO_GENERATION_V2_IPC_CHANNELS.pinArtifact,
      {
        commandId: 'pin-1',
        workflowId: 'workflow-1',
        nodeId: 'audio-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
        expectedSelectionRevision: -1,
      },
    ],
  ])('rejects invalid lifecycle payloads on %s', async (channel, request) => {
    await expect(invoke(channel, request)).rejects.toThrow()
  })

  it('downloads and reveals only artifacts resolved by the managed audio store', async () => {
    await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.downloadArtifact, 'artifact-1')).resolves.toEqual({
      cancelled: false,
    })
    expect(artifactActions.showSaveDialog).toHaveBeenCalledWith({
      defaultPath: 'artifact-1.mp3',
      filters: [{ name: 'MP3 audio', extensions: ['mp3'] }],
    })
    expect(artifactActions.copyFile).toHaveBeenCalledWith('C:\\managed\\artifact-1.mp3', 'C:\\exports\\speech.mp3')

    await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.revealArtifact, 'artifact-1')).resolves.toBeUndefined()
    expect(artifactActions.showItemInFolder).toHaveBeenCalledWith('C:\\managed\\artifact-1.mp3')
  })

  it('returns cancellation without copying and rejects missing or malformed artifact identities', async () => {
    artifactActions.showSaveDialog.mockResolvedValueOnce({ canceled: true })
    await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.downloadArtifact, 'artifact-1')).resolves.toEqual({
      cancelled: true,
    })
    expect(artifactActions.copyFile).not.toHaveBeenCalled()

    artifactActions.getArtifact.mockResolvedValueOnce(undefined)
    await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.revealArtifact, 'missing')).rejects.toThrow(
      'Audio artifact is unavailable.',
    )
    await expect(invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.downloadArtifact, ' bad ')).rejects.toThrow()
  })
})
