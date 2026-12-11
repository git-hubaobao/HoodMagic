import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { VideoAnnotationSaveResult, VideoPrimarySourceIdentity, WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  composerInputsForNode,
  primaryVideoComposerInput,
} from '../../../renderer/src/features/canvas/components/canvasNodeComposerInputs'
import type { OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
import { StaleWorkflowRevisionError } from '../../workflows/workflowRepositoryErrors'
import type { ResolvedCanvasMedia } from './CanvasMediaWindowService'
import {
  type CanvasAnnotationTargetJournal,
  CanvasVideoAnnotationTargetService,
  parseCanvasAnnotationTargetJournal,
} from './CanvasVideoAnnotationTargetService'
import {
  ChatVideoOperationDraftService,
  type ChatVideoOperationJournal,
  parseChatVideoOperationJournal,
} from './ChatVideoOperationDraftService'
import {
  type AnnotationJournalStore,
  annotationTargetPublicError,
  createAnnotationJournalStore,
  emptyVideoOperationDraft,
} from './VideoAnnotationTargetSupport'

const temporary: string[] = []
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
const source: VideoPrimarySourceIdentity = { kind: 'asset', assetId: 'original' }
const revision = 'a'.repeat(64)
const document = { id: 'b'.repeat(64), version: 1, sourceRevision: revision }
const materials = [
  {
    entryId: 'entry',
    frameId: 'frame',
    timestamp: 2.35,
    imageAssetId: 'annotation-image',
    previewUrl: 'hoodmagic-image://generation-content/annotation-image',
    description: 'Change the marked dog',
  },
]
const prepared: VideoAnnotationSaveResult = { document, materials }
const request = {
  operationId: 'save-one',
  annotation: { source, keyframes: [{ frameId: 'frame', objects: [], description: 'Change the marked dog' }] },
}
async function directory() {
  const root = join(process.cwd(), '../../tmp')
  await mkdir(root, { recursive: true })
  const result = await mkdtemp(join(root, 'annotation-target-'))
  temporary.push(result)
  return result
}
function failingStore<T>(
  store: AnnotationJournalStore<T>,
  shouldFail: (value: T) => boolean,
): AnnotationJournalStore<T> {
  return {
    ...store,
    transaction: (key, action) =>
      store.transaction(key, (access) =>
        action({
          ...access,
          write: async (value) => {
            if (shouldFail(value)) throw Error('injected target persistence failure')
            await access.write(value)
          },
        }),
      ),
  }
}
async function chatFixture(
  storeOverride?: (
    store: AnnotationJournalStore<ChatVideoOperationJournal>,
  ) => AnnotationJournalStore<ChatVideoOperationJournal>,
) {
  const store = createAnnotationJournalStore(await directory(), parseChatVideoOperationJournal)
  const deps = {
    store: storeOverride?.(store) ?? store,
    verify: vi.fn(async () => ({ revision })),
    save: vi.fn(async () => prepared),
    project: vi.fn(async () => materials),
    changed: vi.fn(),
  }
  return { deps, service: new ChatVideoOperationDraftService(deps) }
}
describe('durable source-keyed Chat annotations', () => {
  it('saves locally with no model, leaves unrelated source drafts intact and restores the active slot after restart', async () => {
    const f = await chatFixture(),
      other = { kind: 'asset' as const, assetId: 'other' }
    await f.service.write({
      workspaceItemId: 'chat',
      source: other,
      operationId: 'other-config',
      expectedRevision: 0,
      draft: { ...emptyVideoOperationDraft(other), prompt: 'Other source' },
    })
    const receipt = await f.service.save({ workspaceItemId: 'chat', source, ...request })
    expect(receipt).toEqual({ ...prepared, operationId: 'save-one', targetRevision: 1 })
    expect((await new ChatVideoOperationDraftService(f.deps).read({ workspaceItemId: 'chat' })).draft?.source).toEqual(
      other,
    )
    expect((await f.service.read({ workspaceItemId: 'chat', source })).draft).toMatchObject({
      modelConfigId: '',
      prompt: '{{hoodmagic:material-ref:annotation-entry}}Change the marked dog',
      annotationDocument: document,
    })
    expect((await f.service.read({ workspaceItemId: 'chat', source: other })).draft?.prompt).toBe('Other source')
    expect(f.deps.changed).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceItemId: 'chat', source, receipt }),
    )
  })
  it('applies annotation-only CAS without losing the current prompt, configuration, references or range', async () => {
    const f = await chatFixture(),
      draft = {
        ...emptyVideoOperationDraft(source),
        prompt: 'Newest prompt',
        modelConfigId: 'chosen',
        referenceAssetIds: ['ordinary'],
        editRange: { startSeconds: 1, endSeconds: 3 },
      }
    await f.service.write({ workspaceItemId: 'chat', source, operationId: 'config', expectedRevision: 0, draft })
    await f.service.save({ workspaceItemId: 'chat', source, ...request })
    expect((await f.service.read({ workspaceItemId: 'chat', source })).draft).toMatchObject({
      ...draft,
      prompt: '{{hoodmagic:material-ref:annotation-entry}}Change the marked dog\nNewest prompt',
      annotationDocument: document,
    })
    await f.service.write({
      workspaceItemId: 'chat',
      source,
      operationId: 'config-later',
      expectedRevision: 2,
      draft: { ...draft, prompt: 'Later prompt' },
    })
    expect((await f.service.read({ workspaceItemId: 'chat', source })).draft).toMatchObject({
      prompt: '{{hoodmagic:material-ref:annotation-entry}}Change the marked dog\nLater prompt',
      annotationDocument: document,
    })
    await expect(f.service.save({ workspaceItemId: 'chat', source, ...request, operationId: 'stale' })).rejects.toThrow(
      'annotations changed',
    )
  })
  it('reuses a prepared local document across a failed target write and rejects changed payload under the same operation ID', async () => {
    let failed = false
    const f = await chatFixture((store) =>
      failingStore(store, (value) => {
        if (!failed && value.draft?.annotationDocument) {
          failed = true
          return true
        }
        return false
      }),
    )
    await expect(f.service.save({ workspaceItemId: 'chat', source, ...request })).rejects.toThrow('injected')
    expect((await f.service.read({ workspaceItemId: 'chat', source })).draft).toBeUndefined()
    const retry = await new ChatVideoOperationDraftService(f.deps).save({ workspaceItemId: 'chat', source, ...request })
    expect(retry.targetRevision).toBe(1)
    expect(f.deps.save).toHaveBeenCalledTimes(1)
    expect(await f.service.save({ workspaceItemId: 'chat', source, ...request })).toEqual(retry)
    await expect(
      f.service.save({
        workspaceItemId: 'chat',
        source,
        ...request,
        annotation: { ...request.annotation, keyframes: [] },
      }),
    ).rejects.toThrow('different input')
  })
  it('removes the final annotation without clearing ordinary content and never lets legacy cache overwrite Main', async () => {
    const f = await chatFixture()
    await f.service.save(
      { workspaceItemId: 'chat', source, ...request },
      { ...emptyVideoOperationDraft(source), prompt: 'Legacy instruction', referenceAssetIds: ['ordinary'] },
    )
    const current = await f.service.write({
      workspaceItemId: 'chat',
      source,
      operationId: 'old-cache',
      expectedRevision: 0,
      migrateIfEmpty: true,
      draft: { ...emptyVideoOperationDraft(source), prompt: 'Outdated' },
    })
    expect(current.draft?.prompt).toBe(
      '{{hoodmagic:material-ref:annotation-entry}}Change the marked dog\nLegacy instruction',
    )
    f.deps.save.mockResolvedValueOnce({ document: { ...document, version: 2 }, materials: [] })
    await f.service.save({
      workspaceItemId: 'chat',
      source,
      operationId: 'remove-last',
      expectedAnnotationDocument: document,
      annotation: { source, previous: document, keyframes: [] },
    })
    expect((await f.service.read({ workspaceItemId: 'chat', source })).draft).toMatchObject({
      prompt: 'Legacy instruction',
      referenceAssetIds: ['ordinary'],
    })
    expect((await f.service.read({ workspaceItemId: 'chat', source })).draft?.annotationDocument).toBeUndefined()
  })
  it('rechecks source ownership after preparation and does not commit a removed target', async () => {
    const f = await chatFixture()
    f.deps.verify.mockResolvedValueOnce({ revision }).mockRejectedValueOnce(Error('Chat deleted'))
    await expect(f.service.save({ workspaceItemId: 'chat', source, ...request })).rejects.toThrow('deleted')
    expect(f.deps.changed).not.toHaveBeenCalled()
  })
})

