import { describe, expect, it } from 'vitest'
import { createPrimaryWorkflow, validateWorkflowDocument, type WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import type { PortableRuntimeBindingHint } from '../../../shared/workbench/portableProject'
import { portableModelHint, portableStandardModelName, restorePortableModelBindings } from './PortableProjectModelBindings'

const fixture = () => {
  const workflow = createPrimaryWorkflow('binding-test')
  workflow.nodes = workflow.nodes.filter(node => node.type === 'video_generation')
  workflow.edges = []
  const node = workflow.nodes[0]!
  if (node.type !== 'video_generation') throw Error('fixture')
  node.data.model = ''
  node.data.modelConfigId = ''
  node.data.generationMode = 'edit'
  node.data.functionMode = 'video_editor'
  const hint = { nodeId: node.id, mediaKind: 'video' as const, modelLabel: 'Doubao-Seedance-2.5', requiredCapabilities: ['video-edit'] }
  const catalog = {
    version: 5, providerProfiles: [{ id: 'local-profile', enabled: true }], providerConnections: [{ id: 'local-connection', providerProfileId: 'local-profile', enabled: true }],
    mediaModelConfigs: [{ id: 'local-model', providerConnectionId: 'local-connection', mediaKind: 'video', upstreamModel: 'doubao-seedance-2-5-260628', adapterId: 'volcengine.seedance', enabled: true, buildStatus: { state: 'supported' } }],
    retiredModelBindings: [], defaults: { defaultVideoModelId: 'unrelated-global-default' },
  } as unknown as ProviderConfigurationV5RuntimeCatalogPublicDto
  return { workflow, node, hint, catalog }
}
const imageFixture = (adapterId = 'minimax.images', upstreamModel = 'image-01') => {
  const workflow = createPrimaryWorkflow('image-binding-test')
  const node: WorkflowImageGenerationNode = {
    id: 'image-node', type: 'image_generation', position: { x: 0, y: 0 },
    data: { label: 'Image', prompt: 'Draw', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'generate' },
  }
  workflow.nodes = [node]
  workflow.edges = []
  const base = fixture().catalog
  const catalog = { ...base, mediaModelConfigs: [{
    ...base.mediaModelConfigs[0]!, mediaKind: 'image' as const, upstreamModel, adapterId,
    capabilityValues: { textToImage: true, referenceImage: adapterId !== 'minimax.images', maskedEdit: adapterId === 'openai.images' },
  }] }
  const hint: PortableRuntimeBindingHint = { nodeId: node.id, mediaKind: 'image', modelLabel: portableStandardModelName(upstreamModel), requiredCapabilities: ['image-generation'] }
  const asset = { assetId: 'reference-asset', assetUrl: 'hoodmagic-media://artifact/reference-asset', name: 'Reference', status: 'Active' as const, namespace: 'public' as const }
  return { workflow, node, catalog, hint, asset }
}
describe('portable model name survives an unbound import', () => {
  it('keeps a retired binding unbound even when the destination has one same-name official model', () => {
    const f = fixture(), data = createDefaultVideoToolData()
    f.node.data.modelConfigId = 'retired-moyu'
    data.providerConfigurationV5 = { ...data.providerConfigurationV5!, retiredModelBindings: [{
      modelConfigId: 'retired-moyu', mediaKind: 'video', retiredProtocol: 'moyu.video', label: 'Saved model',
      retiredAtDataVersion: 5, reasonCode: 'model_protocol_retired',
    }] }
    const hint = portableModelHint(f.node, data, f.hint)!
    expect(hint.requiredCapabilities).toContain('model-retired')
    f.node.data.modelConfigId = ''
    expect(restorePortableModelBindings(f.workflow, [hint], f.catalog)).toEqual(f.workflow)
    expect(portableModelHint(f.node, createDefaultVideoToolData(), hint)?.requiredCapabilities).toContain('model-retired')
  })
  it('uses a matching fallback standard name when no local model is configured', () => {
    const f = fixture(), data = createDefaultVideoToolData()
    expect(portableModelHint(f.node, data, f.hint)).toEqual(f.hint)
  })
  it('prefers a newly configured upstream model over the imported fallback and local alias', () => {
    const f = fixture(), data = createDefaultVideoToolData()
    f.node.data.modelConfigId = 'new-local-model'
    f.node.data.model = 'My renamed model'
    data.providerConfigurationV5 = { ...data.providerConfigurationV5!, mediaModelConfigs: [{
      id: 'new-local-model', providerConnectionId: 'local-connection', mediaKind: 'video', label: 'My renamed model',
      upstreamModel: 'doubao-seedance-2-0-fast-260128', adapterId: 'volcengine.seedance', contractVersion: 1,
      capabilitySchemaId: 'capability.volcengine.seedance.v1', capabilityValues: {}, enabled: true,
    }] }
    expect(portableModelHint(f.node, data, f.hint)?.modelLabel).toBe('Doubao-Seedance-2.0-fast')
  })
  it('uses verified fallback before a stale legacy display name and derives the current operation', () => {
    const f = fixture(), data = createDefaultVideoToolData()
    f.node.data.model = 'Old local alias'
    f.node.data.generationMode = 'extend'
    f.node.data.functionMode = 'video_extender'
    expect(portableModelHint(f.node, data, f.hint)).toEqual({
      ...f.hint, requiredCapabilities: ['video-extend'],
    })
  })
  it('does not borrow a name from another node or media kind', () => {
    const f = fixture(), data = createDefaultVideoToolData()
    for (const hint of [{ ...f.hint, nodeId: 'other-node' }, { ...f.hint, mediaKind: 'image' as const }]) {
      expect(portableModelHint(f.node, data, hint)?.modelLabel).toBeUndefined()
    }
  })
  it('normalizes known upstream fallback names and keeps unknown product suffixes', () => {
    const f = fixture(), data = createDefaultVideoToolData()
    expect(portableModelHint(f.node, data, { ...f.hint, modelLabel: 'doubao-seedance-2-5-260628' })?.modelLabel).toBe('Doubao-Seedance-2.5')
    expect(portableModelHint(f.node, data, { ...f.hint, modelLabel: 'unknown-video-261010' })?.modelLabel).toBe('unknown-video-261010')
    expect(portableModelHint(f.node, data, { ...f.hint, modelLabel: 'model_opaque_local_identity' })?.modelLabel).toBeUndefined()
  })
})
describe('portable model intent restores through the local catalog', () => {
  it('binds a unique exact standard model and operation without mutating the catalog or default', () => {
    const f = fixture(), before = structuredClone(f.catalog)
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'local-model', model: 'doubao-seedance-2-5-260628' })
    expect(f.catalog).toEqual(before)
    expect(f.node.data.modelConfigId).toBe('')
  })
  it('keeps an editable unbound graph when absent, ambiguous, disabled or another version', () => {
    const f = fixture()
    const absent = { ...f.catalog, mediaModelConfigs: [] }
    const ambiguous = { ...f.catalog, mediaModelConfigs: [...f.catalog.mediaModelConfigs, { ...f.catalog.mediaModelConfigs[0]!, id: 'second' }] }
    const disabled = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, enabled: false }] }
    const otherVersion = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, upstreamModel: 'doubao-seedance-2-0-260128' }] }
    for (const catalog of [undefined, absent, ambiguous, disabled, otherVersion]) expect(restorePortableModelBindings(f.workflow, [f.hint], catalog)).toEqual(f.workflow)
  })
  it('preserves fast/mini identities and never trims arbitrary unknown suffixes', () => {
    expect(portableStandardModelName('doubao-seedance-2-0-fast-260128')).toBe('Doubao-Seedance-2.0-fast')
    expect(portableStandardModelName('doubao-seedance-2-0-mini-260615')).toBe('Doubao-Seedance-2.0-mini')
    expect(portableStandardModelName('unknown-video-261010')).toBe('unknown-video-261010')
  })
})
describe('portable image binding respects actual operation inputs', () => {
  it('binds a plain generation node to MiniMax image-01 without changing defaults', () => {
    const f = imageFixture(), before = structuredClone(f.catalog)
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'local-model', providerProfileId: 'local-profile' })
    expect(f.catalog).toEqual(before)
    expect(f.node.data.modelConfigId).toBe('')
  })
  it.each(['edge', 'retained', 'source', 'invocation', 'editor'] as const)('keeps MiniMax unbound for an image reference in %s', (kind) => {
    const f = imageFixture()
    if (kind === 'edge') {
      f.workflow.nodes.push({ id: 'reference-node', type: 'image_asset', position: { x: 0, y: 0 }, data: f.asset })
      f.workflow.edges.push({ id: 'image-edge', sourceNodeId: 'reference-node', sourceHandle: 'image', targetNodeId: f.node.id, targetHandle: 'referenceImages', order: 0 })
    } else if (kind === 'retained') f.node.data.imageReferenceAssets = [{ ...f.asset, mediaType: 'Image' }]
    else if (kind === 'source') f.node.data.sourceAsset = f.asset
    else if (kind === 'invocation') f.node.data.invocationInputs = [{ kind: 'asset', assetId: f.asset.assetId, role: 'image', order: 0, contentIdentity: `sha256:${'a'.repeat(64)}` }]
    else f.node.data.functionMode = 'image_editor'
    const before = structuredClone(f.workflow)
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog)).toEqual(before)
  })
  it('binds a reviewed reference-capable model for retained image inputs', () => {
    const f = imageFixture('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628')
    f.node.data.imageReferenceAssets = [{ ...f.asset, mediaType: 'Image' }]
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'local-model', providerProfileId: 'local-profile' })
  })
  it('does not bind when the local model configuration disables references', () => {
    const f = imageFixture('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628')
    f.node.data.sourceAsset = f.asset
    const catalog = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, capabilityValues: { referenceImage: false } }] }
    expect(restorePortableModelBindings(f.workflow, [f.hint], catalog)).toEqual(f.workflow)
  })
  it('binds only the unique reference-compatible configuration among same-name candidates', () => {
    const f = imageFixture('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628')
    f.node.data.sourceAsset = f.asset
    const catalog = { ...f.catalog, mediaModelConfigs: [
      { ...f.catalog.mediaModelConfigs[0]!, capabilityValues: { referenceImage: false } },
      { ...f.catalog.mediaModelConfigs[0]!, id: 'reference-capable-model' },
    ] }
    expect(restorePortableModelBindings(f.workflow, [f.hint], catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'reference-capable-model' })
  })
  it('keeps plain generation unbound when the configured model disables text-to-image', () => {
    const f = imageFixture()
    const catalog = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, capabilityValues: { textToImage: false, referenceImage: false } }] }
    expect(restorePortableModelBindings(f.workflow, [f.hint], catalog)).toEqual(f.workflow)
  })
  it('checks masked editing capability even if a portable hint advertises plain generation', () => {
    const f = imageFixture('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628')
    f.node.data.invocationInputs = [{ kind: 'asset', assetId: f.asset.assetId, role: 'mask', order: 0, contentIdentity: `sha256:${'a'.repeat(64)}` }]
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog)).toEqual(f.workflow)
  })
  it('requires the local masked-edit switch as well as adapter capability', () => {
    const f = imageFixture('openai.images', 'gpt-image-2')
    f.node.data.functionMode = 'image_editor'
    f.node.data.invocationInputs = [
      { kind: 'asset', assetId: f.asset.assetId, role: 'image', order: 0, contentIdentity: `sha256:${'a'.repeat(64)}` },
      { kind: 'asset', assetId: 'mask-asset', role: 'mask', order: 1, contentIdentity: `sha256:${'b'.repeat(64)}` },
    ]
    expect(validateWorkflowDocument(f.workflow)).toEqual({ ok: true })
    const catalog = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, capabilityValues: { referenceImage: true, maskedEdit: false } }] }
    expect(restorePortableModelBindings(f.workflow, [f.hint], catalog)).toEqual(f.workflow)
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'local-model' })
  })
  it.each(['edge', 'retained', 'invocation'] as const)('checks the adapter reference limit for %s inputs', (kind) => {
    const f = imageFixture('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628')
    const assets = Array.from({ length: 11 }, (_, index) => ({ ...f.asset, assetId: `reference-${index}` }))
    if (kind === 'edge') {
      for (const [index, asset] of assets.entries()) {
        const sourceNodeId = `source-${index}`
        f.workflow.nodes.push({ id: sourceNodeId, type: 'image_asset', position: { x: 0, y: 0 }, data: asset })
        f.workflow.edges.push({ id: `edge-${index}`, sourceNodeId, sourceHandle: 'image', targetNodeId: f.node.id, targetHandle: 'referenceImages', order: index })
      }
    } else if (kind === 'retained') f.node.data.imageReferenceAssets = assets.map(asset => ({ ...asset, mediaType: 'Image' }))
    else f.node.data.invocationInputs = assets.map((asset, order) => ({ kind: 'asset', assetId: asset.assetId, role: 'image', order, contentIdentity: `sha256:${order.toString(16).padStart(64, '0')}` }))
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog)).toEqual(f.workflow)
    if (kind === 'edge') f.workflow.edges.pop()
    else if (kind === 'retained') f.node.data.imageReferenceAssets = f.node.data.imageReferenceAssets!.slice(0, 10)
    else f.node.data.invocationInputs = f.node.data.invocationInputs!.slice(0, 1) // Invocation schema permits one image and an optional mask.
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'local-model' })
  })
  it('counts combined reference channels while avoiding an asset mirrored by an edge', () => {
    const f = imageFixture('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628')
    const assets = Array.from({ length: 10 }, (_, index) => ({ ...f.asset, assetId: `reference-${index}` }))
    f.node.data.imageReferenceAssets = assets.map(asset => ({ ...asset, mediaType: 'Image' }))
    f.node.data.sourceAsset = assets[0]!
    f.workflow.nodes.push({ id: 'reference-node', type: 'image_asset', position: { x: 0, y: 0 }, data: assets[0]! })
    f.workflow.edges.push({ id: 'reference-edge', sourceNodeId: 'reference-node', sourceHandle: 'image', targetNodeId: f.node.id, targetHandle: 'referenceImages', order: 0 })
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'local-model' })
    f.node.data.invocationInputs = [{ kind: 'asset', assetId: 'extra-reference', role: 'image', order: 0, contentIdentity: `sha256:${'a'.repeat(64)}` }]
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog)).toEqual(f.workflow)
  })
  it('does not treat a prompt edge or another node image edge as a reference', () => {
    const f = imageFixture()
    f.workflow.nodes.push({ id: 'prompt-node', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Prompt', text: 'Draw' } })
    f.workflow.edges = [
      { id: 'prompt-edge', sourceNodeId: 'prompt-node', sourceHandle: 'text', targetNodeId: f.node.id, targetHandle: 'prompt', order: 0 },
      { id: 'other-edge', sourceNodeId: f.node.id, sourceHandle: 'image', targetNodeId: 'another-image-node', targetHandle: 'referenceImages', order: 0 },
    ]
    f.node.data.imageReferenceAssets = []
    f.node.data.invocationInputs = []
    expect(restorePortableModelBindings(f.workflow, [f.hint], f.catalog).nodes[0]!.data).toMatchObject({ modelConfigId: 'local-model' })
  })
  it('does not bind an image node using a video hint with a matching model name', () => {
    const f = imageFixture()
    const catalog = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, mediaKind: 'video' as const }] }
    expect(restorePortableModelBindings(f.workflow, [{ ...f.hint, mediaKind: 'video' }], catalog)).toEqual(f.workflow)
  })
})

