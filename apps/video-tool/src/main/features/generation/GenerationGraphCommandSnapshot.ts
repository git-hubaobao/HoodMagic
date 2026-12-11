import type { JsonObject, StartGenerationCommand } from '@hoodmagic/generation-core'
import type {
  CanvasCatalogModelCapability,
  CanvasGenerationNode,
  CanvasMediaKind,
  GenerationInputReferenceSnapshot,
  GenerationInputSnapshot,
  GenerationInvocationInputSnapshot,
  WorkflowDocument,
} from '@hoodmagic/video-core'
import { isActiveAudioModel } from './audio/AudioProviderAdapter'
import { compactAudioReferencesMatch } from './GenerationGraphAudioReferenceSnapshot'
import {
  decodeCanonicalImageInvocationBinding,
  decodeGenerationInvocationInputBinding,
} from './image/ImageInvocationBindingSnapshot'
import { parseTextExecutionScope } from './text/TextExecutionScope'
import { isTextRuntimeAdapterId } from './text/TextRequestMapper'
import { videoGenerationCommandMatchesGraphSnapshot } from './video/VideoGenerationInputCompiler'

const MAX_IMAGE_INPUTS = 16
const exactKeys = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const keys = Object.keys(value)
  const allowed = new Set([...required, ...optional])
  return (
    Reflect.ownKeys(value).length === keys.length &&
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => allowed.has(key))
  )
}

const jsonValueEquals = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((entry, index) => jsonValueEquals(entry, right[index]))
    )
  }
  if (
    !left ||
    !right ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) ||
    Array.isArray(right)
  ) {
    return false
  }
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord).sort()
  const rightKeys = Object.keys(rightRecord).sort()
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index] && jsonValueEquals(leftRecord[key], rightRecord[key]))
  )
}

const acceptedPrompt = (command: Pick<StartGenerationCommand, 'inputSnapshot' | 'mediaKind'>): string | undefined => {
  const value =
    command.mediaKind === 'audio' && typeof command.inputSnapshot.text === 'string'
      ? command.inputSnapshot.text
      : command.inputSnapshot.prompt
  if (typeof value !== 'string') return undefined
  if (value.trim()) return value
  const rawCreation = command.inputSnapshot.creation
  const creation =
    rawCreation && typeof rawCreation === 'object' && !Array.isArray(rawCreation)
      ? (rawCreation as Record<string, unknown>)
      : undefined
  if (
    command.mediaKind === 'audio' &&
    command.inputSnapshot.version === 3 &&
    creation &&
    creation.intent === 'music' &&
    creation.musicInputMode === 'lyrics' &&
    creation.instrumental === false &&
    typeof creation.lyrics === 'string' &&
    creation.lyrics.trim()
  )
    return value
  return undefined
}

const modelIdentityMatches = (
  command: Pick<StartGenerationCommand, 'configurationSnapshot' | 'inputSnapshot' | 'mediaKind'>,
  model: GenerationInputSnapshot['model'],
): boolean => {
  const configuration = command.configurationSnapshot
  if (command.mediaKind === 'image') {
    return configuration.providerProfileId === model.providerId && configuration.modelConfigId === model.modelConfigId
  }
  if (command.mediaKind === 'audio') {
    if (typeof configuration.modelConfigId === 'string') {
      return (
        configuration.modelConfigId === model.modelConfigId &&
        typeof configuration.upstreamModel === 'string' &&
        configuration.upstreamModel === model.modelId
      )
    }
    return (
      configuration.providerId === model.providerId &&
      (typeof configuration.upstreamModel === 'string'
        ? configuration.upstreamModel === model.modelId
        : configuration.model === model.modelId)
    )
  }
  return configuration.providerId === model.providerId && configuration.model === model.modelId
}

