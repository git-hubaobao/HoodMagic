import { describe, expect, it, vi } from 'vitest'
import { compileCanvasGraphGenerationInput, createPrimaryWorkflow, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { validateCanvasReferenceChanges } from './CanvasReferenceValidation'
import type { CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'

const hash = `sha256:${'a'.repeat(64)}`
const fixture = () => {
  const current: WorkflowDocument = { ...createPrimaryWorkflow('reference-admission'), nodes: [{ id: 'source', type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: 'asset-A', assetUrl: 'hoodmagic-media://asset/asset-A', name: 'A', status: 'Active', namespace: 'hoodmagic' } }, ...createPrimaryWorkflow('reference-admission').nodes], edges: [] }
  const next = { ...current, edges: [{ id: 'edge', sourceNodeId: 'source', targetNodeId: 'video-1', sourceHandle: 'image' as const, targetHandle: 'referenceImages' as const, order: 0, binding: { mode: 'asset' as const, sourceNodeId: 'source', assetId: 'asset-A' } }] }
  const dependencies = { getRun: vi.fn(), getArtifacts: vi.fn(), getAsset: vi.fn(async () => ({ id: 'asset-A', status: 'Active', assetType: 'Image' })), verifyAssetIdentity: vi.fn(async () => hash), verifyArtifactIdentity: vi.fn(async () => hash) } as unknown as CanvasFrameInputValidationDependencies
  return { current, next, dependencies }
}

const placeholderFixture = (kind: 'image' | 'video' | 'audio') => {
  const f = fixture()
  const source = { id: 'source', type: `${kind}_asset`, position: { x: 0, y: 0 }, data: {
    placeholder: true, assetId: 'empty-upload-slot', assetUrl: '', name: '待上传原件', status: 'Unknown', namespace: 'hoodmagic',
  } } as WorkflowNode
  const target: WorkflowNode = { id: 'target', type: 'image_generation', position: { x: 400, y: 0 }, data: {
    label: 'Image edit', providerProfileId: 'profile', modelConfigId: 'model', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, prompt: 'Edit the original', functionMode: 'image_editor',
  } }
  const current: WorkflowDocument = { ...f.current, nodes: [source, target], edges: [] }
  const next: WorkflowDocument = { ...current, edges: [{ id: 'edge', sourceNodeId: source.id, sourceHandle: kind,
    targetNodeId: target.id, targetHandle: kind === 'image' ? 'referenceImages' : kind === 'video' ? 'referenceVideos' : 'referenceAudios', order: 0,
  }] }
  return { ...f, current, next }
}

describe('empty upload slots are draft topology, never original authority', () => {
  it.each(['image', 'video', 'audio'] as const)('saves an empty %s slot with implicit or own follow-active edge without reading originals', async kind => {
    const f = placeholderFixture(kind)
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).resolves.toBeUndefined()
    f.next.edges[0]!.binding = { mode: 'follow_active', sourceNodeId: 'source' }
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).resolves.toBeUndefined()
    expect(f.dependencies.getAsset).not.toHaveBeenCalled()
    expect(f.dependencies.verifyAssetIdentity).not.toHaveBeenCalled()
    expect(f.dependencies.getRun).not.toHaveBeenCalled()
  })

  it.each([
    { mode: 'asset', sourceNodeId: 'source', assetId: 'foreign-original' },
    { mode: 'pinned', sourceNodeId: 'source', runId: 'run', artifactId: 'artifact' },
    { mode: 'imported', sourceNodeId: 'source', snapshotId: 'snapshot', outputId: 'output' },
    { mode: 'follow_active', sourceNodeId: 'another-node' },
  ] as const)('rejects a placeholder with fixed or foreign binding $mode', async binding => {
    const f = placeholderFixture('image')
    f.next.edges[0]!.binding = binding
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).rejects.toMatchObject({ code: 'canvas_reference_invalid', committed: false })
    expect(f.dependencies.getAsset).not.toHaveBeenCalled()
  })

  it('rejects a forged placeholder URL or imported selection', async () => {
    const f = placeholderFixture('image'), source = f.next.nodes[0]!
    if (source.type !== 'image_asset') throw Error('fixture')
    source.data.assetUrl = 'https://example.invalid/foreign.png'
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).rejects.toMatchObject({ code: 'canvas_reference_invalid' })
    source.data.assetUrl = ''
    Object.assign(source, { importedSelection: { mode: 'pinned', snapshotId: 'foreign', outputId: 'foreign' } })
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).rejects.toMatchObject({ code: 'canvas_reference_invalid' })
    expect(f.dependencies.getAsset).not.toHaveBeenCalled()
  })

  it('still rejects generation from the saved empty reference even if a hash is supplied for its slot label', async () => {
    const f = placeholderFixture('image')
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).resolves.toBeUndefined()
    const result = compileCanvasGraphGenerationInput({ workflow: f.next, targetNodeId: 'target', selections: {}, candidates: {}, artifacts: {},
      staticAssetContentIdentities: { 'empty-upload-slot': hash },
      catalog: () => ({ providerId: 'profile', modelId: 'model', modelConfigId: 'model', outputMediaKind: 'image', acceptedInputMediaKinds: ['image'] }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) throw Error('An empty slot must not compile into a generation request')
    expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'missing_artifact', edgeId: 'edge' })]))
  })
})
describe('Main reference admission shared by drawing and picking', () => {
  it('only admits a restored old material through the exact Main prepared graph and still verifies its bytes', async () => {
    const f = fixture(), source = f.next.nodes[0]!
    if (source.type !== 'image_asset') throw Error('fixture')
    source.data.assetId = 'asset-B'
    const prepared = { nodes: structuredClone(f.next.nodes), edges: structuredClone(f.next.edges), missingAssetIds: [], missingOutputs: [] }
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies, prepared)).resolves.toBeUndefined()
    vi.mocked(f.dependencies.verifyAssetIdentity).mockResolvedValueOnce(undefined)
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies, prepared)).rejects.toThrow('unavailable')
    const changed = structuredClone(f.next)
    changed.edges[0]!.binding.assetId = 'foreign'
    await expect(validateCanvasReferenceChanges(f.current, changed, f.dependencies, prepared)).rejects.toThrow('belong')
  })
  it('restores explicitly declared missing originals only for the verified imported subgraph', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.getAsset).mockResolvedValue(undefined)
    const prepared = { nodes: structuredClone(f.next.nodes), edges: structuredClone(f.next.edges), missingAssetIds: ['asset-A'], missingOutputs: [] }
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies, prepared)).resolves.toBeUndefined()
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).rejects.toThrow('unavailable')
    const changed = structuredClone(f.next)
    changed.edges[0]!.id = 'different-edge'
    await expect(validateCanvasReferenceChanges(f.current, changed, f.dependencies, prepared)).rejects.toThrow('unavailable')
  })
  it('admits a verified exact asset and rejects another node asset before persistence', async () => {
    const f = fixture()
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).resolves.toBeUndefined()
    f.next.edges[0]!.binding.assetId = 'foreign-asset'
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).rejects.toThrow('belong')
  })
  it('does not allow an existing edge id to smuggle a different asset identity', async () => {
    const f = fixture(), next = structuredClone(f.next)
    next.edges[0]!.binding.assetId = 'foreign-asset'
    await expect(validateCanvasReferenceChanges(f.next, next, f.dependencies)).rejects.toThrow('belong')
  })
  it('rejects missing originals and mismatched media types', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.verifyAssetIdentity).mockResolvedValueOnce(undefined)
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).rejects.toThrow('unavailable')
    vi.mocked(f.dependencies.getAsset).mockResolvedValueOnce({ id: 'asset-A', status: 'Active', assetType: 'Video' } as never)
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.dependencies)).rejects.toThrow('media type')
  })
  it('keeps an unchanged pinned asset after source replacement without rebinding', async () => {
    const f = fixture()
    const changed = structuredClone(f.next)
    const source = changed.nodes[0]!
    if (source.type === 'image_asset') source.data.assetId = 'asset-B'
    await expect(validateCanvasReferenceChanges(f.next, changed, f.dependencies)).resolves.toBeUndefined()
    expect(f.dependencies.getAsset).not.toHaveBeenCalled()
    expect(changed.edges[0]!.binding.assetId).toBe('asset-A')
  })
  it('rejects a pinned artifact whose run belongs to another workflow', async () => {
    const f = fixture()
    const next: WorkflowDocument = { ...f.next, edges: [{ ...f.next.edges[0]!, binding: { mode: 'pinned', sourceNodeId: 'source', runId: 'run', artifactId: 'artifact' } }] }
    vi.mocked(f.dependencies.getRun).mockResolvedValue({ id: 'run', workflowId: 'foreign', nodeId: 'source', status: 'succeeded', mediaKind: 'image', artifactIds: ['artifact'] } as never)
    vi.mocked(f.dependencies.getArtifacts).mockResolvedValue([])
    await expect(validateCanvasReferenceChanges(f.current, next, f.dependencies)).rejects.toThrow('another source')
  })
})

