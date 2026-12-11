import { describe, expect, it, vi } from 'vitest'
import {
  ChatResultCanvasTransferError,
  type AddChatResultToCanvasRequest,
  type ChatResultCanvasReceipt,
  type ChatResultCanvasTransferApi,
  type ChatResultSource,
} from '../../../../shared/ipc/chatResultCanvasTransfer'
import { ChatResultCanvasTransferController, type PendingCanvasTransferStore } from './ChatResultCanvasTransferController'
import { canvasTransferErrorMessage } from '../../i18n/features/canvasTransfer'

const source: ChatResultSource = {
  kind: 'image_artifact', workspaceItemId: 'chat-A', taskId: 'task-A', artifactId: 'image-2',
}
const receipt: ChatResultCanvasReceipt = {
  operationId: 'operation-1', state: 'published', targetWorkspaceItemId: 'canvas-B',
  targetTitle: 'My Canvas', workflowId: 'workflow-B', nodeId: 'permanent-node',
  runId: 'V1-run', artifactId: 'V1-artifact', graphRevision: 8,
}
const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function fixture() {
  let event: Parameters<ChatResultCanvasTransferApi['onChatResultCanvasTransferred']>[0] | undefined
  const unsubscribe = vi.fn()
  const api = {
    listChatResultCanvasTargets: vi.fn(async () => [
      { workspaceItemId: 'canvas-B', workflowId: 'workflow-B', title: 'My Canvas', folderTitle: 'Folder B', graphRevision: 7 },
    ]),
    addChatResultToCanvas: vi.fn(async (_request: AddChatResultToCanvasRequest) => receipt),
    getChatResultCanvasTransferReceipt: vi.fn(async (_operationId: string): Promise<ChatResultCanvasReceipt | undefined> => undefined),
    onChatResultCanvasTransferred: vi.fn((callback: Parameters<ChatResultCanvasTransferApi['onChatResultCanvasTransferred']>[0]) => { event = callback; return unsubscribe }),
  } satisfies Pick<ChatResultCanvasTransferApi, 'listChatResultCanvasTargets' | 'addChatResultToCanvas' | 'getChatResultCanvasTransferReceipt' | 'onChatResultCanvasTransferred'>
  let saved: ReturnType<PendingCanvasTransferStore['load']>
  let recent: string | undefined
  const store: PendingCanvasTransferStore = {
    load: () => saved, save: (value) => { saved = value }, clear: () => { saved = undefined },
    recent: () => recent, remember: (id) => { recent = id },
  }
  const controller = new ChatResultCanvasTransferController({ api, store, operationId: () => 'operation-1' })
  const open = () => controller.open({ source, mediaKind: 'image', title: 'Second image' })
  return { api, controller, store, open, unsubscribe, emit: (value: Parameters<NonNullable<typeof event>>[0]) => event?.(value) }
}