const configurationMatches = (
  command: Pick<StartGenerationCommand, 'configurationSnapshot' | 'inputSnapshot' | 'mediaKind'>,
  graph: GenerationInputSnapshot['configuration'],
): boolean => {
  const configuration = command.configurationSnapshot
  if (command.mediaKind === 'text') {
    const hasRuntimeBinding = Object.hasOwn(configuration, 'modelConfigId')
    const runtimeBindingKeys = [
      'modelConfigId',
      'providerProfileId',
      'providerConnectionId',
      'adapterId',
      'contractVersion',
      'upstreamModel',
    ]
    if (hasRuntimeBinding !== runtimeBindingKeys.every((key) => Object.hasOwn(configuration, key))) return false
    if (configuration.executionScope !== undefined) {
      try {
        if (!hasRuntimeBinding || !parseTextExecutionScope(configuration.executionScope)) return false
      } catch {
        return false
      }
    }
    return (
      exactKeys(
        configuration,
        ['providerId', 'model', 'maxTokens'],
        ['temperature', ...(hasRuntimeBinding ? [...runtimeBindingKeys, 'executionScope'] : [])],
      ) &&
      configuration.providerId === graph.providerId &&
      configuration.model === graph.model &&
      Object.hasOwn(configuration, 'temperature') === Object.hasOwn(graph, 'temperature') &&
      configuration.temperature === graph.temperature &&
      configuration.maxTokens === graph.maxTokens &&
      (!hasRuntimeBinding ||
        (typeof configuration.modelConfigId === 'string' &&
          !!configuration.modelConfigId.trim() &&
          configuration.providerProfileId === configuration.providerId &&
          typeof configuration.providerConnectionId === 'string' &&
          !!configuration.providerConnectionId.trim() &&
          typeof configuration.adapterId === 'string' &&
          isTextRuntimeAdapterId(configuration.adapterId) &&
          configuration.contractVersion === 1 &&
          configuration.upstreamModel === configuration.model))
    )
  }
  if (command.mediaKind === 'image') {
    const runtimeBindingKeys = [
      'providerConnectionId',
      'adapterId',
      'contractVersion',
      'upstreamModel',
      'capabilityFingerprint',
    ]
    const hasRuntimeBinding = runtimeBindingKeys.some((key) => Object.hasOwn(configuration, key))
    if (
      hasRuntimeBinding !== runtimeBindingKeys.every((key) => Object.hasOwn(configuration, key)) ||
      hasRuntimeBinding !== runtimeBindingKeys.every((key) => Object.hasOwn(graph, key))
    ) {
      return false
    }
    return (
      exactKeys(
        configuration,
        ['providerProfileId', 'modelConfigId', 'size', 'quality', 'outputFormat', 'count', 'capabilities'],
        ['aspectRatio', 'resolutionTier', 'providerSize', 'editSizeOverride', 'advancedOptions', ...runtimeBindingKeys],
      ) &&
      configuration.providerProfileId === graph.providerProfileId &&
      configuration.modelConfigId === graph.modelConfigId &&
      configuration.size === graph.size &&
      configuration.quality === graph.quality &&
      configuration.outputFormat === graph.outputFormat &&
      configuration.count === graph.count &&
      jsonValueEquals(configuration.advancedOptions ?? {}, graph.advancedOptions ?? {}) &&
      ((command.inputSnapshot.mode as Record<string,unknown> | undefined)?.type === 'video_to_image'
        ? (command.inputSnapshot.mode as Record<string,unknown>).videoInputReceipt === (configuration.advancedOptions as Record<string,unknown> | undefined)?.videoInputReceipt
        : (configuration.advancedOptions as Record<string,unknown> | undefined)?.videoInputReceipt === undefined) &&
      Object.hasOwn(configuration, 'aspectRatio') === Object.hasOwn(graph, 'aspectRatio') &&
      configuration.aspectRatio === graph.aspectRatio &&
      Object.hasOwn(configuration, 'resolutionTier') === Object.hasOwn(graph, 'resolutionTier') &&
      configuration.resolutionTier === graph.resolutionTier &&
      Object.hasOwn(configuration, 'providerSize') === Object.hasOwn(graph, 'providerSize') &&
      configuration.providerSize === graph.providerSize &&
      (!Object.hasOwn(graph, 'capabilities') || jsonValueEquals(configuration.capabilities, graph.capabilities)) &&
      (!Object.hasOwn(configuration, 'editSizeOverride') ||
        configuration.editSizeOverride === graph.editSizeOverride) &&
      (!hasRuntimeBinding ||
        (configuration.providerConnectionId === graph.providerConnectionId &&
          configuration.adapterId === graph.adapterId &&
          configuration.contractVersion === graph.contractVersion &&
          configuration.upstreamModel === graph.upstreamModel &&
          configuration.capabilityFingerprint === graph.capabilityFingerprint))
    )
  }
  if (command.mediaKind === 'audio') {
    const v5BindingKeys = [
      'modelConfigId',
      'providerConnectionId',
      'adapterId',
      'contractVersion',
      'upstreamModel',
      'capabilityFingerprint',
      'parameterSchemaId',
      'parameterState',
      'capabilities',
    ]
    const isV5 = v5BindingKeys.every((key) => Object.hasOwn(configuration, key))
    if (isV5) {
      return (
        exactKeys(configuration, v5BindingKeys) &&
        typeof configuration.modelConfigId === 'string' &&
        !!configuration.modelConfigId.trim() &&
        typeof configuration.providerConnectionId === 'string' &&
        !!configuration.providerConnectionId.trim() &&
        isActiveAudioModel(configuration.adapterId, configuration.upstreamModel) &&
        configuration.contractVersion === 1 &&
        typeof configuration.upstreamModel === 'string' &&
        !!configuration.upstreamModel.trim() &&
        typeof configuration.capabilityFingerprint === 'string' &&
        /^[a-f0-9]{64}$/u.test(configuration.capabilityFingerprint) &&
        typeof configuration.parameterSchemaId === 'string' &&
        !!configuration.parameterSchemaId.trim() &&
        jsonValueEquals(configuration.parameterState, command.inputSnapshot.parameterState)
      )
    }
    const legacy =
      typeof configuration.model === 'string' &&
      typeof configuration.voice === 'string' &&
      typeof configuration.format === 'string'
    if (legacy) {
      return (
        exactKeys(configuration, ['providerId', 'model', 'protocol', 'voice', 'format', 'capabilities'], ['speed']) &&
        configuration.providerId === graph.providerId &&
        configuration.model === graph.model &&
        (!Object.hasOwn(graph, 'protocol') || configuration.protocol === graph.protocol) &&
        (!Object.hasOwn(graph, 'capabilities') || jsonValueEquals(configuration.capabilities, graph.capabilities)) &&
        configuration.voice === graph.voice &&
        configuration.format === graph.responseFormat &&
        Object.hasOwn(configuration, 'speed') === Object.hasOwn(graph, 'speed') &&
        configuration.speed === graph.speed
      )
    }
    return (
      exactKeys(
        configuration,
        [
          'providerId',
          'upstreamModel',
          'protocol',
          'capabilityFingerprint',
          'parameterSchemaId',
          'parameterState',
          'capabilities',
        ],
        ['modelConfigId'],
      ) &&
      configuration.providerId === graph.providerId &&
      configuration.upstreamModel === graph.model &&
      typeof configuration.protocol === 'string' &&
      typeof configuration.capabilityFingerprint === 'string' &&
      /^[a-f0-9]{64}$/u.test(configuration.capabilityFingerprint) &&
      typeof configuration.parameterSchemaId === 'string' &&
      jsonValueEquals(configuration.parameterState, command.inputSnapshot.parameterState) &&
      (!Object.hasOwn(graph, 'capabilities') || jsonValueEquals(configuration.capabilities, graph.capabilities))
    )
  }
  return false
}

