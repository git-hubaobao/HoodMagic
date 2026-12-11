import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import { CANVAS_NODE_GENERATION_IPC_CHANNELS } from '../../../../shared/ipc/canvasNodeGeneration'
import { CanvasAssetBindingError } from './CanvasAssetAdoptionService'
import { registerCanvasNodeGenerationIpc } from './registerCanvasNodeGenerationIpc'

type Handler = (event: unknown, request: unknown) => unknown

describe('registerCanvasNodeGenerationIpc', () => {
  it.each([
    'audio_parameters_invalid',
    'text_material_original_missing',
    'text_material_download_failed',
    'text_material_identity_changed',
    'text_context_limit_exceeded',
    'text_audio_transcription_required',
    'text_audio_understanding_required',
    'text_transcription_binding_missing',
    'text_transcription_model_unavailable',
    'text_transcription_no_speech',
    'text_transcription_outcome_unknown',
    'text_material_identity_mismatch',
    'text_parameter_invalid',
    'material_hash_missing',
    'material_identity_invalid',
    'upstream_selection_missing',
    'incompatible_media',
    'material_mention_model_unsupported',
    'snapshot_mismatch',
    'workflow_revision_conflict',
    'text_binding_scope_changed',
    'managed_image_input_missing',
    'managed_markdown_input_tampered',
    'managed_text_media_input_limit',
  ])('returns only the safe structured %s code for start failures', async (code) => {
    const handlers = new Map<string, Handler>()
    const start = vi.fn(async () => {
      throw Object.assign(new Error('Bearer private key https://private.invalid'), { code })
    })
    registerCanvasNodeGenerationIpc({
      application: { start } as never,
      assetAdoption: {} as never,
      isTrustedRenderer: () => true,
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })
    const result = await handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.start)?.(
      {},
      {
        commandId: 'c',
        workflowId: 'w',
        nodeId: 'n',
        expectedWorkflowRevision: 1,
      },
    )
    expect(result).toEqual({ ok: false, error: { code, retryable: false } })
    expect(JSON.stringify(result)).not.toMatch(/private|Bearer/u)
  })

  it.each([undefined, 'private-key', 'text_material_download_failed?token=secret', '__proto__'])(
    'reduces unknown start failure code %s to the safe fallback',
    async (code) => {
      const handlers = new Map<string, Handler>()
      registerCanvasNodeGenerationIpc({
        application: {
          start: vi.fn(async () => {
            throw Object.assign(new Error('Bearer private key https://private.invalid'), { code })
          }),
        } as never,
        assetAdoption: {} as never,
        isTrustedRenderer: () => true,
        registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
      })
      await expect(
        handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.start)?.(
          {},
          { commandId: 'c', workflowId: 'w', nodeId: 'n', expectedWorkflowRevision: 1 },
        ),
      ).resolves.toEqual({ ok: false, error: { code: 'canvas_generation_failed', retryable: false } })
    },
  )
  it('rejects injected generation claims before calling the application service', () => {
    const handlers = new Map<string, Handler>()
    const preflight = vi.fn()
    registerCanvasNodeGenerationIpc({
      application: { preflight, start: vi.fn() } as never,
      assetAdoption: { bindAsset: vi.fn() } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })
    const handler = handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.preflight)
    expect(handler).toBeTypeOf('function')
    expect(() =>
      handler?.(
        {},
        { workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 2, prompt: 'renderer injection' },
      ),
    ).toThrow('unsupported fields')
    expect(preflight).not.toHaveBeenCalled()
  })

  it('requires a trusted main-frame sender before starting', () => {
    const handlers = new Map<string, Handler>()
    const start = vi.fn()
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start } as never,
      assetAdoption: { bindAsset: vi.fn() } as never,
      isTrustedRenderer: vi.fn(() => false),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })
    expect(() =>
      handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.start)?.(
        {},
        { commandId: 'command-1', workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 2 },
      ),
    ).toThrow('not trusted')
    expect(start).not.toHaveBeenCalled()
  })

  it('accepts only asset identity and refuses a Renderer-supplied locator', async () => {
    const handlers = new Map<string, Handler>()
    const bindAsset = vi.fn()
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start: vi.fn() } as never,
      assetAdoption: { bindAsset } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })
    await expect(
      handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.bindAndAdoptAsset)?.(
        {},
        {
          commandId: 'command-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          expectedWorkflowRevision: 2,
          assetId: 'asset-1',
          url: 'https://renderer.example/forbidden.png',
        },
      ),
    ).rejects.toThrow('unsupported fields')
    expect(bindAsset).not.toHaveBeenCalled()
  })

  it('acknowledges a Main-owned bind-and-adopt command without serializing its Run, Artifact, or Selection', async () => {
    const handlers = new Map<string, Handler>()
    const workflow = Object.freeze({
      id: 'workflow-1',
      revision: 3,
    })
    const adoption = Object.freeze({
      workflow,
      run: { id: 'run-1' },
      artifact: { id: 'artifact-1' },
      selection: { id: 'selection-1' },
    })
    const bindAsset = vi.fn(async () => adoption)
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start: vi.fn() } as never,
      assetAdoption: { bindAsset } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })

    await expect(
      handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.bindAndAdoptAsset)?.(
        {},
        {
          commandId: 'command-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          expectedWorkflowRevision: 2,
          assetId: 'asset-1',
        },
      ),
    ).resolves.toEqual({
      ok: true,
      workflowId: 'workflow-1',
      workflowRevision: 3,
      nodeId: 'image-1',
      assetId: 'asset-1',
    })
    expect(bindAsset).toHaveBeenCalledWith({
      commandId: 'command-1',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 2,
      assetId: 'asset-1',
    })
  })

  it('returns a stable business failure instead of relying on Electron Error serialization', async () => {
    const handlers = new Map<string, Handler>()
    const bindAsset = vi.fn(async () => Promise.reject(new CanvasAssetBindingError('asset_type_mismatch')))
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start: vi.fn() } as never,
      assetAdoption: { bindAsset } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })

    await expect(
      handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.bindAndAdoptAsset)?.(
        {},
        {
          commandId: 'command-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          expectedWorkflowRevision: 2,
          assetId: 'asset-1',
        },
      ),
    ).resolves.toEqual({ ok: false, code: 'asset_type_mismatch' })
  })

  it('returns the precise Main metadata failure code without exposing resolver details', async () => {
    const handlers = new Map<string, Handler>()
    const bindAsset = vi.fn(async () => Promise.reject(new CanvasAssetBindingError('asset_metadata_unavailable')))
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start: vi.fn() } as never,
      assetAdoption: { bindAsset } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })

    await expect(
      handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.bindAndAdoptAsset)?.(
        {},
        {
          commandId: 'command-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          expectedWorkflowRevision: 2,
          assetId: 'asset-1',
        },
      ),
    ).resolves.toEqual({ ok: false, code: 'asset_metadata_unavailable' })
  })

  it('returns a generic safe failure for an unexpected Main error', async () => {
    const handlers = new Map<string, Handler>()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const bindAsset = vi.fn(async () => Promise.reject(new Error('https://private.example.test/path?token=unredacted')))
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start: vi.fn() } as never,
      assetAdoption: { bindAsset } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })

    await expect(
      handlers.get(CANVAS_NODE_GENERATION_IPC_CHANNELS.bindAndAdoptAsset)?.(
        {},
        {
          commandId: 'command-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          expectedWorkflowRevision: 2,
          assetId: 'asset-1',
        },
      ),
    ).resolves.toEqual({ ok: false, code: 'asset_identity_invalid' })
    expect(log).toHaveBeenCalledWith('[canvas asset binding] unexpected bind-and-adopt failure', {
      name: 'Error',
      message: '[REDACTED_URL]',
    })
  })

  it('accepts a strictly identity-only detach command and returns only the authoritative workflow acknowledgement', async () => {
    const handlers = new Map<string, Handler>()
    const detach = vi.fn(async () => ({ workflow: { id: 'workflow-1', revision: 4 } }))
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start: vi.fn() } as never,
      assetAdoption: { bindAsset: vi.fn(), detach } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })
    const detachHandler = handlers.get('video-tool:canvas-node-generation-detach-asset')
    expect(detachHandler).toBeTypeOf('function')

    await expect(
      detachHandler?.(
        {},
        {
          commandId: 'detach-command-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          expectedWorkflowRevision: 3,
          expectedAssetId: 'asset-1',
        },
      ),
    ).resolves.toEqual({
      ok: true,
      workflowId: 'workflow-1',
      workflowRevision: 4,
      nodeId: 'image-1',
      assetId: 'asset-1',
    })
    expect(detach).toHaveBeenCalledWith({
      commandId: 'detach-command-1',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 3,
      expectedAssetId: 'asset-1',
    })
  })

  it('rejects every renderer-supplied detach locator or selection field before Main adoption', async () => {
    const handlers = new Map<string, Handler>()
    const detach = vi.fn()
    registerCanvasNodeGenerationIpc({
      application: { preflight: vi.fn(), start: vi.fn() } as never,
      assetAdoption: { bindAsset: vi.fn(), detach } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })
    const detachHandler = handlers.get('video-tool:canvas-node-generation-detach-asset')
    await expect(
      detachHandler?.(
        {},
        {
          commandId: 'detach-command-1',
          workflowId: 'workflow-1',
          nodeId: 'image-1',
          expectedWorkflowRevision: 3,
          expectedAssetId: 'asset-1',
          artifactId: 'forbidden-artifact',
        },
      ),
    ).rejects.toThrow('unsupported fields')
    expect(detach).not.toHaveBeenCalled()
  })
})
