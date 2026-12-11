import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import type { WorkflowDocument, WorkflowImageGenerationNode, WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { CanvasImageInvocationBindingResolver } from './CanvasImageInvocationBindingResolver'

const hash = (value: string): string => value.repeat(64).slice(0, 64)

const managed = (value: string) => {
  const contentHash = hash(value)
  return {
    descriptor: {
      inputId: contentHash,
      contentHash,
      contentIdentity: `sha256:${contentHash}`,
      mimeType: 'image/png' as const,
      width: 16,
      height: 12,
      sizeBytes: 48,
    },
    filePath: `C:\\managed\\${contentHash}.png`,
    bytes: new Uint8Array([1]),
  }
}

const imageNode = (id: string, data: Partial<WorkflowImageGenerationNode['data']> = {}): WorkflowImageGenerationNode =>
  ({
    id,
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: id,
      prompt: 'Edit the marked portion.',
      providerProfileId: 'provider-1',
      modelConfigId: 'model-1',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
      ...data,
    },
  }) as WorkflowImageGenerationNode

const workflow = (nodes: readonly WorkflowImageGenerationNode[]): WorkflowDocument =>
  ({
    id: 'workflow-1',
    projectId: 'project-1',
    revision: 7,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    nodes,
    edges: [],
  }) as unknown as WorkflowDocument

const generationRun = (nodeId: string, artifactId: string, runId = 'run-1'): GenerationRun =>
  ({
    id: runId,
    commandId: `command-${runId}`,
    commandFingerprint: `fingerprint-${runId}`,
    workflowId: 'workflow-1',
    nodeId,
    mediaKind: 'image',
    status: 'succeeded',
    revision: 1,
    submissionSequence: 3,
    inputSnapshot: {},
    configurationSnapshot: {},
    submittedBy: 'user',
    expectedNodeRevision: 7,
    artifactIds: [artifactId],
    acceptedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:01.000Z',
  }) as GenerationRun

const generatedArtifact = (
  nodeId: string,
  artifactId: string,
  contentHash = hash('a'),
  runId = 'run-1',
  origin: 'provider_generation' | 'uploaded_asset' = 'provider_generation',
): GenerationArtifact =>
  ({
    id: artifactId,
    runId,
    workflowId: 'workflow-1',
    nodeId,
    mediaKind: 'image',
    origin,
    role: origin === 'uploaded_asset' ? 'uploaded_asset' : 'image',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: { kind: 'controlled_local', url: `hoodmagic-image://generation/${artifactId}` },
    contentIdentity: `sha256:${contentHash}`,
    metadata:
      origin === 'uploaded_asset'
        ? { assetId: 'asset-1', assetType: 'Image', contentHash, sourceKind: 'asset' }
        : { contentHash },
    createdAt: '2026-01-01T00:00:01.000Z',
    remoteAssetLinks: [],
  }) as GenerationArtifact

const selection = (nodeId: string, runId: string, artifactId: string): GenerationSelection =>
  ({
    id: `selection-${nodeId}`,
    workflowId: 'workflow-1',
    nodeId,
    revision: 1,
    policy: 'auto_latest_success',
    availability: 'available',
    hasNewerVersion: false,
    runId,
    artifactId,
    acceptedAt: '2026-01-01T00:00:00.000Z',
    submissionSequence: 3,
    updatedAt: '2026-01-01T00:00:01.000Z',
  }) as GenerationSelection

const resolver = (overrides: Partial<ConstructorParameters<typeof CanvasImageInvocationBindingResolver>[0]> = {}) =>
  new CanvasImageInvocationBindingResolver({
    queries: {
      getRun: vi.fn(),
      getArtifacts: vi.fn(async () => []),
      getSelection: vi.fn(async () => undefined),
    },
    resolveAsset: vi.fn(async (assetId: string) => {
      const contentHash = hash('c')
      return {
        id: assetId,
        name: 'asset.png',
        assetType: 'Image' as const,
        status: 'Active' as const,
        contentHash,
        contentIdentity: `sha256:${contentHash}`,
        mimeType: 'image/png' as const,
        sizeBytes: 48,
      }
    }),
    resolveManagedInput: vi.fn(async (contentHash: string) => managed(contentHash.slice(0, 1))),
    getLegacyArtifact: vi.fn(async () => undefined),
    getLegacyRun: vi.fn(async () => {
      throw new Error('missing')
    }),
    ...overrides,
  })