type AcceptedReferenceIdentity = Readonly<{
  source:
    | Readonly<{ kind: 'asset'; assetId: string }>
    | Readonly<{ kind: 'generation_artifact'; artifactId: string; runId: string }>
  origin: GenerationInputReferenceSnapshot['origin']
  contentIdentity: string
  contentHash: string
}>

const acceptedImageBindingValues = (input: JsonObject): readonly unknown[] | undefined => {
  const mode = input.mode
  if (!mode || typeof mode !== 'object' || Array.isArray(mode)) return undefined
  const candidate = mode as Record<string, unknown>
  if (candidate.type === 'video_to_image') return exactKeys(candidate,['type','videoInputReceipt']) && typeof candidate.videoInputReceipt === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(candidate.videoInputReceipt) ? [] : undefined
  if (candidate.type === 'text_to_image') return exactKeys(candidate, ['type']) ? [] : undefined
  if (candidate.type === 'image_to_image') {
    if (!exactKeys(candidate, ['type', 'input'], ['additionalInputs'])) return undefined
    if (!Array.isArray(candidate.additionalInputs) && candidate.additionalInputs !== undefined) return undefined
    if (Array.isArray(candidate.additionalInputs) && candidate.additionalInputs.length === 0) return undefined
    const bindings = [candidate.input, ...((candidate.additionalInputs as unknown[] | undefined) ?? [])]
    return bindings.length <= MAX_IMAGE_INPUTS ? bindings : undefined
  }
  if (candidate.type === 'edit') {
    if (!exactKeys(candidate, ['type', 'image'], ['mask'])) return undefined
    return candidate.mask === undefined ? [candidate.image] : [candidate.image, candidate.mask]
  }
  if (candidate.type === 'variation') {
    return exactKeys(candidate, ['type', 'image']) ? [candidate.image] : undefined
  }
  return undefined
}

