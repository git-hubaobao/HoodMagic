import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { WorkflowDocument, WorkflowImportedResultRef, WorkflowImportedSelection } from '@hoodmagic/video-core'
import type { ImportedResultPreview, ImportedResultSummary, ImportedResultsApi } from '../../../../shared/workbench/importedResults'
import { projectCopy } from './projectUi'
import type { DirectorSourceApi } from '../director/DirectorSourceActions'
import { LegacyChatResultConversionController, type LegacyConversionApi } from '../canvasTransfer/LegacyChatResultConversionController'
import { pendingLegacyConversionStore } from '../canvasTransfer/pendingLegacyConversionStore'
import type { TrackCanvasDocumentOperation } from '../canvas/application/CanvasPendingDocumentOperations'

type ContextValue = Readonly<{
  api: ImportedResultsApi & Partial<DirectorSourceApi>; workflow: WorkflowDocument; language: 'zh' | 'en'; summaries: readonly ImportedResultSummary[]
  loading: boolean; error: string; selecting: boolean
  legacyConversion: LegacyChatResultConversionController
  reload(): void; preview(reference: WorkflowImportedResultRef, retry?: boolean): Promise<ImportedResultPreview>
  select(operationId: string, nodeId: string, selection: WorkflowImportedSelection | null): Promise<void>
}>
const Context = createContext<ContextValue | null>(null)
const referenceKey = (reference: WorkflowImportedResultRef) => JSON.stringify([reference.snapshotId, reference.outputId])
export const importedSelectionIsActive = (selection: WorkflowImportedSelection | undefined, nativeSelectionExists: boolean): boolean => Boolean(selection && (selection.mode === 'pinned' || !nativeSelectionExists))

