import { reduceCanvasOperations, type CanvasCommandEnvelope, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER } from '../../shared/ipc/canvasMaterialMention'
import { CanvasVideoMaterialMentionService } from './CanvasVideoMaterialMentionService'

const reference = { snapshotId: 'H1', outputId: 'output-2' }
function fixture(options: { unavailable?: boolean; throws?: boolean; native?: boolean; direct?: boolean; omitResolver?: boolean } = {}) {
  let graph = {
    id: 'imported-mention', projectId: 'owner', name: 'Imported mention', version: 1, revision: 4,
    viewport: { x: 0, y: 0, zoom: 1 }, createdAt: '2026-10-10T00:00:00Z', updatedAt: '2026-10-10T00:00:00Z',
    nodes: [
      options.direct
        ? { id: 'source', type: 'imported_result', position: { x: 0, y: 0 },
            data: { name: 'Imported image', mediaKind: 'image', reference } }
        : { id: 'source', type: 'image_generation', position: { x: 0, y: 0 },
            data: { label: 'Source', prompt: '', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 },
            importedSelection: { snapshotId: 'H3', outputId: 'newer', mode: 'fallback' } },
      { id: 'target', type: 'video_generation', position: { x: 400, y: 0 },
        data: { label: 'Target', prompt: '', generationMode: 'reference', resolution: '720p', ratio: '16:9',
          duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } },
    ],
    edges: [{ id: 'fixed-edge', sourceNodeId: 'source', sourceHandle: 'image', targetNodeId: 'target',
      targetHandle: 'referenceImages', order: 0, binding: { mode: 'imported', sourceNodeId: 'source', ...reference } }],
  } as WorkflowDocument
  const getSelection = vi.fn(async () => options.native ? ({
    availability: 'available', runId: 'native-newer', artifactId: 'native-output',
  } as never) : undefined)
  const verify = vi.fn(async () => {
    if (options.throws) throw new Error('Original missing or identity mismatch')
    return options.unavailable ? undefined : `sha256:${'a'.repeat(64)}`
  })
  const apply = vi.fn(async (command: CanvasCommandEnvelope) => {
    const reduced = reduceCanvasOperations(graph, command.operations)
    graph = { ...reduced.workflow, revision: graph.revision + 1 }
    return { workflow: graph, graphRevision: graph.revision, changedNodeIds: [...reduced.changedNodeIds],
      changedEdgeIds: [...reduced.changedEdgeIds], nodeIdentityAssignments: [], duplicate: false, commandId: command.commandId }
  })
  const service = new CanvasVideoMaterialMentionService({
    getWorkflow: async () => graph, getSelection, applyCanvasCommand: apply,
    resolveCatalogCapability: async () => ({ providerId: 'ark', modelId: 'seedance', outputMediaKind: 'video',
      acceptedInputMediaKinds: ['image', 'video', 'audio'], promptMaterialMentionDialect: 'seedance_at_material' }),
    ...(options.omitResolver ? {} : { resolveImportedReferenceIdentity: verify }),
  })
  return { service, getSelection, verify, apply, graph: () => graph,
    setGraph: (value: WorkflowDocument) => { graph = value } }
}
const candidates = (f: ReturnType<typeof fixture>) =>
  f.service.listCandidates({ workflowId: 'imported-mention', targetVideoNodeId: 'target' })
