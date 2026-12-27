import { createCanvasPrimaryWorkflow, type CanvasCommandResult } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/providerConfigurationV5Contracts'
import { canvasAudioDefaults, canvasImageDefaults, canvasTextDefaults, canvasVideoDefaults } from '../../../shared/nativeTools/canvasDefaults'
import { addAudioGenerationNode, addImageGenerationNode, addTextGenerationNode, addVideoGenerationNode } from '../../../renderer/src/workflow/canvasModelFactories'
import { validateCanvasImageEditorPreflight } from '../../features/generation/canvas/CanvasImageEditorPreflight'
import { createNativeCanvasNodes, verifyNativeCanvasCreationReceipt } from './NativeCanvasCreation'
import { nativeCanvasTestCatalog } from './NativeCanvasTestFixtures'

const point = { x: 10, y: 20 }

describe('shared native Canvas defaults and preparation', () => {
  it('persists explicit square dimensions instead of the smart landscape default and rejects unavailable tiers', () => {
    const catalog: ProviderRuntimeCatalogPublicDto = { ...nativeCanvasTestCatalog, models: nativeCanvasTestCatalog.models.map(model =>
      model.mediaKind !== 'image' ? model : { ...model, capabilities: { ...model.capabilities,
        defaultSize2k: '2048x1152', supportedSizes: ['2048x1152', '2048x2048'],
        sizeSelections: [
          { aspectRatio: 'smart', resolutionTier: '2k', size: '2048x1152', available: true, experimental: false, width: 2048, height: 1152 },
          { aspectRatio: '1:1', resolutionTier: '2k', size: '2048x2048', available: true, experimental: false, width: 2048, height: 2048 },
        ],
      } }) }
    const avatar = { key: 'cat', kind: 'image', position: point, aspectRatio: '1:1', prompt: '猫猫头像' } as const
    expect(createNativeCanvasNodes(catalog, [avatar], {imageAspect:'smart', imageResolution:'2k'})[0]?.data)
      .toMatchObject({ size: '2048x2048', aspectRatio:'1:1', resolutionTier:'2k', count:1 })
    expect(() => createNativeCanvasNodes(catalog, [{...avatar, resolutionTier:'4k'}])).toThrow('Unsupported image size')
    expect(() => createNativeCanvasNodes(catalog, [{...avatar, aspectRatio:'9:16'}])).toThrow('Unsupported image size')
  })
  it('honors a supported image preference and falls back as a unit for an unavailable size', () => {
    const catalog: ProviderRuntimeCatalogPublicDto = { ...nativeCanvasTestCatalog, models: nativeCanvasTestCatalog.models.map(model =>
      model.mediaKind !== 'image' ? model : { ...model, capabilities: { ...model.capabilities,
        supportedSizes: ['1536x2048', '4096x3072'],
        sizeSelections: [
          { aspectRatio: '4:3', resolutionTier: '4k', size: '4096x3072', available: true, experimental: false, width: 4096, height: 3072 },
          { aspectRatio: '3:4', resolutionTier: '4k', size: '3072x4096', available: false, experimental: false },
        ],
      } }) }
    const requests = [{ key: 'new', kind: 'image', position: point }] as const
    const supported = { imageAspect: '4:3', imageResolution: '4k' } as const
    expect(createNativeCanvasNodes(catalog, requests, supported)[0]?.data).toMatchObject({
      size: '4096x3072', resolutionTier: '4k', aspectRatio: '4:3', quality: 'high', outputFormat: 'webp',
    })
    expect(canvasImageDefaults(catalog, undefined, 'canvas', { ...supported, imageAspect: '3:4' })).toEqual(canvasImageDefaults(catalog))
  })
  it('uses exactly the human native construction for every media family', () => {
    const graph = createCanvasPrimaryWorkflow('owner', '2026-11-12T00:00:00Z')
    const manual = [
      addImageGenerationNode(graph, point, canvasImageDefaults(nativeCanvasTestCatalog)),
      addTextGenerationNode(graph, point, canvasTextDefaults(nativeCanvasTestCatalog)),
      addVideoGenerationNode(graph, point, canvasVideoDefaults(nativeCanvasTestCatalog)),
      addAudioGenerationNode(graph, point, canvasAudioDefaults(nativeCanvasTestCatalog)!),
    ].map(document => document.nodes[0]!)
    const prepared = createNativeCanvasNodes(nativeCanvasTestCatalog, ['image', 'text', 'video', 'audio'].map(kind => ({ key: kind, kind, position: point })) as Parameters<typeof createNativeCanvasNodes>[1])
    expect(prepared.map(node => node.data)).toEqual(manual.map(node => node.data))
    expect(prepared[0]).toMatchObject({ data: { modelConfigId: 'image', size: '1536x2048', quality: 'high', outputFormat: 'webp', functionMode: 'generate' } })
    expect(prepared[1]).toMatchObject({ data: { maxTokens: 4096 } })
    expect(prepared[2]).toMatchObject({ data: { modelConfigId: 'video', resolution: '480p', ratio: '16:9', duration: 6, generateAudio: false } })
    expect(prepared[3]).toMatchObject({ data: { parameterState: { schemaId: 'audio', values: {} } } })
  })
  it('keeps ordinary reference-image generation separate from mask editing', () => {
    const [ordinary] = createNativeCanvasNodes(nativeCanvasTestCatalog, [{ key: 'ordinary', kind: 'image', position: point, imageIntent: 'reference_image', prompt: 'A green background' }])
    if (ordinary?.type !== 'image_generation') throw new Error('Image node expected')
    const graph = { ...createCanvasPrimaryWorkflow('owner', '2026-11-12T00:00:00Z'), nodes: [ordinary] }
    expect(ordinary.data.functionMode).toBe('generate')
    expect(ordinary.data.imageEditorSource).toBeUndefined()
    expect(validateCanvasImageEditorPreflight({ workflow: graph, node: ordinary })).toBeUndefined()
    const editor = { ...ordinary, data: { ...ordinary.data, functionMode: 'image_editor' as const, imageEditorSource: { sourceNodeId: ordinary.id }, invocationInputs: [{ kind: 'asset' as const, role: 'image' as const, order: 0, assetId: 'original', contentIdentity: 'sha256:original' }] } }
    expect(validateCanvasImageEditorPreflight({ workflow: { ...graph, nodes: [editor] }, node: editor })).toMatchObject({ code: 'image_editor_mask_missing' })
  })
  it('rejects unavailable/wrong-family models before any command and does not guess a capability from its name', () => {
    expect(() => createNativeCanvasNodes(nativeCanvasTestCatalog, [{ key: 'x', kind: 'image', position: point, modelConfigId: 'video' }])).toThrow('modelConfigId')
    const noReference: ProviderRuntimeCatalogPublicDto = { ...nativeCanvasTestCatalog, models: nativeCanvasTestCatalog.models.map(model => model.mediaKind === 'image' ? { ...model, capabilities: { ...model.capabilities, referenceImage: false } } : model) }
    expect(() => createNativeCanvasNodes(noReference, [{ key: 'x', kind: 'image', position: point, imageIntent: 'reference_image' }])).toThrow('imageIntent')
    expect(() => createNativeCanvasNodes(nativeCanvasTestCatalog, [{ key: 'duplicate', kind: 'image', position: point }, { key: 'duplicate', kind: 'text', position: point }])).toThrow('key')
  })
  it('creates explicit unconfigured drafts and placeholder slots without inventing media originals', () => {
    const empty: ProviderRuntimeCatalogPublicDto = { schemaVersion: 1, models: [], retiredModels: [], defaults: {} }
    const nodes = createNativeCanvasNodes(empty, [{ key: 'slot', kind: 'image_slot', position: point }, { key: 'generator', kind: 'image', position: point, imageIntent: 'reference_image' }])
    expect(nodes[0]).toMatchObject({ type: 'image_asset', data: { placeholder: true, assetUrl: '', status: 'Unknown' } })
    expect(nodes[1]).toMatchObject({ type: 'image_generation', data: { modelConfigId: '', functionMode: 'generate' } })
  })
})


