import type { JsonObject, StartGenerationCommand } from '@hoodmagic/generation-core'
import { isImageTaskRuntimeAdapterId } from '@hoodmagic/image-core'
import type {
  CanvasCatalogModelCapability,
  CanvasGenerationNode,
  GenerationInputSnapshot,
  WorkflowDocument,
} from '@hoodmagic/video-core'
import { sanitizeGenerationInputSnapshot } from '@hoodmagic/video-core'
import {
  compileCanvasAudioFrozenMentions,
  sourceCanvasAudioMentionPrompt,
} from '../../../workflows/CanvasAudioFrozenMentionCompiler'
import { freezeAudioCreation } from '../audio/AudioCreationContent'
import { audioCapabilityFingerprint } from '../audio/AudioGenerationInvocation'
import { type AudioParameterState, createAudioParameterSchemaRegistry } from '../audio/AudioParameterSchema'
import { encodeCanonicalImageInvocationBinding } from '../image/ImageInvocationBindingSnapshot'
import {
  createMainAuthoredVideoGenerationCommand,
  type MainAuthoredVideoGenerationCommandInput,
} from '../video/VideoGenerationInputCompiler'
import { resolveCanvasAudioExecutionConfiguration } from './CanvasAudioGenerationPreflight'
import {
  type CanvasGenerationStartIdentity,
  commandFromCanvasSnapshot,
  validateCanvasGenerationSnapshot,
} from './CanvasGenerationSnapshotValidation'
import { isCanvasRetiredProtocol, modelProtocolRetiredError } from './legacy/retired/CanvasRetiredProtocolBoundary'

type CanvasGenerationCommandFactoryInput = Readonly<{
  identity: CanvasGenerationStartIdentity
  workflow: WorkflowDocument
  node: CanvasGenerationNode
  snapshot: GenerationInputSnapshot
  capability: CanvasCatalogModelCapability
}>

const jsonConfig = (value: Record<string, unknown>): JsonObject => Object.freeze(value) as unknown as JsonObject

const imageBinding = (reference: GenerationInputSnapshot['references'][number]): JsonObject => {
  if (reference.source.kind === 'asset') {
    return Object.freeze({
      kind: 'asset',
      assetId: reference.source.assetId,
      origin: reference.origin,
      contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash,
    })
  }
  if (reference.source.kind !== 'generation_artifact') {
    throw Object.assign(new Error('An image reference is missing its artifact identity.'), {
      code: 'snapshot_mismatch',
    })
  }
  return Object.freeze({
    kind: 'generation_artifact',
    runId: reference.source.runId,
    artifactId: reference.source.artifactId,
    origin: reference.origin,
    contentIdentity: reference.contentIdentity,
    contentHash: reference.contentHash,
  })
}

const imageInputSnapshot = (snapshot: GenerationInputSnapshot, imageEditor: boolean): JsonObject => {
  const advanced = snapshot.configuration.advancedOptions
  const videoInputReceipt =
    advanced && typeof advanced === 'object' && !Array.isArray(advanced)
      ? (advanced as Record<string, unknown>).videoInputReceipt
      : undefined
  if (videoInputReceipt !== undefined) {
    if (
      typeof videoInputReceipt !== 'string' ||
      imageEditor ||
      snapshot.references.length ||
      snapshot.invocationInputs.length
    )
      throw Object.assign(new Error('Video-to-image source cannot mix image references or editor inputs.'), {
        code: 'snapshot_mismatch',
      })
    return Object.freeze({
      prompt: snapshot.prompt.text,
      mode: Object.freeze({ type: 'video_to_image', videoInputReceipt }),
    })
  }
  if (snapshot.invocationInputs.length > 0) {
    if (!imageEditor) {
      throw Object.assign(new Error('Non-editor image commands cannot include invocation identities.'), {
        code: 'snapshot_mismatch',
      })
    }
    const [image, ...rest] = snapshot.invocationInputs
    const mask = rest.find((input) => input.role === 'mask')
    if (!image || image.role !== 'image' || rest.some((input) => input.role !== 'mask') || rest.length > 1) {
      throw Object.assign(new Error('Image editor invocation identities are invalid.'), { code: 'snapshot_mismatch' })
    }
    return Object.freeze({
      prompt: snapshot.prompt.text,
      mode: Object.freeze({
        type: 'edit',
        image: encodeCanonicalImageInvocationBinding(image),
        ...(mask ? { mask: encodeCanonicalImageInvocationBinding(mask) } : {}),
      }),
    })
  }
  const references = snapshot.references.filter((reference) => reference.mediaKind === 'image')
  if (references.length === 0)
    return Object.freeze({ prompt: snapshot.prompt.text, mode: Object.freeze({ type: 'text_to_image' }) })
  const bindings = references.map(imageBinding)
  const input = bindings[0]
  if (!input) throw Object.assign(new Error('An image reference is missing.'), { code: 'snapshot_mismatch' })
  return Object.freeze({
    prompt: snapshot.prompt.text,
    mode: Object.freeze({
      type: 'image_to_image',
      input,
      ...(bindings.length > 1 ? { additionalInputs: bindings.slice(1) } : {}),
    }),
  })
}

