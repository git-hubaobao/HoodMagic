import type {
  CanvasTextDocumentSelection,
  WorkflowEdge,
  WorkflowImageGenerationNode,
  WorkflowPromptNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { activeVideoAnnotationPromptBindings, completeWorkflowTransferRecipeFields } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback } from 'react'
import {
  replaceVideoOperationSourcePrompt,
  withoutVideoAnnotationReferences,
} from '../../../components/generation/SharedOperationDraft'
import {
  type AudioGenerationNodePatch,
  applyAudioGenerationNodePatch,
} from '../../../components/workflow/audioGenerationController'
import type {
  WorkflowImageModelOption,
  WorkflowVideoModelOption,
} from '../../../components/workflow/workflowNodeModels'
import { resolveImageSizeForSelection } from '../../../image/imageGenerationParameters'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  matchesWorkflowVideoModelIdentity,
  normalizeVideoNodeParameters,
} from '../../../workflow/mediaModelCapabilities'
import {
  type CommitCanvasDocument,
  connectCanvasEdges,
  disconnectCanvasEdges,
  replaceCanvasNodes,
  setCanvasFrameInputs,
} from '../application/canvasSemanticOperations'

type UseCanvasNodeUpdateActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  historyRef: RefObject<WorkflowHistory>
  imageModelOptions: readonly WorkflowImageModelOption[]
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  videoModelOptions: readonly WorkflowVideoModelOption[]
}>