export function ImportedCanvasResultsProvider({ api, workflow, language, readWorkflow, flushWorkflow, adoptWorkflow, reloadGeneration = 0, reloadedSummaries, trackDocumentOperation, children }: Readonly<{
  api: ImportedResultsApi & Partial<DirectorSourceApi> & LegacyConversionApi & { getWorkflowForCanvasItem(id: string): Promise<WorkflowDocument> }; workflow: WorkflowDocument; language: 'zh' | 'en'
  readWorkflow(): WorkflowDocument; flushWorkflow(): Promise<WorkflowDocument>; adoptWorkflow(workflow: WorkflowDocument): void; children: ReactNode
  reloadGeneration?: number
  reloadedSummaries?: readonly ImportedResultSummary[]
  trackDocumentOperation?: TrackCanvasDocumentOperation
}>) {
  const [summaries, setSummaries] = useState<readonly ImportedResultSummary[]>([])
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [refresh, setRefresh] = useState(0), [selecting, setSelecting] = useState(false)
  const life = useRef({ alive: true, generation: 0, selecting: false })
  const cache = useRef(new Map<string, Promise<ImportedResultPreview>>())
  const pending = useRef(new Map<string, Parameters<ImportedResultsApi['selectImportedCanvasResult']>[0]>())
  const callbacks = useRef({ readWorkflow, flushWorkflow, adoptWorkflow, language, trackDocumentOperation }); callbacks.current = { readWorkflow, flushWorkflow, adoptWorkflow, language, trackDocumentOperation }
  const capturedSummaries = useRef(reloadedSummaries); capturedSummaries.current = reloadedSummaries
  const lastReloadGeneration = useRef(0)
  const legacyConversion = useMemo(() => {
    let store: ReturnType<typeof pendingLegacyConversionStore> | undefined
    try { if (typeof window !== 'undefined') store = pendingLegacyConversionStore(window.localStorage, workflow.id) } catch { /* Profile storage is optional. */ }
    return new LegacyChatResultConversionController({
      workflowId: workflow.id, api, readWorkflow: () => callbacks.current.readWorkflow(),
      flushWorkflow: () => callbacks.current.flushWorkflow(), ...(store ? { store } : {}),
    })
  }, [api, workflow.id])
  useEffect(() => legacyConversion.connect(), [legacyConversion])
  useEffect(() => legacyConversion.synchronize(workflow), [legacyConversion, workflow])
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh is the explicit reload signal and must invalidate summaries and cached original previews.
  useEffect(() => {
    life.current.alive = true; const generation = ++life.current.generation
    setLoading(true); setError(''); cache.current.clear()
    if (reloadGeneration !== lastReloadGeneration.current && capturedSummaries.current) {
      lastReloadGeneration.current = reloadGeneration
      setSummaries(capturedSummaries.current)
      setLoading(false)
      return () => { life.current.alive = false }
    }
    void api.listImportedCanvasResults(workflow.id).then((value) => {
      if (life.current.alive && generation === life.current.generation) setSummaries(value)
    }, () => { if (life.current.alive && generation === life.current.generation) setError(projectCopy(callbacks.current.language).loadFailed) })
      .finally(() => { if (life.current.alive && generation === life.current.generation) setLoading(false) })
    return () => { life.current.alive = false }
  }, [api, workflow.id, refresh, reloadGeneration])
  const reload = useCallback(() => setRefresh((value) => value + 1), [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the authoritative reload invalidates preview consumers as well as the cached original URLs.
  const preview = useCallback((reference: WorkflowImportedResultRef, retry = false): Promise<ImportedResultPreview> => {
    const key = referenceKey(reference)
    if (retry) cache.current.delete(key)
    const previous = cache.current.get(key)
    if (previous) return previous
    const promise = api.previewImportedCanvasResult(workflow.id, reference)
    if (cache.current.size >= 200) {
      const oldestKey = cache.current.keys().next().value
      if (oldestKey !== undefined) cache.current.delete(oldestKey)
    }
    cache.current.set(key, promise)
    void promise.catch(() => { if (cache.current.get(key) === promise) cache.current.delete(key) })
    return promise
  }, [api, workflow.id, reloadGeneration])
  const select = useCallback(async (operationId: string, nodeId: string, selection: WorkflowImportedSelection | null): Promise<void> => {
    if (life.current.selecting) throw new Error('A historical selection is already being saved.')
    const generation = life.current.generation, capturedWorkflowId = workflow.id
    const own = () => life.current.alive && generation === life.current.generation && callbacks.current.readWorkflow().id === capturedWorkflowId
    life.current.selecting = true; setSelecting(true)
    let capturedLocal = ''
    try {
      const operation = async () => {
        let request = pending.current.get(operationId)
        if (request && (request.nodeId !== nodeId || JSON.stringify(request.selection) !== JSON.stringify(selection))) throw new Error('Selection operation input changed.')
        if (!request) {
          const saved = await callbacks.current.flushWorkflow()
          if (!own() || saved.id !== capturedWorkflowId || !saved.nodes.some((node) => node.id === nodeId)) throw new Error('The selected Canvas changed.')
          request = { operationId, nodeId, workflowId: capturedWorkflowId, expectedRevision: saved.revision, selection }
          pending.current.set(operationId, request)
        }
        capturedLocal = JSON.stringify(callbacks.current.readWorkflow())
        let next: WorkflowDocument
        try { next = await api.selectImportedCanvasResult(request) }
        catch (error) {
          const remote = await api.getWorkflowForCanvasItem(workflow.projectId).catch(() => undefined)
          if (!remote?.appliedCanvasCommands?.some((command) => command.commandId === operationId)) throw error
          next = remote
        }
        if (!own()) return
        if (JSON.stringify(callbacks.current.readWorkflow()) !== capturedLocal) throw new Error('Current edits changed while the selection was being saved; they have not been overwritten.')
        callbacks.current.adoptWorkflow(next)
        pending.current.delete(operationId)
      }
      if (callbacks.current.trackDocumentOperation) await callbacks.current.trackDocumentOperation(operation)
      else await operation()
    } finally { life.current.selecting = false; if (life.current.alive && generation === life.current.generation) setSelecting(false) }
  }, [api, workflow.id, workflow.projectId])
  const value = useMemo<ContextValue>(() => ({ api, workflow, language, summaries, loading, error, selecting, legacyConversion, reload, preview, select }), [api, workflow, language, summaries, loading, error, selecting, legacyConversion, reload, preview, select])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useImportedCanvasResults(): ContextValue | null { return useContext(Context) }
export function useImportedResultPreview(reference: WorkflowImportedResultRef | undefined, enabled = true) {
  const context = useImportedCanvasResults()
  const [state, setState] = useState<{ key: string; preview?: ImportedResultPreview; error?: string; loading: boolean }>()
  const [reload, setReload] = useState(0)
  const snapshotId = reference?.snapshotId, outputId = reference?.outputId
  // Reference objects are recreated by node controls; only their durable
  // identities should invalidate the original-preview query.
  const stableReference = useMemo<WorkflowImportedResultRef | undefined>(() => (
    snapshotId === undefined || outputId === undefined ? undefined : { snapshotId, outputId }
  ), [snapshotId, outputId])
  const key = stableReference ? referenceKey(stableReference) : ''
  // Provider preview is already bound to api + workflow.id, so a Canvas switch
  // changes this callback and cancels the old query without a global fallback.
  const preview = context?.preview, language = context?.language ?? 'zh'
  useEffect(() => {
    let active = true
    if (!enabled || !stableReference || !preview) {
      // Most Canvas cards have no imported result. Mounting them during zoom
      // must not schedule a second render just to replace an empty snapshot.
      setState(undefined)
      return
    }
    setState({ key, loading: true })
    void preview(stableReference, reload > 0).then((value) => { if (active) setState({ key, loading: false, preview: value }) }, () => { if (active) setState({ key, loading: false, error: projectCopy(language).previewFailed }) })
    return () => { active = false }
  }, [key, stableReference, preview, enabled, reload, language])
  const canPreview = Boolean(enabled && stableReference && preview)
  const current = canPreview && state?.key === key ? state : { key, loading: canPreview }
  return { ...current, retry: () => setReload((value) => value + 1) }
}
export function useImportedGenerationResult(nodeId: string, nativeSelectionExists: boolean) {
  const context = useImportedCanvasResults(), node = context?.workflow.nodes.find((node) => node.id === nodeId)
  const selection = node && 'importedSelection' in node ? node.importedSelection : undefined
  const active = importedSelectionIsActive(selection, nativeSelectionExists)
  const result = useImportedResultPreview(selection, active)
  const locator = active ? result.preview?.availability === 'available' && result.preview.mediaUrl
    ? { kind: 'url' as const, url: result.preview.mediaUrl, source: 'local' as const }
    : { kind: 'unavailable' as const, reason: 'output_not_available' as const } : undefined
  return { ...result, selection, active, locator, context }
}