const requiredConfigurationString = (configuration: Record<string, unknown>, key: string): string => {
  const value = configuration[key]
  if (typeof value !== 'string' || !value.trim()) {
    throw Object.assign(new Error(`Image configuration ${key} is missing.`), { code: 'snapshot_mismatch' })
  }
  return value
}

const imageRuntimeBindingSnapshot = (
  configuration: Record<string, unknown>,
  capability: CanvasCatalogModelCapability,
): Record<string, unknown> => {
  const runtimeKeys = [
    'providerConnectionId',
    'adapterId',
    'contractVersion',
    'upstreamModel',
    'capabilityFingerprint',
  ] as const
  const hasRuntimeBinding = runtimeKeys.some((key) => Object.hasOwn(configuration, key))
  if (!hasRuntimeBinding) return {}
  if (!runtimeKeys.every((key) => Object.hasOwn(configuration, key))) {
    throw Object.assign(new Error('Image runtime binding is incomplete.'), { code: 'snapshot_mismatch' })
  }
  const providerProfileId = requiredConfigurationString(configuration, 'providerProfileId')
  const modelConfigId = requiredConfigurationString(configuration, 'modelConfigId')
  const providerConnectionId = requiredConfigurationString(configuration, 'providerConnectionId')
  const adapterId = requiredConfigurationString(configuration, 'adapterId')
  const upstreamModel = requiredConfigurationString(configuration, 'upstreamModel')
  const capabilityFingerprint = requiredConfigurationString(configuration, 'capabilityFingerprint')
  const executionConfiguration = capability.executionConfiguration
  const expectedBinding =
    executionConfiguration && typeof executionConfiguration === 'object' && !Array.isArray(executionConfiguration)
      ? executionConfiguration
      : undefined
  if (
    providerProfileId !== capability.providerId ||
    modelConfigId !== capability.modelConfigId ||
    !isImageTaskRuntimeAdapterId(adapterId) ||
    configuration.contractVersion !== 1 ||
    upstreamModel !== capability.modelId ||
    !/^[a-f0-9]{64}$/u.test(capabilityFingerprint) ||
    expectedBinding?.providerProfileId !== providerProfileId ||
    expectedBinding?.modelConfigId !== modelConfigId ||
    expectedBinding?.providerConnectionId !== providerConnectionId ||
    expectedBinding?.adapterId !== adapterId ||
    expectedBinding?.contractVersion !== 1 ||
    expectedBinding?.upstreamModel !== upstreamModel ||
    expectedBinding?.capabilityFingerprint !== capabilityFingerprint
  ) {
    throw Object.assign(new Error('Image runtime binding does not match the Main catalog capability.'), {
      code: 'snapshot_mismatch',
    })
  }
  return Object.freeze({
    providerConnectionId,
    adapterId,
    contractVersion: 1,
    upstreamModel,
    capabilityFingerprint,
  })
}

const audioReferenceSnapshot = (
  reference: GenerationInputSnapshot['references'][number],
  allowsVideo: boolean,
): Record<string, unknown> => {
  const identity =
    reference.source.kind === 'asset'
      ? Object.freeze({ kind: 'asset' as const, assetId: reference.source.assetId })
      : reference.source.kind === 'generation_artifact'
        ? Object.freeze({
            kind: 'generation_artifact' as const,
            runId: reference.source.runId,
            artifactId: reference.source.artifactId,
          })
        : undefined
  if (
    !identity ||
    (reference.mediaKind !== 'audio' &&
      reference.mediaKind !== 'image' &&
      !(allowsVideo && reference.mediaKind === 'video'))
  ) {
    throw Object.assign(new Error('Audio reference identity is not executable.'), { code: 'snapshot_mismatch' })
  }
  return Object.freeze({
    source: identity,
    origin: reference.origin,
    mediaKind: reference.mediaKind,
    order: reference.order,
  })
}