it('inherits a fixed historical asset only from an already committed source binding', async () => {
  const f = fixture(), current = structuredClone(f.next)
  const source = current.nodes[0]!
  if (source.type !== 'image_asset') throw Error('fixture')
  source.data.assetId = 'asset-B'
  const next = structuredClone(current)
  next.edges.push({...next.edges[0]!, id: 'copied-edge'})
  await expect(validateCanvasReferenceChanges(current, next, f.dependencies)).resolves.toBeUndefined()
  await expect(validateCanvasReferenceChanges({...current, edges: []}, next, f.dependencies)).rejects.toThrow('belong')
  vi.mocked(f.dependencies.verifyAssetIdentity).mockResolvedValue(undefined)
  await expect(validateCanvasReferenceChanges(current, next, f.dependencies)).rejects.toThrow('unavailable')
})

it('accepts the explicit retained source asset on a legacy image generator only', async () => {
  const f = fixture(), next: WorkflowDocument = structuredClone(f.next)
  next.nodes[0] = {id: 'source', type: 'image_generation', position: {x: 0,y: 0}, data: {label: 'Legacy', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, sourceAsset: {assetId: 'asset-A', assetUrl: 'url', name: 'A', namespace: 'public', status: 'Active'}}}
  await expect(validateCanvasReferenceChanges(f.current, next, f.dependencies)).resolves.toBeUndefined()
})

