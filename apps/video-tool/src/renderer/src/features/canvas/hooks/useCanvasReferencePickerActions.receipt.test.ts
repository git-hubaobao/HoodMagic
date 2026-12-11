import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createPrimaryWorkflow, type AssetItem, type CanvasCommandEnvelope, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkflowRepository } from '../../../../../main/workflows/workflowRepository'
import { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { acknowledgeCanvasHistory, createHistory, redoHistory, undoHistory, type WorkflowHistory } from '../../../workflow/history'
import { CanvasCommandClient, type CanvasWorkflowAcknowledgement } from '../application/CanvasCommandClient'
import { captureCanvasAudioVideoReferenceIntent } from '../application/canvasAudioVideoReferenceIntent'
import { useCanvasReferencePickerActions } from './useCanvasReferencePickerActions'
import { applyCanvasWorkflowDocumentEvent } from './useCanvasWorkflowEvents'

// Run the actual action closure in Node. This fixture does not make claims about
// browser rendering; graph publication, identity allocation and redo below use
// the real Main repository and its durable node-identity ledger.
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  return {
    ...actual,
    useRef: <T>(value: T) => ({ current: value }),
    useState: <T>(initial: T | (() => T)) => [
      typeof initial === 'function' ? (initial as () => T)() : initial,
      vi.fn(),
    ],
    useCallback: <T>(callback: T) => callback,
    useEffect: vi.fn(),
  }
})

const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

const initialGraph = (projectId: string): WorkflowDocument => ({
  ...createPrimaryWorkflow(projectId),
  nodes: [
    { id: 'audio-1', type: 'audio_generation', position: { x: 400, y: 50 },
      data: { label: 'Unconfigured audio', labelMode: 'custom', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } },
    { id: 'video-1', type: 'video_asset', position: { x: 40, y: 50 },
      data: { assetId: 'original-video', assetUrl: 'asset://original-video', name: 'Original video', status: 'Active', namespace: 'hoodmagic' } },
  ],
  edges: [{ id: 'original-reference', sourceNodeId: 'video-1', sourceHandle: 'video', targetNodeId: 'audio-1',
    targetHandle: 'referenceVideos', order: 0,
    binding: { mode: 'asset', sourceNodeId: 'video-1', assetId: 'original-video' } }],
})

