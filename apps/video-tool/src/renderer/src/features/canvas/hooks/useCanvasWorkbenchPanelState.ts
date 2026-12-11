import type { CanvasNodeIdentityAssignment } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useRef, useState } from 'react'
import type { CanvasAssetBindingTarget } from '../../../workflow/canvasWorkflowLoader'
import type { CanvasLibraryFilter } from '../canvasTextLibrary'

type UseCanvasWorkbenchPanelStateOptions = Readonly<{
  canvasElementRef: RefObject<HTMLDivElement | null>
}>

const remapNodeId = (nodeId: string, assignments: readonly CanvasNodeIdentityAssignment[]): string =>
  assignments.find((assignment) => assignment.draftNodeId === nodeId)?.permanentNodeId ?? nodeId

export const useCanvasWorkbenchPanelState = ({ canvasElementRef }: UseCanvasWorkbenchPanelStateOptions) => {
  const assetToolbarButtonRef = useRef<HTMLButtonElement>(null)
  const assetDrawerRef = useRef<HTMLElement>(null)
  const focusGenerationRef = useRef(0)
  const [assetDrawerOpen, setAssetDrawerOpen] = useState(false)
  const assetDrawerOpenRef = useRef(assetDrawerOpen)
  const assetDrawerSessionRef = useRef(0)
  assetDrawerOpenRef.current = assetDrawerOpen
  const [assetBindingTarget, setAssetBindingTarget] = useState<CanvasAssetBindingTarget>()
  const assetBindingTargetRef = useRef(assetBindingTarget)
  assetBindingTargetRef.current = assetBindingTarget
  const [assetSearch, setAssetSearch] = useState('')
  const [assetFilter, setAssetFilter] = useState<CanvasLibraryFilter>('All')
  const [refreshingAssets, setRefreshingAssets] = useState(false)
  const [assetQueryError, setAssetQueryError] = useState<string>()
  // Opening details must not re-render the complete React Flow surface. The
  // 500-node benchmark makes that work visible, while the dialog itself is
  // the only consumer of this ephemeral UI state.
  const nodeDetailsNodeIdRef = useRef<string | undefined>(undefined)
  const nodeDetailsListenersRef = useRef(new Set<() => void>())
  const generationVersionsNodeIdRef = useRef<string | undefined>(undefined)
  const generationVersionsListenersRef = useRef(new Set<() => void>())

  const getNodeDetailsNodeId = useCallback(() => nodeDetailsNodeIdRef.current, [])

  const subscribeNodeDetails = useCallback((listener: () => void) => {
    nodeDetailsListenersRef.current.add(listener)
    return () => nodeDetailsListenersRef.current.delete(listener)
  }, [])

  const getGenerationVersionsNodeId = useCallback(() => generationVersionsNodeIdRef.current, [])

  const subscribeGenerationVersions = useCallback((listener: () => void) => {
    generationVersionsListenersRef.current.add(listener)
    return () => generationVersionsListenersRef.current.delete(listener)
  }, [])

  const setNodeDetailsNodeId = useCallback((nodeId: string | undefined): void => {
    if (nodeDetailsNodeIdRef.current === nodeId) return
    nodeDetailsNodeIdRef.current = nodeId
    for (const listener of nodeDetailsListenersRef.current) listener()
  }, [])

  const setGenerationVersionsNodeId = useCallback((nodeId: string | undefined): void => {
    if (generationVersionsNodeIdRef.current === nodeId) return
    generationVersionsNodeIdRef.current = nodeId
    for (const listener of generationVersionsListenersRef.current) listener()
  }, [])

  const setAssetDrawerVisibility = useCallback((open: boolean): void => {
    if (assetDrawerOpenRef.current !== open) assetDrawerSessionRef.current += 1
    if (!open) {
      assetBindingTargetRef.current = undefined
      setAssetBindingTarget(undefined)
    }
    assetDrawerOpenRef.current = open
    setAssetDrawerOpen(open)
  }, [])

  const scheduleAssetToolbarFocus = useCallback((): void => {
    const focusGeneration = ++focusGenerationRef.current
    window.requestAnimationFrame(() => {
      if (focusGenerationRef.current !== focusGeneration) return
      const assetButton = assetToolbarButtonRef.current
      if (assetButton && !assetButton.disabled) {
        assetButton.focus({ preventScroll: true })
        return
      }
      canvasElementRef.current?.focus({ preventScroll: true })
    })
  }, [canvasElementRef])

  const scheduleCanvasNodeFocus = useCallback(
    (nodeId: string): void => {
      const focusGeneration = ++focusGenerationRef.current
      window.requestAnimationFrame(() => {
        if (focusGenerationRef.current !== focusGeneration) return
        const node = canvasElementRef.current?.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(nodeId)}"]`,
        )
        node?.focus({ preventScroll: true })
      })
    },
    [canvasElementRef],
  )

  const openInspectorForNode = useCallback(
    (nodeId: string): void => {
      setGenerationVersionsNodeId(undefined)
      setNodeDetailsNodeId(nodeId)
    },
    [setGenerationVersionsNodeId, setNodeDetailsNodeId],
  )

  const openGenerationVersionsForNode = useCallback(
    (nodeId: string): void => {
      setNodeDetailsNodeId(undefined)
      setGenerationVersionsNodeId(nodeId)
    },
    [setGenerationVersionsNodeId, setNodeDetailsNodeId],
  )

  const remapNodeIdentityAssignments = useCallback(
    (assignments: readonly CanvasNodeIdentityAssignment[]): void => {
      if (assignments.length === 0) return
      const bindingTarget = assetBindingTargetRef.current
      if (bindingTarget) {
        const remappedTarget = {
          ...bindingTarget,
          nodeId: remapNodeId(bindingTarget.nodeId, assignments),
        }
        assetBindingTargetRef.current = remappedTarget
        setAssetBindingTarget(remappedTarget)
      }
      const detailsNodeId = nodeDetailsNodeIdRef.current
      if (detailsNodeId) setNodeDetailsNodeId(remapNodeId(detailsNodeId, assignments))
      const versionsNodeId = generationVersionsNodeIdRef.current
      if (versionsNodeId) setGenerationVersionsNodeId(remapNodeId(versionsNodeId, assignments))
    },
    [setGenerationVersionsNodeId, setNodeDetailsNodeId],
  )

  return {
    assetBindingTarget,
    assetBindingTargetRef,
    assetDrawerOpen,
    assetDrawerOpenRef,
    assetDrawerSessionRef,
    assetDrawerRef,
    assetToolbarButtonRef,
    assetFilter,
    assetSearch,
    closeInspector: () => setNodeDetailsNodeId(undefined),
    closeGenerationVersions: () => setGenerationVersionsNodeId(undefined),
    getGenerationVersionsNodeId,
    getNodeDetailsNodeId,
    openGenerationVersionsForNode,
    openInspectorForNode,
    refreshingAssets,
    assetQueryError,
    setAssetQueryError,
    remapNodeIdentityAssignments,
    setAssetBindingTarget,
    setAssetDrawerVisibility,
    setAssetFilter,
    setAssetSearch,
    scheduleAssetToolbarFocus,
    scheduleCanvasNodeFocus,
    subscribeNodeDetails,
    subscribeGenerationVersions,
    setRefreshingAssets,
  }
}
