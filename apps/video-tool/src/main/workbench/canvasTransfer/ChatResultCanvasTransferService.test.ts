import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, type WorkflowNode } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatResultCanvasTransferError } from '../../../shared/ipc/chatResultCanvasTransfer'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import {
  type ChatResultCanvasTransferDependencies,
  ChatResultCanvasTransferService,
  chatResultTransferOperationId,
  type PreparedChatResult,
} from './ChatResultCanvasTransferService'

const base = resolve(process.cwd(), '../../tmp/chat-canvas-transfer/service-tests')
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture(workflowOwnerId = 'canvas-A') {
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'case-'))
  cleanups.push(async () => {
    const child = relative(base, root)
    if (!child || child.startsWith('..')) throw new Error('Unsafe test cleanup')
    await rm(root, { recursive: true, force: true })
  })
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanups.push(async () => {
    await db.close()
  })
  const data = createDefaultVideoToolData()
  const now = '2026-09-30T00:00:00.000Z'
  data.workspaceItems = [
    { id: 'chat-A', kind: 'chat', title: 'Chat A', taskIds: [], sortOrder: 0, createdAt: now, updatedAt: now },
    {
      id: 'canvas-A',
      kind: 'canvas',
      title: 'Canvas A',
      workflowOwnerId,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
  ]
  data.activeWorkspaceItem = { id: 'chat-A', kind: 'chat' }
  const updated = vi.fn()
  const repository = new WorkflowRepository({
    dataDirectory: root,
    onWorkflowUpdated: updated,
    assertProjectExists: async (id) => {
      if (!data.workspaceItems.some((item) => item.kind === 'canvas' && item.workflowOwnerId === id))
        throw new Error('Canvas missing')
    },
  })
  await repository.getPrimaryWorkflow(workflowOwnerId, createCanvasPrimaryWorkflow)
  const managed = new ManagedContentStore(root, db)
  const original = join(root, 'source.png')
  await sharp({ create: { width: 20, height: 12, channels: 4, background: '#f08080' } })
    .png()
    .toFile(original)
  const source = {
    kind: 'image_artifact' as const,
    workspaceItemId: 'chat-A',
    taskId: 'image-task-A',
    artifactId: 'image-second',
  }
  const request = {
    operationId: 'transfer-A',
    source,
    target: { kind: 'existing' as const, workspaceItemId: 'canvas-A', expectedGraphRevision: 0 },
  }
  let recipe = 'accepted original prompt',
    fault: string | undefined,
    legacy = false
  const versions = new Map<string, { runId: string; artifactId: string }>()
  const resolveSource = vi.fn(async () => ({ prompt: recipe }))
  const registerVersion = vi.fn(
    async (input: Parameters<ChatResultCanvasTransferDependencies['registerVersion']>[0]) => {
      const previous = versions.get(input.commandId)
      if (previous) return previous
      const version = { runId: `run-${versions.size}`, artifactId: `artifact-${versions.size}` }
      versions.set(input.commandId, version)
      return version
    },
  )
  const publish = vi.fn()
  const deps: ChatResultCanvasTransferDependencies = {
    store: db,
    readData: async () => data,
    transactData: async (update) => {
      Object.assign(data, update(data))
    },
    getCanvas: (id) => repository.getPrimaryWorkflow(id, createCanvasPrimaryWorkflow),
    getWorkflow: (id) => repository.getWorkflow(id),
    resolve: resolveSource,
    prepare: async (frozen, operationId): Promise<PreparedChatResult> => {
      const imported = await managed.importFile(original, { ownerOperationId: operationId, originalName: 'source.png' })
      return {
        mediaKind: 'image',
        title: 'Accepted image',
        sourceCreatedAt: now,
        node: {
          id: 'draft',
          type: 'image_generation',
          position: { x: 0, y: 0 },
          data: {
            label: 'Accepted image',
            prompt: (frozen as { prompt: string }).prompt,
            modelConfigId: 'removed-model',
            providerProfileId: 'original-provider',
            size: '1024x1024',
            quality: 'high',
            outputFormat: 'png',
            count: 4,
            aspectRatio: '1:1',
            resolutionTier: '2k',
          },
        },
        inputSnapshot: { prompt: (frozen as { prompt: string }).prompt },
        configurationSnapshot: { count: 4, seed: -1, watermark: false },
        artifact: {
          locator: { kind: 'controlled_local', url: managedContentUrl(imported.content.id) },
          contentIdentity: imported.content.sha256,
          metadata: { mimeType: imported.content.mimeType, sizeBytes: imported.content.sizeBytes },
        },
        contentIds: [imported.content.id],
      }
    },
    verifyPrepared: async (prepared) => {
      for (const id of prepared.contentIds) await managed.resolve(id)
    },
    applyCommand: (command) => repository.applyCanvasCommand(command, { notify: false }),
    registerVersion,
    legacySource: async () => (legacy ? source : undefined),
    publish,
    checkpoint: async (stage) => {
      if (fault === stage) {
        fault = undefined
        throw new Error(`Injected ${stage} failure`)
      }
    },
  }
  let service = new ChatResultCanvasTransferService(deps)
  cleanups.push(() => service.dispose())
  return {
    root,
    db,
    repository,
    data,
    managed,
    original,
    workflowOwnerId,
    dependencies: deps,
    request,
    resolveSource,
    registerVersion,
    publish,
    updated,
    service: () => service,
    fault: (stage: string) => {
      fault = stage
    },
    mutateSource: () => {
      recipe = 'latest unrelated draft'
    },
    allowLegacy: () => {
      legacy = true
    },
    restart: async () => {
      await service.dispose()
      service = new ChatResultCanvasTransferService(deps)
      await service.recover()
    },
  }
}