async function canvasFixture(options: { existing?: boolean; failReceipt?: boolean; workflowOwnerId?: string } = {}) {
  let workflow = {
    id: 'workflow',
    projectId: options.workflowOwnerId ?? 'canvas',
    revision: 1,
    nodes: [{ id: 'source-node', type: 'video_asset', position: { x: 20, y: 30 }, data: { assetId: 'original' } }],
    edges: [],
    groups: [],
    appliedCanvasCommands: [],
  } as unknown as WorkflowDocument
  if (options.existing)
    workflow.nodes.push({
      id: 'editor',
      type: 'video_generation',
      position: { x: 500, y: 80 },
      data: {
        label: 'Keep name',
        functionMode: 'video_editor',
        generationMode: 'edit',
        primarySource: source,
        prompt: 'Keep prompt',
        modelConfigId: 'chosen',
        resolution: '1080p',
        ratio: '16:9',
        duration: -1,
        generateAudio: true,
        watermark: false,
        enableWebSearch: false,
        returnLastFrame: false,
      },
    })
  const captured: ResolvedCanvasMedia = {
    kind: 'video',
    mediaUrl: 'hoodmagic-media://artifact/original',
    title: '',
    primarySource: source,
    revision,
    availability: 'available',
    workflowRevision: 1,
  }
  const open: OpenCanvasMediaWindowRequest = {
    workspaceItemId: 'canvas',
    workflowId: 'workflow',
    nodeId: 'source-node',
    source,
    target: options.existing ? { kind: 'existing', nodeId: 'editor' } : { kind: 'derived' },
    initialMode: 'edit',
  }
  const store = createAnnotationJournalStore(await directory(), parseCanvasAnnotationTargetJournal)
  let failed = false,
    nextNode = 0
  const apply = vi.fn(
    async (
      command: Parameters<import('../../workflows/workflowRepository').WorkflowRepository['applyCanvasCommand']>[0],
    ) => {
      const assignments: { draftNodeId: string; permanentNodeId: string }[] = []
      for (const op of command.operations) {
        if (op.type === 'add_nodes')
          for (const node of op.nodes) {
            const id = `permanent-${++nextNode}`
            assignments.push({ draftNodeId: node.id, permanentNodeId: id })
            workflow.nodes.push({ ...structuredClone(node), id })
          }
        if (op.type === 'replace_nodes')
          for (const node of op.nodes)
            workflow.nodes = workflow.nodes.map((old) => (old.id === node.id ? structuredClone(node) : old))
        if (op.type === 'connect_edges') workflow.edges.push(...op.edges)
      }
      workflow = {
        ...workflow,
        revision: workflow.revision + 1,
        appliedCanvasCommands: [
          ...(workflow.appliedCanvasCommands ?? []),
          {
            commandId: command.commandId,
            graphRevision: workflow.revision + 1,
            nodeIdentityAssignments: assignments,
          } as never,
        ],
      }
      return {
        commandId: command.commandId,
        workflow,
        graphRevision: workflow.revision,
        nodeIdentityAssignments: assignments,
        changedNodeIds: [],
        changedEdgeIds: [],
        duplicate: false,
      }
    },
  )
  const deps = {
    store: options.failReceipt
      ? failingStore<CanvasAnnotationTargetJournal>(store, (value) => {
          if (!failed && value.targetNodeId) {
            failed = true
            return true
          }
          return false
        })
      : store,
    repository: { getWorkflow: vi.fn(async () => structuredClone(workflow)), applyCanvasCommand: apply },
    resolveCanvasWorkspace: async () => ({ workspaceItemId: 'canvas', workflowId: 'workflow', workflowOwnerId: options.workflowOwnerId ?? 'canvas' }),
    resolveSource: vi.fn(async () => captured),
    save: vi.fn(async () => prepared),
    project: vi.fn(async () => materials),
    getAsset: vi.fn(
      async () =>
        ({
          id: 'original',
          assetType: 'Video',
          status: 'Active',
          name: 'Original',
        }) as import('@hoodmagic/video-core').AssetItem,
    ),
  }
  return {
    deps,
    open,
    captured,
    service: new CanvasVideoAnnotationTargetService(deps),
    get: () => workflow,
    set: (value: WorkflowDocument) => {
      workflow = value
    },
  }
}

