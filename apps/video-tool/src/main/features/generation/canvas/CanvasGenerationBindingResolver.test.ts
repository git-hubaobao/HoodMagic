import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { AssetItem, WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { CanvasGenerationBindingResolver } from './CanvasGenerationBindingResolver'

const workflow = (binding: WorkflowDocument['edges'][number]['binding']): WorkflowDocument =>
  ({
    id: 'workflow-1',
    projectId: 'project-1',
    revision: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    nodes: [
      {
        id: 'text-1',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: { label: 'A', prompt: 'A', providerId: 'p', model: 'm', temperature: 1, maxTokens: 20 },
      },
      {
        id: 'image-1',
        type: 'image_generation',
        position: { x: 100, y: 0 },
        data: {
          label: 'B',
          prompt: 'B',
          providerProfileId: 'p',
          modelConfigId: 'm',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
    ],
    edges: [
      {
        id: 'edge-1',
        sourceNodeId: 'text-1',
        targetNodeId: 'image-1',
        sourceHandle: 'text',
        targetHandle: 'prompt',
        order: 0,
        binding,
      },
    ],
  }) as unknown as WorkflowDocument

const run = (id: string): GenerationRun => ({
  id,
  commandId: `command-${id}`,
  commandFingerprint: 'fingerprint',
  workflowId: 'workflow-1',
  nodeId: 'text-1',
  mediaKind: 'text',
  status: 'succeeded',
  revision: 1,
  submissionSequence: 1,
  inputSnapshot: { prompt: 'A' },
  configurationSnapshot: { providerId: 'p', model: 'm', temperature: 1, maxTokens: 20 },
  submittedBy: 'user',
  expectedNodeRevision: 2,
  artifactIds: ['artifact-1'],
  acceptedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:01.000Z',
})

const artifact: GenerationArtifact = {
  id: 'artifact-1',
  runId: 'run-1',
  workflowId: 'workflow-1',
  nodeId: 'text-1',
  mediaKind: 'text',
  role: 'text',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'inline_text', text: 'authoritative output' },
  contentIdentity: 'sha256:text-1',
  metadata: {},
  createdAt: '2026-01-01T00:00:01.000Z',
}

const hash = 'a'.repeat(64)

const uploadedImageWorkflow = (): WorkflowDocument =>
  ({
    id: 'workflow-1',
    projectId: 'project-1',
    revision: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    nodes: [
      {
        id: 'image-source',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Source',
          prompt: 'source',
          providerProfileId: 'p',
          modelConfigId: 'm',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
          sourceAsset: {
            assetId: 'asset-uploaded-image',
            assetUrl: 'https://assets.example.test/uploaded.png',
            name: 'uploaded.png',
            status: 'Active',
            namespace: 'hoodmagic',
          },
        },
      },
      {
        id: 'image-target',
        type: 'image_generation',
        position: { x: 100, y: 0 },
        data: {
          label: 'Target',
          prompt: 'target',
          providerProfileId: 'p',
          modelConfigId: 'm',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
    ],
    edges: [
      {
        id: 'edge-uploaded-image',
        sourceNodeId: 'image-source',
        targetNodeId: 'image-target',
        sourceHandle: 'image',
        targetHandle: 'referenceImages',
        order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'image-source' },
      },
    ],
  }) as unknown as WorkflowDocument

const uploadedImageRun = (): GenerationRun => ({
  id: 'run-uploaded-image',
  commandId: 'command-uploaded-image',
  commandFingerprint: 'fingerprint-uploaded-image',
  workflowId: 'workflow-1',
  nodeId: 'image-source',
  mediaKind: 'image',
  purpose: 'asset_adoption',
  status: 'succeeded',
  revision: 1,
  submissionSequence: 1,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 2,
  artifactIds: ['artifact-uploaded-image'],
  acceptedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:01.000Z',
})

const uploadedImageArtifact = (): GenerationArtifact => ({
  id: 'artifact-uploaded-image',
  runId: 'run-uploaded-image',
  workflowId: 'workflow-1',
  nodeId: 'image-source',
  mediaKind: 'image',
  origin: 'uploaded_asset',
  role: 'uploaded_asset',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'remote_reference', url: 'https://assets.example.test/uploaded.png' },
  contentIdentity: `sha256:${hash}`,
  metadata: { assetId: 'asset-uploaded-image', assetType: 'Image', mimeType: 'image/png', sizeBytes: 42 },
  createdAt: '2026-01-01T00:00:01.000Z',
  remoteAssetLinks: [],
})

const uploadedImageAsset = (): AssetItem => ({
  id: 'asset-uploaded-image',
  name: 'uploaded.png',
  assetUrl: 'https://assets.example.test/uploaded.png',
  assetType: 'Image',
  status: 'Active',
  sourceType: 'remote',
  libraryKind: 'public_url',
  contentHash: hash,
  mimeType: 'image/png',
  sizeBytes: 42,
})

describe('CanvasGenerationBindingResolver', () => {
  it('returns only the exact active source after controlled original proof; refuses sibling, missing and raced selections', async () => {
    const graph = uploadedImageWorkflow(), local = { ...uploadedImageArtifact(), locator: { kind: 'controlled_local' as const, url: 'hoodmagic-image://artifact/fixture' } }
    const selection = { workflowId: graph.id, nodeId: 'image-source', policy: 'pinned', revision: 1,
      availability: 'available', runId: local.runId, artifactId: local.id } as GenerationSelection
    const getSelection = vi.fn(async () => selection), getRun = vi.fn(async () => uploadedImageRun())
    const getArtifacts = vi.fn(async () => [local]), verifyOriginal = vi.fn(async () => true)
    const resolver = new CanvasGenerationBindingResolver({ queries: { getSelection, getRun, getArtifacts } })
    expect(await resolver.resolveSelectedImageArtifact(graph, 'image-source', verifyOriginal)).toMatchObject({
      sourceNodeId: 'image-source', runId: local.runId, artifactId: local.id, contentIdentity: local.contentIdentity, locatorKind: 'controlled_local',
    })
    expect(verifyOriginal).toHaveBeenCalledOnce()
    expect(getArtifacts).toHaveBeenCalledWith(local.runId)
    expect(getSelection).toHaveBeenCalledTimes(2)
    verifyOriginal.mockResolvedValueOnce(false)
    expect(await resolver.resolveSelectedImageArtifact(graph, 'image-source', verifyOriginal)).toBeUndefined()
    const calls = verifyOriginal.mock.calls.length
    expect(await resolver.resolveSelectedImageArtifact(graph, 'image-target', verifyOriginal)).toBeUndefined()
    getArtifacts.mockResolvedValueOnce([])
    expect(await resolver.resolveSelectedImageArtifact(graph, 'image-source', verifyOriginal)).toBeUndefined()
    expect(verifyOriginal).toHaveBeenCalledTimes(calls)
    getSelection.mockResolvedValueOnce(selection).mockResolvedValueOnce({ ...selection, revision: 2 })
    expect(await resolver.resolveSelectedImageArtifact(graph, 'image-source', verifyOriginal)).toBeUndefined()
  })

  it('resolves a pinned historical output after its owner converts to an asset node', async () => {
    const current = uploadedImageWorkflow()
    const original = uploadedImageArtifact()
    current.nodes[0] = {
      id: 'image-source',
      type: 'image_asset',
      position: { x: 0, y: 0 },
      data: {
        assetId: 'replacement',
        assetUrl: 'hoodmagic-media://asset/replacement',
        name: 'Source',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    }
    current.edges[0]!.binding = {
      mode: 'pinned',
      sourceNodeId: 'image-source',
      runId: original.runId,
      artifactId: original.id,
    }
    const getSelection = vi.fn()
    const resolver = new CanvasGenerationBindingResolver({
      queries: {
        getRun: vi.fn(async () => uploadedImageRun()),
        getArtifacts: vi.fn(async () => [original]),
        getSelection,
      },
    })
    const result = await resolver.resolve(current, current.nodes[1] as never)
    expect(result.diagnostics).toEqual([])
    expect(result.artifacts[original.id]?.artifactId).toBe(original.id)
    expect(getSelection).not.toHaveBeenCalled()
  })
  it('resolves follow_active through exactly the persisted selection', async () => {
    const getRun = vi.fn(async () => run('run-1'))
    const getArtifacts = vi.fn(async () => [artifact])
    const selection: GenerationSelection = {
      id: 'selection-1',
      workflowId: 'workflow-1',
      nodeId: 'text-1',
      revision: 1,
      policy: 'auto_latest_success',
      availability: 'available',
      hasNewerVersion: false,
      runId: 'run-1',
      artifactId: 'artifact-1',
      acceptedAt: run('run-1').acceptedAt,
      submissionSequence: 1,
      updatedAt: '2026-01-01T00:00:01.000Z',
    }
    const resolver = new CanvasGenerationBindingResolver({
      queries: { getRun, getArtifacts, getSelection: vi.fn(async () => selection) },
    })
    const state = await resolver.resolve(
      workflow({ mode: 'follow_active', sourceNodeId: 'text-1' }),
      workflow({ mode: 'follow_active', sourceNodeId: 'text-1' }).nodes[1] as never,
    )
    expect(state.diagnostics).toEqual([])
    expect(state.artifacts['artifact-1']).toMatchObject({
      artifactId: 'artifact-1',
      runId: 'run-1',
      text: 'authoritative output',
    })
    expect(getRun).toHaveBeenCalledOnce()
    expect(getArtifacts).toHaveBeenCalledOnce()
  })

  it('distinguishes an empty text source without selecting a historical output', async () => {
    const listNodeRuns = vi.fn()
    const resolver = new CanvasGenerationBindingResolver({
      queries: { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn(async () => undefined) },
    })
    const state = await resolver.resolve(
      workflow({ mode: 'follow_active', sourceNodeId: 'text-1' }),
      workflow({ mode: 'follow_active', sourceNodeId: 'text-1' }).nodes[1] as never,
    )
    expect(state.diagnostics[0]?.code).toBe('upstream_text_empty')
    expect(listNodeRuns).not.toHaveBeenCalled()
  })

  it('normalizes an exact legacy uploaded baseline in Main before strict projection', async () => {
    const workflow = uploadedImageWorkflow()
    const legacy = uploadedImageArtifact()
    const normalized = {
      ...legacy,
      metadata: {
        ...legacy.metadata,
        contentHash: hash,
        sourceKind: 'asset',
      },
    }
    const normalizeUploadedArtifact = vi.fn(async () => ({
      kind: 'normalized' as const,
      changed: true,
      artifact: normalized,
    }))
    const resolver = new CanvasGenerationBindingResolver({
      queries: {
        getRun: vi.fn(async () => uploadedImageRun()),
        getArtifacts: vi.fn(async () => [legacy]),
        getSelection: vi.fn(async () => ({
          id: 'selection-uploaded-image',
          workflowId: workflow.id,
          nodeId: 'image-source',
          revision: 1,
          policy: 'auto_latest_success' as const,
          availability: 'available' as const,
          hasNewerVersion: false,
          runId: legacy.runId,
          artifactId: legacy.id,
          acceptedAt: uploadedImageRun().acceptedAt,
          submissionSequence: 1,
          updatedAt: '2026-01-01T00:00:01.000Z',
        })),
      },
      getAsset: vi.fn(async () => uploadedImageAsset()),
      normalizeUploadedArtifact,
    })

    const target = workflow.nodes.find((node) => node.id === 'image-target')
    if (!target || target.type !== 'image_generation') throw new Error('Expected uploaded-image target.')
    const state = await resolver.resolve(workflow, target)

    expect(state.diagnostics).toEqual([])
    expect(normalizeUploadedArtifact).toHaveBeenCalledWith(legacy, uploadedImageAsset())
    expect(state.artifacts[legacy.id]).toMatchObject({
      artifactId: legacy.id,
      origin: 'uploaded_asset',
      assetId: 'asset-uploaded-image',
      contentHash: hash,
    })
  })

  it('fails closed instead of projecting an uploaded artifact after the matching source asset was detached', async () => {
    const current = uploadedImageWorkflow()
    const source = current.nodes.find((node) => node.id === 'image-source')
    if (!source || source.type !== 'image_generation') throw new Error('Expected uploaded-image source.')
    const { sourceAsset: _sourceAsset, ...sourceData } = source.data
    const detached = {
      ...current,
      nodes: current.nodes.map((node) => (node.id === source.id ? { ...source, data: sourceData } : node)),
    } as WorkflowDocument
    const uploaded = uploadedImageArtifact()
    const resolver = new CanvasGenerationBindingResolver({
      queries: {
        getRun: vi.fn(async () => uploadedImageRun()),
        getArtifacts: vi.fn(async () => [uploaded]),
        getSelection: vi.fn(async () => ({
          id: 'selection-uploaded-image',
          workflowId: detached.id,
          nodeId: 'image-source',
          revision: 1,
          policy: 'auto_latest_success' as const,
          availability: 'available' as const,
          hasNewerVersion: false,
          runId: uploaded.runId,
          artifactId: uploaded.id,
          acceptedAt: uploadedImageRun().acceptedAt,
          submissionSequence: 1,
          updatedAt: '2026-01-01T00:00:01.000Z',
        })),
      },
    })
    const target = detached.nodes.find((node) => node.id === 'image-target')
    if (!target || target.type !== 'image_generation') throw new Error('Expected uploaded-image target.')

    const state = await resolver.resolve(detached, target)

    expect(state.artifacts).toEqual({})
    expect(state.diagnostics).toMatchObject([{ code: 'upstream_artifact_invalid', edgeId: 'edge-uploaded-image' }])
  })
})

it('loads a fixed image result owner directly and diagnoses disappearance without consulting the current selection', async () => {
  const document = uploadedImageWorkflow()
  document.nodes.push({
    id: 'fixed-image',
    type: 'image_result',
    position: { x: 0, y: 0 },
    data: {
      name: 'Fixed',
      binding: {
        mode: 'pinned',
        sourceNodeId: 'image-source',
        runId: 'run-uploaded-image',
        artifactId: 'artifact-uploaded-image',
      },
    },
  })
  document.edges = document.edges.map((edge) => ({
    ...edge,
    sourceNodeId: 'fixed-image',
    binding: { mode: 'follow_active', sourceNodeId: 'fixed-image' },
  }))
  const output = {
    ...uploadedImageArtifact(),
    origin: 'provider_generation' as const,
    role: 'primary',
    metadata: { contentHash: hash },
  }
  const getSelection = vi.fn(async () => undefined)
  const getRun = vi.fn(async () => uploadedImageRun())
  const getArtifacts = vi.fn(async () => [output])
  const resolver = new CanvasGenerationBindingResolver({ queries: { getRun, getArtifacts, getSelection } })
  const target = document.nodes.find((node) => node.id === 'image-target') as Extract<
    WorkflowDocument['nodes'][number],
    { type: 'image_generation' }
  >
  const state = await resolver.resolve(document, target)
  expect(state.diagnostics).toEqual([])
  expect(getSelection).not.toHaveBeenCalled()
  expect(getRun).toHaveBeenCalledExactlyOnceWith('run-uploaded-image')
  expect(state.artifacts['artifact-uploaded-image']).toMatchObject({
    sourceNodeId: 'image-source',
    artifactId: 'artifact-uploaded-image',
  })
  expect(state.candidates['fixed-image']).toHaveLength(1)
  getArtifacts.mockResolvedValue([])
  const missing = await resolver.resolve(document, target)
  expect(missing.diagnostics).toEqual([expect.objectContaining({ code: 'upstream_artifact_missing' })])
  expect(missing.candidates['fixed-image']).toEqual([])
})

it('hydrates a verified managed text original for downstream compilation without rewriting its artifact', async () => {
  const graph = workflow({ mode: 'follow_active', sourceNodeId: 'text-1' })
  const controlled = {
    ...artifact,
    locator: { kind: 'controlled_local' as const, url: 'hoodmagic-workbench://original/example' },
  }
  const resolveTextArtifact = vi.fn(async () => 'authoritative managed original')
  const resolver = new CanvasGenerationBindingResolver({
    queries: {
      getRun: vi.fn(async () => run('run-1')),
      getArtifacts: vi.fn(async () => [controlled]),
      getSelection: vi.fn(
        async () => ({ runId: 'run-1', artifactId: 'artifact-1', policy: 'auto', availability: 'available' }) as never,
      ),
    },
    resolveTextArtifact,
  } as never)
  const result = await resolver.resolve(graph, graph.nodes[1] as never)
  expect(result.artifacts['artifact-1']?.text).toBe('authoritative managed original')
  expect(controlled.locator.kind).toBe('controlled_local')
})

it('uses Main history facts to distinguish empty text, unselected history and lost selected artifact', async () => {
  const document = workflow({mode:'follow_active',sourceNodeId:'text-1'})
  let history: readonly GenerationRun[] = []
  let selected: GenerationSelection | undefined
  const resolver = new CanvasGenerationBindingResolver({queries:{getRun:vi.fn(),getArtifacts:vi.fn(),getSelection:vi.fn(async()=>selected),listNodeRuns:vi.fn(async()=>({items:history}))}})
  expect((await resolver.resolve(document,document.nodes[1] as never)).diagnostics[0]?.code).toBe('upstream_text_empty')
  history=[run('historical')]
  expect((await resolver.resolve(document,document.nodes[1] as never)).diagnostics[0]?.code).toBe('upstream_selection_missing')
  selected={runId:'missing',artifactId:'missing',availability:'missing'} as GenerationSelection
  expect((await resolver.resolve(document,document.nodes[1] as never)).diagnostics[0]?.code).toBe('upstream_artifact_missing')
})


it.each(['image', 'video', 'audio'] as const)('classifies empty %s generation input separately from missing selection', async kind => {
  const document = workflow({ mode: 'follow_active', sourceNodeId: 'text-1' })
  const source = { ...document.nodes[0]!, type: kind + '_generation', data: { label: 'Empty media' } }
  const graph = { ...document, nodes: [source, document.nodes[1]!], edges: [{ ...document.edges[0]!, sourceHandle: kind, targetHandle: 'reference' + kind[0]!.toUpperCase() + kind.slice(1) + 's' }] } as unknown as WorkflowDocument
  const resolver = new CanvasGenerationBindingResolver({ queries: { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn(async () => undefined), listNodeRuns: vi.fn(async () => ({ items: [] })) } })
  expect((await resolver.resolve(graph, graph.nodes[1] as never)).diagnostics[0]).toMatchObject({ code: 'upstream_media_empty', edgeId: 'edge-1' })
})


it('reads missing-selection history once for multiple connected edges from the same source', async () => {
  const source = workflow({ mode: 'follow_active', sourceNodeId: 'text-1' })
  const graph = { ...source, edges: [source.edges[0]!, { ...source.edges[0]!, id: 'edge-2', order: 1 }] }
  const listNodeRuns = vi.fn(async () => ({ items: [run('historical')] }))
  const resolver = new CanvasGenerationBindingResolver({ queries: { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn(async () => undefined), listNodeRuns } })
  const result = await resolver.resolve(graph, graph.nodes[1] as never)
  expect(listNodeRuns).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.map(item => item.edgeId)).toEqual(['edge-1','edge-2'])
  expect(result.diagnostics.every(item => item.code === 'upstream_selection_missing')).toBe(true)
})
