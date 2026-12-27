import { createCanvasPrimaryWorkflow, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { nativeCanvasTestCatalog } from '../../main/creative/tools/NativeCanvasTestFixtures'
import { resolveGenerationCatalogCapability } from '../../main/features/generation/GenerationCatalogCapabilityResolver'
import { CanvasGenerationBindingResolver } from '../../main/features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../main/features/generation/canvas/CanvasGenerationPreflightService'
import { canvasVideoData, canvasVideoDefaults } from './canvasDefaults'

const defaults = canvasVideoDefaults(nativeCanvasTestCatalog)
const sourceAsset = {
  assetId: 'clip', assetUrl: 'hoodmagic-media://asset/clip', name: 'Clip', status: 'Active', namespace: 'hoodmagic',
} as const

async function preflight(data: WorkflowVideoGenerationNode['data']) {
  const node: WorkflowVideoGenerationNode = { id: 'draft', type: 'video_generation', position: { x: 0, y: 0 }, data }
  const workflow = { ...createCanvasPrimaryWorkflow('owner'), nodes: [node] }
  const before = structuredClone(workflow)
  const service = new CanvasGenerationPreflightService({
    getWorkflow: async () => workflow,
    bindings: new CanvasGenerationBindingResolver({ queries: { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn() } }),
    resolveCatalogCapability: async target => resolveGenerationCatalogCapability(target, {
      version: 5, defaults: {}, retiredModelBindings: [],
      providerProfiles: [{ id: 'profile', name: 'Fixture', providerDefinitionId: 'volcengine', enabled: true }],
      providerConnections: [{
        id: 'connection', providerProfileId: 'profile', slotId: 'generation', enabled: true,
        endpoint: { status: 'configured' }, credential: { fields: [], complete: true, usable: true },
        configurationStatus: { state: 'complete' },
      }],
      mediaModelConfigs: [{
        id: 'video', providerConnectionId: 'connection', mediaKind: 'video', label: 'Seedance', enabled: true,
        upstreamModel: 'doubao-seedance-2-5-260628', adapterId: 'volcengine.seedance', contractVersion: 1,
        capabilitySchemaId: 'capability.volcengine.seedance.v1', capabilityValues: { supportsOmniReference: true },
        buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' },
        connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' }, runtimeReadiness: { state: 'ready' },
      }],
    }),
    resolveStaticAssetContentIdentity: async ({ assetId }) => assetId === 'clip' ? `sha256:${'a'.repeat(64)}` : undefined,
    resolveAssetMediaKind: async ({ assetId }) => assetId === 'clip' ? 'video' : undefined,
  })
  const result = await service.preflight({ workflowId: workflow.id, nodeId: node.id, expectedWorkflowRevision: workflow.revision })
  expect(workflow).toStrictEqual(before)
  return result
}

describe('Canvas video draft defaults at Main preflight', () => {
  it('compiles a fresh prompt-only draft without legacy frame constraints', async () => {
    const data = canvasVideoData(defaults, 'Pan across the rooftops.')
    const result = await preflight(data)
    expect(result).toMatchObject({ ok: true, diagnostics: [], snapshot: { references: [] } })
    expect(data).toMatchObject({ modelConfigId: 'video', generationMode: 'reference' })
    expect(data).not.toHaveProperty('frameInputs')
    expect(data).not.toHaveProperty('primarySource')
  })

  it.each(['reference', 'edit'] as const)('compiles a new %s draft with the original video', async generationMode => {
    const data = canvasVideoData({
      ...defaults, generationMode, sourceAsset,
      ...(generationMode === 'edit' ? {
        functionMode: 'video_editor', ratio: 'adaptive', duration: -1, primarySource: { kind: 'asset', assetId: 'clip' },
      } : {}),
    }, 'Use warmer colors.')
    expect(data).not.toHaveProperty('frameInputs')
    expect(data.generationMode).toBe(generationMode)
    expect(await preflight(data)).toMatchObject({
      ok: true, snapshot: { references: [{ mediaKind: 'video', source: { kind: 'asset', assetId: 'clip' } }] },
    })
  })

  it.each(['first_frame', 'last_frame', 'first_last_frame'] as const)('keeps explicit %s drafts constrained', async generationMode => {
    const data = canvasVideoData({ ...defaults, generationMode }, 'Historical frame recipe')
    expect(data).toMatchObject({ generationMode, frameInputs: { version: 1, slots: [] } })
    expect(await preflight(data)).toMatchObject({ ok: false, diagnostics: [{ path: 'nodes.draft.data.frameInputs' }] })
  })

  it.each(['text_only', 'extend'] as const)('does not upgrade an explicit %s mode to reference', async generationMode => {
    const data = canvasVideoData({ ...defaults, generationMode }, 'Keep the old mode')
    expect(data.generationMode).toBe(generationMode)
    expect(data).not.toHaveProperty('frameInputs')
    expect(await preflight(data)).toMatchObject({
      ok: false, diagnostics: [{ code: 'invalid_request', path: 'nodes.draft.data.generationMode' }],
    })
  })

  it('does not replace a saved model binding with the available default', async () => {
    const saved = { ...canvasVideoData(defaults, 'Historical draft'), modelConfigId: 'unavailable' }
    expect(await preflight(saved)).toMatchObject({ ok: false, diagnostics: [{ code: 'model_unconfigured' }] })
  })

  it('does not reinterpret a saved empty frame envelope as an ordinary reference', async () => {
    const data = canvasVideoData({ ...defaults, generationMode: 'reference' }, 'Historical draft')
    const saved = { ...data, frameInputs: { version: 1 as const, slots: [] } }
    expect(await preflight(saved)).toMatchObject({
      ok: false, diagnostics: [{ code: 'invalid_request', path: 'nodes.draft.data.generationMode' }],
    })
  })
})