it('rejects a graph whose native annotation owner changed before any save', async () => {
  const f = await canvasFixture({ workflowOwnerId: 'legacy-annotation-owner' })
  f.set({ ...f.get(), projectId: 'foreign-owner' })
  await expect(f.service.save(f.open, f.captured, request)).rejects.toThrow('different owner')
  expect(f.deps.save).not.toHaveBeenCalled()
  expect(f.deps.repository.applyCanvasCommand).not.toHaveBeenCalled()
})

it('atomically saves Chat authored prompt and bindings while preserving latest unrelated parameters', async () => {
  const f = await chatFixture()
  await f.service.write({
    workspaceItemId: 'chat',
    source,
    operationId: 'init',
    expectedRevision: 0,
    draft: { ...emptyVideoOperationDraft(source), prompt: 'Baseline', modelConfigId: 'latest', resolution: '1080p' },
  })
  const annotationPrompt = {
    schemaVersion: 1 as const,
    bindings: [
      { bindingId: 'annotation-entry', entryId: 'entry', frameId: 'frame', sourceRevision: revision, timestamp: 2.35 },
    ],
  }
  const prompt = 'Before {{hoodmagic:material-ref:annotation-entry}} after'
  const receipt = await f.service.save({
    workspaceItemId: 'chat',
    source,
    ...request,
    prompt,
    annotationPrompt,
    expectedPrompt: 'Baseline',
  })
  expect(receipt).toMatchObject({ prompt, annotationPrompt })
  expect((await f.service.read({ workspaceItemId: 'chat', source })).draft).toMatchObject({
    prompt,
    annotationPrompt,
    modelConfigId: 'latest',
    resolution: '1080p',
  })
  await expect(
    f.service.save({
      workspaceItemId: 'chat',
      source,
      ...request,
      operationId: 'conflict',
      prompt: 'overwrite',
      annotationPrompt,
      expectedPrompt: 'Baseline',
      expectedAnnotationDocument: document,
      expectedAnnotationPrompt: annotationPrompt,
      annotation: { ...request.annotation, previous: document },
    }),
  ).rejects.toMatchObject({ code: 'annotation_target_conflict' })
})

