import { canvasVideoDerivedModel } from '../application/canvasVideoDerivedModel'
import { runtimeCatalogVideoCapabilities } from '../../../media/mediaCatalogModel'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import type { VideoPrimarySourceIdentity, WorkflowDocument } from '@hoodmagic/video-core'
import type { ImageGenerationNodeViewDto, VideoGenerationNodeViewDto } from '../../../../../shared/video'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import { rendererErrorMessage } from '../../../i18n'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import {
  addImageGenerationNode,
  addVideoGenerationNode,
  connectWorkflowNodes,
  duplicateImageBranch,
  duplicateVideoBranch,
  type WorkflowAutosaveSnapshot,
} from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  addedCanvasGraphBatch,
  appendedCanvasEdges,
  type CommitCanvasDocument,
} from '../application/canvasSemanticOperations'

type UseCanvasBranchActionsOptions = Readonly<{
  providerRuntimeCatalog?: ProviderRuntimeCatalogPublicDto
  videoGenerationViews?: ReadonlyMap<string, VideoGenerationNodeViewDto>
  imageGenerationViews?: ReadonlyMap<string, ImageGenerationNodeViewDto>
  onCreatedEditor?: (nodeId: string) => void
  commitDocument: CommitCanvasDocument
  historicalRunNodeIds: ReadonlySet<string>
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<'en' | 'zh'>
  onError: (message: string) => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
  selectedEdgeIdsRef: RefObject<Set<string>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
}>

