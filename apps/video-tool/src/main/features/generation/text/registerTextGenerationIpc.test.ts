import { describe, expect, it, vi } from 'vitest'

import { TEXT_GENERATION_IPC_CHANNELS } from '../../../../shared/ipc/textGeneration'

const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn() },
}))

vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))

import { registerTextGenerationIpc } from './registerTextGenerationIpc'
import type { TextGenerationRuntime } from './TextGenerationRuntime'

const register = () => {
  electron.ipcMain.handle.mockClear()
  const runtime = {
    importInput: vi.fn(),
    start: vi.fn(),
    retrySameSnapshot: vi.fn(),
    cancel: vi.fn(),
    getNodeView: vi.fn(),
    readEvents: vi.fn(),
    pinArtifact: vi.fn(),
    resumeAutoSelection: vi.fn(),
  } as unknown as TextGenerationRuntime
  registerTextGenerationIpc(runtime)
  const handlers = new Map(
    electron.ipcMain.handle.mock.calls.map(([channel, handler]) => [
      channel as string,
      handler as (event: unknown, request: unknown) => unknown,
    ]),
  )
  return { handlers, runtime }
}

describe('registerTextGenerationIpc', () => {
  it('registers the complete narrow text generation surface', () => {
    const { handlers } = register()
    expect([...handlers.keys()].sort()).toEqual(Object.values(TEXT_GENERATION_IPC_CHANNELS).sort())
  })

  it('validates and forwards pin and resume-auto commands', async () => {
    const { handlers, runtime } = register()
    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.pinArtifact)?.(
      {},
      {
        commandId: 'pin-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
        expectedSelectionRevision: 3,
      },
    )
    expect(runtime.pinArtifact).toHaveBeenCalledWith({
      commandId: 'pin-command',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      runId: 'run-1',
      artifactId: 'artifact-1',
      expectedSelectionRevision: 3,
    })

    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection)?.(
      {},
      {
        commandId: 'resume-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: 4,
      },
    )
    expect(runtime.resumeAutoSelection).toHaveBeenCalledWith({
      commandId: 'resume-command',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      expectedSelectionRevision: 4,
    })
  })

  it('validates and forwards start, retry, cancel, view, and event queries', async () => {
    const { handlers, runtime } = register()
    const start = {
      commandId: 'start-command',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      expectedNodeRevision: 4,
    }
    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.start)?.({}, start)
    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.retrySameSnapshot)?.(
      {},
      { commandId: 'retry-command', sourceRunId: 'run-1' },
    )
    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.cancel)?.({}, { commandId: 'cancel-command', runId: 'run-1' })
    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.getNodeView)?.({}, { workflowId: 'workflow-1', nodeId: 'node-1' })
    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.readEvents)?.(
      {},
      { workflowId: 'workflow-1', afterSequence: 7, limit: 50 },
    )

    expect(runtime.start).toHaveBeenCalledWith(start)
    expect(runtime.retrySameSnapshot).toHaveBeenCalledWith('run-1', 'retry-command')
    expect(runtime.cancel).toHaveBeenCalledWith('run-1', 'cancel-command')
    expect(runtime.getNodeView).toHaveBeenCalledWith('workflow-1', 'node-1')
    expect(runtime.readEvents).toHaveBeenCalledWith('workflow-1', 7, 50)
  })

  it('validates and forwards narrow in-memory attachment imports', async () => {
    const { handlers, runtime } = register()
    const request = {
      kind: 'markdown' as const,
      name: 'brief.md',
      bytes: new TextEncoder().encode('# Brief'),
    }
    await handlers.get(TEXT_GENERATION_IPC_CHANNELS.importInput)?.({}, request)
    expect(runtime.importInput).toHaveBeenCalledWith(request)
    expect(() =>
      handlers.get(TEXT_GENERATION_IPC_CHANNELS.importInput)?.({}, { ...request, externalPath: 'C:\\outside.md' }),
    ).toThrow('unsupported field')
    expect(() =>
      handlers.get(TEXT_GENERATION_IPC_CHANNELS.importInput)?.({}, { ...request, bytes: new Uint8Array() }),
    ).toThrow('Text generation input is invalid')
  })

  it('fails closed before invoking the runtime for malformed identifiers', async () => {
    const { handlers, runtime } = register()
    expect(() =>
      handlers.get(TEXT_GENERATION_IPC_CHANNELS.pinArtifact)?.(
        {},
        {
          commandId: '',
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          runId: 'run-1',
          artifactId: 'artifact-1',
          expectedSelectionRevision: 3,
        },
      ),
    ).toThrow('commandId is invalid')
    expect(runtime.pinArtifact).not.toHaveBeenCalled()
    expect(() =>
      handlers.get(TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection)?.(
        {},
        {
          commandId: 'resume-command',
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          expectedSelectionRevision: 4,
          unexpected: true,
        },
      ),
    ).toThrow('unsupported field')
    expect(runtime.resumeAutoSelection).not.toHaveBeenCalled()
  })

  it.each([
    {
      channel: TEXT_GENERATION_IPC_CHANNELS.pinArtifact,
      request: {
        commandId: 'pin-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
      },
      method: 'pinArtifact' as const,
    },
    {
      channel: TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection,
      request: {
        commandId: 'resume-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: -1,
      },
      method: 'resumeAutoSelection' as const,
    },
    {
      channel: TEXT_GENERATION_IPC_CHANNELS.pinArtifact,
      request: {
        commandId: 'pin-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
        expectedSelectionRevision: 1.5,
      },
      method: 'pinArtifact' as const,
    },
    {
      channel: TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection,
      request: {
        commandId: 'resume-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: Number.MAX_SAFE_INTEGER + 1,
      },
      method: 'resumeAutoSelection' as const,
    },
  ])('rejects a missing or invalid selection CAS revision', ({ channel, request, method }) => {
    const { handlers, runtime } = register()
    expect(() => handlers.get(channel)?.({}, request)).toThrow('expectedSelectionRevision is invalid')
    expect(runtime[method]).not.toHaveBeenCalled()
  })

  it('fails closed for malformed start and event queries', () => {
    const { handlers, runtime } = register()
    expect(() =>
      handlers.get(TEXT_GENERATION_IPC_CHANNELS.start)?.(
        {},
        {
          commandId: 'start-command',
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          expectedNodeRevision: -1,
        },
      ),
    ).toThrow('Text generation command is invalid')
    expect(() =>
      handlers.get(TEXT_GENERATION_IPC_CHANNELS.readEvents)?.(
        {},
        { workflowId: 'workflow-1', afterSequence: -1, limit: 50 },
      ),
    ).toThrow('Text generation event query is invalid')
    expect(runtime.start).not.toHaveBeenCalled()
    expect(runtime.readEvents).not.toHaveBeenCalled()
  })

  it('propagates runtime failures to the IPC caller', async () => {
    const { handlers, runtime } = register()
    vi.mocked(runtime.resumeAutoSelection).mockRejectedValueOnce(new Error('runtime failure'))

    await expect(
      handlers.get(TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection)?.(
        {},
        {
          commandId: 'resume-command',
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          expectedSelectionRevision: 4,
        },
      ),
    ).rejects.toThrow('runtime failure')
  })
})