describe.each(['receipt-before-event', 'event-before-receipt'] as const)('audio reference history: %s', (order) => {
  it('records replacement once and redoes the original permanent source through Main after undo and reopen', async () => {
    const temporaryRoot = resolve('../../tmp/storyboard-audio-reference-history')
    await mkdir(temporaryRoot, { recursive: true })
    const directory = await mkdtemp(join(temporaryRoot, `${order}-`))
    directories.push(directory)
    const delivered: WorkflowDocument[] = []
    let deliver: ((workflow: WorkflowDocument) => void) | undefined
    const repository = new WorkflowRepository({
      dataDirectory: directory,
      onWorkflowUpdated: (workflow) => {
        delivered.push(structuredClone(workflow))
        if (order === 'event-before-receipt') deliver?.(workflow)
      },
    })
    const initial = await repository.getPrimaryWorkflow(`audio-history-${order}`, initialGraph)
    const historyRef = { current: createHistory(initial) }
    const api = { applyCanvasCommand: vi.fn(async (command: CanvasCommandEnvelope) => ({
      ok: true as const,
      result: await repository.applyCanvasCommand(command),
    })) }
    const autosave = new WorkflowAutosaveQueue(initial, vi.fn())
    const sharedClient = new CanvasCommandClient(api, initial)
    const replaceHistory = vi.fn((history: WorkflowHistory) => { historyRef.current = history })
    const synchronize = vi.fn((workflow: WorkflowDocument) => {
      if (autosave.acceptRemote(workflow)) sharedClient.reset(workflow)
    })
    const onError = vi.fn()
    const scheduleAutosave = vi.fn()
    const eventOptions = {
      acknowledgeCanvasWorkflow: (acknowledgement: CanvasWorkflowAcknowledgement) => {
        autosave.acceptAcknowledgement(acknowledgement)
        historyRef.current = acknowledgeCanvasHistory(historyRef.current, acknowledgement.workflow, acknowledgement.nodeIdentityAssignments)
      },
      autosave,
      canvasCommandClient: sharedClient,
      historyRef,
      languageRef: { current: 'en' as const },
      onError,
      reconcileSelection: vi.fn(),
      replaceHistory,
      scheduleAutosave,
    }
    deliver = (workflow) => applyCanvasWorkflowDocumentEvent(workflow, eventOptions)
    const asset = { id: 'replacement-video', name: 'Replacement video', assetType: 'Video', status: 'Active',
      namespace: 'hoodmagic', assetUrl: 'asset://replacement-video', url: 'asset://replacement-video' } as AssetItem
    const flushWorkflow = vi.fn(async () => historyRef.current.present)
    const refreshAssets = vi.fn(async () => {})
    const actions = useCanvasReferencePickerActions({
      api,
      publishHistory: replaceHistory,
      synchronizeAuthoritativeWorkflow: synchronize,
      assetsRef: { current: [asset] },
      canvasElementRef: { current: null },
      closeCanvasMenu: vi.fn(),
      commitDocument: vi.fn(),
      historyRef,
      languageRef: { current: 'en' },
      mutationsDisabled: false,
      onError,
      persistenceRef: { current: autosave.getSnapshot() },
      workflow: initial,
      flushWorkflow,
      refreshAssets,
    })
    const intent = captureCanvasAudioVideoReferenceIntent(initial, 'audio-1', `selection-${order}`)!
    await expect(actions.bindCanvasAudioVideoReference(asset, intent, () => true)).resolves.toBe(true)
    expect(flushWorkflow).toHaveBeenCalledOnce()
    expect(refreshAssets).toHaveBeenCalledOnce()
    expect(flushWorkflow.mock.invocationCallOrder[0]).toBeLessThan(refreshAssets.mock.invocationCallOrder[0]!)
    expect(refreshAssets.mock.invocationCallOrder[0]).toBeLessThan(api.applyCanvasCommand.mock.invocationCallOrder[0]!)
    expect(api.applyCanvasCommand).toHaveBeenCalledOnce()
    expect(delivered).toHaveLength(1)
    const saved = await repository.getWorkflow(initial.id)
    if (order === 'receipt-before-event') deliver(saved)
    deliver(saved) // A repeated authoritative event must not add another history item.
    expect(historyRef.current.past).toHaveLength(1)
    expect(historyRef.current.present.nodes).toEqual(saved.nodes)
    expect(historyRef.current.present.edges).toEqual(saved.edges)
    expect(onError).not.toHaveBeenCalled()
    expect(scheduleAutosave).not.toHaveBeenCalled()
    const newSource = saved.nodes.find((node) => !initial.nodes.some((old) => old.id === node.id))!
    expect(newSource.type).toBe('video_asset')
    expect(saved.nodes.find((node) => node.id === 'audio-1')).toEqual(initial.nodes[0])
    expect(saved.nodes.find((node) => node.id === 'video-1')).toEqual(initial.nodes[1])
    expect(saved.edges).toHaveLength(1)
    expect(saved.edges[0]).toMatchObject({ sourceNodeId: newSource.id,
      binding: { mode: 'asset', sourceNodeId: newSource.id, assetId: asset.id } })

    // Stop simulated delivery while directly verifying the public Main command
    // persistence contract. The media facts boundary is covered elsewhere.
    deliver = undefined
    const batch = historyRef.current.pastOperations[0]!
    const undone = undoHistory(historyRef.current)
    const undoResult = await repository.applyCanvasCommand({
      commandId: `undo-audio-${order}`, workflowId: initial.id, expectedGraphRevision: saved.revision,
      operations: batch.inverse,
    })
    expect(undoResult.workflow.nodes).toEqual(initial.nodes)
    expect(undoResult.workflow.edges).toEqual(initial.edges)
    expect(undone.present.nodes).toEqual(initial.nodes)
    expect(undone.present.edges).toEqual(initial.edges)

    // A fresh repository must still know that the removed source identity was
    // already allocated. add_nodes here is invalid; restore_nodes is required.
    const reopened = new WorkflowRepository({ dataDirectory: directory })
    const cold = await reopened.getWorkflow(initial.id)
    const redone = redoHistory(undone)
    const redoResult = await reopened.applyCanvasCommand({
      commandId: `redo-audio-${order}`, workflowId: initial.id, expectedGraphRevision: cold.revision,
      operations: redone.pastOperations.at(-1)!.forward,
    })
    expect(redoResult.workflow.nodes).toEqual(saved.nodes)
    expect(redoResult.workflow.edges).toEqual(saved.edges)
    expect(redoResult.workflow.nodes.find((node) => node.id === newSource.id)).toEqual(newSource)
    expect(redone.present.nodes).toEqual(saved.nodes)
    expect(redone.present.edges).toEqual(saved.edges)
  })
})

