import { beforeEach, describe, expect, it, vi } from 'vitest'

import { VIDEO_GENERATION_V2_IPC_CHANNELS } from '../../../../shared/ipc/videoGeneration'
import { registerVideoGenerationIpc } from './registerVideoGenerationIpc'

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
  start: vi.fn(async (value: unknown) => value),
  retrySameSnapshot: vi.fn(async () => undefined),
  cancel: vi.fn(async () => undefined),
  getNodeView: vi.fn(async () => undefined),
  readEvents: vi.fn(async () => []),
  pinArtifact: vi.fn(async () => undefined),
  resumeAutoSelection: vi.fn(async () => undefined),
}

const invoke = async (channel: string, value: unknown): Promise<unknown> => {
  const handler = electron.handlers.get(channel)
  if (!handler) throw new Error(`Missing handler: ${channel}`)
  return handler({}, value)
}

const validStart = Object.freeze({
  commandId: 'command-1',
  workflowId: 'workflow-1',
  nodeId: 'video-1',
  expectedNodeRevision: 4,
})

describe('registerVideoGenerationIpc', () => {
  beforeEach(() => {
    electron.handlers.clear()
    electron.ipcMain.handle.mockClear()
    vi.clearAllMocks()
    registerVideoGenerationIpc(runtime as never)
  })

  it('forwards only the identifier-and-revision start contract', async () => {
    await invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.start, validStart)
    expect(runtime.start).toHaveBeenCalledExactlyOnceWith(validStart)
  })

  it.each([
    { ...validStart, prompt: 'smuggled prompt' },
    { ...validStart, providerId: 'smuggled-provider' },
    { ...validStart, apiKey: 'smuggled-credential' },
    { ...validStart, contentIdentity: `sha256:${'a'.repeat(64)}` },
    { ...validStart, transportUrl: 'https://attacker.example/asset.mp4' },
    { ...validStart, expectedNodeRevision: -1 },
    { ...validStart, commandId: ' command-1' },
  ])('rejects a malformed or renderer-claiming start payload', async (request) => {
    await expect(invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.start, request)).rejects.toThrow()
    expect(runtime.start).not.toHaveBeenCalled()
  })

  it('strictly forwards lifecycle, selection, node-view, and event requests', async () => {
    await invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, {
      commandId: 'retry-1',
      sourceRunId: 'run-1',
    })
    await invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.cancel, { commandId: 'cancel-1', runId: 'run-1' })
    await invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.getNodeView, { workflowId: 'workflow-1', nodeId: 'video-1' })
    await invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.readEvents, {
      workflowId: 'workflow-1',
      afterSequence: 7,
      limit: 25,
    })
    await invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.pinArtifact, {
      commandId: 'pin-1',
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      runId: 'run-1',
      artifactId: 'artifact-1',
      expectedSelectionRevision: 3,
    })
    await invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, {
      commandId: 'auto-1',
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      expectedSelectionRevision: 4,
    })

    expect(runtime.retrySameSnapshot).toHaveBeenCalledWith('run-1', 'retry-1')
    expect(runtime.cancel).toHaveBeenCalledWith('run-1', 'cancel-1')
    expect(runtime.getNodeView).toHaveBeenCalledWith('workflow-1', 'video-1')
    expect(runtime.readEvents).toHaveBeenCalledWith('workflow-1', 7, 25)
    expect(runtime.pinArtifact).toHaveBeenCalledWith(expect.objectContaining({ artifactId: 'artifact-1' }))
    expect(runtime.resumeAutoSelection).toHaveBeenCalledWith(expect.objectContaining({ expectedSelectionRevision: 4 }))
  })

  it.each([
    [VIDEO_GENERATION_V2_IPC_CHANNELS.cancel, { commandId: 'cancel-1', runId: 'run-1', extra: true }],
    [VIDEO_GENERATION_V2_IPC_CHANNELS.readEvents, { workflowId: 'workflow-1', afterSequence: 0, limit: 501 }],
    [
      VIDEO_GENERATION_V2_IPC_CHANNELS.pinArtifact,
      {
        commandId: 'pin-1',
        workflowId: 'workflow-1',
        nodeId: 'video-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
        expectedSelectionRevision: -1,
      },
    ],
  ])('rejects invalid lifecycle payloads on %s', async (channel, request) => {
    await expect(invoke(channel, request)).rejects.toThrow()
  })
})
