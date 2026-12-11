import {
  compileWorkflowVideoRequest,
  createVideoTokenEstimateSnapshot,
  getWorkflowInputFingerprint,
  resolveWorkflowGeneratedImageReference,
  resolveWorkflowGeneratedVideoReference,
  type WorkflowDocument,
  WorkflowGeneratedReferenceError,
  type WorkflowImageNodeRun,
  type WorkflowInputSnapshot,
  type WorkflowNodeRun,
  type WorkflowVideoNodeRun,
  workflowWithExecutionFrameInputs,
} from '@hoodmagic/video-core'
import { StaleWorkflowRevisionError } from './workflowRepository'
import { executableWorkflowEdgeBinding } from './executableWorkflowEdgeBinding'
import type { WorkflowRunnerContext } from './workflowRunnerContext'
import type { RunWorkflowNodeRequest } from './workflowRunnerContracts'
import { ActiveWorkflowRunError, CommandIdConflictError } from './workflowRunnerErrors'
import { executeImageRunNode } from './workflowRunnerImageExecution'
import {
  BoundUnavailableWorkflowReferenceError,
  getCatalogProviderProfileFingerprint,
  isTerminalRun,
  nextSubmissionSequence,
  type ResolvedWorkflowInput,
  resolveV2WorkflowAudioReferences,
  runNodeCommandSignature,
} from './workflowRunnerRuntime'
import { resolveAndSubmitPreparedRun } from './workflowRunnerVideoExecution'
import { resolveStableInputs } from './workflowRunnerVideoReferences'
import { resolveV2WorkflowImageReference } from './workflowV2ImageReferences'

const clone = <T>(value: T): T => structuredClone(value)

