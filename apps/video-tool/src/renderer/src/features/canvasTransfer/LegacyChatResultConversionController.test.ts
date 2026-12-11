import { createCanvasPrimaryWorkflow, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import {
  type ChatResultCanvasReceipt,
  type ChatResultCanvasTransferApi,
  ChatResultCanvasTransferError,
  type ChatResultSource,
  type ConvertChatResultCanvasNodeRequest,
} from '../../../../shared/ipc/chatResultCanvasTransfer'
import { legacyCanvasConversionError } from '../../i18n/features/legacyCanvasConversion'
import {
  LegacyChatResultConversionController,
  type PendingLegacyConversion,
} from './LegacyChatResultConversionController'
import { pendingLegacyConversionStore } from './pendingLegacyConversionStore'

const source: ChatResultSource = {
  kind: 'image_artifact',
  workspaceItemId: 'old-chat',
  taskId: 'task-A',
  artifactId: 'image-A',
}
const legacyNode: WorkflowNode = {
  id: 'old-node',
  type: 'image_result',
  position: { x: 150, y: 300 },
  data: {
    name: 'Kept name',
    source: { kind: 'image_artifact', artifactId: 'image-A' },
    snapshot: {
      id: 'image-A',
      taskId: 'task-A',
      outputId: 'output-A',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/image-A',
      mimeType: 'image/png',
      sizeBytes: 42,
      source: 'provider_url',
      promotions: [],
      createdAt: '2026-10-01T00:00:00.000Z',
    },
  },
}
const deferred = <T>() => {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const settle = async () => {
  for (let index = 0; index < 12; ++index) await Promise.resolve()
}
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a submitted conversion request')
  return value
}
function fixture() {
  let workflow: WorkflowDocument = {
    ...createCanvasPrimaryWorkflow('canvas-A'),
    revision: 7,
    nodes: [structuredClone(legacyNode)],
  }
  const base = structuredClone(workflow)
  let event: Parameters<ChatResultCanvasTransferApi['onChatResultCanvasTransferred']>[0] | undefined
  const receipt: ChatResultCanvasReceipt = {
    operationId: 'operation-1',
    state: 'published',
    conversion: true,
    targetWorkspaceItemId: workflow.projectId,
    targetTitle: workflow.name,
    workflowId: workflow.id,
    nodeId: legacyNode.id,
    runId: 'V1-run',
    artifactId: 'V1-artifact',
    graphRevision: 8,
  }
  const api = {
    getChatResultCanvasLegacySource: vi.fn(async (): Promise<ChatResultSource | undefined> => source),
    convertChatResultCanvasNode: vi.fn(async (_request: ConvertChatResultCanvasNodeRequest) => receipt),
    getChatResultCanvasTransferReceipt: vi.fn(
      async (_id: string): Promise<ChatResultCanvasReceipt | undefined> => undefined,
    ),
    onChatResultCanvasTransferred: vi.fn((callback: NonNullable<typeof event>) => {
      event = callback
      return () => {
        event = undefined
      }
    }),
  }
  const records = new Map<string, string>()
  const storage = {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => {
      records.set(key, value)
    },
    removeItem: (key: string) => {
      records.delete(key)
    },
  }
  const store = pendingLegacyConversionStore(storage, base.id)
  const flushWorkflow = vi.fn(async () => structuredClone(workflow))
  let operation = 0
  const operationId = vi.fn(() => `operation-${++operation}`)
  const create = (options: { timeoutMs?: number } = {}) =>
    new LegacyChatResultConversionController({
      workflowId: base.id,
      api,
      readWorkflow: () => workflow,
      flushWorkflow,
      store,
      operationId,
      ...options,
    })
  const controller = create()
  const state = () => controller.snapshot().nodes[legacyNode.id]
  return {
    api,
    base,
    receipt,
    controller,
    create,
    state,
    store,
    records,
    flushWorkflow,
    operationId,
    read: () => workflow,
    change: (value: WorkflowDocument) => {
      workflow = value
    },
    emit: (value = receipt) => event?.({ receipt: value, beforeWorkflow: base, workflow: {} as WorkflowDocument }),
  }
}

describe('legacy Chat node conversion — context-bound, one-node, Main-only', () => {
  it.each([undefined, { label: 'Chat-looking title' }, { kind: 'image_artifact', artifactId: 'image-A' }])(
    'requires an explicit valid Main source; %j cannot authorize a conversion',
    async (value) => {
      const f = fixture()
      f.api.getChatResultCanvasLegacySource.mockResolvedValue(value as ChatResultSource | undefined)
      await f.controller.verifySource(legacyNode.id)
      await f.controller.submit(legacyNode.id)
      expect(f.state()?.sourceStatus).toBe('unavailable')
      expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
      expect(f.flushWorkflow).not.toHaveBeenCalled()
      expect(f.read()).toEqual(f.base)
    },
  )
  it('does not infer provenance from image snapshots or imported audio references on lookup failure', async () => {
    const f = fixture()
    f.api.getChatResultCanvasLegacySource.mockRejectedValue(new Error('private/raw-diagnostics'))
    f.change({
      ...f.read(),
      nodes: [
        {
          id: legacyNode.id,
          type: 'imported_result',
          position: { x: 0, y: 0 },
          data: { name: 'Chat audio', mediaKind: 'audio', reference: { snapshotId: 'snapshot', outputId: 'audio' } },
        },
      ],
    })
    await f.controller.verifySource(legacyNode.id)
    await f.controller.submit(legacyNode.id)
    expect(f.state()?.sourceStatus).toBe('unavailable')
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
  })
  it('allows a reopened menu to recheck an unavailable source at the same revision, without automatic mutation', async () => {
    const f = fixture()
    f.api.getChatResultCanvasLegacySource.mockResolvedValueOnce(undefined)
    await f.controller.verifySource(legacyNode.id)
    expect(f.state()?.sourceStatus).toBe('unavailable')
    await f.controller.verifySource(legacyNode.id)
    expect(f.state()?.source).toEqual(source)
    expect(f.api.getChatResultCanvasLegacySource).toHaveBeenCalledTimes(2)
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
  })
  it('uses only the owning context workflow and the flushed revision, with no graph rewrite', async () => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    expect(f.api.getChatResultCanvasLegacySource).toHaveBeenCalledWith({ workflowId: f.base.id, nodeId: legacyNode.id })
    f.flushWorkflow.mockResolvedValue({ ...f.base, revision: 11 })
    f.api.convertChatResultCanvasNode.mockResolvedValue({ ...f.receipt, graphRevision: 12 })
    await f.controller.submit(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledExactlyOnceWith({
      operationId: 'operation-1',
      workflowId: f.base.id,
      nodeId: legacyNode.id,
      expectedGraphRevision: 11,
    })
    expect(f.state()?.status).toBe('published')
    expect(f.store.load()).toBeUndefined()
    expect(f.read()).toEqual(f.base)
  })
  it('locks before awaiting save, including a synchronous reentrant menu callback and double click', async () => {
    const f = fixture(),
      save = deferred<WorkflowDocument>(),
      response = deferred<ChatResultCanvasReceipt>()
    await f.controller.verifySource(legacyNode.id)
    f.flushWorkflow.mockImplementation(() => save.promise)
    f.api.convertChatResultCanvasNode.mockImplementation(() => response.promise)
    const off = f.controller.subscribe(() => {
      if (f.state()?.status === 'preparing') void f.controller.submit(legacyNode.id)
    })
    const first = f.controller.submit(legacyNode.id),
      second = f.controller.submit(legacyNode.id)
    expect(f.flushWorkflow).toHaveBeenCalledTimes(1)
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    save.resolve(f.base)
    await settle()
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    response.resolve(f.receipt)
    await Promise.all([first, second])
    off()
    await f.controller.submit(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
  })
  it('does not submit on an unsaved or switched Canvas, and never falls back to the global current workflow', async () => {
    const f = fixture(),
      save = deferred<WorkflowDocument>()
    const disconnect = f.controller.connect()
    await f.controller.verifySource(legacyNode.id)
    f.flushWorkflow.mockImplementation(() => save.promise)
    const submitted = f.controller.submit(legacyNode.id)
    f.change({ ...f.base, id: 'globally-current-B', projectId: 'canvas-B' })
    save.resolve(f.base)
    await submitted
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    expect(f.store.load()).toBeUndefined()
    disconnect()
    const g = fixture()
    await g.controller.verifySource(legacyNode.id)
    g.flushWorkflow.mockRejectedValue(new Error('private save path'))
    await g.controller.submit(legacyNode.id)
    expect(g.state()).toMatchObject({ status: 'failed', error: { code: 'legacy_canvas_save_failed' } })
    expect(g.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
  })
  it('ignores a late eligibility response after node/revision changes or unmount', async () => {
    const f = fixture(),
      lookup = deferred<ChatResultSource | undefined>()
    const disconnect = f.controller.connect()
    f.api.getChatResultCanvasLegacySource.mockImplementationOnce(() => lookup.promise)
    const old = f.controller.verifySource(legacyNode.id)
    f.change({ ...f.base, revision: 8 })
    f.api.getChatResultCanvasLegacySource.mockResolvedValue(undefined)
    await f.controller.verifySource(legacyNode.id)
    lookup.resolve(source)
    await old
    expect(f.state()?.source).toBeUndefined()
    disconnect()
    const disconnected = deferred<ChatResultSource | undefined>()
    const off = f.controller.connect()
    f.api.getChatResultCanvasLegacySource.mockImplementationOnce(() => disconnected.promise)
    const check = f.controller.verifySource(legacyNode.id)
    off()
    disconnected.resolve(source)
    await check
    expect(f.state()?.source).toBeUndefined()
    await f.controller.submit(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
  })
  it('rechecks the source after a StrictMode-style disconnect/reconnect instead of caching a stale lookup', async () => {
    const f = fixture(),
      first = deferred<ChatResultSource | undefined>()
    const disconnect = f.controller.connect()
    f.api.getChatResultCanvasLegacySource.mockImplementationOnce(() => first.promise)
    const old = f.controller.verifySource(legacyNode.id)
    disconnect()
    const off = f.controller.connect()
    await f.controller.verifySource(legacyNode.id)
    first.resolve(undefined)
    await old
    expect(f.state()?.source).toEqual(source)
    off()
  })
  it('accepts a node child effect lookup started before its parent Provider connects', async () => {
    const f = fixture(),
      lookup = deferred<ChatResultSource | undefined>()
    f.api.getChatResultCanvasLegacySource.mockImplementation(() => lookup.promise)
    const childEffect = f.controller.verifySource(legacyNode.id)
    const disconnect = f.controller.connect()
    lookup.resolve(source)
    await childEffect
    expect(f.state()).toMatchObject({ sourceStatus: 'verified', source })
    disconnect()
  })
  it('recovers a lost conversion response by receipt, without sending another mutation', async () => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    f.api.convertChatResultCanvasNode.mockRejectedValue(new Error('IPC reply lost'))
    f.api.getChatResultCanvasTransferReceipt.mockResolvedValue(f.receipt)
    await f.controller.submit(legacyNode.id)
    expect(f.state()?.status).toBe('published')
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    expect(f.api.getChatResultCanvasTransferReceipt).toHaveBeenCalledWith('operation-1')
  })
  it('freezes ID/node/revision under unknown results and blocks another node until explicit same-ID recovery', async () => {
    const f = fixture()
    f.change({ ...f.base, nodes: [...f.base.nodes, { ...legacyNode, id: 'other-node' }] })
    await f.controller.verifySource(legacyNode.id)
    await f.controller.verifySource('other-node')
    f.api.convertChatResultCanvasNode.mockRejectedValueOnce(new Error('reply lost'))
    await f.controller.submit(legacyNode.id)
    const original = required(f.api.convertChatResultCanvasNode.mock.calls[0]?.[0])
    await f.controller.submit('other-node')
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    f.change({ ...f.read(), revision: 19 })
    const restored = f.create()
    const off = restored.connect()
    await settle()
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    await restored.recover(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode.mock.calls[1]?.[0]).toEqual(original)
    expect(f.operationId).toHaveBeenCalledTimes(1)
    expect(f.flushWorkflow).toHaveBeenCalledTimes(1)
    expect(restored.snapshot().nodes[legacyNode.id]?.status).toBe('published')
    off()
  })
  it('queries a restored operation even if the node has already become a generation node; never auto-resends', async () => {
    const f = fixture()
    const request: ConvertChatResultCanvasNodeRequest = {
      operationId: 'operation-1',
      workflowId: f.base.id,
      nodeId: legacyNode.id,
      expectedGraphRevision: 7,
    }
    f.store.save({ request })
    f.change({
      ...f.base,
      revision: 8,
      nodes: [
        {
          id: legacyNode.id,
          type: 'image_generation',
          position: legacyNode.position,
          data: {
            label: 'Kept name',
            prompt: 'Original recipe',
            providerProfileId: 'provider',
            modelConfigId: 'model',
            size: 'auto',
            quality: 'auto',
            outputFormat: 'png',
            count: 1,
          },
        },
      ],
    })
    f.api.getChatResultCanvasTransferReceipt.mockResolvedValue(f.receipt)
    const restored = f.create(),
      off = restored.connect()
    await settle()
    expect(f.api.getChatResultCanvasTransferReceipt).toHaveBeenCalledWith('operation-1')
    expect(restored.snapshot().nodes[legacyNode.id]?.status).toBe('published')
    expect(f.store.load()).toBeUndefined()
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    off()
  })
  it('releases a revision-conflicted ID only after Main rejects and lookup explicitly finds no operation', async () => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    f.api.convertChatResultCanvasNode.mockRejectedValueOnce(
      new ChatResultCanvasTransferError('canvas_revision_conflict'),
    )
    await f.controller.submit(legacyNode.id)
    expect(f.state()).toMatchObject({ status: 'failed', error: { code: 'canvas_revision_conflict' } })
    expect(f.store.load()).toBeUndefined()
    f.change({ ...f.base, revision: 9 })
    await f.controller.verifySource(legacyNode.id)
    f.api.convertChatResultCanvasNode.mockResolvedValue({ ...f.receipt, operationId: 'operation-2', graphRevision: 10 })
    await f.controller.submit(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode.mock.calls[1]?.[0]).toMatchObject({
      operationId: 'operation-2',
      expectedGraphRevision: 9,
    })
  })
  it('preserves a revision-conflicted pending ID when lookup itself fails', async () => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    f.api.convertChatResultCanvasNode.mockRejectedValue(new ChatResultCanvasTransferError('canvas_revision_conflict'))
    f.api.getChatResultCanvasTransferReceipt.mockRejectedValue(new Error('receipt unavailable'))
    await f.controller.submit(legacyNode.id)
    expect(f.state()?.status).toBe('uncertain')
    expect(f.store.load()?.request.operationId).toBe('operation-1')
    await f.controller.recover(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
  })
  it.each(['transfer_source_missing', 'transfer_original_missing', 'transfer_target_missing'])(
    'releases confirmed unpublished %s after a failed receipt query and remount, without resending',
    async (code) => {
      const f = fixture()
      f.change({ ...f.base, nodes: [...f.base.nodes, { ...legacyNode, id: 'other-node' }] })
      await f.controller.verifySource(legacyNode.id)
      await f.controller.verifySource('other-node')
      f.api.convertChatResultCanvasNode.mockRejectedValueOnce(new ChatResultCanvasTransferError(code, false))
      f.api.getChatResultCanvasTransferReceipt.mockRejectedValueOnce(new Error('temporary receipt loss'))
      await f.controller.submit(legacyNode.id)
      expect(f.controller.snapshot().pending?.operationId).toBe('operation-1')
      expect(f.store.load()?.failure).toEqual({ code, retryable: false })
      await f.controller.submit('other-node')
      expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)

      // The next successful query certifies terminal non-publication. Reconnect
      // must not replay a known rejection, including a deleted target.
      const restored = f.create(),
        off = restored.connect()
      await settle()
      expect(restored.snapshot().pending).toBeUndefined()
      expect(f.store.load()).toBeUndefined()
      expect(restored.snapshot().nodes[legacyNode.id]).toMatchObject({ status: 'failed', error: { code } })
      expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
      expect(f.read()).toEqual({ ...f.base, nodes: [...f.base.nodes, { ...legacyNode, id: 'other-node' }] })

      await restored.verifySource('other-node')
      f.api.convertChatResultCanvasNode.mockResolvedValue({
        ...f.receipt,
        nodeId: 'other-node',
        operationId: 'operation-2',
      })
      await restored.submit('other-node')
      expect(f.api.convertChatResultCanvasNode.mock.calls[1]?.[0]).toMatchObject({
        nodeId: 'other-node',
        operationId: 'operation-2',
      })
      off()
    },
  )
  it('releases a confirmed unpublished rejection on explicit recovery without recreating the controller', async () => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    f.api.convertChatResultCanvasNode.mockRejectedValue(
      new ChatResultCanvasTransferError('transfer_original_changed', false),
    )
    f.api.getChatResultCanvasTransferReceipt.mockRejectedValueOnce(new Error('temporary receipt loss'))
    await f.controller.submit(legacyNode.id)
    await f.controller.recover(legacyNode.id)
    expect(f.controller.snapshot().pending).toBeUndefined()
    expect(f.store.load()).toBeUndefined()
    expect(f.state()).toMatchObject({ status: 'failed', error: { code: 'transfer_original_changed' } })
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
  })
  it('retains a non-retryable uncertain failure across recreation and failed receipt reads; recovery is query-only', async () => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    f.api.convertChatResultCanvasNode.mockRejectedValue(
      new ChatResultCanvasTransferError('transfer_receipt_invalid', false),
    )
    await f.controller.submit(legacyNode.id)
    f.api.getChatResultCanvasTransferReceipt.mockRejectedValueOnce(new Error('temporary receipt loss'))
    const restored = f.create(),
      off = restored.connect()
    await settle()
    await restored.recover(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    expect(f.store.load()?.failure?.retryable).toBe(false)
    f.api.getChatResultCanvasTransferReceipt.mockResolvedValue(f.receipt)
    await restored.recover(legacyNode.id)
    expect(restored.snapshot().pending).toBeUndefined()
    off()
  })
  it.each([
    { nodeId: 'other-node' },
    { workflowId: 'other-workflow' },
    { targetWorkspaceItemId: 'canvas-B' },
    { conversion: false },
    { artifactId: '' },
    { graphRevision: 7 },
  ])('rejects an unrelated/incomplete receipt %j and retains the original operation', async (wrong) => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    f.api.convertChatResultCanvasNode.mockResolvedValue({ ...f.receipt, ...wrong })
    await f.controller.submit(legacyNode.id)
    expect(f.state()?.status).toBe('uncertain')
    expect(f.store.load()?.request.operationId).toBe('operation-1')
    expect(f.read()).toEqual(f.base)
  })
  it('does not resend after a timeout, accepts only its matching event, and ignores a late rejection', async () => {
    vi.useFakeTimers()
    try {
      const f = fixture(),
        response = deferred<ChatResultCanvasReceipt>(),
        controller = f.create({ timeoutMs: 20 })
      const off = controller.connect()
      await controller.verifySource(legacyNode.id)
      f.api.convertChatResultCanvasNode.mockImplementation(() => response.promise)
      const submitted = controller.submit(legacyNode.id)
      await vi.advanceTimersByTimeAsync(21)
      await submitted
      expect(controller.snapshot().nodes[legacyNode.id]?.status).toBe('uncertain')
      expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
      f.emit({ ...f.receipt, operationId: 'another-agent-operation' })
      expect(controller.snapshot().pending?.operationId).toBe('operation-1')
      f.emit()
      expect(controller.snapshot().pending).toBeUndefined()
      response.reject(new Error('Late failure'))
      await settle()
      expect(controller.snapshot().nodes[legacyNode.id]?.status).toBe('published')
      off()
    } finally {
      vi.useRealTimers()
    }
  })
  it('can reverify a restored legacy node after the authoritative conversion event and Undo', async () => {
    const f = fixture()
    await f.controller.verifySource(legacyNode.id)
    await f.controller.submit(legacyNode.id)
    const converted = {
      ...f.base,
      revision: 8,
      nodes: [
        {
          id: legacyNode.id,
          type: 'image_generation' as const,
          position: legacyNode.position,
          data: {
            label: 'Kept name',
            prompt: 'Recipe',
            providerProfileId: 'provider',
            modelConfigId: 'model',
            size: 'auto',
            quality: 'auto' as const,
            outputFormat: 'png' as const,
            count: 1,
          },
        },
      ],
    }
    f.controller.synchronize(converted)
    f.change({ ...f.base, revision: 9 })
    await f.controller.verifySource(legacyNode.id)
    expect(f.state()?.source).toEqual(source)
    f.api.convertChatResultCanvasNode.mockResolvedValue({ ...f.receipt, operationId: 'operation-2', graphRevision: 10 })
    await f.controller.submit(legacyNode.id)
    expect(f.api.convertChatResultCanvasNode.mock.calls[1]?.[0].operationId).toBe('operation-2')
  })
  it('keeps errors short and bilingual without paths, raw errors, models or request diagnostics', () => {
    for (const language of ['zh', 'en'] as const) {
      expect(legacyCanvasConversionError({ code: 'canvas_revision_conflict' }, language)).toMatch(
        language === 'zh' ? /画板已更新/u : /Canvas has changed/u,
      )
      expect(legacyCanvasConversionError({ code: 'transfer_recipe_unavailable' }, language)).toMatch(
        language === 'zh' ? /旧节点仍保留/u : /old node is preserved/u,
      )
      expect(legacyCanvasConversionError(new Error('C:/private/key?token=secret'), language)).not.toMatch(
        /private|secret|token|transfer_/u,
      )
    }
  })
})