const audioInvocation = (
  input: CanvasGenerationCommandFactoryInput,
): Readonly<{ inputSnapshot: JsonObject; configurationSnapshot: JsonObject }> => {
  if (input.node.type !== 'audio_generation') {
    throw Object.assign(new Error('Audio invocation was requested for a non-audio node.'), {
      code: 'snapshot_mismatch',
    })
  }
  const execution = resolveCanvasAudioExecutionConfiguration(input.capability)
  if (execution.state === 'retired') return modelProtocolRetiredError()
  if (execution.state !== 'active') {
    throw Object.assign(new Error('The selected audio model has no executable V5 configuration.'), {
      code: 'model_unconfigured',
    })
  }
  const model = execution.model
  if (input.node.data.modelConfigId !== model.id) {
    throw Object.assign(new Error('The selected audio model does not match the V5 runtime binding.'), {
      code: 'snapshot_mismatch',
    })
  }
  const registry = createAudioParameterSchemaRegistry()
  let parameterState: AudioParameterState
  try {
    parameterState = registry.validateForModel(input.node.data.parameterState, model)
  } catch {
    throw Object.assign(new Error('Audio parameter state does not match the selected model.'), {
      code: 'audio_parameter_schema_mismatch',
    })
  }
  const capabilityFingerprint = audioCapabilityFingerprint(
    {
      modelConfigId: model.id,
      providerConnectionId: model.providerConnectionId,
      adapterId: model.adapterId,
      contractVersion: model.contractVersion,
      upstreamModel: model.upstreamModel,
    },
    model.capabilities,
    parameterState.schemaId,
  )
  const creation = freezeAudioCreation(
    input.node.data,
    model.adapterId,
    input.snapshot.prompt.text,
    model.upstreamModel,
  )
  const allowsVideo =
    creation.intent === 'video_to_sound' && model.capabilities.referencePolicy.acceptedMedia.includes('video')
  const videoCount = input.snapshot.references.filter((reference) => reference.mediaKind === 'video').length
  if (videoCount > 0 && (!allowsVideo || videoCount !== 1 || input.snapshot.references.length !== 1)) {
    throw Object.assign(new Error('Video-to-sound requires exactly one supported video reference.'), {
      code: 'snapshot_mismatch',
    })
  }
  const references = Object.freeze(
    input.snapshot.references.map((reference) => audioReferenceSnapshot(reference, allowsVideo)),
  )
  const identity = Object.freeze({
    modelConfigId: model.id,
    providerConnectionId: model.providerConnectionId,
    adapterId: model.adapterId,
    contractVersion: model.contractVersion,
    upstreamModel: model.upstreamModel,
    capabilityFingerprint,
  })
  const safeParameterState = Object.freeze({
    schemaId: parameterState.schemaId,
    values: Object.freeze({ ...parameterState.values }),
  })
  return Object.freeze({
    inputSnapshot: jsonConfig({
      version: 3,
      prompt: input.snapshot.prompt.text,
      creation,
      ...identity,
      parameterState: safeParameterState,
      references,
    }),
    configurationSnapshot: jsonConfig({
      ...identity,
      parameterSchemaId: parameterState.schemaId,
      parameterState: safeParameterState,
      capabilities: Object.freeze({ ...model.capabilities }),
    }),
  })
}

const canonicalConfigurationSnapshot = (input: CanvasGenerationCommandFactoryInput): JsonObject => {
  const configuration = input.snapshot.configuration as Record<string, unknown>
  if (input.node.type === 'text_generation') {
    return jsonConfig({
      providerId: input.capability.providerId,
      model: input.capability.modelId,
      temperature: configuration.temperature ?? input.node.data.temperature,
      maxTokens: configuration.maxTokens ?? input.node.data.maxTokens,
    })
  }
  if (input.node.type === 'image_generation') {
    const hasSelection =
      configuration.aspectRatio !== undefined ||
      configuration.resolutionTier !== undefined ||
      configuration.providerSize !== undefined
    const selection = hasSelection
      ? {
          aspectRatio: requiredConfigurationString(configuration, 'aspectRatio'),
          resolutionTier: requiredConfigurationString(configuration, 'resolutionTier'),
          providerSize: requiredConfigurationString(configuration, 'providerSize'),
        }
      : undefined
    const providerSize = selection?.providerSize ?? requiredConfigurationString(configuration, 'size')
    const providerProfileId = requiredConfigurationString(configuration, 'providerProfileId')
    const modelConfigId = requiredConfigurationString(configuration, 'modelConfigId')
    return jsonConfig({
      providerProfileId,
      modelConfigId,
      ...imageRuntimeBindingSnapshot(configuration, input.capability),
      ...(selection ?? {}),
      size: providerSize,
      quality: configuration.quality ?? input.node.data.quality,
      outputFormat: configuration.outputFormat ?? input.node.data.outputFormat,
      count: configuration.count ?? input.node.data.count,
      ...((configuration.advancedOptions ?? input.node.data.advancedOptions)
        ? { advancedOptions: configuration.advancedOptions ?? input.node.data.advancedOptions }
        : {}),
      ...(configuration.capabilities === undefined ? {} : { capabilities: configuration.capabilities }),
      ...(configuration.editSizeOverride === undefined ? {} : { editSizeOverride: configuration.editSizeOverride }),
    })
  }
  return input.snapshot.configuration as JsonObject
}