export const useCanvasBranchActions = ({
  videoGenerationViews,
  imageGenerationViews,
  providerRuntimeCatalog,
  onCreatedEditor,
  commitDocument,
  historicalRunNodeIds,
  historyRef,
  languageRef,
  onError,
  persistenceRef,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  setSelectedEdgeIds,
}: UseCanvasBranchActionsOptions) => {
  const selectCreatedNode = useCallback(
    (nodeId: string): void => {
      selectCanvasNodes([nodeId], nodeId)
      selectedEdgeIdsRef.current = new Set()
      setSelectedEdgeIds(new Set())
    },
    [selectCanvasNodes, selectedEdgeIdsRef, setSelectedEdgeIds],
  )

  const duplicateBranch = useCallback(
    (nodeId: string): void => {
      if (persistenceRef.current.status === 'conflict') return
      try {
        const current = historyRef.current.present
        const source = current.nodes.find((node) => node.id === nodeId)
        const next =
          source?.type === 'image_generation'
            ? duplicateImageBranch(current, nodeId, undefined, historicalRunNodeIds)
            : duplicateVideoBranch(current, nodeId, undefined, historicalRunNodeIds)
        const added = next.nodes.find((node) => !current.nodes.some((candidate) => candidate.id === node.id))
        if (
          !added ||
          !commitDocument(
            next,
            addedCanvasGraphBatch(
              current,
              next,
              [added.id],
              appendedCanvasEdges(current, next).map((edge) => edge.id),
            ),
          )
        ) {
          return
        }
        if (added) selectCreatedNode(added.id)
        else {
          selectCanvasNodes([])
          selectedEdgeIdsRef.current = new Set()
          setSelectedEdgeIds(new Set())
        }
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [
      commitDocument,
      historicalRunNodeIds,
      historyRef,
      languageRef,
      onError,
      persistenceRef,
      selectCanvasNodes,
      selectCreatedNode,
      selectedEdgeIdsRef,
      setSelectedEdgeIds,
    ],
  )

  const createEditBranch = useCallback(
    (nodeId: string, requestedPosition?: CanvasPoint, operation: 'edit' | 'extend' = 'edit'): void => {
      if (persistenceRef.current.status === 'conflict') return
      try {
        const current = historyRef.current.present
        const source = current.nodes.find((node) => node.id === nodeId)
        if (!source || !['image_asset', 'image_generation', 'video_generation', 'video_asset', 'video_result', 'imported_result'].includes(source.type))
          return
        if (source.type === 'imported_result' && source.data.mediaKind !== 'image') return
        if (source.type === 'video_result' && source.data.source.kind === 'video_task') {
          onError(
            languageRef.current === 'zh'
              ? '旧版视频结果暂未接入画布编辑，请先导入为视频素材'
              : 'Legacy video results are not integrated with Canvas editing. Import as a video asset first.',
          )
          return
        }
        const position = requestedPosition ?? { x: source.position.x + 380, y: source.position.y }
        let next: WorkflowDocument
        let bindingSourceId = source.id
        let bindingArtifact: { id: string; runId: string } | undefined
        let bindingImported: { snapshotId: string; outputId: string } | undefined
        let bindingAssetId: string | undefined
        const isImage = source.type === 'image_generation' || source.type === 'image_asset' || source.type === 'imported_result'
        if (source.type === 'imported_result') {
          bindingImported = source.data.reference
          next = addImageGenerationNode(current, position, {
            providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'image_editor',
          }, historicalRunNodeIds)
        } else if (source.type === 'image_asset') {
          if (!source.data.assetId || source.data.status !== 'Active') throw new Error('Image editor source is unavailable.')
          bindingAssetId = source.data.assetId
          next = addImageGenerationNode(current, position, {
            providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'image_editor',
          }, historicalRunNodeIds)
        } else if (source.type === 'image_generation') {
          const view = imageGenerationViews?.get(source.id)
          const selection = view?.selection
          const artifact = view?.artifacts.find(item => item.id === selection?.artifactId && item.runId === selection?.runId && item.nodeId === source.id && item.workflowId === current.id && item.mediaKind === 'image' && item.availability === 'available')
          if (source.importedSelection && (source.importedSelection.mode === 'pinned' || !selection?.artifactId)) bindingImported = source.importedSelection
          else if (!selection?.artifactId && source.data.sourceAsset?.assetId && source.data.sourceAsset.status === 'Active') bindingAssetId = source.data.sourceAsset.assetId
          else {
            if (selection?.availability !== 'available' || !artifact) throw new Error('Image editor source is unavailable.')
            bindingArtifact = artifact
          }
          next = addImageGenerationNode(
            current,
            position,
            {
              providerProfileId: source.data.providerProfileId,
              modelConfigId: source.data.modelConfigId,
              ...(source.data.aspectRatio && source.data.resolutionTier
                ? {
                    aspectRatio: source.data.aspectRatio,
                    resolutionTier: source.data.resolutionTier,
                  }
                : {}),
              size: source.data.size,
              quality: source.data.quality,
              outputFormat: source.data.outputFormat,
              count: 1,
              functionMode: 'image_editor',
            },
            historicalRunNodeIds,
          )
        } else {
          const videoData = source.type === 'video_generation' ? source.data : undefined
          const artifact = canvasVideoSourceArtifact(source, videoGenerationViews)
          bindingArtifact = artifact
          if (source.type === 'video_result' && artifact && current.nodes.some((node) => node.id === artifact.nodeId))
            bindingSourceId = artifact.nodeId
          const primarySource: VideoPrimarySourceIdentity | undefined =
            source.type === 'video_asset' && source.data.assetId
              ? { kind: 'asset', assetId: source.data.assetId }
              : source.type === 'video_result' && source.data.source.kind === 'video_task'
                ? { kind: 'video_task', taskId: source.data.source.taskId }
                : artifact?.origin === 'uploaded_asset' && typeof artifact.metadata.assetId === 'string'
                  ? { kind: 'asset', assetId: artifact.metadata.assetId }
                  : artifact
                    ? { kind: 'generation_artifact', artifactId: artifact.id, runId: artifact.runId }
                    : undefined
          const selected = providerRuntimeCatalog
            ? canvasVideoDerivedModel(providerRuntimeCatalog, operation === 'extend' ? 'extend' : 'annotation', videoData?.modelConfigId)
            : undefined
          const capabilities = selected ? runtimeCatalogVideoCapabilities(selected) : undefined
          next = addVideoGenerationNode(
            current,
            position,
            {
              modelConfigId: selected?.model.modelConfigId ?? '',
              resolution: capabilities?.supportedResolutions.includes('720p')
                ? '720p'
                : (capabilities?.supportedResolutions[0] ?? '720p'),
              ratio: 'adaptive',
              duration: operation === 'edit' && capabilities?.inputRules?.editDurationFollowsSource ? -1 : Math.max(capabilities?.durationMin ?? 4, Math.min(5, capabilities?.durationMax ?? 30)),
              generateAudio: capabilities?.supportsAudio === true && (videoData?.generateAudio ?? false),
              enableWebSearch: capabilities?.supportsWebSearch === true && (videoData?.enableWebSearch ?? false),
              watermark: videoData?.watermark ?? false,
              returnLastFrame: capabilities?.supportsLastFrame === true && (videoData?.returnLastFrame ?? false),
              functionMode: operation === 'extend' ? 'video_extender' : 'video_editor',
              generationMode: operation,
              ...(operation === 'extend' ? { extendDirection: 'forward' as const } : {}),
              ...(primarySource ? { primarySource, primarySourceNodeId: bindingSourceId } : {}),
              ...(videoData?.outputFormat && capabilities?.outputFormats?.includes(videoData.outputFormat) ? { outputFormat: videoData.outputFormat } : {}),
            },
            historicalRunNodeIds,
          )
        }
        const createdNodes = next.nodes.filter(
          (candidate) => !current.nodes.some((existing) => existing.id === candidate.id),
        )
        const target = createdNodes.length === 1 ? createdNodes[0] : undefined
        if (!target) throw new Error('Canvas editor branch creation did not produce exactly one node.')
        if (source.type === 'video_asset') {
          next = { ...next, nodes: next.nodes.map(node => node.id === target.id && node.type === 'video_generation' ? { ...node, data: { ...node.data, sourceAsset: { ...source.data } } } : node) }
        }
        next = connectWorkflowNodes(next, {
          sourceNodeId: bindingSourceId,
          sourceHandle: isImage ? 'image' : 'video',
          targetNodeId: target.id,
          targetHandle: isImage ? 'referenceImages' : 'referenceVideos',
        })
        const createdEdge = next.edges.find(
          (edge) =>
            !current.edges.some((existing) => existing.id === edge.id) &&
            edge.sourceNodeId === bindingSourceId &&
            edge.targetNodeId === target.id &&
            edge.sourceHandle === (isImage ? 'image' : 'video') &&
            edge.targetHandle === (isImage ? 'referenceImages' : 'referenceVideos'),
        )
        if (!createdEdge) throw new Error('Canvas editor branch creation did not bind its source edge.')
        if (bindingArtifact) {
          const identity = { runId: bindingArtifact.runId, artifactId: bindingArtifact.id }
          next = {
            ...next,
            edges: next.edges.map((edge) =>
              edge.id === createdEdge.id
                ? {
                    ...edge,
                    binding: {
                      mode: 'pinned' as const,
                      sourceNodeId: bindingSourceId,
                      runId: identity.runId,
                      artifactId: identity.artifactId,
                    },
                  }
                : edge,
            ),
          }
        }
        if (bindingImported) {
          const identity = bindingImported
          next = { ...next, edges: next.edges.map(edge => edge.id === createdEdge.id ? { ...edge, binding: { mode: 'imported' as const, sourceNodeId: bindingSourceId, snapshotId: identity.snapshotId, outputId: identity.outputId } } : edge) }
        }
        if (bindingAssetId) {
          const assetId = bindingAssetId
          next = { ...next, edges: next.edges.map(edge => edge.id === createdEdge.id ? { ...edge, binding: { mode: 'asset' as const, sourceNodeId: bindingSourceId, assetId } } : edge) }
        }
        if (
          !commitDocument(
            next,
            addedCanvasGraphBatch(
              current,
              next,
              [target.id],
              appendedCanvasEdges(current, next).map((edge) => edge.id),
            ),
          )
        ) {
          return
        }
        selectCreatedNode(target.id)
        if (operation === 'edit') onCreatedEditor?.(target.id)
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [
      commitDocument,
      historicalRunNodeIds,
      historyRef,
      languageRef,
      onError,
      persistenceRef,
      selectCreatedNode,
      videoGenerationViews,
      imageGenerationViews,
      onCreatedEditor,
      providerRuntimeCatalog,
    ],
  )

  return { createEditBranch, duplicateBranch }
}
import { canvasVideoSourceArtifact } from '../application/canvasVideoSourceArtifact'