const acceptedReferenceIdentity = (value: unknown): AcceptedReferenceIdentity | undefined => {
  try {
    const binding = decodeCanonicalImageInvocationBinding(value, 'inputSnapshot.mode.input')
    if (binding.role !== undefined || binding.order !== undefined) return undefined
    if (binding.kind === 'asset') {
      return {
        source: { kind: 'asset', assetId: binding.assetId },
        origin: binding.origin,
        contentIdentity: binding.contentIdentity,
        contentHash: binding.contentHash,
      }
    }
    if (binding.kind === 'generation_artifact') {
      return {
        source: { kind: 'generation_artifact', artifactId: binding.artifactId, runId: binding.runId },
        origin: binding.origin,
        contentIdentity: binding.contentIdentity,
        contentHash: binding.contentHash,
      }
    }
    return undefined
  } catch {
    return undefined
  }
}

const acceptedInvocationBinding = (
  value: unknown,
  role: GenerationInvocationInputSnapshot['role'],
  order: number,
): GenerationInvocationInputSnapshot | undefined => decodeGenerationInvocationInputBinding(value, role, order)

const directInvocationInputs = (
  command: Pick<StartGenerationCommand, 'inputSnapshot' | 'mediaKind'>,
): readonly GenerationInvocationInputSnapshot[] | undefined => {
  if (command.mediaKind !== 'image') return []
  const bindings = acceptedImageBindingValues(command.inputSnapshot)
  const mode = command.inputSnapshot.mode as Record<string, unknown> | undefined
  if (mode?.type !== 'edit') return []
  if (!bindings) return undefined
  const image = acceptedInvocationBinding(bindings[0], 'image', 0)
  if (!image) return undefined
  if (bindings.length === 1) return Object.freeze([image])
  const mask = acceptedInvocationBinding(bindings[1], 'mask', 1)
  return mask ? Object.freeze([image, mask]) : undefined
}

export const graphMaterializedInvocationInputs = (
  command: Pick<StartGenerationCommand, 'inputSnapshot' | 'mediaKind'>,
  _workflow: WorkflowDocument,
  _node: CanvasGenerationNode,
): readonly GenerationInvocationInputSnapshot[] | undefined => {
  const direct = directInvocationInputs(command)
  // Image-to-image references are first-class graph materials. Only explicit
  // editor/mask inputs stay in the image-editor invocation channel.
  return direct
}

const invocationInputsMatch = (
  command: Pick<StartGenerationCommand, 'inputSnapshot' | 'mediaKind'>,
  invocationInputs: readonly GenerationInvocationInputSnapshot[],
): boolean => {
  if (command.mediaKind !== 'image') return invocationInputs.length === 0
  const bindings = acceptedImageBindingValues(command.inputSnapshot)
  if (!bindings) return false
  return invocationInputs.every((snapshot) => {
    const accepted = acceptedInvocationBinding(bindings[snapshot.order], snapshot.role, snapshot.order)
    return accepted !== undefined && jsonValueEquals(accepted, snapshot)
  })
}

const sameMaterialSource = (
  left: GenerationInputReferenceSnapshot['source'],
  right: GenerationInputReferenceSnapshot['source'],
): boolean =>
  left.kind === right.kind && jsonValueEquals(left, right)

const referenceIdentitiesMatch = (
  command: Pick<StartGenerationCommand, 'inputSnapshot' | 'mediaKind'>,
  references: readonly GenerationInputReferenceSnapshot[],
): boolean => {
  if (command.mediaKind === 'text') {
    const accepted = command.inputSnapshot.references
    if (accepted === undefined) return references.length === 0
    if (!Array.isArray(accepted) || !jsonValueEquals(accepted, references)) return false
    const attachments = command.inputSnapshot.attachments
    if (!Array.isArray(attachments) && references.length) return false
    // Graph-derived inputs form an ordered suffix after owned direct attachments.
    // Each descriptor must carry the original's exact kind and hash.
    const suffix = Array.isArray(attachments) ? attachments.slice(attachments.length - references.length) : []
    return references.every((reference, index) => {
      const attachment = suffix[index]
      return (
        attachment &&
        typeof attachment === 'object' &&
        !Array.isArray(attachment) &&
        attachment.kind === reference.mediaKind &&
        attachment.contentHash === reference.contentHash
      )
    })
  }
  if (command.mediaKind === 'audio') {
    const input = command.inputSnapshot
    if (typeof input.text === 'string') return references.length === 0
    if (typeof input.modelConfigId === 'string') {
      return (
        exactKeys(input, [
          'version',
          'prompt',
          'modelConfigId',
          'providerConnectionId',
          'adapterId',
          'contractVersion',
          'upstreamModel',
          'capabilityFingerprint',
          'parameterState',
          'references',
          ...(input.version === 3 ? ['creation'] : []),
        ]) &&
        (input.version === 2 || input.version === 3) &&
        !!input.modelConfigId.trim() &&
        typeof input.providerConnectionId === 'string' &&
        !!input.providerConnectionId.trim() &&
        isActiveAudioModel(input.adapterId, input.upstreamModel) &&
        input.contractVersion === 1 &&
        typeof input.upstreamModel === 'string' &&
        !!input.upstreamModel.trim() &&
        typeof input.capabilityFingerprint === 'string' &&
        /^[a-f0-9]{64}$/u.test(input.capabilityFingerprint) &&
        Array.isArray(input.references) &&
        compactAudioReferencesMatch(input.references, references)
      )
    }
    if (
      !exactKeys(
        input,
        [
          'version',
          'prompt',
          'providerId',
          'upstreamModel',
          'protocol',
          'capabilityFingerprint',
          'parameterState',
          'references',
        ],
        ['modelConfigId'],
      ) ||
      input.version !== 1 ||
      !Array.isArray(input.references)
    ) {
      return false
    }
    return (
      input.references.length === references.length &&
      input.references.every((candidate, index) => jsonValueEquals(candidate, references[index]))
    )
  }
  if (command.mediaKind !== 'image') return references.length === 0
  const bindings = acceptedImageBindingValues(command.inputSnapshot)
  if (!bindings) return false
  return references.every((reference) => {
    const identity = acceptedReferenceIdentity(bindings[reference.order])
    return (
      identity?.contentIdentity === reference.contentIdentity &&
      identity.contentHash === reference.contentHash &&
      identity.origin === reference.origin &&
      sameMaterialSource(identity.source, reference.source)
    )
  })
}