describe('Chat result → Canvas UI controller', () => {
  it('loads revisions without publishing or navigating and defaults a sole target only', async () => {
    const f = fixture()
    await f.open()
    expect(f.controller.snapshot()).toMatchObject({ open: true, selectedId: 'canvas-B', targetsStatus: 'ready', status: 'idle' })
    expect(f.api.addChatResultToCanvas).not.toHaveBeenCalled()
    expect(f.store.load()).toBeUndefined()
    f.controller.close()
    expect(f.controller.snapshot().open).toBe(false)
    expect(f.api.addChatResultToCanvas).not.toHaveBeenCalled()
  })

  it('freezes the exact clicked identity/revision and submits once under double activation', async () => {
    const f = fixture(), pending = deferred<ChatResultCanvasReceipt>()
    f.api.addChatResultToCanvas.mockImplementation(() => pending.promise)
    await f.open()
    const first = f.controller.submit(), second = f.controller.submit()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledWith({
      operationId: 'operation-1', source,
      target: { kind: 'existing', workspaceItemId: 'canvas-B', expectedGraphRevision: 7 },
    })
    f.controller.chooseNew()
    f.controller.setNewTitle('Must not retarget a pending operation')
    expect(f.store.load()?.request.target).toEqual({ kind: 'existing', workspaceItemId: 'canvas-B', expectedGraphRevision: 7 })
    pending.resolve(receipt)
    await Promise.all([first, second])
    expect(f.controller.snapshot()).toMatchObject({ open: false, status: 'published', receipt })
    expect(f.store.load()).toBeUndefined()
    expect(f.store.recent()).toBe('canvas-B')
  })

  it('shows new-name input when no targets exist but never creates an empty project', async () => {
    const f = fixture()
    f.api.listChatResultCanvasTargets.mockResolvedValue([])
    await f.open()
    expect(f.controller.snapshot().targetMode).toBe('new')
    await f.controller.submit()
    expect(f.api.addChatResultToCanvas).not.toHaveBeenCalled()
    expect(f.controller.snapshot().error?.code).toBe('transfer_title_required')
    f.controller.setNewTitle('  A new Canvas  ')
    await f.controller.submit()
    expect(f.api.addChatResultToCanvas.mock.calls[0]?.[0]?.target).toEqual({ kind: 'new', title: 'A new Canvas' })
  })

  it('does not confuse a failed target read with an empty list and permits retry', async () => {
    const f = fixture()
    f.api.listChatResultCanvasTargets.mockRejectedValueOnce(new Error('secret path must not be shown'))
    await f.open()
    expect(f.controller.snapshot()).toMatchObject({ targetsStatus: 'failed', targetMode: 'existing' })
    expect(f.controller.snapshot().error?.code).toBe('transfer_targets_unavailable')
    await f.controller.reloadTargets()
    expect(f.controller.snapshot()).toMatchObject({ targetsStatus: 'ready', selectedId: 'canvas-B' })
  })

  it('prefers a still-valid recent target among same-name canvases, never an arbitrary first item', async () => {
    const f = fixture()
    f.api.listChatResultCanvasTargets.mockResolvedValue([
      { workspaceItemId: 'canvas-A', workflowId: 'workflow-A', title: 'Same', folderTitle: 'Folder A', graphRevision: 2 },
      { workspaceItemId: 'canvas-B', workflowId: 'workflow-B', title: 'Same', folderTitle: 'Folder B', graphRevision: 7 },
    ])
    await f.open()
    expect(f.controller.snapshot().selectedId).toBe('')
    f.controller.close()
    f.store.remember('canvas-B')
    await f.open()
    expect(f.controller.snapshot().selectedId).toBe('canvas-B')
    f.controller.selectExisting('canvas-A')
    await f.controller.reloadTargets()
    expect(f.controller.snapshot().selectedId).toBe('canvas-A')
  })

  it('recovers a published receipt after an IPC failure without issuing a second add', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValue(new Error('IPC response lost'))
    f.api.getChatResultCanvasTransferReceipt.mockResolvedValue(receipt)
    await f.open()
    await f.controller.submit()
    expect(f.api.getChatResultCanvasTransferReceipt).toHaveBeenCalledWith('operation-1')
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    expect(f.controller.snapshot().receipt).toEqual(receipt)
  })

  it('retains the same operation/source/target after an uncertain failure, close, and renderer recreation', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new ChatResultCanvasTransferError('transfer_publish_failed', true))
    await f.open()
    await f.controller.submit()
    const captured = f.api.addChatResultToCanvas.mock.calls[0]?.[0]
    expect(f.controller.snapshot().status).toBe('uncertain')
    f.controller.close()
    const restored = new ChatResultCanvasTransferController({ api: f.api, store: f.store, operationId: () => 'never-use-a-new-id' })
    expect(restored.snapshot()).toMatchObject({ open: false, request: captured, status: 'uncertain' })
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    await restored.recover()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(2)
    expect(f.api.addChatResultToCanvas.mock.calls[1]?.[0]).toEqual(captured)
    expect(restored.snapshot().receipt).toEqual(receipt)
  })

  it('accepts only the matching event receipt and does not overwrite the live graph from the UI controller', async () => {
    const f = fixture(), pending = deferred<ChatResultCanvasReceipt>()
    const disconnect = f.controller.connect()
    f.api.addChatResultToCanvas.mockImplementation(() => pending.promise)
    await f.open()
    const submitted = f.controller.submit()
    // Graph snapshots are deliberately opaque here; the independently owned Canvas hook consumes them.
    const graphs = { beforeWorkflow: {} as never, workflow: {} as never }
    f.emit({ receipt: { ...receipt, operationId: 'someone-else' }, ...graphs })
    expect(f.controller.snapshot().status).toBe('submitting')
    f.emit({ receipt, ...graphs })
    expect(f.controller.snapshot().receipt).toEqual(receipt)
    pending.reject(new Error('late lost IPC response'))
    await submitted
    expect(f.controller.snapshot().status).toBe('published')
    disconnect()
    expect(f.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('never treats an unrelated or incomplete receipt as successful publication', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockResolvedValue({ ...receipt, nodeId: '' })
    await f.open()
    await f.controller.submit()
    expect(f.controller.snapshot().receipt).toBeUndefined()
    expect(f.controller.snapshot().status).toBe('uncertain')
    expect(f.store.load()?.request.operationId).toBe('operation-1')
  })

  it('permits a new explicit operation after its published event and ignores an older late rejection', async () => {
    const f = fixture(), first = deferred<ChatResultCanvasReceipt>(), next = deferred<ChatResultCanvasReceipt>()
    let sequence = 0
    const controller = new ChatResultCanvasTransferController({ api: f.api, store: f.store, operationId: () => `operation-${++sequence}` })
    const disconnect = controller.connect()
    f.api.addChatResultToCanvas.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => next.promise)
    await controller.open({ source, mediaKind: 'image', title: 'First image' })
    const oldCall = controller.submit()
    f.emit({ receipt, beforeWorkflow: {} as never, workflow: {} as never })
    await controller.open({ source: { kind: 'video_task', workspaceItemId: 'chat-A', taskId: 'video-B' }, mediaKind: 'video', title: 'Video B' })
    const newCall = controller.submit()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(2)
    first.reject(new Error('Old response lost after publication'))
    await oldCall
    expect(controller.snapshot()).toMatchObject({ status: 'submitting', request: { operationId: 'operation-2' } })
    expect(f.store.load()?.request.operationId).toBe('operation-2')
    next.resolve({ ...receipt, operationId: 'operation-2', nodeId: 'new-permanent-node' })
    await newCall
    expect(controller.snapshot().receipt?.nodeId).toBe('new-permanent-node')
    disconnect()
  })

  it('checks but does not resend an unsafe non-retryable failure, including after restart', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValue(new ChatResultCanvasTransferError('transfer_receipt_invalid', false))
    await f.open(); await f.controller.submit()
    expect(f.controller.snapshot().request?.operationId).toBe('operation-1')
    expect(f.store.load()?.failure).toEqual({ code: 'transfer_receipt_invalid', retryable: false })
    const restored = new ChatResultCanvasTransferController({ api: f.api, store: f.store })
    await restored.recover()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    f.api.getChatResultCanvasTransferReceipt.mockResolvedValue(receipt)
    await restored.recover()
    expect(restored.snapshot().receipt).toEqual(receipt)
  })

  it('keeps an unknown request after closing, dismissing feedback and choosing another result or target', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new Error('IPC result lost'))
    await f.open(); await f.controller.submit()
    const captured = f.api.addChatResultToCanvas.mock.calls[0]?.[0]
    f.controller.close()
    f.controller.dismissNotice()
    await f.controller.open({ source: { kind: 'video_task', workspaceItemId: 'chat-A', taskId: 'different-video' }, mediaKind: 'video', title: 'Different result' })
    f.controller.selectExisting('different-canvas')
    f.controller.chooseNew()
    f.controller.setNewTitle('Must not create a second operation')
    expect(f.controller.snapshot()).toMatchObject({ open: true, request: captured, intent: { source } })
    expect(f.store.load()?.request).toEqual(captured)
    const first = f.controller.submit(), second = f.controller.submit()
    await Promise.all([first, second])
    expect(f.api.addChatResultToCanvas.mock.calls.map(([request]) => request)).toEqual([captured, captured])
    expect(f.controller.snapshot().receipt).toEqual(receipt)
  })

  it.each([true, false])('unlocks a rejected target only after Main confirms no operation, with retryable=%s', async (retryable) => {
    const f = fixture()
    let sequence = 0
    const controller = new ChatResultCanvasTransferController({ api: f.api, store: f.store, operationId: () => `operation-${++sequence}` })
    f.api.listChatResultCanvasTargets.mockResolvedValue([
      { workspaceItemId: 'canvas-A', workflowId: 'workflow-A', title: 'Another Canvas', folderTitle: 'Folder A', graphRevision: 3 },
      { workspaceItemId: 'canvas-B', workflowId: 'workflow-B', title: 'My Canvas', folderTitle: 'Folder B', graphRevision: 7 },
    ])
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new ChatResultCanvasTransferError('transfer_target_changed', retryable))
      .mockResolvedValueOnce({ ...receipt, operationId: 'operation-2', targetWorkspaceItemId: 'canvas-A', workflowId: 'workflow-A' })
    await controller.open({ source, mediaKind: 'image', title: 'Second image' })
    controller.selectExisting('canvas-B')
    await controller.submit()
    expect(controller.snapshot()).toMatchObject({ status: 'failed', request: undefined, selectedId: '', targetsStatus: 'ready' })
    expect(f.store.load()).toBeUndefined()
    controller.selectExisting('canvas-A')
    await Promise.all([controller.submit(), controller.submit()])
    expect(f.api.addChatResultToCanvas.mock.calls.map(([request]) => request)).toEqual([
      { operationId: 'operation-1', source, target: { kind: 'existing', workspaceItemId: 'canvas-B', expectedGraphRevision: 7 } },
      { operationId: 'operation-2', source, target: { kind: 'existing', workspaceItemId: 'canvas-A', expectedGraphRevision: 3 } },
    ])
    expect(controller.snapshot().receipt?.targetWorkspaceItemId).toBe('canvas-A')
  })

  it('can release a definite rejection after a temporarily failed lookup and renderer recreation', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new ChatResultCanvasTransferError('transfer_target_changed', false))
    f.api.getChatResultCanvasTransferReceipt.mockRejectedValueOnce(new Error('Temporary receipt failure'))
    await f.open(); await f.controller.submit()
    expect(f.store.load()?.failure).toEqual({ code: 'transfer_target_changed', retryable: false })
    const restored = new ChatResultCanvasTransferController({ api: f.api, store: f.store })
    restored.reopen()
    await restored.recover()
    expect(restored.snapshot()).toMatchObject({ open: true, request: undefined, status: 'failed', selectedId: '', targetsStatus: 'ready' })
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    expect(f.store.load()).toBeUndefined()
  })

  it.each([
    'transfer_source_owner_missing', 'transfer_source_missing', 'transfer_source_invalid', 'transfer_source_ambiguous',
    'transfer_original_missing', 'transfer_original_changed', 'transfer_recipe_unavailable',
  ])('releases a terminal %s source rejection only after Main certifies non-publication', async (code) => {
    const f = fixture()
    let sequence = 0
    const controller = new ChatResultCanvasTransferController({ api: f.api, store: f.store, operationId: () => `operation-${++sequence}` })
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new ChatResultCanvasTransferError(code, false))
      .mockResolvedValueOnce({ ...receipt, operationId: 'operation-2' })
    await controller.open({ source, mediaKind: 'image', title: 'Unavailable image' })
    await controller.submit()
    expect(f.api.getChatResultCanvasTransferReceipt).toHaveBeenCalledWith('operation-1')
    expect(controller.snapshot()).toMatchObject({ request: undefined, status: 'failed', error: { code, retryable: false } })
    expect(f.store.load()).toBeUndefined()
    controller.close()
    const nextSource: ChatResultSource = {
      kind: 'generation_artifact', workspaceItemId: 'chat-A', messageId: 'audio-message', runId: 'browsed-run', artifactId: 'browsed-artifact',
    }
    await controller.open({ source: nextSource, mediaKind: 'music', title: 'Available historical audio' })
    await controller.submit()
    expect(f.api.addChatResultToCanvas.mock.calls.map(([request]) => request)).toEqual([
      { operationId: 'operation-1', source, target: { kind: 'existing', workspaceItemId: 'canvas-B', expectedGraphRevision: 7 } },
      { operationId: 'operation-2', source: nextSource, target: { kind: 'existing', workspaceItemId: 'canvas-B', expectedGraphRevision: 7 } },
    ])
    expect(controller.snapshot().receipt?.operationId).toBe('operation-2')
  })

  it('retains a source rejection journal through failed receipt lookup and releases it after confirmed rejection on restart', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new ChatResultCanvasTransferError('transfer_source_invalid', false))
    f.api.getChatResultCanvasTransferReceipt.mockRejectedValueOnce(new Error('Receipt transport unavailable'))
    await f.open(); await f.controller.submit()
    expect(f.store.load()?.failure).toEqual({ code: 'transfer_source_invalid', retryable: false })
    const restored = new ChatResultCanvasTransferController({ api: f.api, store: f.store })
    await restored.recover()
    expect(restored.snapshot()).toMatchObject({ request: undefined, status: 'failed', error: { code: 'transfer_source_invalid', retryable: false } })
    expect(f.store.load()).toBeUndefined()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
  })

  it('never interprets an invalid non-empty receipt as proof that a rejected operation is absent', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new ChatResultCanvasTransferError('transfer_target_changed', false))
    f.api.getChatResultCanvasTransferReceipt.mockResolvedValue({ ...receipt, nodeId: '' })
    await f.open(); await f.controller.submit()
    expect(f.controller.snapshot()).toMatchObject({ status: 'uncertain', request: { operationId: 'operation-1' } })
    expect(f.store.load()?.request.operationId).toBe('operation-1')
  })

  it('does not unlock a target when Main recovery still fails instead of returning an absent operation', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValueOnce(new ChatResultCanvasTransferError('transfer_target_changed'))
    f.api.getChatResultCanvasTransferReceipt.mockRejectedValue(new ChatResultCanvasTransferError('transfer_target_changed'))
    await f.open(); await f.controller.submit()
    f.controller.selectExisting('canvas-A')
    await f.controller.recover()
    expect(f.controller.snapshot()).toMatchObject({ status: 'uncertain', selectedId: 'canvas-B', request: { operationId: 'operation-1' } })
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    for (const language of ['zh', 'en'] as const) {
      expect(canvasTransferErrorMessage(f.controller.snapshot().error, language, true))
        .toBe(language === 'zh' ? '目标画板已变化，请先查询这次添加的结果。' : 'The target Canvas changed. Check this addition’s result first.')
    }
  })

  it('preserves a check-only failure across later receipt transport failures instead of allowing resend', async () => {
    const f = fixture()
    f.api.addChatResultToCanvas.mockRejectedValue(new ChatResultCanvasTransferError('transfer_receipt_invalid', false))
    await f.open(); await f.controller.submit()
    f.api.getChatResultCanvasTransferReceipt.mockRejectedValueOnce(new Error('Temporary receipt failure'))
    await f.controller.recover()
    expect(f.controller.snapshot().error).toEqual({ code: 'transfer_receipt_invalid', retryable: false })
    const restored = new ChatResultCanvasTransferController({ api: f.api, store: f.store })
    await restored.recover()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    expect(restored.snapshot().request?.operationId).toBe('operation-1')
  })

  it.each(['reply', 'rejection', 'query failure'] as const)('does not let an old controller’s late %s erase a newer recovery journal', async (outcome) => {
    const f = fixture(), oldResponse = deferred<ChatResultCanvasReceipt>(), newResponse = deferred<ChatResultCanvasReceipt>()
    f.api.addChatResultToCanvas.mockImplementationOnce(() => oldResponse.promise).mockImplementationOnce(() => newResponse.promise)
    await f.open()
    const oldSubmission = f.controller.submit()
    // Recreate the UI while the original IPC response is still outstanding.
    const restored = new ChatResultCanvasTransferController({ api: f.api, store: f.store, operationId: () => 'operation-2' })
    f.api.getChatResultCanvasTransferReceipt.mockResolvedValue(receipt)
    await restored.recover()
    await restored.open({ source: { kind: 'video_task', workspaceItemId: 'chat-A', taskId: 'different-video' }, mediaKind: 'video', title: 'New addition' })
    const newSubmission = restored.submit()
    expect(f.store.load()?.request.operationId).toBe('operation-2')
    if (outcome === 'reply') oldResponse.resolve(receipt)
    else {
      if (outcome === 'query failure') f.api.getChatResultCanvasTransferReceipt.mockRejectedValueOnce(new Error('Temporary old receipt failure'))
      oldResponse.reject(new Error('Old IPC response lost'))
    }
    await oldSubmission
    expect(f.store.load()?.request.operationId).toBe('operation-2')
    expect(restored.snapshot()).toMatchObject({ status: 'submitting', request: { operationId: 'operation-2' } })
    const secondReceipt = { ...receipt, operationId: 'operation-2', nodeId: 'new-node', runId: 'new-V1-run', artifactId: 'new-V1-artifact' }
    newResponse.resolve(secondReceipt)
    await newSubmission
    expect(restored.snapshot().receipt).toEqual(secondReceipt)
    expect(f.store.load()).toBeUndefined()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(2)
  })

  it('does not invoke add automatically after a timeout and accepts a later receipt from the same operation', async () => {
    vi.useFakeTimers()
    try {
      const f = fixture(), response = deferred<ChatResultCanvasReceipt>()
      const controller = new ChatResultCanvasTransferController({ api: f.api, store: f.store, operationId: () => 'operation-1', timeoutMs: 20 })
      f.api.addChatResultToCanvas.mockImplementation(() => response.promise)
      await controller.open({ source, mediaKind: 'image', title: 'Second image' })
      const submitted = controller.submit()
      await vi.advanceTimersByTimeAsync(21)
      await submitted
      expect(controller.snapshot().status).toBe('uncertain')
      expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
      response.resolve(receipt)
      await Promise.resolve(); await Promise.resolve()
      expect(controller.snapshot().receipt).toEqual(receipt)
      expect(f.store.load()).toBeUndefined()
    } finally { vi.useRealTimers() }
  })

  it('maps known and unknown errors to short bilingual messages without exposing diagnostic text', () => {
    for (const language of ['zh', 'en'] as const) {
      const known = canvasTransferErrorMessage({ code: 'transfer_revision_conflict', retryable: true }, language)
      expect(known).toMatch(language === 'zh' ? /画板.*更新/u : /Canvas.*changed/u)
      const unknown = canvasTransferErrorMessage(new Error('secret/path?key=private transfer_unexpected'), language)
      expect(unknown).not.toMatch(/secret|private|transfer_/u)
      expect(known).not.toContain('transfer_revision_conflict')
    }
  })

  it.each([
    ['transfer_source_ambiguous', '无法确认要添加的结果，请重新选择。', 'Could not identify the result. Select it again.'],
    ['transfer_storage_unavailable', '本地存储暂不可用，请稍后重试。', 'Local storage is unavailable. Try again later.'],
  ])('maps the approved %s failure to short copy without showing its internal code', (code, zh, en) => {
    const failure = new ChatResultCanvasTransferError(code, code !== 'transfer_source_ambiguous')
    expect(canvasTransferErrorMessage(failure, 'zh')).toBe(zh)
    expect(canvasTransferErrorMessage(failure, 'en')).toBe(en)
    for (const language of ['zh', 'en'] as const) {
      expect(canvasTransferErrorMessage(failure, language)).not.toContain(code)
    }
  })
})