it.each(['changed', 'absent'] as const)(
  'rejects the %s captured Chat binding baseline with a public conflict while preserving the saved version',
  async (baseline) => {
    const f = await chatFixture()
    const annotationPrompt = {
      schemaVersion: 1 as const,
      bindings: [
        {
          bindingId: 'annotation-entry',
          entryId: 'entry',
          frameId: 'frame',
          sourceRevision: revision,
          timestamp: 2.35,
        },
      ],
    }
    const prompt = 'Saved {{hoodmagic:material-ref:annotation-entry}} text'
    await f.service.save({ workspaceItemId: 'chat', source, ...request, prompt, annotationPrompt, expectedPrompt: '' })
    const before = await f.service.read({ workspaceItemId: 'chat', source })
    const captured =
      baseline === 'changed'
        ? { schemaVersion: 1 as const, bindings: [{ ...annotationPrompt.bindings[0]!, timestamp: 2.36 }] }
        : undefined
    const error = await f.service
      .save({
        workspaceItemId: 'chat',
        source,
        ...request,
        operationId: `bindings-${baseline}`,
        prompt: 'Working copy retained',
        annotationPrompt,
        expectedPrompt: prompt,
        expectedAnnotationDocument: document,
        ...(captured ? { expectedAnnotationPrompt: captured } : {}),
        annotation: { ...request.annotation, previous: document },
      })
      .catch((value) => value)
    expect(error).toMatchObject({ code: 'annotation_target_conflict' })
    expect(annotationTargetPublicError(error)).toContain('annotation_target_conflict:')
    expect(await f.service.read({ workspaceItemId: 'chat', source })).toEqual(before)
    expect(f.deps.save).toHaveBeenCalledOnce()
  },
)

