import { canvasVideoCreationDenial } from '../video/CanvasVideoCreationAdmission'
import type { ResolvedCanvasCatalogModelCapability } from '../GenerationCatalogCapabilityResolver'
import { videoProductInputIssue } from '../video/VideoProductInputs'
import type { CanvasStoryboardInputService } from './CanvasStoryboardInputService'
import { compileMainImageSizeIntent } from '../../../images/imageGenerationIntent'
import { createHash } from 'node:crypto'

import { inferImage2ResolutionTier, validateImage2ProviderSize, parseImageSize } from '@hoodmagic/image-core'
import type {
  CanvasCatalogModelCapability,
  CanvasGenerationNode,
  GenerationInputSnapshot,
  WorkflowDocument,
} from '@hoodmagic/video-core'
import { compileCanvasGraphGenerationInput, compileCanvasGraphReferencePreparation, validateVideoOperationReadiness, isWorkflowFrameMode, workflowExecutionInputEdges } from '@hoodmagic/video-core'
import { audioCapabilityDiagnostic, resolveCanvasAudioExecutionConfiguration } from './CanvasAudioGenerationPreflight'
import type { CanvasGenerationBindingResolver, CanvasGenerationBindingState } from './CanvasGenerationBindingResolver'
import {
  type CanvasGenerationPreflightResult,
  canvasGenerationDiagnostic,
  diagnosticFromError,
  failedPreflight,
} from './CanvasGenerationDiagnostics'
import {
  type CanvasGenerationIdentity,
  decodeCanvasGenerationIdentity,
  validateCanvasGenerationSnapshot,
} from './CanvasGenerationSnapshotValidation'
import { validateCanvasImageEditorPreflight } from './CanvasImageEditorPreflight'
import type { CanvasImageInvocationBindingResolver } from './CanvasImageInvocationBindingResolver'
import { isCanvasRetiredProtocol } from './legacy/retired/CanvasRetiredProtocolBoundary'

export type CanvasGenerationPreflightDependencies = Readonly<{
  storyboard?: CanvasStoryboardInputService
  getWorkflow: (workflowId: string, targetNodeId?: string) => Promise<WorkflowDocument>
  resolveCatalogCapability: (node: CanvasGenerationNode) => Promise<CanvasCatalogModelCapability | undefined>
  bindings: CanvasGenerationBindingResolver
  imageInvocationBindings?: CanvasImageInvocationBindingResolver
  resolveStaticAssetContentIdentity?: (
    input: Readonly<{ workflowId: string; assetId: string }>,
  ) => Promise<string | undefined>
  resolveAssetMediaKind?: (
    input: Readonly<{ workflowId: string; assetId: string }>,
  ) => Promise<'image' | 'video' | 'audio' | undefined>
}>

export type CanvasGenerationPreflight = CanvasGenerationPreflightResult &
  Readonly<{
    acceptStoryboardSnapshot?: () => Promise<void>
    workflow?: WorkflowDocument
    snapshot?: GenerationInputSnapshot
    bindings?: CanvasGenerationBindingState
    node?: CanvasGenerationNode
    capability?: CanvasCatalogModelCapability
  }>

const mediaKindFor = (
  node: CanvasGenerationNode,
): CanvasGenerationNode['type'] extends `${infer M}_generation` ? M : never =>
  node.type.replace('_generation', '') as never

const stableFingerprint = (snapshot: GenerationInputSnapshot): string =>
  createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')

const nodeFor = (workflow: WorkflowDocument, nodeId: string): CanvasGenerationNode | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  return node && ['text_generation', 'image_generation', 'audio_generation', 'video_generation'].includes(node.type)
    ? (node as CanvasGenerationNode)
    : undefined
}

const nonBlankString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

const imageSizingConfigurationError = (message: string): Error =>
  Object.assign(new Error(message), { code: 'model_unconfigured' })