export async function executeRunNode(
  context: WorkflowRunnerContext,
  request: RunWorkflowNodeRequest,
): Promise<WorkflowNodeRun> {
  const signature = runNodeCommandSignature(request)
  const dispatchWorkflow = await context.repository.getWorkflow(request.workflowId)
  const dispatchNode = dispatchWorkflow.nodes.find((node) => node.id === request.nodeId)
  if (dispatchNode?.type === 'image_generation') {
    if (!context.legacyImageWritesEnabled) {
      throw new Error('Legacy image workflow execution is read-only while image generation V2 is enabled.')
    }
  }
  if (dispatchNode?.type === 'video_generation' && !context.legacyVideoWritesEnabled) {
    throw new Error('Legacy video workflow execution is read-only while video generation V2 is enabled.')
  }
  const delivered = await context.repository.findCommandDeliveryById(request.workflowId, request.commandId)
  if (delivered) {
    const persistedSignature = delivered.commandSignature
    if (
      (persistedSignature && persistedSignature !== signature) ||
      (!persistedSignature && delivered.run.nodeId !== request.nodeId)
    ) {
      throw new CommandIdConflictError(request.commandId)
    }
    return delivered.run
  }
  if (dispatchNode?.type !== 'video_generation' && dispatchNode?.type !== 'image_generation') {
    throw new Error(`Workflow executable generation node not found: ${request.nodeId}`)
  }
  if (dispatchNode.type === 'image_generation') return executeImageRunNode(context, request)
  const initial = await context.repository
    .withWorkflowLock(request.workflowId, async (workflow) => {
      const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
      if (delivered) {
        const persistedSignature = delivered.commandSignature
        if (
          (persistedSignature && persistedSignature !== signature) ||
          (!persistedSignature && delivered.run.nodeId !== request.nodeId)
        ) {
          throw new CommandIdConflictError(request.commandId)
        }
        return { kind: 'delivered' as const, run: delivered.run }
      }

      if (workflow.revision !== request.expectedRevision) {
        throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
      }
      workflow = workflowWithExecutionFrameInputs(workflow, request.nodeId)

      const nodeRuns = await context.repository.listRuns(workflow.id, request.nodeId)
      const activeRun = nodeRuns.find((run) => !isTerminalRun(run))
      if (activeRun) {
        throw new ActiveWorkflowRunError(workflow.id, request.nodeId, activeRun.id)
      }

      const generatedVideoEdges = workflow.edges.filter((edge) => {
        if (
          edge.targetNodeId !== request.nodeId ||
          edge.targetHandle !== 'referenceVideos' ||
          edge.sourceHandle !== 'video'
        ) {
          return false
        }
        const sourceNode = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
        return (
          sourceNode?.type === 'video_generation' &&
          !(sourceNode.data.sourceAsset && !sourceNode.data.selectedRunId && edge.binding?.mode !== 'pinned')
        )
      })
      const generatedVideoReferences = new Map(
        await Promise.all(
          generatedVideoEdges.map(async (edge) => {
            const sourceNode = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
            try {
              return [
                edge.id,
                resolveWorkflowGeneratedVideoReference(
                  workflow,
                  edge.sourceNodeId,
                  await context.repository.listRuns(workflow.id, edge.sourceNodeId),
                  executableWorkflowEdgeBinding(edge),
                ),
              ] as const
            } catch (error) {
              const artifactId =
                edge.binding?.mode === 'pinned'
                  ? edge.binding.artifactId
                  : sourceNode?.type === 'video_generation'
                    ? (sourceNode.data.selection?.artifactId ??
                      (sourceNode.data.selectedRunId ? `video:${sourceNode.data.selectedRunId}` : undefined))
                    : undefined
              if (error instanceof WorkflowGeneratedReferenceError && artifactId) {
                throw new BoundUnavailableWorkflowReferenceError(error.code, edge.sourceNodeId, artifactId)
              }
              throw error
            }
          }),
        ),
      )
      const generatedImageEdges = workflow.edges.filter((edge) => {
        if (
          edge.targetNodeId !== request.nodeId ||
          edge.targetHandle !== 'referenceImages' ||
          edge.sourceHandle !== 'image'
        )
          return false
        const sourceNode = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
        return (
          sourceNode?.type === 'image_result' ||
          (sourceNode?.type === 'image_generation' &&
            (context.generationImageQueries !== undefined ||
              !(
                sourceNode.data.sourceAsset &&
                !sourceNode.data.selectedRunId &&
                !sourceNode.data.selectedOutputId &&
                edge.binding?.mode !== 'pinned'
              )))
        )
      })
      const generatedImageReferences = new Map(
        await Promise.all(
          generatedImageEdges.map(async (edge) => {
            const runs = await context.repository.listRuns(workflow.id)
            const sourceNode = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
            try {
              const v2Reference = await resolveV2WorkflowImageReference(
                context.generationImageQueries,
                workflow,
                edge.sourceNodeId,
                executableWorkflowEdgeBinding(edge),
              )
              return [
                edge.id,
                v2Reference ??
                  resolveWorkflowGeneratedImageReference(
                    workflow,
                    edge.sourceNodeId,
                    runs,
                    executableWorkflowEdgeBinding(edge),
                  ),
              ] as const
            } catch (error) {
              const artifactId =
                edge.binding?.mode === 'pinned'
                  ? edge.binding.artifactId
                  : sourceNode?.type === 'image_generation'
                    ? (sourceNode.data.selection?.artifactId ??
                      runs
                        .find(
                          (run): run is WorkflowImageNodeRun =>
                            run.mediaKind === 'image' && run.id === sourceNode.data.selectedRunId,
                        )
                        ?.output?.artifacts.find(
                          (output) =>
                            output.source.outputId === sourceNode.data.selectedOutputId ||
                            output.source.artifactId === sourceNode.data.selectedOutputId,
                        )?.source.artifactId)
                    : undefined
              if (error instanceof WorkflowGeneratedReferenceError && artifactId) {
                throw new BoundUnavailableWorkflowReferenceError(error.code, edge.sourceNodeId, artifactId)
              }
              throw error
            }
          }),
        ),
      )
      const generatedAudioReferences = await resolveV2WorkflowAudioReferences(
        context.generationAudioQueries,
        workflow,
        request.nodeId,
      )
      const node = workflow.nodes.find((candidate) => candidate.id === request.nodeId)
      if (node?.type !== 'video_generation') {
        throw new Error(`Workflow video generation node not found: ${request.nodeId}`)
      }
      let effectiveModelConfigId = node.data.modelConfigId
      let resolvedCapabilityDefault = false
      let catalogConfig = effectiveModelConfigId
        ? await context.resolveVideoGenerationConfig?.(effectiveModelConfigId)
        : undefined
      if (!effectiveModelConfigId && (!node.data.provider || !node.data.model)) {
        const requiredCapability = node.data.requiredCapability
        const resolvedDefault = requiredCapability
          ? await context.resolveDefaultVideoGenerationConfig?.(requiredCapability)
          : undefined
        if (!resolvedDefault) {
          throw new Error('Workflow video model configuration is unavailable.')
        }
        effectiveModelConfigId = resolvedDefault.modelConfigId
        catalogConfig = resolvedDefault.config
        resolvedCapabilityDefault = true
      }
      if (effectiveModelConfigId && !catalogConfig) {
        throw new Error('Workflow video model configuration is unavailable.')
      }
      const nodeProvider = catalogConfig?.legacyProvider ?? node.data.provider
      const nodeModel = catalogConfig?.upstreamModel ?? node.data.model
      if (!nodeProvider || !nodeModel) {
        throw new Error('Workflow video model configuration is unavailable.')
      }
      const currentData = await context.dataStore.read()
      const providerConfig = catalogConfig?.config ?? currentData.settings.providers?.[nodeProvider]
      const configuredModel = providerConfig?.models.find((candidate) => candidate.id === nodeModel)
      const normalizedDuration =
        resolvedCapabilityDefault && configuredModel
          ? node.data.duration === -1 && configuredModel.allowSmartDuration
            ? -1
            : Math.min(configuredModel.durationMax, Math.max(configuredModel.durationMin, node.data.duration))
          : node.data.duration
      const effectiveVideoData = {
        ...node.data,
        provider: nodeProvider,
        model: nodeModel,
        ...(effectiveModelConfigId ? { modelConfigId: effectiveModelConfigId } : {}),
        ...(resolvedCapabilityDefault && configuredModel
          ? {
              resolution: configuredModel.supportedResolutions?.includes(node.data.resolution)
                ? node.data.resolution
                : (providerConfig?.defaultResolution ??
                  configuredModel.supportedResolutions?.[0] ??
                  node.data.resolution),
              ratio: configuredModel.supportedRatios?.includes(node.data.ratio)
                ? node.data.ratio
                : (providerConfig?.defaultRatio ?? configuredModel.supportedRatios?.[0] ?? node.data.ratio),
              duration: normalizedDuration,
              generateAudio: Boolean(configuredModel.supportsAudio && node.data.generateAudio),
              enableWebSearch: Boolean(configuredModel.supportsWebSearch && node.data.enableWebSearch),
              returnLastFrame: Boolean(configuredModel.supportsReturnLastFrame && node.data.returnLastFrame),
            }
          : {}),
      }
      const activeTextEntries = await Promise.all(
        workflow.nodes
          .filter((candidate) => candidate.type === 'text_generation')
          .map(
            async (candidate) => [candidate.id, await context.resolveActiveText(workflow.id, candidate.id)] as const,
          ),
      )
      const activeText = new Map(activeTextEntries)
      const effectiveWorkflow: WorkflowDocument = {
        ...workflow,
        nodes: workflow.nodes.map((candidate) => {
          if (candidate.id === node.id && candidate.type === 'video_generation') {
            return { ...candidate, data: effectiveVideoData }
          }
          const selectedText = candidate.type === 'text_generation' ? activeText.get(candidate.id) : undefined
          return candidate.type === 'text_generation' && selectedText
            ? { ...candidate, data: { ...candidate.data, output: selectedText } }
            : candidate
        }),
      }
      const tokenEstimateSnapshot = createVideoTokenEstimateSnapshot({
        ...(configuredModel?.tokenEstimatePolicy ? { policy: configuredModel.tokenEstimatePolicy } : {}),
        resolution: effectiveVideoData.resolution,
        ratio: effectiveVideoData.ratio,
        ...(effectiveVideoData.duration > 0 ? { outputDurationSeconds: effectiveVideoData.duration } : {}),
        hasInputVideo: effectiveWorkflow.edges.some(
          (edge) => edge.targetNodeId === request.nodeId && edge.targetHandle === 'referenceVideos',
        ),
      })
      const compiled = compileWorkflowVideoRequest(effectiveWorkflow, request.nodeId, {
        conversationId: '',
        ...(catalogConfig && effectiveModelConfigId
          ? {
              providerProfileFingerprint: getCatalogProviderProfileFingerprint(effectiveModelConfigId, catalogConfig),
            }
          : {}),
        generatedVideoReferences,
        generatedImageReferences,
        generatedAudioReferences,
        tokenEstimateSnapshot,
      })
      const inputSnapshot: WorkflowInputSnapshot = catalogConfig
        ? {
            ...compiled.snapshot,
            routingSnapshot: {
              providerProfileId: catalogConfig.providerProfileId,
              providerBaseUrl: catalogConfig.providerBaseUrl,
              protocol: catalogConfig.protocol,
              upstreamModel: catalogConfig.upstreamModel,
              legacyProvider: catalogConfig.legacyProvider,
            },
          }
        : compiled.snapshot
      return {
        kind: 'resolve' as const,
        workflow: clone(workflow),
        input: {
          inputSnapshot: clone(inputSnapshot),
          inputFingerprint: getWorkflowInputFingerprint(inputSnapshot),
          request: clone(compiled.request),
        } satisfies ResolvedWorkflowInput,
      }
    })
    .catch(async (error: unknown) => {
      if (error instanceof BoundUnavailableWorkflowReferenceError) {
        await context.repository.markSelectionArtifactMissing({
          workflowId: request.workflowId,
          nodeId: error.sourceNodeId,
          artifactId: error.artifactId,
        })
      }
      throw error
    })

  if (initial.kind === 'delivered') {
    return initial.run
  }

  const resolved = await resolveStableInputs(context, request.workflowId, initial.input)
  const prepared = await context.repository.withWorkflowLock(request.workflowId, async (workflow) => {
    const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
    if (delivered) {
      const persistedSignature = delivered.commandSignature
      if (
        (persistedSignature && persistedSignature !== signature) ||
        (!persistedSignature && delivered.run.nodeId !== request.nodeId)
      ) {
        throw new CommandIdConflictError(request.commandId)
      }
      return { kind: 'delivered' as const, run: delivered.run }
    }

    if (workflow.revision !== request.expectedRevision) {
      throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
    }

    const nodeRuns = await context.repository.listRuns(workflow.id, request.nodeId)
    const activeRun = nodeRuns.find((run) => !isTerminalRun(run))
    if (activeRun) {
      throw new ActiveWorkflowRunError(workflow.id, request.nodeId, activeRun.id)
    }

    const createdAt = context.now()
    const preparing: WorkflowVideoNodeRun = {
      mediaKind: 'video',
      id: context.createRunId(),
      commandId: request.commandId,
      workflowId: workflow.id,
      nodeId: request.nodeId,
      status: 'preparing',
      submissionSequence: nextSubmissionSequence(nodeRuns),
      inputSnapshot: clone(resolved.inputSnapshot),
      inputFingerprint: resolved.inputFingerprint,
      request: clone(resolved.request),
      createdAt,
      updatedAt: createdAt,
    }
    await context.repository.saveRun(preparing, { commandSignature: signature })
    return { kind: 'prepared' as const, workflow: clone(workflow), run: preparing }
  })

  if (prepared.kind === 'delivered') {
    return prepared.run
  }

  return resolveAndSubmitPreparedRun(context, prepared.workflow, prepared.run)
}
