import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback, useMemo } from 'react'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import type { CanvasVideoDefaults } from '../CanvasVideoDefaults'
import { rendererError, rendererErrorMessage } from '../../../i18n'
import {
  type CanvasPoint,
  type CanvasPortCreationKind,
  nodePositionForAnchor,
  portCreateOptionsFor,
  portCreateDisabledReasonsFor,
} from '../../../workflow/canvasCommandModel'
import type { AudioGenerationDefaults, WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  addedCanvasGraphBatch,
  appendedCanvasEdges,
  type CommitCanvasDocument,
} from '../application/canvasSemanticOperations'
import { createCanvasPortNode } from '../application/createCanvasPortNode'
import type { ImageCreationPreferences } from '../../../../../shared/imageCreationPreferences'

type CanvasPortCreateState = Readonly<{
  originNodeId: string
  handleId?: string
  handleType: 'source' | 'target'
  clientPoint: CanvasPoint
  flowPoint: CanvasPoint
}>

type UseCanvasPortCreationActionsOptions = Readonly<{
  videoGenerationViews?: ReadonlyMap<string, import('../../../../../shared/video').VideoGenerationNodeViewDto>
  audioAvailable: boolean
  audioDefaults: AudioGenerationDefaults | undefined
  commitDocument: CommitCanvasDocument
  createEditBranch: (nodeId: string, position?: CanvasPoint, operation?: 'edit' | 'extend') => void
  historicalRunNodeIds: ReadonlySet<string>
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<'en' | 'zh'>
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  imagePreferences?: ImageCreationPreferences | undefined
  onError: (message: string) => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  portCreateMenu: CanvasPortCreateState | undefined
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
  selectedEdgeIdsRef: RefObject<Set<string>>
  setPortCreateMenu: Dispatch<SetStateAction<CanvasPortCreateState | undefined>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
  videoDefaults: CanvasVideoDefaults
  workflowNodes: WorkflowDocument['nodes']
}>

export const useCanvasPortCreationActions = ({
  audioAvailable,
  videoGenerationViews,
  audioDefaults,
  commitDocument,
  createEditBranch,
  historicalRunNodeIds,
  historyRef,
  languageRef,
  providerRuntimeCatalog,
  imagePreferences,
  onError,
  persistenceRef,
  portCreateMenu,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  setPortCreateMenu,
  setSelectedEdgeIds,
  videoDefaults,
  workflowNodes,
}: UseCanvasPortCreationActionsOptions) => {
  const portCreateOptions = useMemo(() => {
    if (!portCreateMenu) return []
    const origin = workflowNodes.find((node) => node.id === portCreateMenu.originNodeId)
    const available = portCreateOptionsFor(origin, portCreateMenu.handleType, {
      catalog: providerRuntimeCatalog, workflow: historyRef.current.present,
    })
    return audioAvailable ? available : available.filter((kind) => kind !== 'audio')
  }, [audioAvailable, portCreateMenu, workflowNodes, providerRuntimeCatalog, historyRef])

  const portCreateDisabledReasons = portCreateMenu ? portCreateDisabledReasonsFor(
    workflowNodes.find(node => node.id === portCreateMenu.originNodeId), portCreateMenu.handleType,
    { catalog: providerRuntimeCatalog, workflow: historyRef.current.present }, languageRef.current,
  ) : {}

  const createNodeFromPort = useCallback(
    (kind: CanvasPortCreationKind): void => {
      const intent = portCreateMenu
      setPortCreateMenu(undefined)
      if (!intent || persistenceRef.current.status === 'conflict') return
      try {
        const current = historyRef.current.present
        const origin = current.nodes.find((node) => node.id === intent.originNodeId)
        if (!origin || !portCreateOptionsFor(origin, intent.handleType, {
          catalog: providerRuntimeCatalog, workflow: current,
        }).includes(kind)) return
        if (kind === 'audio' && !audioAvailable) return
        if (portCreateDisabledReasonsFor(origin, intent.handleType, {
          catalog: providerRuntimeCatalog, workflow: current,
        }, languageRef.current)[kind]) return
        if (kind === 'image_editor' || kind === 'video_editor' || kind === 'video_extender') {
          const editorKind = kind === 'image_editor' ? 'image' : 'video'
          createEditBranch(origin.id, nodePositionForAnchor(editorKind, intent.flowPoint), kind === 'video_extender' ? 'extend' : 'edit')
          return
        }
        const created = createCanvasPortNode({
          ...(videoGenerationViews ? {videoGenerationViews} : {}),
          audioDefaults,
          historicalRunNodeIds,
          intent,
          kind,
          language: languageRef.current,
          providerRuntimeCatalog,
          imagePreferences,
          videoDefaults,
          workflow: current,
        })
        if (!created) throw rendererError('canvasOperationFailed')
        if (
          !commitDocument(
            created.workflow,
            addedCanvasGraphBatch(
              current,
              created.workflow,
              [created.createdNodeId],
              appendedCanvasEdges(current, created.workflow).map((edge) => edge.id),
            ),
          )
        ) {
          return
        }
        selectCanvasNodes([created.createdNodeId], created.createdNodeId)
        selectedEdgeIdsRef.current = new Set()
        setSelectedEdgeIds(new Set())
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [
      audioAvailable,
      audioDefaults,
      commitDocument,
      createEditBranch,
      historicalRunNodeIds,
      historyRef,
      languageRef,
      providerRuntimeCatalog,
      imagePreferences,
      onError,
      persistenceRef,
      portCreateMenu,
      selectCanvasNodes,
      selectedEdgeIdsRef,
      setPortCreateMenu,
      setSelectedEdgeIds,
      videoDefaults,
      videoGenerationViews,
    ],
  )

  return { createNodeFromPort, portCreateOptions, portCreateDisabledReasons }
}