const retiredProtocol = (capability: CanvasCatalogModelCapability): boolean => {
  const execution = capability.executionConfiguration
  if (!execution || typeof execution !== 'object' || Array.isArray(execution)) return false
  const state = execution as Readonly<Record<string, unknown>>
  return (
    isCanvasRetiredProtocol(state.protocol) ||
    (state.state === 'retired' && state.reasonCode === 'model_protocol_retired')
  )
}

/**
 * Compiles persisted image intent at the Main boundary. Renderer state never
 * decides the provider request size, and the graph snapshot records both the
 * intent and its immutable pixel result.
 */
const resolveImageSnapshot = (
  node: Extract<CanvasGenerationNode, { type: 'image_generation' }>,
  capability: CanvasCatalogModelCapability,
  snapshot: GenerationInputSnapshot,
): GenerationInputSnapshot => {
  const configuration = snapshot.configuration as Record<string, unknown>
  const requestedAspectRatio = node.data.aspectRatio
  const requestedResolutionTier = node.data.resolutionTier
  const legacySize = nonBlankString(configuration.size) ?? node.data.size
  const imageSizing = capability.imageSizing

  if (Boolean(requestedAspectRatio) !== Boolean(requestedResolutionTier)) {
    throw imageSizingConfigurationError('Choose an image aspect ratio and resolution before generating.')
  }
  if (!requestedAspectRatio || !requestedResolutionTier) {
    const native = String(capability.executionConfiguration?.adapterId).startsWith('google.gemini-')
    const parsed = parseImageSize(legacySize)
    const providerSize = native && parsed.ok ? { ok: true as const, value: legacySize } : validateImage2ProviderSize(legacySize)
    const resolutionTier = providerSize.ok ? inferImage2ResolutionTier(providerSize.value) : undefined
    if (!providerSize.ok || !resolutionTier) {
      throw Object.assign(new Error('The persisted image size is not a valid fixed provider size.'), {
        code: 'invalid_graph',
      })
    }
    if (!imageSizing?.supportedSizes.includes(providerSize.value)) {
      throw imageSizingConfigurationError('The selected image model does not declare the persisted fixed pixel size.')
    }
    return Object.freeze({
      ...snapshot,
      configuration: Object.freeze({
        ...configuration,
        // A legacy pixel size is explicit in its own right; do not invent
        // a smart selection that would rebind it to today's catalog default.
        size: providerSize.value,
      }),
    })
  }

  if (!imageSizing?.supportedSizes.length) {
    throw imageSizingConfigurationError('The selected image model has no reviewed fixed image size contract.')
  }
  const catalogDefaultSize = requestedResolutionTier === '2k' ? imageSizing.defaultSize2k : imageSizing.defaultSize4k
  if (requestedAspectRatio === 'smart' && !catalogDefaultSize && !String(capability.executionConfiguration?.adapterId).startsWith('google.gemini-')) {
    throw imageSizingConfigurationError(
      'The selected image model has no reviewed default size for this resolution tier.',
    )
  }
  const execution = capability.executionConfiguration
  const providerSize = compileMainImageSizeIntent({
    aspectRatio: requestedAspectRatio, resolutionTier: requestedResolutionTier,
  }, imageSizing.supportedSizes, String(execution?.adapterId ?? ''), String(execution?.upstreamModel ?? ''), imageSizing)
  if (!providerSize.ok) {
    if (providerSize.error.code === 'image_aspect_ratio_unavailable')
      throw imageSizingConfigurationError(providerSize.error.message)
    throw Object.assign(new Error(providerSize.error.message), { code: 'invalid_graph' })
  }
  if (!imageSizing.supportedSizes.includes(providerSize.value.providerSize)) {
    throw imageSizingConfigurationError('The selected image model does not support the requested fixed pixel size.')
  }
  return Object.freeze({
    ...snapshot,
    configuration: Object.freeze({
      ...configuration,
      aspectRatio: providerSize.value.aspectRatio,
      resolutionTier: providerSize.value.resolutionTier,
      providerSize: providerSize.value.providerSize,
      size: providerSize.value.providerSize,
    }),
  })
}