describe('portable video binding preserves whole-document validity', () => {
  it.each(['reference', 'edit', 'extend'] as const)('binds the reviewed provider/model pair for %s', mode => {
    const f = fixture()
    delete f.node.data.model
    f.node.data.generationMode = mode
    f.node.data.functionMode = mode === 'edit' ? 'video_editor' : mode === 'extend' ? 'video_extender' : 'generate'
    f.node.data.ratio = 'adaptive'
    f.node.data.duration = mode === 'edit' ? -1 : 5
    expect(validateWorkflowDocument(f.workflow)).toEqual({ ok: true })
    const rebound = restorePortableModelBindings(f.workflow, [f.hint], f.catalog)
    expect(rebound.nodes[0]!.data).toMatchObject({ provider: 'volcengine', model: 'doubao-seedance-2-5-260628', modelConfigId: 'local-model' })
    expect(validateWorkflowDocument(rebound)).toEqual({ ok: true })
  })
  it('retains original intent if the local catalog is malformed or a rebound node would be invalid', () => {
    const f = fixture(), before = structuredClone(f.workflow)
    const malformed = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, buildStatus: undefined }] } as unknown as ProviderConfigurationV5RuntimeCatalogPublicDto
    const badIdentity = { ...f.catalog, mediaModelConfigs: [{ ...f.catalog.mediaModelConfigs[0]!, id: 'x'.repeat(257) }] }
    for (const catalog of [malformed, badIdentity]) expect(restorePortableModelBindings(f.workflow, [f.hint], catalog)).toEqual(before)
  })
  it('leaves unknown adapter identities unbound instead of guessing a provider', () => {
    const f = fixture()
    delete f.node.data.model
    const catalog = { ...f.catalog, mediaModelConfigs: f.catalog.mediaModelConfigs.map(model => ({ ...model, adapterId: 'future.video' })) }
    expect(restorePortableModelBindings(f.workflow, [f.hint], catalog)).toEqual(f.workflow)
  })
})