describe('CanvasImageInvocationBindingResolver', () => {
  it('canonicalizes a managed source and managed mask from the Main content store', async () => {
    const source = managed('a')
    const mask = managed('b')
    const editor = imageNode('editor', {
      functionMode: 'image_editor',
      imageEditorSource: { sourceNodeId: 'editor' },
      invocationInputs: [
        { kind: 'managed_input', role: 'image', order: 0, ...source.descriptor },
        { kind: 'managed_input', role: 'mask', order: 1, ...mask.descriptor },
      ],
    })
    const result = await resolver({
      resolveManagedInput: vi.fn(async (contentHash) => (contentHash === source.descriptor.inputId ? source : mask)),
    }).resolve(workflow([editor]), editor)

    expect(result).toMatchObject({ ok: true })
    if (!result.ok) throw new Error('Expected canonical bindings.')
    expect(result.inputs).toMatchObject([
      { kind: 'managed_input', role: 'image', order: 0, contentHash: source.descriptor.contentHash },
      { kind: 'managed_input', role: 'mask', order: 1, contentHash: mask.descriptor.contentHash },
    ])
  })

  it('reconstructs a provider artifact from its selected run and ignores tampered workflow hash claims', async () => {
    const source = imageNode('source')
    const mask = managed('b')
    const artifact = generatedArtifact('source', 'artifact-1')
    const editor = imageNode('editor', {
      functionMode: 'image_editor',
      imageEditorSource: { sourceNodeId: 'source', edgeId: 'edge-1', runId: 'run-1', artifactId: 'artifact-1' },
      invocationInputs: [
        {
          kind: 'generation_artifact',
          role: 'image',
          order: 0,
          runId: 'run-1',
          artifactId: 'artifact-1',
          contentHash: hash('f'),
          contentIdentity: `sha256:${hash('f')}`,
        },
        { kind: 'managed_input', role: 'mask', order: 1, ...mask.descriptor },
      ],
    })
    const result = await resolver({
      queries: {
        getRun: vi.fn(async () => generationRun('source', 'artifact-1')),
        getArtifacts: vi.fn(async () => [artifact]),
        getSelection: vi.fn(async () => selection('source', 'run-1', 'artifact-1')),
      },
      resolveManagedInput: vi.fn(async () => mask),
    }).resolve(workflow([source, editor]), editor)

    expect(result).toMatchObject({ ok: true })
    if (!result.ok) throw new Error('Expected canonical bindings.')
    expect(result.inputs[0]).toMatchObject({
      kind: 'generation_artifact',
      origin: 'provider_generation',
      contentHash: artifact.metadata.contentHash,
    })
  })

  it('maps an adopted uploaded artifact to its authoritative asset binding', async () => {
    const source = imageNode('source')
    const mask = managed('b')
    const artifact = generatedArtifact('source', 'artifact-1', hash('c'), 'run-1', 'uploaded_asset')
    const editor = imageNode('editor', {
      functionMode: 'image_editor',
      imageEditorSource: { sourceNodeId: 'source', edgeId: 'edge-1', runId: 'run-1', artifactId: 'artifact-1' },
      invocationInputs: [
        {
          kind: 'generation_artifact',
          role: 'image',
          order: 0,
          runId: 'run-1',
          artifactId: 'artifact-1',
          contentHash: hash('f'),
          contentIdentity: `sha256:${hash('f')}`,
        },
        { kind: 'managed_input', role: 'mask', order: 1, ...mask.descriptor },
      ],
    })
    const result = await resolver({
      queries: {
        getRun: vi.fn(async () => generationRun('source', 'artifact-1')),
        getArtifacts: vi.fn(async () => [artifact]),
        getSelection: vi.fn(async () => selection('source', 'run-1', 'artifact-1')),
      },
      resolveManagedInput: vi.fn(async () => mask),
    }).resolve(workflow([source, editor]), editor)

    expect(result).toMatchObject({ ok: true })
    if (!result.ok) throw new Error('Expected canonical bindings.')
    expect(result.inputs[0]).toMatchObject({ kind: 'asset', origin: 'uploaded_asset', assetId: 'asset-1' })
  })

  it('fails closed for a stale or cross-node selected artifact', async () => {
    const source = imageNode('source')
    const mask = managed('b')
    const editor = imageNode('editor', {
      functionMode: 'image_editor',
      imageEditorSource: { sourceNodeId: 'source', edgeId: 'edge-1', runId: 'run-1', artifactId: 'artifact-1' },
      invocationInputs: [
        {
          kind: 'generation_artifact',
          role: 'image',
          order: 0,
          runId: 'run-1',
          artifactId: 'artifact-1',
          contentHash: hash('a'),
          contentIdentity: `sha256:${hash('a')}`,
        },
        { kind: 'managed_input', role: 'mask', order: 1, ...mask.descriptor },
      ],
    })
    const result = await resolver({
      queries: {
        getRun: vi.fn(async () => generationRun('other-node', 'artifact-1')),
        getArtifacts: vi.fn(async () => [generatedArtifact('other-node', 'artifact-1')]),
        getSelection: vi.fn(async () => selection('source', 'run-1', 'artifact-1')),
      },
      resolveManagedInput: vi.fn(async () => mask),
    }).resolve(workflow([source, editor]), editor)

    expect(result).toMatchObject({ ok: false, diagnostic: { code: 'image_editor_source_stale' } })
  })

  it('canonicalizes a legacy source only when its legacy run still owns the artifact', async () => {
    const source = imageNode('source')
    const mask = managed('b')
    const contentHash = hash('d')
    const legacy: ImageArtifact = {
      id: 'legacy-1',
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      filePath: 'C:\\legacy.png',
      fileUrl: 'hoodmagic-image://artifact/legacy-1',
      mimeType: 'image/png',
      sizeBytes: 48,
      source: 'provider_base64',
      contentHash,
      contentIdentity: `sha256:${contentHash}`,
      promotions: [],
      createdAt: '2026-01-01T00:00:01.000Z',
    }
    const editor = imageNode('editor', {
      functionMode: 'image_editor',
      imageEditorSource: { sourceNodeId: 'source', edgeId: 'edge-1', runId: 'legacy-run', artifactId: 'legacy-1' },
      invocationInputs: [
        {
          kind: 'legacy_artifact',
          role: 'image',
          order: 0,
          legacyArtifactId: 'legacy-1',
          contentHash: hash('f'),
          contentIdentity: `sha256:${hash('f')}`,
        },
        { kind: 'managed_input', role: 'mask', order: 1, ...mask.descriptor },
      ],
    })
    const legacyRun = {
      id: 'legacy-run',
      workflowId: 'workflow-1',
      nodeId: 'source',
      mediaKind: 'image',
      status: 'succeeded',
      output: {
        artifacts: [
          {
            source: { workflowId: 'workflow-1', runId: 'legacy-run', artifactId: 'legacy-1', outputId: 'output-1' },
            outputIndex: 0,
            contentHash,
            snapshot: { contentIdentity: `sha256:${contentHash}` },
          },
        ],
        createdAt: '2026-01-01T00:00:01.000Z',
      },
    } as WorkflowNodeRun
    const result = await resolver({
      getLegacyArtifact: vi.fn(async () => legacy),
      getLegacyRun: vi.fn(async () => legacyRun),
      resolveManagedInput: vi.fn(async () => mask),
    }).resolve(workflow([source, editor]), editor)

    expect(result).toMatchObject({ ok: true })
    if (!result.ok) throw new Error('Expected canonical bindings.')
    expect(result.inputs[0]).toMatchObject({ kind: 'legacy_artifact', contentHash })
  })
})