it('rejects a pinned role mismatch instead of borrowing another output role', async () => {
  const f = fixture()
  const next: WorkflowDocument = {...f.next, edges: [{...f.next.edges[0]!, binding: {mode: 'pinned', sourceNodeId: 'source', runId: 'run', artifactId: 'artifact', outputRole: 'last_frame'}}]}
  vi.mocked(f.dependencies.getRun).mockResolvedValue({id: 'run', workflowId: next.id, nodeId: 'source', mediaKind: 'image', status: 'succeeded', artifactIds: ['artifact']} as never)
  vi.mocked(f.dependencies.getArtifacts).mockResolvedValue([{id: 'artifact', runId: 'run', workflowId: next.id, nodeId: 'source', mediaKind: 'image', availability: 'available', role: 'primary', contentIdentity: hash}] as never)
  await expect(validateCanvasReferenceChanges(f.current, next, f.dependencies)).rejects.toThrow('another source')
})

it('locates a uniquely changed connection when model admission rejects its media budget', async () => {
  const f = fixture()
  const edge = f.next.edges[0]!
  const dependencies = {...f.dependencies, validateTargetReferences: vi.fn(async () => {
    throw Object.assign(new Error('Reference limit'), {code: 'canvas_reference_invalid', stage: 'reference_validation', nodeId: edge.targetNodeId, field: 'data.modelConfigId', committed: false})
  })}
  await expect(validateCanvasReferenceChanges(f.current, f.next, dependencies)).rejects.toMatchObject({
    code: 'canvas_reference_invalid', edgeId: edge.id, nodeId: edge.targetNodeId, field: `edges.${edge.id}.binding`, committed: false,
  })
})

it('does not attribute an ambiguous multi-connection rejection to an arbitrary edge', async () => {
  const f = fixture()
  f.next.edges.push({...f.next.edges[0]!, id: 'second-input'})
  const failure = Object.assign(new Error('Reference limit'), {code: 'canvas_reference_invalid', nodeId: f.next.edges[0]!.targetNodeId})
  const dependencies = {...f.dependencies, validateTargetReferences: vi.fn(async () => {throw failure})}
  await expect(validateCanvasReferenceChanges(f.current, f.next, dependencies)).rejects.toBe(failure)
  expect(failure).not.toHaveProperty('edgeId')
})
