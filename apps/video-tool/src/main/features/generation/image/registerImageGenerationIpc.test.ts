import { beforeEach, describe, expect, it, vi } from 'vitest'

const handles = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => handles.set(channel, handler)),
  },
}))

import { IMAGE_GENERATION_V2_IPC_CHANNELS } from '../../../../shared/ipc/imageGeneration'
import { registerImageGenerationIpc } from './registerImageGenerationIpc'

const request = () => ({
  commandId: 'command-1',
  workflowId: 'workflow-1',
  nodeId: 'image-1',
  expectedNodeRevision: 3,
  prompt: 'A lighthouse',
  mode: { type: 'text_to_image' },
  providerProfileId: 'profile-1',
  modelConfigId: 'model-1',
  size: '1024x1024',
  quality: 'high',
  outputFormat: 'png',
  count: 2,
})

describe('registerImageGenerationIpc', () => {
  beforeEach(() => handles.clear())

  it('registers the complete image lifecycle surface and decodes a canonical start', async () => {
    const runtime = {
      start: vi.fn(async (value) => value),
      retrySameSnapshot: vi.fn(),
      cancel: vi.fn(),
      getNodeView: vi.fn(),
      pinArtifact: vi.fn(),
      resumeAutoSelection: vi.fn(),
      persistInput: vi.fn(async (value) => value),
    }
    registerImageGenerationIpc(runtime as never)
    expect([...handles.keys()].sort()).toEqual(Object.values(IMAGE_GENERATION_V2_IPC_CHANNELS).sort())
    await expect(handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.start)?.({}, request())).resolves.toMatchObject({
      mode: { type: 'text_to_image' },
      count: 2,
    })
    const bytes = new Uint8Array([1, 2, 3]).buffer
    await expect(
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput)?.(
        {},
        { kind: 'bytes', bytes, expectedMimeType: 'image/png' },
      ),
    ).resolves.toMatchObject({ kind: 'bytes', expectedMimeType: 'image/png' })
    expect(runtime.persistInput).toHaveBeenCalledWith({
      kind: 'bytes',
      bytes: new Uint8Array(bytes),
      expectedMimeType: 'image/png',
    })
  })

  it('fails closed on unknown fields, invalid hashes and selection revisions', () => {
    const runtime = {
      start: vi.fn(),
      retrySameSnapshot: vi.fn(),
      cancel: vi.fn(),
      getNodeView: vi.fn(),
      pinArtifact: vi.fn(),
      resumeAutoSelection: vi.fn(),
      persistInput: vi.fn(),
    }
    registerImageGenerationIpc(runtime as never)
    expect(() => handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.start)?.({}, { ...request(), secret: 'x' })).toThrow(
      'unknown field',
    )
    expect(() =>
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.start)?.(
        {},
        {
          ...request(),
          mode: {
            type: 'image_to_image',
            input: {
              kind: 'generation_artifact',
              origin: 'provider_generation',
              artifactId: 'artifact-1',
              runId: 'run-1',
              contentIdentity: 'identity',
              contentHash: 'BAD',
            },
          },
        },
      ),
    ).toThrow('contentHash')
    expect(() =>
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.pinArtifact)?.(
        {},
        {
          commandId: 'pin-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          runId: 'run-1',
          artifactId: 'artifact-1',
          expectedSelectionRevision: -1,
        },
      ),
    ).toThrow('revision')
    expect(runtime.start).not.toHaveBeenCalled()
    expect(() =>
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput)?.(
        {},
        { kind: 'bytes', bytes: new ArrayBuffer(0), expectedMimeType: 'image/png' },
      ),
    ).toThrow('invalid')
    expect(() =>
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput)?.(
        {},
        { kind: 'asset', assetId: 'asset-1', expectedMimeType: 'image/png' },
      ),
    ).toThrow('unknown field')
    expect(() =>
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput)?.(
        {},
        {
          kind: 'bytes',
          bytes: new Uint8Array([1]).buffer,
          expectedMimeType: 'image/png',
          assetId: 'asset-1',
        },
      ),
    ).toThrow('unknown field')
    expect(() =>
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput)?.(
        {},
        { kind: 'remote_url', bytes: new Uint8Array([1]).buffer, expectedMimeType: 'image/png' },
      ),
    ).toThrow('invalid')
    expect(runtime.persistInput).not.toHaveBeenCalled()
  })

  it('preserves a transferred V1 binding at the image start boundary without accepting paths or spoofed asset origins', async () => {
    const runtime = {
      start: vi.fn(async (value) => value),
      retrySameSnapshot: vi.fn(),
      cancel: vi.fn(),
      getNodeView: vi.fn(),
      pinArtifact: vi.fn(),
      resumeAutoSelection: vi.fn(),
      persistInput: vi.fn(),
    }
    registerImageGenerationIpc(runtime as never)
    const input = {
      kind: 'generation_artifact',
      origin: 'transferred_generation',
      artifactId: 'target-V1-artifact',
      runId: 'target-V1-run',
      contentHash: 'a'.repeat(64),
      contentIdentity: `sha256:${'a'.repeat(64)}`,
    }
    const start = (binding: unknown) =>
      handles.get(IMAGE_GENERATION_V2_IPC_CHANNELS.start)?.(
        {},
        { ...request(), mode: { type: 'image_to_image', input: binding } },
      )
    await expect(start(input)).resolves.toMatchObject({ mode: { type: 'image_to_image', input } })
    expect(runtime.start).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ mode: { type: 'image_to_image', input } }),
    )
    expect(() => start({ ...input, filePath: 'C:/untrusted.png' })).toThrow('unknown field')
    expect(() => start({ ...input, origin: 'uploaded_asset' })).toThrow('invalid')
    expect(() => start({ ...input, contentIdentity: `sha256:${'b'.repeat(64)}` })).toThrow('contentHash')
    expect(runtime.start).toHaveBeenCalledTimes(1)
  })
})