export const useCanvasNodeUpdateActions = ({
  commitDocument,
  historyRef,
  imageModelOptions,
  persistenceRef,
  videoModelOptions,
}: UseCanvasNodeUpdateActionsOptions) => {
  const updatePrompt = useCallback(
    (nodeId: string, patch: Partial<WorkflowPromptNode['data']>): void => {
      if (persistenceRef.current.status === 'conflict') return
      const current = historyRef.current.present
      let replacement: WorkflowPromptNode | undefined
      const next = {
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId || node.type !== 'prompt') return node
          replacement = { ...node, data: { ...node.data, ...patch } }
          return replacement
        }),
      }
      if (replacement) commitDocument(next, [replaceCanvasNodes([replacement])])
    },
    [commitDocument, historyRef, persistenceRef],
  )

  const updateVideo = useCallback(
    (nodeId: string, input: Partial<WorkflowVideoGenerationNode['data']> & { clearEditRange?: true }): void => {
      const { clearEditRange, ...patch } = input
      if (persistenceRef.current.status === 'conflict') return
      const current = historyRef.current.present
      if (patch.frameInputs && Object.keys(patch).length === 1) {
        const edit = setCanvasFrameInputs(current, nodeId, patch.frameInputs)
        if (edit) commitDocument(edit.workflow, edit.operations)
        return
      }
      const previous = current.nodes.find(
        (node): node is WorkflowVideoGenerationNode => node.id === nodeId && node.type === 'video_generation',
      )
      if (previous?.data.functionMode === 'video_editor' || previous?.data.functionMode === 'video_extender') {
        const fixedMode =
          previous.data.functionMode === 'video_extender' || previous.data.generationMode === 'extend'
            ? 'extend'
            : 'edit'
        if (patch.functionMode !== undefined && patch.functionMode !== previous.data.functionMode) return
        if (
          fixedMode === 'extend' &&
          patch.modelConfigId !== undefined &&
          !videoModelOptions.some(
            (option) => option.id === patch.modelConfigId && option.operations?.extend === 'ready',
          )
        )
          return
        if (patch.generationMode !== undefined && patch.generationMode !== fixedMode) return
        const hasActiveAnnotations = previous.data.annotationPrompt
          ? activeVideoAnnotationPromptBindings(previous.data.prompt ?? '', previous.data.annotationPrompt).length > 0
          : !!previous.data.annotationDocument
        if (
          fixedMode === 'edit' &&
          hasActiveAnnotations &&
          patch.modelConfigId !== undefined &&
          !videoModelOptions.some((option) => option.id === patch.modelConfigId && option.annotationEditing)
        )
          return
      }
      const modeKey = (mode: WorkflowVideoGenerationNode['data']['generationMode']) =>
        mode === 'edit' || mode === 'extend' ? mode : 'normal'
      const switchingMode =
        patch.generationMode !== undefined && modeKey(patch.generationMode) !== modeKey(previous?.data.generationMode)
      const sourceChanged =
        Object.hasOwn(patch, 'primarySource') &&
        JSON.stringify(patch.primarySource) !== JSON.stringify(previous?.data.primarySource)
      const oldSource = previous?.data.primarySource
      const removedSourceEdges =
        (switchingMode || sourceChanged || patch.sourceAsset) && oldSource
          ? current.edges.filter((edge) => {
              if (edge.targetNodeId !== nodeId || edge.targetHandle !== 'referenceVideos') return false
              const source = current.nodes.find((node) => node.id === edge.sourceNodeId)
              return oldSource.kind === 'generation_artifact'
                ? edge.binding?.mode === 'pinned' && edge.binding.artifactId === oldSource.artifactId
                : oldSource.kind === 'asset'
                  ? (source?.type === 'video_asset' && source.data.assetId === oldSource.assetId) ||
                    (source?.type === 'video_generation' && source.data.sourceAsset?.assetId === oldSource.assetId)
                  : source?.type === 'video_result' &&
                    source.data.source.kind === 'video_task' &&
                    source.data.source.taskId === oldSource.taskId
            })
          : []
      const restoredSourceEdges: WorkflowEdge[] = []
      let replacement: WorkflowVideoGenerationNode | undefined
      const next = {
        ...current,
        edges: current.edges.filter((edge) => !removedSourceEdges.some((removed) => removed.id === edge.id)),
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId || node.type !== 'video_generation') return node
          const { videoOperationDrafts: priorDrafts, ...activeDraft } = node.data
          const previousSourceEdge = removedSourceEdges[0]
          if (switchingMode && previousSourceEdge) {
            activeDraft.primarySourceNodeId = previousSourceEdge.sourceNodeId
            if (oldSource?.kind === 'asset') {
              const origin = current.nodes.find((source) => source.id === previousSourceEdge.sourceNodeId)
              if (origin?.type === 'video_asset') activeDraft.sourceAsset = { ...origin.data }
              else if (origin?.type === 'video_generation' && origin.data.sourceAsset)
                activeDraft.sourceAsset = { ...origin.data.sourceAsset }
            }
          }
          const drafts = switchingMode
            ? { ...priorDrafts, [modeKey(node.data.generationMode)]: activeDraft }
            : priorDrafts
          const restored = switchingMode ? drafts?.[modeKey(patch.generationMode)] : undefined
          const starting = switchingMode
            ? { ...activeDraft, outputFormat: 'mp4' as const, prompt: activeDraft.prompt ?? '' }
            : activeDraft
          if (switchingMode) {
            Object.assign(starting, withoutVideoAnnotationReferences(starting))
            delete starting.primarySource
            delete starting.sourceAsset
            delete starting.editRange
            delete starting.annotationDocument
            delete starting.annotationPrompt
            delete starting.attachments
            delete starting.operationReferenceAssets
            delete starting.primarySourceNodeId
          }
          const sourceStarting =
            sourceChanged && !switchingMode
              ? replaceVideoOperationSourcePrompt(starting, patch.primarySource)
              : { ...(restored ?? starting) }
          if (sourceChanged && !switchingMode) {
            delete sourceStarting.sourceAsset
            delete sourceStarting.primarySourceNodeId
          }
          const merged = {
            ...sourceStarting,
            ...patch,
            ...(drafts ? { videoOperationDrafts: drafts } : {}),
          } as WorkflowVideoGenerationNode['data']
          if (clearEditRange) delete merged.editRange
          const transferRecipe = completeWorkflowTransferRecipeFields(merged.transferRecipe, patch)
          if (transferRecipe) merged.transferRecipe = transferRecipe
          if (patch.primarySource && JSON.stringify(patch.primarySource) !== JSON.stringify(node.data.primarySource)) {
            merged.operationReferenceAssets =
              merged.operationReferenceAssets?.filter(
                (asset) => patch.primarySource?.kind !== 'asset' || asset.assetId !== patch.primarySource.assetId,
              ) ?? []
          }
          if (
            switchingMode &&
            restored?.primarySource?.kind === 'generation_artifact' &&
            restored.primarySourceNodeId &&
            current.nodes.some((source) => source.id === restored.primarySourceNodeId)
          ) {
            const sourceNodeId = restored.primarySourceNodeId
            const pinned = restored.primarySource
            restoredSourceEdges.push({
              id: crypto.randomUUID(),
              sourceNodeId,
              sourceHandle: 'video',
              targetNodeId: nodeId,
              targetHandle: 'referenceVideos',
              order: current.edges.filter(
                (edge) =>
                  edge.targetNodeId === nodeId &&
                  edge.targetHandle === 'referenceVideos' &&
                  !removedSourceEdges.some((removed) => removed.id === edge.id),
              ).length,
              binding: { mode: 'pinned', sourceNodeId, runId: pinned.runId, artifactId: pinned.artifactId },
            })
          }
          if (Object.hasOwn(patch, 'primarySource') && patch.primarySource === undefined) {
            delete merged.primarySource
            delete merged.sourceAsset
            delete merged.primarySourceNodeId
          }
          if (
            merged.transferRecipe &&
            !Object.hasOwn(patch, 'modelConfigId') &&
            !Object.hasOwn(patch, 'generationMode')
          ) {
            // Historical intent is not today's model draft. A prompt/reference/
            // single-parameter edit must not normalize other saved values.
            replacement = { ...node, data: merged }
            return replacement
          }
          if (merged.generationMode === 'extend') merged.extendDirection ??= 'forward'
          else delete merged.extendDirection
          const option = videoModelOptions.find((candidate) => matchesWorkflowVideoModelIdentity(merged, candidate))
          if (!option) {
            replacement = { ...node, data: merged }
            return replacement
          }
          const switched = node.data.modelConfigId !== merged.modelConfigId
          if (merged.seed === undefined || (switched && !option.supportsSeed)) delete merged.seed
          const operation = merged.generationMode === 'edit' || merged.generationMode === 'extend'
          const normalized = normalizeVideoNodeParameters(option, merged)
          const frameFollowsSource =
            option.inputRules?.frameRatioAdaptive === true &&
            ['first_frame', 'first_last_frame'].includes(merged.generationMode ?? '')
          const textNeedsRatio =
            option.inputRules?.textRatioAdaptive === false &&
            merged.generationMode === 'text_only' &&
            merged.ratio === 'adaptive'
          const modeRatio = frameFollowsSource
            ? 'adaptive'
            : textNeedsRatio
              ? (option.supportedRatios.find((ratio) => ratio === '16:9') ??
                option.supportedRatios.find((ratio) => ratio !== 'adaptive'))
              : undefined
          const operationFollowsRatio =
            operation &&
            option.inputRules?.operationRatioFollowsSource?.[merged.generationMode as 'edit' | 'extend'] === true
          if (operation) {
            if (operationFollowsRatio) merged.ratio = 'adaptive'
            if (merged.generationMode === 'edit' && option.inputRules?.editDurationFollowsSource) merged.duration = -1
          }
          // Catalog refreshes and unrelated edits cannot rewrite saved intent.
          // Normalize only fields explicitly selected, or an explicit model switch.
          const selectedParameters = Object.fromEntries(
            Object.entries(normalized).filter(([key]) => switched || Object.hasOwn(patch, key)),
          )
          const { provider: _legacyProvider, model: _legacyModel, ...v5Data } = merged
          replacement = {
            ...node,
            data: {
              ...v5Data,
              modelConfigId: option.id,
              ...selectedParameters,
              ...(modeRatio ? { ratio: modeRatio } : {}),
              ...(operation
                ? {
                    ...(operationFollowsRatio ? { ratio: 'adaptive' as const } : {}),
                    ...(merged.generationMode === 'edit' && option.inputRules?.editDurationFollowsSource
                      ? { duration: -1 }
                      : {}),
                  }
                : {}),
            },
          }
          return replacement
        }),
      }
      if (replacement)
        commitDocument({ ...next, edges: [...next.edges, ...restoredSourceEdges] }, [
          replaceCanvasNodes([replacement]),
          ...(removedSourceEdges.length ? [disconnectCanvasEdges(removedSourceEdges.map((edge) => edge.id))] : []),
          ...(restoredSourceEdges.length ? [connectCanvasEdges(restoredSourceEdges)] : []),
        ])
    },
    [commitDocument, historyRef, persistenceRef, videoModelOptions],
  )

  const updateImage = useCallback(
    (nodeId: string, patch: Partial<WorkflowImageGenerationNode['data']>): void => {
      if (persistenceRef.current.status === 'conflict') return
      const current = historyRef.current.present
      let replacement: WorkflowImageGenerationNode | undefined
      const next = {
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId || node.type !== 'image_generation') return node
          const merged = { ...node.data, ...patch }
          const transferRecipe = completeWorkflowTransferRecipeFields(merged.transferRecipe, patch)
          if (transferRecipe) merged.transferRecipe = transferRecipe
          if (merged.transferRecipe && !Object.hasOwn(patch, 'modelConfigId')) {
            replacement = { ...node, data: merged }
            return replacement
          }
          const option = imageModelOptions.find((candidate) => candidate.id === merged.modelConfigId)
          if (!option) {
            replacement = { ...node, data: merged }
            return replacement
          }
          const quality = option.supportedQualities.includes(merged.quality)
            ? merged.quality
            : (option.supportedQualities[0] ?? 'auto')
          const outputFormat =
            option.supportedFormats && !option.supportedFormats.includes(merged.outputFormat)
              ? (option.supportedFormats[0] ?? merged.outputFormat)
              : merged.outputFormat
          const requestedCount = Number.isFinite(merged.count) ? Math.trunc(merged.count) : 1
          const switched = node.data.modelConfigId !== merged.modelConfigId
          const defaultSize = merged.resolutionTier === '2k' ? option.defaultSize2k : option.defaultSize4k
          // Only an explicit model change recompiles complete intent. A catalog
          // refresh or an unrelated edit must never replace it with a default.
          const projectedSize =
            switched && merged.aspectRatio && merged.resolutionTier
              ? resolveImageSizeForSelection({
                  ratio: merged.aspectRatio,
                  resolution: merged.resolutionTier,
                  supportedSizes: option.supportedSizes,
                  sizeSelections: option.sizeSelections,
                  ...(defaultSize ? { defaultSize } : {}),
                })
              : ''
          // An unsupported choice stays explicit and is rejected by Main
          // preflight. Legacy size-only nodes retain their exact saved pixels.
          const size = projectedSize || merged.size
          replacement = {
            ...node,
            data: {
              ...merged,
              providerProfileId: option.providerProfileId,
              size,
              quality,
              outputFormat,
              count: Math.max(1, Math.min(requestedCount, option.maxOutputCount)),
            },
          }
          if (replacement.data.transferRecipe) {
            const completed = completeWorkflowTransferRecipeFields(replacement.data.transferRecipe, {
              ...patch,
              providerProfileId: option.providerProfileId,
            })
            if (completed) replacement.data.transferRecipe = completed
          }
          return replacement
        }),
      }
      if (replacement) commitDocument(next, [replaceCanvasNodes([replacement])])
    },
    [commitDocument, historyRef, imageModelOptions, persistenceRef],
  )

  const updateText = useCallback(
    (
      nodeId: string,
      patch: Partial<WorkflowTextGenerationNode['data']>,
      selection?: CanvasTextDocumentSelection,
    ): void => {
      if (persistenceRef.current.status === 'conflict') return
      const current = historyRef.current.present
      let replacement: WorkflowTextGenerationNode | undefined
      const next = {
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId || node.type !== 'text_generation') return node
          replacement = { ...node, data: { ...node.data, ...patch } }
          return replacement
        }),
      }
      if (replacement) {
        const documentOnly = typeof patch.documentText === 'string' && Object.keys(patch).length === 1
        commitDocument(next, [
          documentOnly
            ? {
                type: 'edit_text_document',
                nodeId,
                documentText: patch.documentText as string,
                ...(selection ? { selection } : {}),
              }
            : replaceCanvasNodes([replacement]),
        ])
      }
    },
    [commitDocument, historyRef, persistenceRef],
  )

  const updateAudio = useCallback(
    (nodeId: string, patch: AudioGenerationNodePatch): void => {
      if (persistenceRef.current.status === 'conflict') return
      const current = historyRef.current.present
      let replacement: (typeof current.nodes)[number] | undefined
      const next = {
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId || node.type !== 'audio_generation') return node
          replacement = { ...node, data: applyAudioGenerationNodePatch(node.data, patch) }
          return replacement
        }),
      }
      if (replacement) commitDocument(next, [replaceCanvasNodes([replacement])])
    },
    [commitDocument, historyRef, persistenceRef],
  )

  const renameNode = useCallback(
    (nodeId: string, name: string): boolean => {
      const label = name.trim()
      if (!label || label.length > 500 || persistenceRef.current.status === 'conflict') return false
      const current = historyRef.current.present
      const original = current.nodes.find((node) => node.id === nodeId)
      if (!original) return false
      const previousName = 'label' in original.data ? original.data.label : original.data.name
      if (previousName === label && (!('labelMode' in original.data) || original.data.labelMode === 'custom'))
        return true
      const replacement = structuredClone(original)
      if ('label' in replacement.data) replacement.data.label = label
      else replacement.data.name = label
      if (
        replacement.type === 'text_generation' ||
        replacement.type === 'image_generation' ||
        replacement.type === 'video_generation' ||
        replacement.type === 'audio_generation'
      )
        replacement.data.labelMode = 'custom'
      const next = { ...current, nodes: current.nodes.map((node) => (node.id === nodeId ? replacement : node)) }
      return commitDocument(next, [replaceCanvasNodes([replacement])])
    },
    [commitDocument, historyRef, persistenceRef],
  )

  return { renameNode, updateAudio, updateImage, updatePrompt, updateText, updateVideo }
}