describe('legacy conversion recovery journal', () => {
  const pending: PendingLegacyConversion = {
    request: { operationId: 'old-operation', workflowId: 'workflow-A', nodeId: 'old-node', expectedGraphRevision: 4 },
    failure: { code: 'transfer_receipt_invalid', retryable: false },
  }
  function storage() {
    const records = new Map<string, string>()
    return {
      records,
      api: {
        getItem: (key: string) => records.get(key) ?? null,
        setItem: (key: string, value: string) => {
          records.set(key, value)
        },
        removeItem: (key: string) => {
          records.delete(key)
        },
      },
    }
  }
  it('round-trips only a single owning-workflow request and safe failure, independently of the addition journal', () => {
    const s = storage(),
      store = pendingLegacyConversionStore(s.api, 'workflow-A')
    s.records.set('hoodmagic.chat-result-canvas.pending.v1', 'Dirac-owned')
    store.save(pending)
    expect(store.load()).toEqual(pending)
    expect(pendingLegacyConversionStore(s.api, 'workflow-B').load()).toBeUndefined()
    expect([...s.records.values()].join()).not.toMatch(/recipe|fileUrl|artifactId|prompt/u)
    store.clear('old-operation')
    expect(s.records.get('hoodmagic.chat-result-canvas.pending.v1')).toBe('Dirac-owned')
  })
  it('does not let an older late receipt clear a newer operation', () => {
    const s = storage(),
      store = pendingLegacyConversionStore(s.api, 'workflow-A')
    store.save({ request: { ...pending.request, operationId: 'new-operation' } })
    store.clear('old-operation')
    expect(store.load()?.request.operationId).toBe('new-operation')
  })
  it('ignores malformed, foreign, oversized and path-injected journal records', () => {
    const s = storage(),
      store = pendingLegacyConversionStore(s.api, 'workflow-A')
    for (const text of [
      'not json',
      'x'.repeat(2001),
      JSON.stringify({ request: { ...pending.request, workflowId: 'workflow-B' } }),
      JSON.stringify({ request: { ...pending.request, nodeId: 'C:/private/key' } }),
      JSON.stringify({ request: { ...pending.request, recipe: { prompt: 'private' } } }),
    ]) {
      s.records.set('hoodmagic.legacy-chat-conversion.pending.v1:workflow-A', text)
      expect(store.load()).toBeUndefined()
    }
  })
  it('does not persist a raw diagnostic code or fail normal use if profile storage is denied', () => {
    const s = storage(),
      store = pendingLegacyConversionStore(s.api, 'workflow-A')
    store.save({ ...pending, failure: { code: 'C:/private/key?token=secret', retryable: true } })
    expect([...s.records.values()].join()).not.toMatch(/private|token|secret/u)
    const denied = pendingLegacyConversionStore(
      {
        getItem() {
          throw Error('denied')
        },
        setItem() {
          throw Error('denied')
        },
        removeItem() {
          throw Error('denied')
        },
      },
      'workflow-A',
    )
    expect(denied.load()).toBeUndefined()
    expect(() => denied.save(pending)).not.toThrow()
    expect(() => denied.clear('old-operation')).not.toThrow()
  })
})
