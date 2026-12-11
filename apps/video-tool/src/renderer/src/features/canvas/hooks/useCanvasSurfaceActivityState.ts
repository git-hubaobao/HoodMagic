import { useCallback, useRef, useState } from 'react'
import type { ImportedResultSummary } from '../../../../../shared/workbench/importedResults'
import {
  type TrackCanvasDocumentOperation,
  trackCanvasDocumentOperation,
} from '../application/CanvasPendingDocumentOperations'
import type { CanvasReloadPhase } from '../application/CanvasSurfaceReloadCoordinator'

export const useCanvasSurfaceActivityState = () => {
  const [uploadingAssetNodeIds, setUploadingAssetNodeIds] = useState<Set<string>>(() => new Set())
  const [detachingAssetNodeIds, setDetachingAssetNodeIds] = useState<Set<string>>(() => new Set())
  const [savingOutputNodeIds, setSavingOutputNodeIds] = useState<Set<string>>(() => new Set())
  const [runningNodeIds, setRunningNodeIds] = useState<Set<string>>(() => new Set())
  const [editingImageNodeId, setEditingImageNodeId] = useState<string>()
  const [selectionInFlight, setSelectionInFlight] = useState(false)
  const [reloadPhase, setReloadPhase] = useState<CanvasReloadPhase>('idle')
  const reloadingRef = useRef(false)
  const pendingDocumentOperationsRef = useRef(new Set<Promise<unknown>>())
  const trackDocumentOperation = useCallback<TrackCanvasDocumentOperation>(
    (operation) => trackCanvasDocumentOperation(pendingDocumentOperationsRef.current, reloadingRef.current, operation),
    [],
  )
  const [reloadGeneration, setReloadGeneration] = useState(0)
  const [reloadImportedSummaries, setReloadImportedSummaries] = useState<readonly ImportedResultSummary[]>([])

  return {
    detachingAssetNodeIds,
    editingImageNodeId,
    runningNodeIds,
    reloadPhase,
    reloadingRef,
    pendingDocumentOperationsRef,
    trackDocumentOperation,
    reloadGeneration,
    reloadImportedSummaries,
    setReloadGeneration,
    setReloadImportedSummaries,
    setReloadPhase,
    savingOutputNodeIds,
    selectionInFlight,
    setEditingImageNodeId,
    setDetachingAssetNodeIds,
    setRunningNodeIds,
    setSavingOutputNodeIds,
    setSelectionInFlight,
    setUploadingAssetNodeIds,
    uploadingAssetNodeIds,
  }
}