const setupAudioRefreshCase = async (name: string, refreshAssets: () => Promise<unknown>) => {
  const temporaryRoot = resolve('../../tmp/storyboard-audio-reference-history')
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'refresh-' + name + '-'))
  directories.push(directory)
  const repository = new WorkflowRepository({ dataDirectory: directory })
  const initial = await repository.getPrimaryWorkflow('audio-refresh-' + name, initialGraph)
  const historyRef = { current: createHistory(initial) }
  const asset = { id: 'replacement-video', name: 'Replacement video', assetType: 'Video', status: 'Active',
    namespace: 'hoodmagic', assetUrl: 'asset://replacement-video', url: 'asset://replacement-video' } as AssetItem
  const api = { applyCanvasCommand: vi.fn(async (command: CanvasCommandEnvelope) => ({
    ok: true as const,
    result: await repository.applyCanvasCommand(command),
  })) }
  const publishHistory = vi.fn((history: WorkflowHistory) => { historyRef.current = history })
  const flushWorkflow = vi.fn(async () => historyRef.current.present)
  const autosave = new WorkflowAutosaveQueue(initial, vi.fn())
  const actions = useCanvasReferencePickerActions({
    api,
    publishHistory,
    synchronizeAuthoritativeWorkflow: vi.fn(),
    assetsRef: { current: [asset] },
    canvasElementRef: { current: null },
    closeCanvasMenu: vi.fn(),
    commitDocument: vi.fn(),
    historyRef,
    languageRef: { current: 'en' },
    mutationsDisabled: false,
    onError: vi.fn(),
    persistenceRef: { current: autosave.getSnapshot() },
    workflow: initial,
    flushWorkflow,
    refreshAssets,
  })
  const intent = captureCanvasAudioVideoReferenceIntent(initial, 'audio-1', 'refresh-selection-' + name)!
  return { actions, api, asset, flushWorkflow, historyRef, initial, intent, publishHistory, repository }
}

const deferredAudioRefresh = () => {
  let complete!: () => void
  const promise = new Promise<void>((resolve) => { complete = resolve })
  return { promise, complete: () => complete() }
}

