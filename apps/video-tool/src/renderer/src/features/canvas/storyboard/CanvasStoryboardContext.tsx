import { storyboardContextErrorMessage } from '../../../../../shared/workbench/storyboardErrors'
import {
  createStoryboardVideosOperations,
  reduceCanvasOperations,
  type WorkflowDocument,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type {
  StoryboardDocument,
  StoryboardShotPreview,
} from '../../../../../shared/workbench/storyboardContracts'
import { commitHistory } from '../../../workflow/history'
import { connectStoryboardCanvasRow } from '../../../workflow/storyboardCanvasConnections'
import { deriveCanvasOperations } from '../application/CanvasCommandClient'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import { mergeCanvasPublication } from '../hooks/canvasTransferHistory'
import { flushFollowingStoryboardInput, previewSavedCanvasStoryboardInput } from './storyboardCanvasSaveBarrier'
import { runtimeCatalogDefaultModelId } from '../../../media/mediaCatalogModel'
import type { CanvasSurfaceFoundation } from '../hooks/useCanvasSurfaceFoundation'
import {
  createStoryboardEventSequence,
  storyboardEventAffectsRow,
  storyboardEventIncludesTarget,
} from './storyboardEventInvalidation'

type Context = Readonly<{
  api: CanvasSurfaceProps['api']
  catalog: CanvasSurfaceFoundation['providerRuntimeCatalog']
  workflow: WorkflowDocument
  language: 'en' | 'zh'
  disabled: boolean
  openSource?(bookId: string, rowId?: string): void
  connect(sourceId: string, rowId: string, targetId: string): void
  batch(sourceId: string, rowIds: readonly string[]): void
  detach(nodeId: string, mode: 'restore_local' | 'retain_effective', snapshotId?: string): Promise<void>
  previewInput(workflowId: string, nodeId: string): Promise<StoryboardShotPreview>
  report(error: unknown): void
}>
const CanvasStoryboardContext = createContext<Context | undefined>(undefined)
export const useCanvasStoryboard = () => useContext(CanvasStoryboardContext)
export const CanvasStoryboardProvider = ({
  props,
  foundation,
  commit,
  disabled,
  children,
}: Readonly<{
  props: CanvasSurfaceProps
  foundation: CanvasSurfaceFoundation
  commit: CommitCanvasDocument
  disabled: boolean
  children: ReactNode
}>) => {
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)
  const report = (error: unknown) => props.onError(storyboardContextErrorMessage(error, foundation.language))
  const durable = async (
    action: (workflow: WorkflowDocument) => Promise<unknown>,
    before?: (workflow: WorkflowDocument) => Promise<void>,
  ) => {
    if (disabled || pendingRef.current || foundation.selectionInFlightRef.current) return
    pendingRef.current = true
    setPending(true)
    foundation.selectionInFlightRef.current = true
    foundation.setSelectionInFlight(true)
    const gate = foundation.selectionAutosaveGateRef.current
    gate.begin()
    const operation = foundation.trackDocumentOperation(async () => {
      foundation.persistenceActions.clearSaveTimer()
      if (before) await before(foundation.historyRef.current.present)
      const acknowledged = await foundation.persistenceActions.autosave.flush(foundation.historyRef.current.present)
      await action(acknowledged)
      const outcome = await props.queryClient.getWorkflow(props.itemId)
      if (outcome.status !== 'ready') throw Error('The committed Canvas could not be reloaded.')
      if (!foundation.mountedRef.current || foundation.historyRef.current.present.id !== acknowledged.id) return false
      const publication = outcome.value, previous = foundation.historyRef.current
      const merged = mergeCanvasPublication(acknowledged, previous.present, publication)
      const local = deriveCanvasOperations(publication, merged)
      const history = commitHistory(previous, merged, deriveCanvasOperations(previous.present, merged))
      if (local.length) gate.rebase(publication, merged)
      foundation.persistenceActions.autosave.acceptRemote(publication)
      foundation.persistenceActions.canvasCommandClient.reset(publication)
      foundation.replaceHistory(history)
      foundation.reconcileNodeController(history)
      return true
    })
    foundation.selectionPromiseRef.current = operation
    try { await operation }
    catch (error) { if (foundation.mountedRef.current) report(error) }
    finally {
      if (foundation.selectionPromiseRef.current === operation) foundation.selectionPromiseRef.current = undefined
      foundation.selectionInFlightRef.current = false
      foundation.setSelectionInFlight(false)
      gate.finish(foundation.persistenceActions.scheduleAutosave)
      pendingRef.current = false
      if (foundation.mountedRef.current) setPending(false)
    }
  }
  const context: Context = {
    api: props.api,
    catalog: foundation.providerRuntimeCatalog,
    workflow: foundation.history.present,
    language: foundation.language,
    disabled: disabled || pending,
    ...(props.onOpenStoryboard ? { openSource: props.onOpenStoryboard } : {}),
    report,
    previewInput: (workflowId, nodeId) => previewSavedCanvasStoryboardInput({ workflowId, nodeId, current: () => foundation.historyRef.current.present, flushBook: flushFollowingStoryboardInput, flushGraph: workflow => foundation.persistenceActions.autosave.flush(workflow), preview: request => props.api.previewCanvasStoryboardInput(request) }),
    connect: (sourceId, rowId, targetId) => {
      if (disabled || pending) return
      try {
        const current = foundation.historyRef.current.present,
          next = connectStoryboardCanvasRow(current, sourceId, rowId, targetId)
        commit(next, deriveCanvasOperations(current, next))
      } catch (error) {
        report(error)
      }
    },
    batch: (sourceId, rowIds) => {
      if (disabled || pending) return
      try {
        const current = foundation.historyRef.current.present,
          source = current.nodes.find((node) => node.id === sourceId)
        if (source?.type !== 'storyboard_source') throw Error('Storyboard source is unavailable.')
        const operations = createStoryboardVideosOperations(
          source,
          rowIds.map((rowId, index) => ({
            rowId,
            edgeId: crypto.randomUUID(),
            node: {
              id: crypto.randomUUID(),
              type: 'video_generation',
              position: { x: source.position.x + 480, y: source.position.y + index * 360 },
              data: {
                label: (foundation.language === 'zh' ? '镜头 ' : 'Shot ') + String(index + 1).padStart(2, '0'),
                labelMode: 'custom',
                modelConfigId: runtimeCatalogDefaultModelId(foundation.providerRuntimeCatalog, 'video') ?? '',
                prompt: '',
                resolution: '720p',
                ratio: '16:9',
                duration: 5,
                generateAudio: false,
                enableWebSearch: false,
                watermark: false,
                returnLastFrame: false,
                generationMode: 'reference',
              },
            } as WorkflowVideoGenerationNode,
          })),
        )
        const next = reduceCanvasOperations(current, operations).workflow
        commit(next, operations)
      } catch (error) {
        report(error)
      }
    },
    detach: async (nodeId, mode, snapshotId) =>
      durable((workflow) =>
        props.api.detachStoryboardInput({
          commandId: crypto.randomUUID(),
          workflowId: workflow.id,
          nodeId,
          expectedGraphRevision: workflow.revision,
          mode,
          ...(snapshotId ? { snapshotId } : {}),
        }),
        mode === 'retain_effective' && !snapshotId ? workflow => flushFollowingStoryboardInput(workflow, nodeId) : undefined,
      ),
  }
  return <CanvasStoryboardContext.Provider value={context}>{children}</CanvasStoryboardContext.Provider>
}
export function useStoryboardDocument(bookId: string | undefined) {
  const context = useCanvasStoryboard(),
    api = context?.api
  const [state, setState] = useState<{ document?: StoryboardDocument; error?: string; revision: number }>({
    revision: 0,
  })
  useEffect(() => {
    if (!api || !bookId) return
    let alive = true,
      sequence = 0
    const reload = () => {
      const current = ++sequence
      void api
        .getStoryboardBook(bookId)
        .then((document) => {
          if (alive && current === sequence) setState((previous) => ({ document, revision: previous.revision + 1 }))
        })
        .catch((error) => {
          if (alive && current === sequence)
            setState((previous) => ({
              ...previous,
              error: storyboardContextErrorMessage(error, context?.language ?? 'zh'),
              revision: previous.revision + 1,
            }))
        })
    }
    setState({ revision: 0 })
    reload()
    const unsubscribe = api.onStoryboardChanged((event) => {
      if (event.bookId === bookId) reload()
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [api, bookId])
  return state
}
export function useStoryboardPreview(
  bookId: string | undefined,
  rowId: string | undefined,
  overrides?: import('@hoodmagic/video-core').WorkflowStoryboardOverrides,
  target?: Readonly<{ workflowId: string; nodeId: string }>,
) {
  const context = useCanvasStoryboard(),
    api = context?.api
  const key = JSON.stringify(overrides ?? {}),
    targetWorkflowId = target?.workflowId,
    targetNodeId = target?.nodeId
  const [sourceRevision, setSourceRevision] = useState(0)
  useEffect(() => {
    const sequence = createStoryboardEventSequence()
    return api?.onStoryboardChanged((incoming) => {
      const event = sequence(incoming)
      if (
        event &&
        bookId &&
        rowId &&
        (!targetWorkflowId || !targetNodeId || storyboardEventIncludesTarget(event, targetWorkflowId, targetNodeId)) &&
        storyboardEventAffectsRow(event, bookId, rowId, JSON.parse(key))
      )
        setSourceRevision((value) => value + 1)
    })
  }, [api, bookId, rowId, key, targetWorkflowId, targetNodeId])
  const [preview, setPreview] = useState<StoryboardShotPreview>()
  const [error, setError] = useState<string>()
  const request = useMemo(
    () => ({
      bookId,
      rowId,
      overrides: JSON.parse(key) as import('@hoodmagic/video-core').WorkflowStoryboardOverrides,
      revision: sourceRevision,
      graphRevision: context?.workflow.revision,
    }),
    [bookId, rowId, key, sourceRevision, context?.workflow.revision],
  )
  useEffect(() => {
    let alive = true
    setPreview(undefined)
    setError(undefined)
    if (api && request.bookId && request.rowId)
      void (targetWorkflowId && targetNodeId
        ? context?.previewInput(targetWorkflowId,targetNodeId) ?? api.previewCanvasStoryboardInput({workflowId:targetWorkflowId,nodeId:targetNodeId})
        : api.previewStoryboardShot({ bookId: request.bookId, rowId: request.rowId, overrides: request.overrides }))
        .then((value) => {
          if (alive) setPreview(value)
        })
        .catch((cause) => {
          if (alive) setError(storyboardContextErrorMessage(cause, context?.language ?? 'zh'))
        })
    return () => {
      alive = false
    }
  }, [api, request, targetWorkflowId, targetNodeId])
  return { preview, error }
}