it('creates a derived Canvas editor for a saved pure text prompt with zero annotation frames', async () => {
  const f = await canvasFixture()
  f.deps.save.mockResolvedValueOnce({ document, materials: [] })
  const receipt = await f.service.save(f.open, f.captured, {
    operationId: 'text-only',
    annotation: { source, keyframes: [] },
    prompt: 'Change the sky',
    expectedPrompt: '',
    annotationPrompt: { schemaVersion: 1, bindings: [] },
  })
  expect(receipt).toMatchObject({ prompt: 'Change the sky', annotationPrompt: { schemaVersion: 1, bindings: [] } })
  expect(f.get().nodes.find((node) => node.id === receipt.targetNodeId)?.data).toMatchObject({
    prompt: 'Change the sky',
  })
})

it.each(['raw', 'read-projection'] as const)(
  'accepts the captured %s legacy Chat prompt baseline without replaying descriptions',
  async (view) => {
    const f = await chatFixture()
    await f.service.save(
      { workspaceItemId: 'chat', source, ...request },
      { ...emptyVideoOperationDraft(source), prompt: 'Original text' },
    )
    const snapshot = await f.service.read({ workspaceItemId: 'chat', source })
    const annotationPrompt = snapshot.draft!.annotationPrompt!
    const receipt = await f.service.save({
      workspaceItemId: 'chat',
      source,
      operationId: `upgrade-${view}`,
      expectedAnnotationDocument: document,
      annotation: { source, previous: document, keyframes: request.annotation.keyframes },
      expectedPrompt: view === 'raw' ? 'Original text' : snapshot.draft!.prompt,
      prompt: snapshot.draft!.prompt,
      annotationPrompt,
    })
    expect(receipt.prompt).toBe('{{hoodmagic:material-ref:annotation-entry}}Change the marked dog\nOriginal text')
    expect((await f.service.read({ workspaceItemId: 'chat', source })).draft?.prompt).toBe(receipt.prompt)
  },
)