describe('audio reference catalogue refresh ownership', () => {
  it('keeps the original graph and creates no source when the shared catalogue refresh rejects', async () => {
    const refreshAssets = vi.fn(async () => { throw new Error('Synthetic catalogue refresh rejection') })
    const fixture = await setupAudioRefreshCase('rejected', refreshAssets)
    await expect(fixture.actions.bindCanvasAudioVideoReference(fixture.asset, fixture.intent, () => true))
      .rejects.toThrow('Synthetic catalogue refresh rejection')
    expect(fixture.flushWorkflow).toHaveBeenCalledOnce()
    expect(refreshAssets).toHaveBeenCalledOnce()
    expect(fixture.api.applyCanvasCommand).not.toHaveBeenCalled()
    expect(fixture.publishHistory).not.toHaveBeenCalled()
    expect(fixture.historyRef.current.past).toHaveLength(0)
    const saved = await fixture.repository.getWorkflow(fixture.initial.id)
    expect(saved.nodes).toEqual(fixture.initial.nodes)
    expect(saved.edges).toEqual(fixture.initial.edges)
  })

  it.each(['workspace', 'mode', 'selection-epoch'] as const)(
    'does not commit a late refreshed selection after its %s changes',
    async (change) => {
      const started = deferredAudioRefresh()
      const release = deferredAudioRefresh()
      const refreshAssets = vi.fn(async () => { started.complete(); await release.promise })
      const fixture = await setupAudioRefreshCase(change, refreshAssets)
      let selectionCurrent = true
      const pending = fixture.actions.bindCanvasAudioVideoReference(fixture.asset, fixture.intent, () => selectionCurrent)
      await started.promise
      expect(fixture.api.applyCanvasCommand).not.toHaveBeenCalled()
      if (change === 'workspace') {
        fixture.historyRef.current = createHistory(initialGraph('another-audio-workspace'))
      } else if (change === 'mode') {
        fixture.historyRef.current = {
          ...fixture.historyRef.current,
          present: {
            ...fixture.initial,
            nodes: fixture.initial.nodes.map(node => node.id === 'audio-1' && node.type === 'audio_generation'
              ? { ...node, data: { ...node.data, audioIntent: 'music' as const } } : node),
          },
        }
      } else {
        selectionCurrent = false
      }
      const current = structuredClone(fixture.historyRef.current)
      release.complete()
      await expect(pending).resolves.toBe(false)
      expect(refreshAssets).toHaveBeenCalledOnce()
      expect(fixture.flushWorkflow).toHaveBeenCalledOnce()
      expect(fixture.api.applyCanvasCommand).not.toHaveBeenCalled()
      expect(fixture.publishHistory).not.toHaveBeenCalled()
      expect(fixture.historyRef.current).toEqual(current)
      const saved = await fixture.repository.getWorkflow(fixture.initial.id)
      expect(saved.nodes).toEqual(fixture.initial.nodes)
      expect(saved.edges).toEqual(fixture.initial.edges)
    },
  )

  it('settles the same unknown Main command without refreshing again or starting another selection', async () => {
    const refreshAssets = vi.fn(async () => {})
    const fixture = await setupAudioRefreshCase('unknown-replay', refreshAssets)
    const apply = fixture.api.applyCanvasCommand.getMockImplementation()!
    let dropReply = true
    fixture.api.applyCanvasCommand.mockImplementation(async (command) => {
      const response = await apply(command)
      if (dropReply) { dropReply = false; throw new Error('Synthetic lost Main reply') }
      return response
    })
    await expect(fixture.actions.bindCanvasAudioVideoReference(fixture.asset, fixture.intent, () => true))
      .rejects.toThrow('Synthetic lost Main reply')
    expect(refreshAssets).toHaveBeenCalledOnce()
    expect(fixture.historyRef.current.past).toHaveLength(0)
    const originalRequest = structuredClone(fixture.api.applyCanvasCommand.mock.calls[0]![0])
    refreshAssets.mockRejectedValue(new Error('Refresh must not run while replaying an unknown command'))
    await expect(fixture.actions.bindCanvasAudioVideoReference(fixture.asset, fixture.intent, () => true)).resolves.toBe(false)
    expect(refreshAssets).toHaveBeenCalledOnce()
    expect(fixture.flushWorkflow).toHaveBeenCalledOnce()
    expect(fixture.api.applyCanvasCommand).toHaveBeenCalledTimes(2)
    expect(fixture.api.applyCanvasCommand.mock.calls[1]![0]).toEqual(originalRequest)
    expect(fixture.historyRef.current.past).toHaveLength(1)
    const saved = await fixture.repository.getWorkflow(fixture.initial.id)
    expect(saved.nodes).toHaveLength(fixture.initial.nodes.length + 1)
    expect(saved.edges).toHaveLength(1)
    expect(saved.edges[0]?.binding).toMatchObject({ mode: 'asset', assetId: fixture.asset.id })
    expect(fixture.historyRef.current.present.nodes).toEqual(saved.nodes)
    expect(fixture.historyRef.current.present.edges).toEqual(saved.edges)
  })
})