export class CanvasGenerationPreflightService {
  constructor(private readonly dependencies: CanvasGenerationPreflightDependencies) {}

  async preflight(rawIdentity: unknown, purpose?: 'minimax_cover_preprocess'): Promise<CanvasGenerationPreflight> {
    let identity: CanvasGenerationIdentity
    try {
      identity = decodeCanvasGenerationIdentity(rawIdentity)
    } catch (error) {
      const fallback = rawIdentity as { workflowId?: unknown; nodeId?: unknown }
      return failedPreflight(
        {
          workflowId: typeof fallback?.workflowId === 'string' ? fallback.workflowId : '',
          nodeId: typeof fallback?.nodeId === 'string' ? fallback.nodeId : '',
          workflowRevision: 0,
        },
        canvasGenerationDiagnostic({
          code: 'invalid_request',
          message: error instanceof Error ? error.message : 'Canvas generation request is invalid.',
          nodeId: typeof fallback?.nodeId === 'string' ? fallback.nodeId : '',
          portId: 'graph',
          retryable: false,
        }),
      )
    }
    let workflow: WorkflowDocument
    try {
      workflow = await this.dependencies.getWorkflow(identity.workflowId, identity.nodeId)
    } catch (error) {
      return failedPreflight(
        { ...identity, workflowRevision: identity.expectedWorkflowRevision },
        diagnosticFromError(error, identity),
      )
    }
    if (workflow.revision !== identity.expectedWorkflowRevision) {
      return failedPreflight(
        { ...identity, workflowRevision: workflow.revision },
        canvasGenerationDiagnostic({
          code: 'revision_conflict',
          message: 'The Canvas workflow changed before generation started.',
          nodeId: identity.nodeId,
          portId: 'graph',
          path: 'workflow.revision',
          retryable: true,
        }),
      )
    }
    const node = nodeFor(workflow, identity.nodeId)
    if (!node) {
      return failedPreflight(
        { ...identity, workflowRevision: workflow.revision },
        canvasGenerationDiagnostic({
          code: 'invalid_graph',
          message: 'The selected Canvas node is not a generation node.',
          nodeId: identity.nodeId,
          portId: 'graph',
          path: `nodes.${identity.nodeId}`,
        }),
      )
    }
    try {
      if (node.type === 'video_generation') {
        const shot = await this.dependencies.storyboard?.prepare(workflow, node)
        if (shot) {
          const reason = canvasVideoCreationDenial(workflow, node, shot.capability)
          if (reason) return failedPreflight({ ...identity, workflowRevision: workflow.revision }, canvasGenerationDiagnostic({
            code: 'invalid_request', message: reason, nodeId: node.id, portId: 'model', path: `nodes.${node.id}.data.generationMode`,
          }))
          validateCanvasGenerationSnapshot(shot.snapshot, identity, shot.capability)
          return Object.freeze({ ok: true, workflowId:workflow.id, nodeId:node.id, workflowRevision:workflow.revision,
            mediaKind:'video', workflow, node:shot.node, capability:shot.capability, snapshot:shot.snapshot,
            diagnostics:Object.freeze([]), fingerprint:stableFingerprint(shot.snapshot), acceptStoryboardSnapshot:shot.accept })
        }
        if (workflow.edges.some(edge => edge.targetNodeId === node.id && edge.targetHandle === 'shotInput') || node.data.storyboardInput?.retainedSnapshotId)
          throw Object.assign(new Error('Storyboard input resolution is unavailable.'), {code:'invalid_graph'})
      }
      // A Main-only authoring operation: text inputs are not consumed by cover preprocessing.
      const referencePreparation = purpose === 'minimax_cover_preprocess'
      const inputWorkflow = referencePreparation ? {
        ...workflow, edges: workflow.edges.filter(edge => edge.targetNodeId !== node.id || edge.targetHandle !== 'prompt'),
      } : workflow
      const [bindings, capability] = await Promise.all([
        this.dependencies.bindings.resolve(inputWorkflow, node),
        this.dependencies.resolveCatalogCapability(node),
      ])
      if (bindings.diagnostics.length > 0) {
        return Object.freeze({
          ...failedPreflight(
            { ...identity, workflowRevision: workflow.revision },
            bindings.diagnostics[0] ??
              canvasGenerationDiagnostic({
                code: 'internal_error',
                message: 'Canvas generation bindings could not be resolved.',
                nodeId: node.id,
                portId: 'graph',
              }),
          ),
          mediaKind: mediaKindFor(node),
          workflow,
          node,
          bindings,
          ...(capability ? { capability } : {}),
        })
      }
      if (!capability) {
        return Object.freeze({
          ...failedPreflight(
            { ...identity, workflowRevision: workflow.revision },
            canvasGenerationDiagnostic({
              code: 'model_unconfigured',
              message: 'The selected Canvas model is not configured or available.',
              nodeId: node.id,
              portId: 'model',
              path: `nodes.${node.id}.model`,
            }),
          ),
          mediaKind: mediaKindFor(node),
          workflow,
          node,
          bindings,
        })
      }
      if (node.type === 'video_generation' && !retiredProtocol(capability)) {
        const reason = canvasVideoCreationDenial(workflow, node, capability)
        if (reason) return Object.freeze({
          ...failedPreflight({ ...identity, workflowRevision: workflow.revision }, canvasGenerationDiagnostic({
            code: 'invalid_request', message: reason, nodeId: node.id,
            portId: 'model', path: `nodes.${node.id}.data.generationMode`,
          })), mediaKind: mediaKindFor(node), workflow, node, bindings, capability,
        })
      }
      if (retiredProtocol(capability)) {
        return Object.freeze({
          ...failedPreflight(
            { ...identity, workflowRevision: workflow.revision },
            canvasGenerationDiagnostic({
              code: 'model_protocol_retired',
              message: 'The selected model protocol has been retired.',
              nodeId: node.id,
              portId: 'model',
              path: `nodes.${node.id}.model`,
              retryable: false,
            }),
          ),
          mediaKind: mediaKindFor(node),
          workflow,
          node,
          bindings,
          capability,
        })
      }
      const staticAssetContentIdentities: Record<string, string | undefined> = {}
      const executionEdges = workflowExecutionInputEdges(inputWorkflow, node.id)
      const sourceIds = new Set(executionEdges.map(edge => edge.sourceNodeId))
      const explicitFrames = node.type === 'video_generation' && isWorkflowFrameMode(node.data.generationMode) && node.data.frameInputs !== undefined
      if (this.dependencies.resolveStaticAssetContentIdentity) {
        const assetIds = new Set<string>(
          workflow.nodes
            .filter(
              (
                candidate,
              ): candidate is Extract<
                WorkflowDocument['nodes'][number],
                { type: 'image_asset' | 'video_asset' | 'audio_asset' }
              > =>
                sourceIds.has(candidate.id) && (candidate.type === 'image_asset' ||
                candidate.type === 'video_asset' ||
                candidate.type === 'audio_asset'),
            )
            .map((candidate) => candidate.data.assetId),
        )
        for (const edge of executionEdges) if (edge.binding?.mode === 'asset') assetIds.add(edge.binding.assetId)
        if (
          (node.type === 'image_generation' || node.type === 'video_generation' || node.type === 'audio_generation') &&
          node.data.sourceAsset?.assetId && !explicitFrames
        ) {
          assetIds.add(node.data.sourceAsset.assetId)
        }
        if (node.type === 'video_generation' && !explicitFrames) for (const asset of node.data.operationReferenceAssets ?? []) assetIds.add(asset.assetId)
        if (node.type === 'image_generation') for (const asset of node.data.imageReferenceAssets ?? []) assetIds.add(asset.assetId)
        if (node.type === 'audio_generation') for (const asset of node.data.audioReferenceAssets ?? []) assetIds.add(asset.assetId)
        await Promise.all(
          [...assetIds]
            .filter((assetId) => assetId.trim())
            .map(async (assetId) => {
              staticAssetContentIdentities[assetId] = await this.dependencies.resolveStaticAssetContentIdentity?.({
                workflowId: workflow.id,
                assetId,
              })
            }),
        )
      }
      const assetMediaKinds: Record<string, 'image' | 'video' | 'audio' | undefined> = {}
      if (
        node.type === 'video_generation' &&
        node.data.sourceAsset?.assetId && !explicitFrames &&
        this.dependencies.resolveAssetMediaKind
      ) {
        const assetId = node.data.sourceAsset.assetId
        assetMediaKinds[assetId] = await this.dependencies.resolveAssetMediaKind({
          workflowId: workflow.id,
          assetId,
        })
      }
      if ((node.type === 'video_generation' || node.type === 'audio_generation' || node.type === 'image_generation') && this.dependencies.resolveAssetMediaKind) {
        const references = explicitFrames ? [] : node.type === 'video_generation' ? node.data.operationReferenceAssets ?? [] :
          node.type === 'audio_generation' ? node.data.audioReferenceAssets ?? [] : node.type === 'image_generation' ? node.data.imageReferenceAssets ?? [] : []
        for (const asset of references) assetMediaKinds[asset.assetId] = await this.dependencies.resolveAssetMediaKind({workflowId:workflow.id,assetId:asset.assetId})
      }
      if (node.type === 'image_generation' && node.data.functionMode === 'image_editor') {
        const imageEditorDiagnostic = validateCanvasImageEditorPreflight({ workflow, node })
        if (imageEditorDiagnostic) {
          return Object.freeze({
            ...failedPreflight({ ...identity, workflowRevision: workflow.revision }, imageEditorDiagnostic),
            mediaKind: mediaKindFor(node),
            workflow,
            node,
            bindings,
            capability,
          })
        }
      }
      let invocationInputs: GenerationInputSnapshot['invocationInputs'] | undefined
      if (node.type === 'image_generation' && node.data.functionMode === 'image_editor') {
        if (!this.dependencies.imageInvocationBindings) {
          return Object.freeze({
            ...failedPreflight(
              { ...identity, workflowRevision: workflow.revision },
              canvasGenerationDiagnostic({
                code: 'image_editor_source_stale',
                message: 'Image editor input resolution is unavailable.',
                nodeId: node.id,
                portId: 'referenceImages',
                path: `nodes.${node.id}.data.invocationInputs`,
              }),
            ),
            mediaKind: mediaKindFor(node),
            workflow,
            node,
            bindings,
            capability,
          })
        }
        const resolution = await this.dependencies.imageInvocationBindings.resolve(workflow, node)
        if (!resolution.ok) {
          return Object.freeze({
            ...failedPreflight({ ...identity, workflowRevision: workflow.revision }, resolution.diagnostic),
            mediaKind: mediaKindFor(node),
            workflow,
            node,
            bindings,
            capability,
          })
        }
        invocationInputs = resolution.inputs
      }
      const invocationConfiguration =
        node.type === 'image_generation' && node.data.functionMode === 'image_editor'
          ? {
              count: 1,
              ...(node.data.editSizeOverride ? { editSizeOverride: node.data.editSizeOverride } : {}),
            }
          : undefined
      if (referencePreparation) {
        const execution = resolveCanvasAudioExecutionConfiguration(capability)
        if (node.type !== 'audio_generation' || node.data.audioIntent !== 'music' ||
            node.data.audioContent?.instrumental === true || execution.state !== 'active' ||
            execution.model.adapterId !== 'minimax.music' || execution.model.upstreamModel !== 'music-cover') {
          return failedPreflight({ ...identity, workflowRevision: workflow.revision }, canvasGenerationDiagnostic({
            code: 'model_unconfigured', message: 'Reference preparation requires a vocal MiniMax cover model.',
            nodeId: node.id, portId: 'model',
          }))
        }
      }
      const compile = referencePreparation ? compileCanvasGraphReferencePreparation : compileCanvasGraphGenerationInput
      const compiled = compile({
        workflow: inputWorkflow,
        targetNodeId: node.id,
        selections: bindings.selections,
        candidates: bindings.candidates,
        artifacts: bindings.artifacts,
        catalog: () => capability,
        ...(Object.keys(staticAssetContentIdentities).length > 0 ? { staticAssetContentIdentities } : {}),
        ...(Object.keys(assetMediaKinds).length > 0 ? { assetMediaKinds } : {}),
        ...(invocationInputs ? { invocationInputs } : {}),
        ...(invocationConfiguration ? { invocationConfiguration } : {}),
      })
      if (!compiled.ok) {
        const diagnostics = compiled.diagnostics.map((issue) => canvasGenerationDiagnostic(issue))
        return Object.freeze({
          ...failedPreflight(
            { ...identity, workflowRevision: workflow.revision },
            diagnostics[0] ??
              canvasGenerationDiagnostic({
                code: 'invalid_graph',
                message: 'Canvas generation graph validation failed.',
                nodeId: node.id,
                portId: 'graph',
              }),
          ),
          mediaKind: mediaKindFor(node),
          workflow,
          node,
          bindings,
          capability,
          diagnostics: Object.freeze(diagnostics),
        })
      }
      const snapshot =
        node.type === 'image_generation' ? resolveImageSnapshot(node, capability, compiled.snapshot) : compiled.snapshot
      if (node.type === 'audio_generation') {
        const diagnostic = audioCapabilityDiagnostic(node, capability, snapshot, referencePreparation)
        if (diagnostic) {
          return Object.freeze({
            ...failedPreflight({ ...identity, workflowRevision: workflow.revision }, diagnostic),
            mediaKind: mediaKindFor(node),
            workflow,
            node,
            bindings,
            capability,
          })
        }
      }
      if (node.type === 'video_generation') {
        const policy = (capability as ResolvedCanvasCatalogModelCapability).videoProductPolicy
        const mode = node.data.generationMode ?? 'reference'
        const promptOnly = mode === 'reference' && !snapshot.references.length && !node.data.officialRegistrations?.length
        const productIssue = policy && videoProductInputIssue(policy, {
          ...node.data, generationMode: promptOnly ? 'text_only' : mode,
        }, snapshot.references.map(({mediaKind}) => ({mediaKind})))
        if (productIssue) return Object.freeze({
          ...failedPreflight({ ...identity, workflowRevision: workflow.revision }, canvasGenerationDiagnostic({
            code: 'invalid_request', message: productIssue, nodeId: node.id,
            portId: 'inputs', path: `nodes.${node.id}.inputs`,
          })), mediaKind: mediaKindFor(node), workflow, node, bindings, capability,
        })
        const issue = validateVideoOperationReadiness({
          model: capability.modelId, mode: node.data.generationMode,
          ratio: node.data.ratio, duration: node.data.duration,
          ...(node.data.extendDirection ? { extendDirection: node.data.extendDirection } : {}),
        })[0]
        if (issue) return Object.freeze({
          ...failedPreflight({ ...identity, workflowRevision: workflow.revision }, canvasGenerationDiagnostic({
            code: 'invalid_request', message: issue.message, nodeId: node.id,
            portId: 'model', path: `nodes.${node.id}.data.${issue.field}`,
          })), mediaKind: mediaKindFor(node), workflow, node, bindings, capability,
        })
      }
      validateCanvasGenerationSnapshot(snapshot, identity, capability)
      return Object.freeze({
        ok: true,
        workflowId: identity.workflowId,
        nodeId: identity.nodeId,
        workflowRevision: workflow.revision,
        mediaKind: mediaKindFor(node),
        workflow,
        fingerprint: stableFingerprint(snapshot),
        diagnostics: Object.freeze([]),
        snapshot,
        bindings,
        node,
        capability,
      })
    } catch (error) {
      return Object.freeze({
        ...failedPreflight({ ...identity, workflowRevision: workflow.revision }, diagnosticFromError(error, identity)),
        mediaKind: mediaKindFor(node),
        workflow,
        node,
      })
    }
  }
}