/** Converts a Main-compiled graph snapshot into a provider-independent start command. */
export class CanvasGenerationCommandFactory {
  create(input: CanvasGenerationCommandFactoryInput): StartGenerationCommand {
    validateCanvasGenerationSnapshot(input.snapshot, input.identity, input.capability)
    if (input.node.type === 'video_generation') {
      const execution = input.capability.executionConfiguration
      const protocol =
        execution && typeof execution === 'object' && !Array.isArray(execution)
          ? (execution as Readonly<Record<string, unknown>>).protocol
          : undefined
      const retired =
        execution &&
        typeof execution === 'object' &&
        !Array.isArray(execution) &&
        (execution as Readonly<Record<string, unknown>>).state === 'retired' &&
        (execution as Readonly<Record<string, unknown>>).reasonCode === 'model_protocol_retired'
      if (isCanvasRetiredProtocol(protocol) || retired) return modelProtocolRetiredError()
      const normalized = createMainAuthoredVideoGenerationCommand(
        {
          commandId: input.identity.commandId,
          workflowId: input.identity.workflowId,
          nodeId: input.identity.nodeId,
          expectedNodeRevision: input.identity.expectedWorkflowRevision,
        } satisfies MainAuthoredVideoGenerationCommandInput,
        input.snapshot,
        input.capability,
      )
      if (!normalized) {
        throw Object.assign(new Error('The video graph snapshot is not executable.'), { code: 'snapshot_mismatch' })
      }
      const graphSnapshot = sanitizeGenerationInputSnapshot(normalized.snapshot)
      if (!graphSnapshot) {
        throw Object.assign(new Error('The normalized video graph snapshot is invalid.'), { code: 'snapshot_mismatch' })
      }
      return Object.freeze({
        ...normalized.command,
        ...(graphSnapshot.storyboard
          ? {
              owner: {
                kind: 'canvas' as const,
                workspaceItemId: input.workflow.projectId,
                workflowId: input.workflow.id,
                nodeId: input.node.id,
              },
            }
          : {}),
        graphSnapshot: graphSnapshot as unknown as JsonObject,
      })
    }
    const effectiveSnapshot =
      input.node.type === 'audio_generation' && input.snapshot.prompt.mentions?.length
        ? {
            ...input.snapshot,
            prompt: {
              ...input.snapshot.prompt,
              text: compileCanvasAudioFrozenMentions({
                sourcePrompt: sourceCanvasAudioMentionPrompt(input.workflow, input.snapshot),
                snapshot: input.snapshot,
                capability: input.capability,
              }),
            },
          }
        : input.snapshot
    if (!sanitizeGenerationInputSnapshot(effectiveSnapshot)) {
      throw Object.assign(new Error('The audio material prompt snapshot is invalid.'), { code: 'snapshot_mismatch' })
    }
    const audio =
      input.node.type === 'audio_generation' ? audioInvocation({ ...input, snapshot: effectiveSnapshot }) : undefined
    const inputSnapshot: JsonObject =
      audio?.inputSnapshot ??
      (input.node.type === 'image_generation'
        ? imageInputSnapshot(input.snapshot, input.node.data.functionMode === 'image_editor')
        : input.node.type === 'text_generation'
          ? Object.freeze({
              prompt: input.snapshot.prompt.text,
              ...(input.node.data.includeDocumentContext === true && input.node.data.documentText?.trim()
                ? { documentText: input.node.data.documentText }
                : {}),
            })
          : (() => {
              throw Object.assign(new Error('Canvas generation node is invalid.'), { code: 'snapshot_mismatch' })
            })())
    return commandFromCanvasSnapshot(
      input.identity,
      effectiveSnapshot,
      inputSnapshot,
      audio?.configurationSnapshot ?? canonicalConfigurationSnapshot(input),
      input.capability,
    )
  }
}
