import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

import { CANVAS_GENERATION_IPC_CHANNELS } from '../shared/video'

const electron = vi.hoisted(() => ({
  ipcMain: {
    handle: vi.fn(),
  },
}))

vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))

import type { TextGenerationRuntime } from './features/generation/text/TextGenerationRuntime'
import { registerCanvasGenerationIpc } from './media/registerCanvasGenerationIpc'

const entrySource = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
const mainSource = readFileSync(new URL('./bootstrap/MainIpcComposition.ts', import.meta.url), 'utf8')
const audioCompositionSource = readFileSync(
  new URL('./features/generation/audio/audioGenerationComposition.ts', import.meta.url),
  'utf8',
)
const coreRuntimeSource = readFileSync(new URL('./bootstrap/MainCoreRuntime.ts', import.meta.url), 'utf8')
const managedMediaProtocolSource = readFileSync(
  new URL('./media/registerManagedMediaArtifactProtocol.ts', import.meta.url),
  'utf8',
)
const sharedApiSource = readFileSync(new URL('../shared/video.ts', import.meta.url), 'utf8')
const assetIpcSource = readFileSync(new URL('./assets/registerAssetLibraryIpc.ts', import.meta.url), 'utf8')
const mainAssetIpcSource = readFileSync(new URL('./bootstrap/MainAssetIpcRegistration.ts', import.meta.url), 'utf8')

const register = (): Map<string, (...args: readonly unknown[]) => unknown> => {
  electron.ipcMain.handle.mockClear()
  registerCanvasGenerationIpc({
    textRuntime: {
      start: vi.fn(),
      waitForRun: vi.fn(),
      getNodeView: vi.fn(),
    } as unknown as TextGenerationRuntime,
  })
  return new Map(
    electron.ipcMain.handle.mock.calls.map(([channel, handler]) => [
      channel as string,
      handler as (...args: readonly unknown[]) => unknown,
    ]),
  )
}

describe('audio generation disabled Main boundary', () => {
  it('registers only the text canvas generation handler', () => {
    const handlers = register()

    expect([...handlers.keys()]).toEqual([CANVAS_GENERATION_IPC_CHANNELS.generateText])
    expect(handlers.has('video-tool:generate-canvas-speech')).toBe(false)
  })

  it('leaves the legacy speech channel without an invokable Main handler', async () => {
    const handlers = register()
    const invoke = async (channel: string, request: unknown): Promise<unknown> => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`No handler registered for '${channel}'.`)
      return handler({}, request)
    }

    await expect(invoke('video-tool:generate-canvas-speech', { prompt: 'must not reach a provider' })).rejects.toThrow(
      "No handler registered for 'video-tool:generate-canvas-speech'.",
    )
  })

  it('contains no speech bridge or IPC registration in the public API or Main composition', () => {
    for (const source of [sharedApiSource, entrySource, mainSource]) {
      expect(source).not.toContain('generateCanvasSpeech')
      expect(source).not.toContain('generate-canvas-speech')
    }
    expect(mainSource).toContain('registerMainCanvasGenerationIpc({')
  })

  it('preserves audio upload and controlled playback plumbing as material capabilities', () => {
    expect(sharedApiSource).toContain('uploadLocalAssetFile: (request: LocalFileUploadRequest)')
    expect(mainSource).toContain('registerMainAssetIpc(core)')
    expect(mainAssetIpcSource).toContain('registerAssetLibraryIpc({')
    expect(assetIpcSource).toContain("ipcMain.handle('video-tool:upload-local-asset-file'")
    expect(audioCompositionSource).toContain("candidate.assetType === 'Video' || candidate.assetType === 'Audio'")
    expect(audioCompositionSource).toContain('resolveArtifact,')
    expect(audioCompositionSource).not.toContain("protocol.handle('hoodmagic-media', handler)")
    expect(coreRuntimeSource).toContain('registerManagedMediaArtifactProtocol({')
    expect(managedMediaProtocolSource).toContain('resolveFallbackArtifact')
  })

  it('forwards the rollback compatibility channel into durable text artifacts', async () => {
    electron.ipcMain.handle.mockClear()
    const onDeprecatedInvocation = vi.fn()
    const textRuntime = {
      start: vi.fn(async () => ({ id: 'run-text-1' })),
      waitForRun: vi.fn(async () => undefined),
      getNodeView: vi.fn(async () => ({
        runtimeV2Enabled: false,
        runs: [{ id: 'run-text-1', status: 'succeeded' }],
        artifacts: [{ id: 'artifact-text-1' }],
        activeText: 'durable compatibility output',
      })),
    } as unknown as TextGenerationRuntime
    registerCanvasGenerationIpc({
      textRuntime,
      onDeprecatedInvocation,
    })
    const handler = electron.ipcMain.handle.mock.calls.find(
      ([channel]) => channel === CANVAS_GENERATION_IPC_CHANNELS.generateText,
    )?.[1] as ((event: unknown, request: unknown) => Promise<unknown>) | undefined

    await expect(
      handler?.(
        {},
        {
          requestId: 'command-compatibility',
          workflowId: 'workflow-1',
          nodeId: 'text-node-1',
          expectedNodeRevision: 3,
          providerId: 'provider-1',
          model: 'model-1',
          prompt: 'Prompt',
          temperature: 0.4,
          maxTokens: 100,
        },
      ),
    ).resolves.toEqual({
      text: 'durable compatibility output',
      model: 'model-1',
      warnings: [],
    })
    expect(textRuntime.start).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'workflow-1', nodeId: 'text-node-1' }),
    )
    expect(textRuntime.waitForRun).toHaveBeenCalledWith('run-text-1')
    expect(onDeprecatedInvocation).toHaveBeenCalledOnce()
  })

  it('rejects incomplete or over-posted compatibility payloads before runtime invocation', async () => {
    const handlers = register()
    const handler = handlers.get(CANVAS_GENERATION_IPC_CHANNELS.generateText)
    const base = {
      requestId: 'command-compatibility',
      workflowId: 'workflow-1',
      nodeId: 'text-node-1',
      expectedNodeRevision: 3,
      providerId: 'provider-1',
      model: 'model-1',
      prompt: 'Prompt',
      temperature: 0.4,
      maxTokens: 100,
    }
    await expect(handler?.({}, { ...base, workflowId: undefined })).rejects.toThrow(
      'Text generation parameters are invalid.',
    )
    await expect(handler?.({}, { ...base, apiKey: 'must-not-be-accepted' })).rejects.toThrow(
      'Text generation parameters are invalid.',
    )
  })
})