const choose = (f: ReturnType<typeof fixture>) => f.service.choose({
  commandId: 'choose-imported', workflowId: 'imported-mention', targetVideoNodeId: 'target',
  expectedWorkflowRevision: 4, source: { kind: 'connected_edge', edgeId: 'fixed-edge' },
  serializedPromptWithPlaceholder: `Use ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
})

describe('verified imported Canvas video material mentions', () => {
  it.each(['fallback', 'pinned'] as const)('connects the exact %s imported generator output without inventing a native run', async mode => {
    const f = fixture(), graph = f.graph()
    f.setGraph({ ...graph, edges: [], nodes: graph.nodes.map(node => node.id === 'source'
      ? { ...node, importedSelection: { ...reference, mode } } as typeof node : node) })
    expect((await candidates(f)).candidates.find(c => c.sourceNodeId === 'source')).toMatchObject({ available: true })
    expect(await f.service.choose({
      commandId: 'connect-imported', workflowId: graph.id, targetVideoNodeId: 'target',
      expectedWorkflowRevision: 4, source: { kind: 'canvas_node', sourceNodeId: 'source' },
      serializedPromptWithPlaceholder: `Use ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    })).toMatchObject({ ok: true })
    expect(f.graph().edges[0]?.binding).toEqual({ mode: 'imported', sourceNodeId: 'source', ...reference })
    expect(f.graph().nodes[0]).toEqual({ ...graph.nodes[0], importedSelection: { ...reference, mode } })
  })
  it.each(['fallback', 'pinned'] as const)('honors %s semantics when the imported generator also has a newer native output', async mode => {
    const f = fixture({ native: true }), graph = f.graph()
    f.setGraph({ ...graph, edges: [], nodes: graph.nodes.map(node => node.id === 'source'
      ? { ...node, importedSelection: { ...reference, mode } } as typeof node : node) })
    expect(await f.service.choose({
      commandId: 'connect-newer', workflowId: graph.id, targetVideoNodeId: 'target',
      expectedWorkflowRevision: 4, source: { kind: 'canvas_node', sourceNodeId: 'source' },
      serializedPromptWithPlaceholder: `Use ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    })).toMatchObject({ ok: true })
    expect(f.graph().edges[0]?.binding).toEqual(mode === 'pinned'
      ? { mode: 'imported', sourceNodeId: 'source', ...reference }
      : { mode: 'follow_active', sourceNodeId: 'source' })
    if (mode === 'fallback') expect(f.verify).not.toHaveBeenCalled()
    else expect(f.verify).toHaveBeenCalledWith(expect.anything(), reference, 'source', 'image')
  })
  it('projects a fixed old imported output without requiring a native selection', async () => {
    const f = fixture()
    expect((await candidates(f)).candidates.find(c => c.bindingId === 'edge:fixed-edge')).toMatchObject({
      available: true, bindingMode: 'imported', sourceNodeId: 'source', ordinal: 1,
    })
    expect(f.verify).toHaveBeenCalledWith(f.graph(), reference, 'source', 'image')
    expect(f.getSelection).not.toHaveBeenCalled()
  })
  it('chooses the same connected output atomically without changing its edge or newer selection', async () => {
    const f = fixture(), before = structuredClone(f.graph())
    expect(await choose(f)).toMatchObject({ ok: true, bindingId: 'edge:fixed-edge' })
    expect(f.graph().edges).toEqual(before.edges)
    expect(f.graph().nodes[0]).toEqual(before.nodes[0])
    expect(f.graph().nodes[1]?.data).toMatchObject({ prompt: 'Use {{hoodmagic:material-ref:edge%3Afixed-edge}}' })
    expect(f.apply).toHaveBeenCalledOnce()
  })
  it('supports the exact imported-result card with no fabricated generation selection', async () => {
    const f = fixture({ direct: true })
    expect((await candidates(f)).candidates.find(c => c.bindingId === 'edge:fixed-edge')).toMatchObject({
      available: true, name: 'Imported image', bindingMode: 'imported',
    })
    expect(await choose(f)).toMatchObject({ ok: true })
  })
  it.each([{ unavailable: true }, { throws: true }, { omitResolver: true }])(
    'keeps an unavailable imported source unavailable even when a newer native result exists: %j', async options => {
      const f = fixture({ ...options, native: true }), before = structuredClone(f.graph())
      expect((await candidates(f)).candidates.find(c => c.bindingId === 'edge:fixed-edge')).toMatchObject({
        available: false, disabledReason: 'material_mention_selection_missing',
      })
      expect(await choose(f)).toMatchObject({ ok: false, code: 'material_mention_selection_missing' })
      expect(f.graph()).toEqual(before)
      expect(f.apply).not.toHaveBeenCalled()
    },
  )
  it.each(['binding-owner', 'source-handle'])('rejects a conflicting %s before looking up content', async mismatch => {
    const f = fixture(), graph = f.graph()
    f.setGraph({ ...graph, edges: graph.edges.map(edge => mismatch === 'binding-owner'
      ? { ...edge, binding: { mode: 'imported', sourceNodeId: 'other', ...reference } }
      : { ...edge, sourceHandle: 'video' }) })
    expect((await candidates(f)).candidates.find(c => c.bindingId === 'edge:fixed-edge')).toMatchObject({ available: false })
    expect(await choose(f)).toMatchObject({ ok: false })
    expect(f.verify).not.toHaveBeenCalled()
    expect(f.apply).not.toHaveBeenCalled()
  })
})