const bindingCountMatches = (
  command: Pick<StartGenerationCommand, 'inputSnapshot' | 'mediaKind'>,
  snapshot: GenerationInputSnapshot,
): boolean => {
  if (command.mediaKind === 'text') {
    return (
      snapshot.invocationInputs.length === 0 &&
      (command.inputSnapshot.references === undefined
        ? snapshot.references.length === 0
        : Array.isArray(command.inputSnapshot.references) &&
          command.inputSnapshot.references.length === snapshot.references.length)
    )
  }
  if (command.mediaKind === 'audio') {
    return snapshot.invocationInputs.length === 0
  }
  if (command.mediaKind !== 'image') return snapshot.references.length + snapshot.invocationInputs.length === 0
  const bindings = acceptedImageBindingValues(command.inputSnapshot)
  return (
    bindings !== undefined &&
    bindings.length === snapshot.references.length + snapshot.invocationInputs.length &&
    new Set([
      ...snapshot.references.map((reference) => reference.order),
      ...snapshot.invocationInputs.map((input) => input.order),
    ]).size === bindings.length
  )
}

export const commandMatchesGraphSnapshot = (
  command: Pick<
    StartGenerationCommand,
    'configurationSnapshot' | 'inputSnapshot' | 'mediaKind' | 'nodeId' | 'workflowId'
  >,
  snapshot: GenerationInputSnapshot,
): boolean => {
  if (command.mediaKind === 'video') return videoGenerationCommandMatchesGraphSnapshot(command, snapshot)
  return (
    command.workflowId === snapshot.workflowId &&
    command.nodeId === snapshot.targetNodeId &&
    command.mediaKind === snapshot.outputMediaKind &&
    acceptedPrompt(command) === snapshot.prompt.text &&
    modelIdentityMatches(command, snapshot.model) &&
    configurationMatches(command, snapshot.configuration) &&
    referenceIdentitiesMatch(command, snapshot.references) &&
    invocationInputsMatch(command, snapshot.invocationInputs) &&
    bindingCountMatches(command, snapshot)
  )
}

export const graphCompilationError = (diagnostics: readonly { code: string; path: string }[]): Error => {
  const summary = diagnostics
    .slice(0, 3)
    .map((issue) => `${issue.code}:${issue.path}`)
    .join(', ')
  return Object.assign(new Error(`Generation graph validation failed: ${summary}`), {
    code: diagnostics[0]?.code ?? 'invalid_graph',
  })
}

export const isExactModelCapability = (
  expected: GenerationInputSnapshot['model'],
  expectedConfiguration: GenerationInputSnapshot['configuration'],
  actual: CanvasCatalogModelCapability | undefined,
  mediaKind: CanvasMediaKind,
): actual is CanvasCatalogModelCapability =>
  actual?.providerId === expected.providerId &&
  actual.modelId === expected.modelId &&
  actual.modelConfigId === expected.modelConfigId &&
  actual.outputMediaKind === mediaKind &&
  (actual.executionConfiguration === undefined ||
    Object.entries(actual.executionConfiguration).every(([key, value]) =>
      jsonValueEquals(value, expectedConfiguration[key]),
    ))