it.each(['configuration', 'prompt'] as const)(
  'merges only unrelated Canvas %s changes during an atomic prompt save retry',
  async (changed) => {
    const f = await canvasFixture({ existing: true })
    const annotationPrompt = {
      schemaVersion: 1 as const,
      bindings: [
        {
          bindingId: 'annotation-entry',
          entryId: 'entry',
          frameId: 'frame',
          sourceRevision: revision,
          timestamp: 2.35,
        },
      ],
    }
    f.deps.repository.applyCanvasCommand.mockImplementationOnce(async () => {
      const latest = structuredClone(f.get())
      latest.revision++
      const node = latest.nodes.find((node) => node.id === 'editor')!
      if (node.type === 'video_generation') {
        if (changed === 'prompt') node.data.prompt = 'Concurrent author'
        else {
          node.data.modelConfigId = 'latest-model'
          node.data.resolution = '720p'
        }
      }
      f.set(latest)
      throw new StaleWorkflowRevisionError(1, latest)
    })
    const save = f.service.save(f.open, f.captured, {
      ...request,
      expectedPrompt: 'Keep prompt',
      prompt: 'Before {{hoodmagic:material-ref:annotation-entry}} after',
      annotationPrompt,
    })
    if (changed === 'prompt') {
      await expect(save).rejects.toMatchObject({ code: 'annotation_target_conflict' })
      expect(f.get().nodes.find((node) => node.id === 'editor')?.data).toMatchObject({ prompt: 'Concurrent author' })
    } else {
      expect(await save).toMatchObject({
        prompt: 'Before {{hoodmagic:material-ref:annotation-entry}} after',
        annotationPrompt,
      })
      expect(f.get().nodes.find((node) => node.id === 'editor')?.data).toMatchObject({
        modelConfigId: 'latest-model',
        resolution: '720p',
      })
    }
  },
)
describe('Canvas annotation semantic target saves', () => {
  it.each([
    { label: 'zero frames', keyframes: [] },
    { label: 'a frame without effective content', keyframes: [{ frameId: 'frame', objects: [], description: '  ' }] },
  ])('does not create a first derived target for $label', async ({ keyframes }) => {
    const f = await canvasFixture()
    f.deps.save.mockResolvedValueOnce({ document, materials: [] })
    await expect(
      f.service.save(f.open, f.captured, {
        operationId: 'first-empty-save',
        annotation: { source, keyframes },
      }),
    ).rejects.toThrow(/valid annotation/u)
    expect(f.get().nodes).toHaveLength(1)
    expect(f.deps.repository.applyCanvasCommand).not.toHaveBeenCalled()
    expect(await f.service.list({ workflowId: f.open.workflowId })).toEqual([])
    const journals = await f.deps.store.list!()
    expect(
      journals.every(
        (journal) =>
          !journal.targetNodeId &&
          Object.values(journal.operations).every((operation) => !operation.receipt && !operation.command),
      ),
    ).toBe(true)
  })
  it.each([false, true])(
    'saves deletion of the last annotation to the same established target (existing=%s), preserving fields and replay after restart',
    async (existing) => {
      const f = await canvasFixture({ existing })
      const first = await f.service.save(f.open, f.captured, request)
      const before = structuredClone(f.get()),
        target = before.nodes.find((node) => node.id === first.targetNodeId)
      if (target?.type !== 'video_generation') throw Error('Established video editor missing')
      target.data.prompt = 'Newest unrelated prompt'
      target.position = { x: 880, y: 140 }
      before.revision++
      f.set(before)
      const empty = { document: { ...document, version: 2 }, materials: [] }
      f.deps.save.mockResolvedValueOnce(empty)
      f.deps.project.mockResolvedValueOnce([])
      const deletion = {
        operationId: 'remove-last',
        expectedAnnotationDocument: document,
        annotation: { source, previous: document, keyframes: [] },
      }
      const receipt = await f.service.save(f.open, f.captured, deletion)
      expect(receipt).toEqual({
        ...empty,
        operationId: deletion.operationId,
        targetRevision: before.revision + 1,
        targetNodeId: first.targetNodeId,
      })
      expect(f.get().nodes).toHaveLength(before.nodes.length)
      const { annotationDocument: _previous, ...retained } = target.data
      expect(f.get().nodes.find((node) => node.id === first.targetNodeId)).toEqual({ ...target, data: retained })
      expect(f.deps.repository.applyCanvasCommand.mock.calls.at(-1)![0].operations).toEqual([
        { type: 'replace_nodes', nodes: [{ ...target, data: retained }] },
      ])
      expect(await new CanvasVideoAnnotationTargetService(f.deps).save(f.open, f.captured, deletion)).toEqual(receipt)
      expect(f.deps.repository.applyCanvasCommand).toHaveBeenCalledTimes(2)
    },
  )
  it('allows an empty save on a legacy existing target without an annotation reference, and replays its empty receipt', async () => {
    const f = await canvasFixture({ existing: true })
    f.deps.save.mockResolvedValueOnce({ document, materials: [] })
    const empty = { operationId: 'legacy-empty-save', annotation: { source, keyframes: [] } }
    const receipt = await f.service.save(f.open, f.captured, empty)
    expect(receipt).toMatchObject({ targetNodeId: 'editor', materials: [] })
    expect(f.get().nodes).toHaveLength(2)
    expect(f.get().nodes.find((node) => node.id === 'editor')?.data).not.toHaveProperty('annotationDocument')
    expect(await new CanvasVideoAnnotationTargetService(f.deps).save(f.open, f.captured, empty)).toEqual(receipt)
    expect(f.deps.repository.applyCanvasCommand).toHaveBeenCalledTimes(1)
  })
  it('creates exactly one standard unconfigured editor only on save, returns the permanent target and never dispatches generation', async () => {
    const f = await canvasFixture()
    expect(f.get().nodes).toHaveLength(1)
    const first = await f.service.save(f.open, f.captured, request)
    expect(first.targetNodeId).toBe('permanent-1')
    expect(f.get().nodes.find((node) => node.id === first.targetNodeId)).toMatchObject({
      type: 'video_generation',
      data: {
        functionMode: 'video_editor',
        modelConfigId: '',
        prompt: '',
        annotationDocument: document,
        primarySource: source,
      },
    })
    expect(await f.service.save(f.open, f.captured, request)).toEqual(first)
    expect(f.deps.repository.applyCanvasCommand).toHaveBeenCalledTimes(1)
    expect(f.deps.repository.applyCanvasCommand.mock.calls[0]![0].commandId).toMatch(/^video-annotation-/u)
  })
  it('preserves latest unrelated node fields after a concurrent graph revision change and uses one semantic update', async () => {
    const f = await canvasFixture({ existing: true })
    f.deps.repository.applyCanvasCommand.mockImplementationOnce(async () => {
      const latest = structuredClone(f.get())
      latest.revision++
      const node = latest.nodes.find((node) => node.id === 'editor')!
      node.position.x = 900
      if (node.type === 'video_generation') node.data.prompt = 'Concurrent latest'
      f.set(latest)
      throw new StaleWorkflowRevisionError(1, latest)
    })
    await f.service.save(f.open, f.captured, request)
    expect(f.get().nodes.find((node) => node.id === 'editor')).toMatchObject({
      position: { x: 900 },
      data: {
        label: 'Keep name',
        prompt: 'Concurrent latest',
        modelConfigId: 'chosen',
        resolution: '1080p',
        annotationDocument: document,
      },
    })
    expect(f.deps.repository.applyCanvasCommand.mock.calls[1]![0].operations).toHaveLength(1)
  })
  it('recovers graph success after receipt failure without adding a duplicate and refuses to recreate a deleted established node', async () => {
    const f = await canvasFixture({ failReceipt: true })
    await expect(f.service.save(f.open, f.captured, request)).rejects.toThrow('injected')
    const receipt = await new CanvasVideoAnnotationTargetService(f.deps).save(f.open, f.captured, request)
    expect(receipt.targetNodeId).toBe('permanent-1')
    expect(f.deps.save).toHaveBeenCalledTimes(1)
    expect(f.deps.repository.applyCanvasCommand).toHaveBeenCalledTimes(1)
    f.set({ ...f.get(), nodes: f.get().nodes.filter((node) => node.id !== receipt.targetNodeId) })
    await expect(f.service.save(f.open, f.captured, request)).rejects.toThrow('removed')
    await expect(
      f.service.save(f.open, f.captured, {
        ...request,
        operationId: 'next',
        expectedAnnotationDocument: document,
        annotation: { ...request.annotation, previous: document },
      }),
    ).rejects.toThrow('removed')
    expect(f.deps.repository.applyCanvasCommand).toHaveBeenCalledTimes(1)
  })
})