describe('durable Chat result → Canvas semantic publication', () => {
  it('lists and adopts into a legacy Canvas task with a distinct native workflow owner while retaining exact original bytes', async () => {
    const f = await fixture('legacy-project-owner'), before = structuredClone(f.data.workspaceItems), workflow = await f.repository.getPrimaryWorkflow(f.workflowOwnerId)
    const prepare = vi.spyOn(f.dependencies, 'prepare')
    expect(await f.service().targets()).toEqual([{ workspaceItemId: 'canvas-A', workflowId: workflow.id, title: 'Canvas A', graphRevision: workflow.revision }])
    const receipt = await f.service().add(f.request, { requireExactTargetRevision: true }), graph = await f.repository.getWorkflow(receipt.workflowId)
    expect(receipt).toMatchObject({ targetWorkspaceItemId: 'canvas-A', workflowId: workflow.id, state: 'published' })
    expect(graph.projectId).toBe(f.workflowOwnerId); expect(graph.nodes).toHaveLength(1)
    expect(graph.nodes[0]).toMatchObject({ type: 'image_generation', data: { prompt: 'accepted original prompt' } })
    expect(prepare).toHaveBeenCalledOnce(); expect(prepare.mock.calls[0]![2]).toBe('canvas-A')
    expect(f.registerVersion.mock.calls[0]![0]).toMatchObject({ workflowId: workflow.id, nodeId: receipt.nodeId })
    const roots = await f.db.workbench({ type: 'listManagedRoots', input: {} })
    expect(roots).toHaveLength(1)
    const original = await f.managed.resolve(roots[0]!.id)
    expect(await readFile(original.filePath)).toEqual(await readFile(f.original))
    expect(f.data.workspaceItems).toEqual(before); expect(f.data.activeWorkspaceItem).toEqual({ id: 'chat-A', kind: 'chat' })
    expect(await f.service().receipt(f.request.operationId)).toEqual(receipt)
    expect(f.resolveSource).toHaveBeenCalledOnce(); expect(f.registerVersion).toHaveBeenCalledOnce()
  })

  it('keeps a legacy Canvas exact revision guard after restart and refuses a later human edit without a generation version', async () => {
    const f = await fixture('legacy-project-owner'), workflow = await f.repository.getPrimaryWorkflow(f.workflowOwnerId), before = structuredClone(f.data.workspaceItems)
    f.fault('prepared')
    await expect(f.service().add(f.request, { requireExactTargetRevision: true })).rejects.toThrow('Injected prepared')
    const human = await f.repository.applyCanvasCommand({ commandId: 'legacy-human-before-publish', workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'legacy-human-draft', type: 'prompt', position: { x: 99, y: 99 }, data: { label: 'Human', text: 'Keep the legacy Canvas edit' } }] }] })
    await f.restart()
    await expect(f.service().add(f.request, { requireExactTargetRevision: true })).rejects.toMatchObject({ code: 'canvas_revision_conflict' })
    expect(await f.repository.getWorkflow(workflow.id)).toEqual(human.workflow)
    expect(f.registerVersion).not.toHaveBeenCalled(); expect(f.publish).not.toHaveBeenCalled()
    expect(f.data.workspaceItems).toEqual(before)
  })

  it('recovers a committed legacy Canvas transfer without replacing its task ID or later human graph edits', async () => {
    const f = await fixture('legacy-project-owner'), workflow = await f.repository.getPrimaryWorkflow(f.workflowOwnerId), before = structuredClone(f.data.workspaceItems)
    f.fault('graph')
    await expect(f.service().add(f.request, { requireExactTargetRevision: true })).rejects.toThrow('Injected graph')
    const accepted = await f.repository.getWorkflow(workflow.id), nodeId = accepted.nodes[0]!.id
    const human = await f.repository.applyCanvasCommand({ commandId: 'legacy-human-after-graph', workflowId: workflow.id, expectedGraphRevision: accepted.revision, operations: [{ type: 'move_nodes', positions: { [nodeId]: { x: 700, y: 900 } } }] })
    f.mutateSource(); await f.restart()
    const receipt = await f.service().add(f.request, { requireExactTargetRevision: true })
    expect(receipt).toMatchObject({ targetWorkspaceItemId: 'canvas-A', workflowId: workflow.id, nodeId })
    expect(await f.repository.getWorkflow(workflow.id)).toEqual(human.workflow)
    expect(f.registerVersion).toHaveBeenCalledOnce(); expect(f.resolveSource).toHaveBeenCalledOnce()
    expect(f.registerVersion.mock.calls[0]![0].prepared.inputSnapshot.prompt).toBe('accepted original prompt')
    expect(f.data.workspaceItems).toEqual(before)
  })

  it('resolves and converts a verified legacy result through its real Canvas task rather than treating the graph owner as the task', async () => {
    const f = await fixture('legacy-project-owner'), workflow = await f.repository.getPrimaryWorkflow(f.workflowOwnerId)
    const legacy: WorkflowNode = { id: 'legacy-owner-result', type: 'image_result', position: { x: 451, y: -127 }, data: { name: 'Original legacy result', binding: { mode: 'pinned', sourceNodeId: 'historical-node', runId: 'historical-run', artifactId: 'historical-artifact' } } }
    const graph = await f.repository.saveWorkflow({ workflow: { ...workflow, nodes: [legacy] }, expectedRevision: workflow.revision }), before = structuredClone(f.data.workspaceItems)
    f.allowLegacy()
    expect(await f.service().legacySource({ workflowId: graph.id, nodeId: legacy.id })).toEqual(f.request.source)
    const request = { operationId: 'convert-legacy-owner', workflowId: graph.id, nodeId: legacy.id, expectedGraphRevision: graph.revision }, receipt = await f.service().convert(request)
    expect(receipt).toMatchObject({ targetWorkspaceItemId: 'canvas-A', workflowId: workflow.id, nodeId: legacy.id, conversion: true })
    const result = await f.repository.getWorkflow(graph.id)
    expect(result.projectId).toBe(f.workflowOwnerId); expect(result.nodes).toHaveLength(1)
    expect(result.nodes[0]).toMatchObject({ id: legacy.id, position: legacy.position, type: 'image_generation', data: { label: 'Original legacy result', labelMode: 'custom' } })
    expect(f.data.workspaceItems).toEqual(before)
    expect(await f.service().convert(request)).toEqual(receipt); expect(f.registerVersion).toHaveBeenCalledOnce()
    await expect(f.service().convert({ ...request, operationId: 'stale-legacy-owner-convert' })).rejects.toMatchObject({ code: 'canvas_revision_conflict' })
  })

  it('refuses ambiguous reverse task ownership instead of choosing an arbitrary legacy conversion destination', async () => {
    const f = await fixture('legacy-project-owner'), workflow = await f.repository.getPrimaryWorkflow(f.workflowOwnerId), canvas = f.data.workspaceItems.find(item => item.kind === 'canvas')!
    f.data.workspaceItems.push({ ...canvas, id: 'another-visible-task', title: 'Ambiguous owner' })
    const before = await f.repository.getWorkflow(workflow.id)
    f.allowLegacy()
    await expect(f.service().legacySource({ workflowId: workflow.id, nodeId: 'legacy-result' })).rejects.toMatchObject({ code: 'transfer_target_invalid', retryable: false })
    await expect(f.service().convert({ operationId: 'ambiguous-owner-convert', workflowId: workflow.id, nodeId: 'legacy-result', expectedGraphRevision: workflow.revision })).rejects.toMatchObject({ code: 'transfer_target_invalid', retryable: false })
    expect(f.resolveSource).not.toHaveBeenCalled(); expect(f.registerVersion).not.toHaveBeenCalled()
    expect(await f.repository.getWorkflow(workflow.id)).toEqual(before)
  })

  it('keeps an assistant exact target revision through preparation and restart and rejects a later human edit', async () => {
    const f = await fixture(), workflow = await f.repository.getPrimaryWorkflow('canvas-A')
    f.fault('prepared')
    await expect(f.service().add(f.request, { requireExactTargetRevision: true })).rejects.toThrow('Injected prepared')
    const changed = await f.repository.applyCanvasCommand({ commandId: 'human-before-publication', workflowId: workflow.id, expectedGraphRevision: 0, operations: [{ type: 'add_nodes', nodes: [{ id: 'human-draft', type: 'prompt', position: { x: 99, y: 99 }, data: { label: '人工', text: '保存人工版本' } }] }] })
    await f.restart()
    await expect(f.service().add(f.request, { requireExactTargetRevision: true })).rejects.toMatchObject({ code: 'canvas_revision_conflict' })
    expect(await f.repository.getWorkflow(workflow.id)).toEqual(changed.workflow)
    expect(f.registerVersion).not.toHaveBeenCalled()
    const stored = await f.db.workbench({ type: 'getOperation', input: { id: chatResultTransferOperationId(f.request.operationId) } })
    expect(stored?.privateData).toMatchObject({ strictTargetRevision: 0 })
    await expect(f.service().add(f.request)).rejects.toMatchObject({ code: 'transfer_operation_conflict' })
  })
  it('recovers an already committed strict transfer after a graph acknowledgement loss without altering later human edits', async () => {
    const f = await fixture(), workflow = await f.repository.getPrimaryWorkflow('canvas-A')
    f.fault('graph')
    await expect(f.service().add(f.request, { requireExactTargetRevision: true })).rejects.toThrow('Injected graph')
    const accepted = await f.repository.getWorkflow(workflow.id)
    expect(accepted.nodes).toHaveLength(1)
    const changed = await f.repository.applyCanvasCommand({ commandId: 'human-after-publication', workflowId: workflow.id, expectedGraphRevision: accepted.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'human-draft', type: 'prompt', position: { x: 99, y: 99 }, data: { label: '人工', text: '保留' } }] }] })
    await f.restart()
    expect(await f.service().add(f.request, { requireExactTargetRevision: true })).toMatchObject({ state: 'published' })
    expect(await f.repository.getWorkflow(workflow.id)).toEqual(changed.workflow)
    expect(f.registerVersion).toHaveBeenCalledOnce()
  })
  it('redelivers the durable published semantic event on receipt recovery without overwriting later graph edits', async () => {
    const f = await fixture()
    const receipt = await f.service().add(f.request)
    const event = structuredClone(f.publish.mock.calls[0]![0])
    f.publish.mockClear()
    const changed = await f.repository.applyCanvasCommand({
      commandId: 'independent-later-edit',
      workflowId: receipt.workflowId,
      expectedGraphRevision: receipt.graphRevision,
      operations: [
        {
          type: 'add_nodes',
          nodes: [
            {
              id: 'later-prompt-draft',
              type: 'prompt',
              position: { x: 900, y: 0 },
              data: { label: 'Unrelated later work', text: 'Keep this edit' },
            },
          ],
        },
      ],
    })
    await f.restart()
    await expect(f.service().receipt(receipt.operationId)).resolves.toEqual(receipt)
    expect(f.publish).toHaveBeenCalledOnce()
    expect(f.publish.mock.calls[0]![0]).toEqual(event)
    expect(await f.repository.getWorkflow(receipt.workflowId)).toEqual(changed.workflow)
    expect(f.registerVersion).toHaveBeenCalledOnce()
  })

  it('keeps publication successful when a window delivery fails and retries only the frozen event', async () => {
    const f = await fixture()
    f.publish.mockImplementationOnce(() => {
      throw new Error('Window closed after durable publication')
    })
    const receipt = await f.service().add(f.request)
    const originalEvent = structuredClone(f.publish.mock.calls[0]![0])
    await f.restart()
    await expect(f.service().receipt(receipt.operationId)).resolves.toEqual(receipt)
    expect(f.publish).toHaveBeenCalledTimes(2)
    expect(f.publish.mock.calls[1]![0]).toEqual(originalEvent)
    expect(f.registerVersion).toHaveBeenCalledOnce()
    expect((await f.repository.getWorkflow(receipt.workflowId)).nodes).toHaveLength(1)
  })

  it('releases temporary operation roots after a post-publication crash while retaining the target original', async () => {
    const f = await fixture()
    f.fault('published')
    await expect(f.service().add(f.request)).rejects.toThrow('Injected published failure')
    const ownerId = chatResultTransferOperationId(f.request.operationId)
    const operation = await f.db.workbench({ type: 'getOperation', input: { id: ownerId } })
    const prepared = (operation?.privateData as { prepared: PreparedChatResult }).prepared
    const contentId = prepared.contentIds[0]!
    const root = { ownerKind: 'operation' as const, ownerId, referenceId: contentId }
    expect(await f.db.workbench({ type: 'getManagedRoot', input: root })).toBeDefined()
    await f.restart()
    expect(await f.db.workbench({ type: 'getManagedRoot', input: root })).toBeUndefined()
    const receipt = await f.service().receipt(f.request.operationId)
    expect(receipt?.state).toBe('published')
    expect(await readFile((await f.managed.resolve(contentId)).filePath)).toBeTruthy()
    expect(f.registerVersion).toHaveBeenCalledOnce()
  })

  it('confirms a definitive pre-publication source rejection without freezing every later result action', async () => {
    const f = await fixture()
    f.resolveSource.mockRejectedValueOnce(new ChatResultCanvasTransferError('transfer_original_missing', false))
    await expect(f.service().add(f.request)).rejects.toMatchObject({ code: 'transfer_original_missing' })
    await expect(f.service().receipt(f.request.operationId)).resolves.toBeUndefined()
    expect(f.resolveSource).toHaveBeenCalledOnce()
    expect(f.registerVersion).not.toHaveBeenCalled()
    expect(f.publish).not.toHaveBeenCalled()
    expect((await f.repository.getPrimaryWorkflow('canvas-A', createCanvasPrimaryWorkflow)).nodes).toEqual([])
    await f.restart()
    await expect(f.service().receipt(f.request.operationId)).resolves.toBeUndefined()
    await expect(f.service().add(f.request)).rejects.toMatchObject({ code: 'transfer_original_missing' })
    // A repaired source needs a deliberate new action, not an automatic replay
    // of an operation that Main has certified never reached publication.
    const retry = await f.service().add({ ...f.request, operationId: 'explicit-repaired-source-action' })
    expect(retry.state).toBe('published')
    expect(f.registerVersion).toHaveBeenCalledOnce()
  })

  it('creates one standard node, publishes only after a V1 receipt and leaves active Chat untouched', async () => {
    const f = await fixture()
    const receipt = await f.service().add(f.request)
    expect(receipt).toMatchObject({
      state: 'published',
      targetWorkspaceItemId: 'canvas-A',
      runId: 'run-0',
      artifactId: 'artifact-0',
    })
    const workflow = await f.repository.getWorkflow(receipt.workflowId)
    expect(workflow.nodes).toHaveLength(1)
    expect(workflow.nodes[0]).toMatchObject({
      id: receipt.nodeId,
      type: 'image_generation',
      data: { prompt: 'accepted original prompt', count: 4, modelConfigId: 'removed-model' },
    })
    expect('sourceAsset' in workflow.nodes[0]!.data).toBe(false)
    expect(f.data.activeWorkspaceItem).toEqual({ id: 'chat-A', kind: 'chat' })
    expect(f.updated).not.toHaveBeenCalled()
    expect(f.publish).toHaveBeenCalledOnce()
    const roots = await f.db.workbench({ type: 'listManagedRoots', input: {} })
    expect(roots).toHaveLength(1)
    f.data.workspaceItems = f.data.workspaceItems.filter((item) => item.id !== 'chat-A')
    expect(await readFile((await f.managed.resolve(roots[0]!.id)).filePath)).toBeTruthy()
  })

  it('double click and receipt query reuse the same durable operation and reject retargeting', async () => {
    const f = await fixture()
    const [first, second] = await Promise.all([f.service().add(f.request), f.service().add(f.request)])
    expect(second).toEqual(first)
    expect(await f.service().receipt(f.request.operationId)).toEqual(first)
    expect(f.resolveSource).toHaveBeenCalledOnce()
    expect((await f.repository.getWorkflow(first.workflowId)).nodes).toHaveLength(1)
    await expect(
      f.service().add({ ...f.request, source: { ...f.request.source, artifactId: 'another-result' } }),
    ).rejects.toMatchObject({ code: 'transfer_operation_conflict' })
  })

  it.each(['claimed', 'resolved', 'prepared', 'target', 'graph', 'version', 'published'])(
    'recovers the same identities after a %s-stage failure',
    async (stage) => {
      const f = await fixture()
      f.fault(stage)
      await expect(f.service().add(f.request)).rejects.toThrow('Injected')
      if (stage !== 'claimed') f.mutateSource()
      await f.restart()
      const receipt = await f.service().receipt(f.request.operationId)
      expect(receipt?.state).toBe('published')
      const workflow = await f.repository.getWorkflow(receipt!.workflowId)
      expect(workflow.nodes).toHaveLength(1)
      expect(workflow.nodes[0]).toMatchObject({ id: receipt!.nodeId, data: { prompt: 'accepted original prompt' } })
      expect(
        new Set(f.registerVersion.mock.results.filter((result) => result.type === 'return').map(() => receipt!.runId))
          .size,
      ).toBe(1)
    },
  )

  it('creates a new destination only on submit, never changes Chat navigation, and reuses it after restart', async () => {
    const f = await fixture()
    expect((await f.service().targets()).map((target) => target.workspaceItemId)).toEqual(['canvas-A'])
    const request = { ...f.request, target: { kind: 'new' as const, title: 'New destination' } }
    f.fault('graph')
    await expect(f.service().add(request)).rejects.toThrow()
    await f.restart()
    const receipt = await f.service().receipt(request.operationId)
    expect(f.data.workspaceItems.filter((item) => item.title === 'New destination')).toHaveLength(1)
    expect((await f.repository.getWorkflow(receipt!.workflowId)).nodes).toHaveLength(1)
    expect(f.data.activeWorkspaceItem?.id).toBe('chat-A')
  })

  it('rebases a pure addition onto the latest target without overwriting unrelated graph edits', async () => {
    const f = await fixture()
    await f.repository.applyCanvasCommand({
      workflowId: 'workflow-canvas-A-primary',
      commandId: 'other-edit',
      expectedGraphRevision: 0,
      operations: [
        {
          type: 'add_nodes',
          nodes: [
            {
              id: 'other-draft',
              type: 'prompt',
              position: { x: 120, y: 100 },
              data: { label: 'Other work', text: 'Preserved user work' },
            },
          ],
        },
      ],
    })
    const receipt = await f.service().add(f.request)
    const workflow = await f.repository.getWorkflow(receipt.workflowId)
    expect(workflow.nodes).toHaveLength(2)
    expect(workflow.nodes[0]!.data).toMatchObject({ text: 'Preserved user work' })
    expect(workflow.nodes[1]!.position).not.toEqual(workflow.nodes[0]!.position)
    expect(workflow.revision).toBe(2)
  })

  it('does not recreate an operation-owned new target that was deleted after its target checkpoint', async () => {
    const f = await fixture()
    const request = { ...f.request, target: { kind: 'new' as const, title: 'Deleted new destination' } }
    f.fault('target')
    await expect(f.service().add(request)).rejects.toThrow('Injected')
    const target = f.data.workspaceItems.find((item) => item.title === request.target.title)!
    f.data.workspaceItems = f.data.workspaceItems.filter((item) => item.id !== target.id)
    await f.restart()
    await expect(f.service().receipt(request.operationId)).resolves.toBeUndefined()
    await expect(f.service().add(request)).rejects.toMatchObject({ code: 'transfer_target_missing', retryable: false })
    expect(f.data.workspaceItems.some((item) => item.id === target.id)).toBe(false)
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
    expect(f.publish).not.toHaveBeenCalled()
  })

  it('converts only positively verified old nodes and retains permanent identity, name, position, group and usable edges', async () => {
    const f = await fixture()
    const original = await f.repository.getPrimaryWorkflow('canvas-A', createCanvasPrimaryWorkflow)
    const legacy: WorkflowNode = {
      id: 'old-result',
      type: 'image_result',
      position: { x: 451, y: -127 },
      groupId: 'user-group',
      data: {
        name: 'My original name',
        binding: {
          mode: 'pinned',
          sourceNodeId: 'historical-node',
          runId: 'historical-run',
          artifactId: 'historical-artifact',
        },
      },
    }
    const consumer: WorkflowNode = {
      id: 'consumer',
      type: 'image_generation',
      position: { x: 950, y: 0 },
      groupId: 'user-group',
      data: {
        label: 'Consumer',
        providerProfileId: 'provider',
        modelConfigId: 'model',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
      },
    }
    const before = await f.repository.saveWorkflow({
      workflow: {
        ...original,
        nodes: [legacy, consumer],
        groups: [{ id: 'user-group', name: 'My group' }],
        edges: [
          {
            id: 'edge-1',
            sourceNodeId: legacy.id,
            sourceHandle: 'image',
            targetNodeId: consumer.id,
            targetHandle: 'referenceImages',
            order: 0,
          },
        ],
      },
      expectedRevision: original.revision,
    })
    const command = {
      operationId: 'conversion-A',
      workflowId: before.id,
      nodeId: legacy.id,
      expectedGraphRevision: before.revision,
    }
    await expect(f.service().convert(command)).rejects.toMatchObject({ code: 'transfer_legacy_source_unavailable' })
    f.allowLegacy()
    const receipt = await f.service().convert(command)
    expect(receipt).toMatchObject({ nodeId: legacy.id, conversion: true })
    const result = await f.repository.getWorkflow(before.id)
    expect(result.nodes[0]).toMatchObject({
      id: legacy.id,
      position: legacy.position,
      groupId: legacy.groupId,
      type: 'image_generation',
      data: { label: legacy.data.name, labelMode: 'custom', count: 4 },
    })
    expect(result.edges).toEqual([{ ...before.edges[0], binding: { mode: 'follow_active', sourceNodeId: legacy.id } }])
    expect(result.groups).toEqual(before.groups)
    expect(await f.service().convert(command)).toEqual(receipt)
    expect(f.publish).toHaveBeenCalledTimes(2)
    expect(f.publish.mock.calls[1]![0]).toEqual(f.publish.mock.calls[0]![0])
    expect(f.registerVersion).toHaveBeenCalledOnce()
    await expect(f.service().convert({ ...command, operationId: 'stale-conversion' })).rejects.toMatchObject({
      code: 'canvas_revision_conflict',
    })
  })
})