describe('native Canvas CREATE receipt verification', () => {
  const graph = createCanvasPrimaryWorkflow('owner', '2026-11-12T00:00:00Z')
  const request = { workflowId: graph.id, commandId: 'create-draft', expectedGraphRevision: 3 }
  const nodes = createNativeCanvasNodes(nativeCanvasTestCatalog, [
    { key: 'body', kind: 'text', position: point, documentText: 'Editable draft' },
    { key: 'video', kind: 'video', position: point, generationMode: 'reference', duration: 5 },
  ])
  const [oldBody, oldVideo] = nodes.map(node => ({ ...node, id: `old-${node.id}` }))
  const [newBody, newVideo] = nodes.map(node => ({ ...node, id: `new-${node.id}` }))
  const result: CanvasCommandResult = {
    commandId: request.commandId,
    graphRevision: 4,
    workflow: { ...graph, revision: 4, nodes: [oldBody!, oldVideo!, newBody!, newVideo!] },
    changedNodeIds: ['new-body', 'new-video'],
    changedEdgeIds: [],
    nodeIdentityAssignments: [
      { draftNodeId: 'body', permanentNodeId: 'new-body' },
      { draftNodeId: 'video', permanentNodeId: 'new-video' },
    ],
    duplicate: false,
  }

  it('does not accept matching old nodes when a newly assigned node is missing or has the wrong body', () => {
    expect(verifyNativeCanvasCreationReceipt(result, request, nodes)).toBe(result)
    const missing = { ...result, workflow: { ...result.workflow, nodes: [oldBody!, oldVideo!, newVideo!] } }
    const wrong = {
      ...result,
      workflow: {
        ...result.workflow,
        nodes: result.workflow.nodes.map(node => node.id === 'new-body' && node.type === 'text_generation'
          ? { ...node, data: { ...node.data, documentText: '' } }
          : node),
      },
    }
    for (const invalid of [missing, wrong]) {
      expect(() => verifyNativeCanvasCreationReceipt(invalid, request, nodes)).toThrow('Reconcile the same operation')
    }
  })

  it('replays the original assignments without treating later user edits as the original receipt', () => {
    const workflow = { ...result.workflow, revision: 5, nodes: [oldBody!, oldVideo!] }
    const replay = { ...result, workflow, duplicate: true }
    expect(verifyNativeCanvasCreationReceipt(replay, request, nodes).nodeIdentityAssignments).toEqual(result.nodeIdentityAssignments)
    expect(() => verifyNativeCanvasCreationReceipt({ ...replay, duplicate: false }, request, nodes)).toThrow('Reconcile the same operation')
  })
})

it.each(['first_frame','first_last_frame','last_frame','text_only','extend'])('rejects an archived %s mode even when bypassing the tool schema',generationMode=>{
  expect(()=>createNativeCanvasNodes(nativeCanvasTestCatalog,[{ key:'video', kind:'video', position:point, generationMode } as never])).toThrow(/reference or edit/)
})