it('allows an explicit new derived editor after deletion, retains the old receipt, and deduplicates the new save', async () => {
  const f = await canvasFixture()
  await expect(f.service.save(f.open, f.captured, { ...request, saveAsNew: true })).rejects.toThrow('only available')
  const old = await f.service.save(f.open, f.captured, request)
  f.set({ ...f.get(), nodes: f.get().nodes.filter((node) => node.id !== old.targetNodeId) })
  const next = {
    operationId: 'save-new-target',
    saveAsNew: true,
    expectedAnnotationDocument: document,
    annotation: { ...request.annotation, previous: document },
  }
  const saved = await f.service.save(f.open, f.captured, next, {
    ...emptyVideoOperationDraft(source),
    prompt: 'Retained instruction',
    annotationDocument: document,
  })
  expect(saved.targetNodeId).toBe('permanent-2')
  expect(f.get().nodes.find((node) => node.id === saved.targetNodeId)?.data).toHaveProperty(
    'prompt',
    'Retained instruction',
  )
  expect(await f.service.save(f.open, f.captured, next)).toEqual(saved)
  await expect(f.service.save(f.open, f.captured, request)).rejects.toThrow('removed')
  expect(f.deps.repository.applyCanvasCommand).toHaveBeenCalledTimes(2)
})
it.each(['canvas', 'legacy-annotation-owner'])('recovers an interrupted earlier graph acknowledgement before admitting a different operation (owner=%s)', async workflowOwnerId => {
  const f = await canvasFixture({ failReceipt: true, workflowOwnerId })
  await expect(f.service.save(f.open, f.captured, request)).rejects.toThrow('injected')
  await expect(f.service.save(f.open, f.captured, { ...request, operationId: 'different-save' })).rejects.toThrow(
    'annotations changed',
  )
  expect(f.deps.repository.applyCanvasCommand).toHaveBeenCalledTimes(1)
  const events = await f.service.list({ workflowId: 'workflow' })
  expect(events).toHaveLength(1)
  expect(events[0]?.beforeWorkflow.nodes).toHaveLength(1)
  expect(events[0]?.workflow.nodes).toHaveLength(2)
  expect(events[0]?.workflow.nodes.some((node) => node.id === 'permanent-1')).toBe(true)
  expect(f.get().projectId).toBe(workflowOwnerId)
})
it.each([
  { mediaUrl: 'hoodmagic-media://artifact/original', workflowOwnerId: 'canvas-real' },
  { mediaUrl: `hoodmagic-media://workbench/${revision}.mp4`, workflowOwnerId: 'canvas-real' },
  { mediaUrl: 'hoodmagic-media://artifact/original', workflowOwnerId: 'legacy-real-owner' },
])(
  'commits an unconfigured editor with a Main preview ($mediaUrl, owner=$workflowOwnerId), retaining the semantic undo preimage across restart',
  async ({ mediaUrl, workflowOwnerId }) => {
    const { WorkflowRepository } = await import('../../workflows/workflowRepository')
    const repository = new WorkflowRepository({ dataDirectory: await directory(), generationRuntimeV2: true })
    const workflow = await repository.getPrimaryWorkflow(workflowOwnerId)
    const sourceNode = workflow.nodes.find((node) => node.type === 'video_generation')!
    const store = createAnnotationJournalStore(await directory(), parseCanvasAnnotationTargetJournal)
    const captured: ResolvedCanvasMedia = {
      kind: 'video',
      mediaUrl,
      title: '',
      primarySource: source,
      revision,
      availability: 'available',
      workflowRevision: workflow.revision,
    }
    const intent: OpenCanvasMediaWindowRequest = {
      workspaceItemId: 'canvas-real',
      workflowId: workflow.id,
      nodeId: sourceNode.id,
      source,
      target: { kind: 'derived' },
      initialMode: 'edit',
    }
    const deps = {
      store,
      repository,
      resolveCanvasWorkspace: async () => ({ workspaceItemId: 'canvas-real', workflowId: workflow.id, workflowOwnerId }),
      resolveSource: async () => captured,
      save: async () => prepared,
      project: async () => materials,
      getAsset: async () =>
        ({
          id: 'original',
          assetType: 'Video',
          status: 'Active',
          name: 'Original',
        }) as import('@hoodmagic/video-core').AssetItem,
    }
    const service = new CanvasVideoAnnotationTargetService(deps)
    const receipt = await service.save(intent, captured, request)
    const saved = await repository.getWorkflow(workflow.id)
    expect(saved.projectId).toBe(workflowOwnerId)
    expect(saved.nodes.find((node) => node.id === receipt.targetNodeId)).toMatchObject({
      type: 'video_generation',
      data: { functionMode: 'video_editor', modelConfigId: '', annotationDocument: document },
    })
    const editor = saved.nodes.find((node) => node.id === receipt.targetNodeId)
    if (editor?.type !== 'video_generation') throw Error('Saved semantic editor is missing')
    // Match VideoGenerationWorkflowNode: generation views, no asset library.
    // sourceAsset wins by identity, so an asset:// URL cannot fall back to a node.
    const context = { runsByNodeId: new Map(), videoGenerationViews: new Map() }
    const primary = primaryVideoComposerInput(composerInputsForNode(saved, editor.id, 'zh', context), editor)
    expect(primary).toMatchObject({ kind: 'Video', identity: 'asset:original', previewUrl: mediaUrl })
    expect(primary?.unavailable).toBeUndefined()
    expect(editor.data.primarySource).toEqual(source)
    expect(editor.data.sourceAsset).toMatchObject({
      assetId: 'original',
      assetUrl: 'asset://original',
      previewUrl: mediaUrl,
    })
    expect(saved.appliedCanvasCommands?.at(-1)?.commandId).toMatch(/^video-annotation-/u)
    const restored = await new CanvasVideoAnnotationTargetService(deps).list({ workflowId: workflow.id })
    expect(restored).toHaveLength(1)
    expect(restored[0]?.beforeWorkflow).toEqual(workflow)
    expect(restored[0]?.workflow).toEqual(saved)
    const restoredEditor = restored[0]!.workflow.nodes.find((node) => node.id === receipt.targetNodeId)
    if (restoredEditor?.type !== 'video_generation') throw Error('Restored semantic editor is missing')
    expect(
      primaryVideoComposerInput(
        composerInputsForNode(restored[0]!.workflow, restoredEditor.id, 'en', context),
        restoredEditor,
      )?.previewUrl,
    ).toBe(mediaUrl)
  },
)