it('executes the pinned image version after selection advances and rejects a different pinned identity',async()=>{
 const source=imageNode('source'), mask=managed('b'), artifact=generatedArtifact('source','artifact-1')
 const editor=imageNode('editor',{functionMode:'image_editor',imageEditorSource:{sourceNodeId:'source',edgeId:'edge-1',runId:'run-1',artifactId:'artifact-1'},invocationInputs:[{kind:'generation_artifact',role:'image',order:0,runId:'run-1',artifactId:'artifact-1',contentHash:hash('a'),contentIdentity:`sha256:${hash('a')}`},{kind:'managed_input',role:'mask',order:1,...mask.descriptor}]})
 const graph=workflow([source,editor]);graph.edges=[{id:'edge-1',order:0,sourceNodeId:'source',sourceHandle:'image',targetNodeId:'editor',targetHandle:'referenceImages',binding:{mode:'pinned',sourceNodeId:'source',runId:'run-1',artifactId:'artifact-1'}}]
 const main=resolver({queries:{getRun:vi.fn(async()=>generationRun('source','artifact-1')),getArtifacts:vi.fn(async()=>[artifact]),getSelection:vi.fn(async()=>selection('source','run-2','artifact-2'))}})
 expect(await main.resolve(graph,editor)).toMatchObject({ok:true,inputs:[{artifactId:'artifact-1'},{}]})
 graph.edges[0]!.binding={mode:'pinned',sourceNodeId:'source',runId:'run-2',artifactId:'artifact-2'}
 expect(await main.resolve(graph,editor)).toMatchObject({ok:false})
})
