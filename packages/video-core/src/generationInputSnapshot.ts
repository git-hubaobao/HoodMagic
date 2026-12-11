import { parseVideoOperationParameters } from './videoOperationParameters'
import { composeTextContextPrompt } from './generationPromptTextContext'
import type {
  CanvasMediaKind,
  GenerationInputReferenceSnapshot,
  GenerationInputSnapshot,
  GenerationInvocationInputSnapshot,
  GenerationPromptSnapshot,
} from './canvasGraphCompilerTypes'
import { hasValidPromptMentionReferences } from './generationInputSnapshotMentions'
import { sanitizeGenerationPromptMaterialMention } from './generationPromptMaterialMentionSnapshot'
import {
  type GenerationPromptMaterialMentionSnapshot,
  isWorkflowMaterialMentionBindingId,
  type PromptMaterialMentionDialect,
  type WorkflowMaterialMentionBindingMode,
} from './workflowMention'

const MAX_IDENTIFIER_LENGTH = 256
const MAX_ROLE_LENGTH = 128
const MAX_PROMPT_LENGTH = 20_000
const MAX_REFERENCES = 1_000
const MAX_INVOCATION_INPUTS = 16
const MAX_CONFIGURATION_DEPTH = 32
const MAX_CONFIGURATION_ENTRIES = 10_000
const MAX_CONFIGURATION_STRING_LENGTH = 20_000

const MEDIA_KINDS = new Set<CanvasMediaKind>(['text', 'image', 'audio', 'video'])
const REFERENCE_MEDIA_KINDS = new Set<GenerationInputReferenceSnapshot['mediaKind']>(['image', 'audio', 'video'])
const TARGET_PORT_BY_MEDIA = {
  image: 'referenceImages',
  audio: 'referenceAudios',
  video: 'referenceVideos',
} as const
const MATERIAL_MENTION_DIALECTS = new Set<PromptMaterialMentionDialect>([
  'bailian_material',
  'seedance_at_material',
  'generic_reference_label',
  'ordered_audio_mentions',
  'unsupported',
])
const MATERIAL_MENTION_BINDING_MODES = new Set<WorkflowMaterialMentionBindingMode>([
  'follow_active',
  'pinned',
  'direct',
])

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const hasExactKeys = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const allowed = new Set([...required, ...optional])
  const keys = Object.keys(value)
  return (
    Reflect.ownKeys(value).length === keys.length &&
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => allowed.has(key))
  )
}

const isNonBlankString = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim().length > 0

const cloneConfiguration = (
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  budget: { remaining: number },
): unknown => {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'string') {
    return value.length <= MAX_CONFIGURATION_STRING_LENGTH ? value : undefined
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (depth > MAX_CONFIGURATION_DEPTH || typeof value !== 'object' || value === null || seen.has(value)) {
    return undefined
  }

  if (Array.isArray(value)) {
    if (value.length > MAX_CONFIGURATION_ENTRIES || Object.keys(value).length !== value.length) return undefined
    if (Reflect.ownKeys(value).some((key) => key !== 'length' && !/^(?:0|[1-9]\d*)$/u.test(String(key)))) {
      return undefined
    }
    seen.add(value)
    const clone: unknown[] = []
    for (const entry of value) {
      budget.remaining -= 1
      if (budget.remaining < 0) return undefined
      const child = cloneConfiguration(entry, depth + 1, seen, budget)
      if (child === undefined) return undefined
      clone.push(child)
    }
    seen.delete(value)
    return Object.freeze(clone)
  }

  if (!isPlainRecord(value)) return undefined
  const keys = Object.keys(value)
  if (Reflect.ownKeys(value).length !== keys.length) return undefined
  seen.add(value)
  const clone: Record<string, unknown> = {}
  for (const key of keys) {
    budget.remaining -= 1
    if (budget.remaining < 0) return undefined
    const child = cloneConfiguration(value[key], depth + 1, seen, budget)
    if (child === undefined) return undefined
    Object.defineProperty(clone, key, {
      configurable: false,
      enumerable: true,
      value: child,
      writable: false,
    })
  }
  seen.delete(value)
  return Object.freeze(clone)
}

const sanitizePrompt = (value: unknown, allowEmpty = false): GenerationPromptSnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, ['sourceNodeId', 'contentIdentity', 'text'], ['artifactId', 'runId', 'mentions', 'dialect', 'textContext']) ||
    !isNonBlankString(value.sourceNodeId, MAX_IDENTIFIER_LENGTH) ||
    !isNonBlankString(value.contentIdentity, MAX_CONFIGURATION_STRING_LENGTH) ||
    !(allowEmpty
      ? typeof value.text === 'string' && value.text.length <= MAX_PROMPT_LENGTH
      : isNonBlankString(value.text, MAX_PROMPT_LENGTH))
  ) {
    return undefined
  }
  const hasArtifactId = Object.hasOwn(value, 'artifactId')
  const hasRunId = Object.hasOwn(value, 'runId')
  const hasMentions = Object.hasOwn(value, 'mentions')
  const hasDialect = Object.hasOwn(value, 'dialect')
  if (
    hasArtifactId !== hasRunId ||
    (hasArtifactId && !isNonBlankString(value.artifactId, MAX_IDENTIFIER_LENGTH)) ||
    (hasRunId && !isNonBlankString(value.runId, MAX_IDENTIFIER_LENGTH)) ||
    hasMentions !== hasDialect ||
    (hasDialect && !MATERIAL_MENTION_DIALECTS.has(value.dialect as PromptMaterialMentionDialect)) ||
    (hasMentions &&
      (!Array.isArray(value.mentions) ||
        value.mentions.length > MAX_REFERENCES ||
        Object.keys(value.mentions).length !== value.mentions.length ||
        Reflect.ownKeys(value.mentions).some((key) => key !== 'length' && !/^(?:0|[1-9]\d*)$/u.test(String(key)))))
  ) {
    return undefined
  }
  const mentions: GenerationPromptMaterialMentionSnapshot[] = []
  let textContext: GenerationPromptSnapshot['textContext']
  if (Object.hasOwn(value, 'textContext')) {
    const context = value.textContext
    if (!isPlainRecord(context) || !hasExactKeys(context, ['sourceContentIdentity', 'sourceText', 'instructions']) ||
      !isNonBlankString(context.sourceContentIdentity, MAX_CONFIGURATION_STRING_LENGTH) ||
      !isNonBlankString(context.sourceText, MAX_PROMPT_LENGTH) ||
      !isNonBlankString(context.instructions, MAX_PROMPT_LENGTH) || context.instructions.trim() !== context.instructions) return undefined
    const canonical = composeTextContextPrompt({ sourceNodeId: value.sourceNodeId, contentIdentity: context.sourceContentIdentity, text: context.sourceText }, context.instructions)
    if (canonical.text !== value.text || canonical.contentIdentity !== value.contentIdentity) return undefined
    textContext = Object.freeze({ sourceContentIdentity: context.sourceContentIdentity, sourceText: context.sourceText, instructions: context.instructions })
  }
  if (hasMentions) {
    for (const candidate of value.mentions as unknown[]) {
      const mention = sanitizeGenerationPromptMaterialMention(
        candidate,
        MAX_IDENTIFIER_LENGTH,
        MAX_CONFIGURATION_STRING_LENGTH,
      )
      if (!mention) return undefined
      mentions.push(mention)
    }
  }
  return Object.freeze({
    sourceNodeId: value.sourceNodeId,
    contentIdentity: value.contentIdentity,
    text: value.text as string,
    ...(textContext ? { textContext } : {}),
    ...(hasArtifactId ? { artifactId: value.artifactId as string, runId: value.runId as string } : {}),
    ...(hasMentions
      ? {
          mentions: Object.freeze(mentions),
          dialect: value.dialect as PromptMaterialMentionDialect,
        }
      : {}),
  })
}

const sanitizeReference = (value: unknown): GenerationInputReferenceSnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(
      value,
      [
        'sourceNodeId',
        'sourcePortId',
        'targetPortId',
        'source',
        'origin',
        'mediaKind',
        'contentIdentity',
        'contentHash',
        'role',
        'order',
      ],
      ['edgeId', 'assetId', 'artifactId', 'runId', 'resolvedUrl', 'bindingId', 'bindingMode'],
    ) ||
    !isNonBlankString(value.sourceNodeId, MAX_IDENTIFIER_LENGTH) ||
    !REFERENCE_MEDIA_KINDS.has(value.mediaKind as GenerationInputReferenceSnapshot['mediaKind']) ||
    value.sourcePortId !== value.mediaKind ||
    value.targetPortId !== TARGET_PORT_BY_MEDIA[value.mediaKind as GenerationInputReferenceSnapshot['mediaKind']] ||
    !isNonBlankString(value.contentIdentity, MAX_CONFIGURATION_STRING_LENGTH) ||
    typeof value.contentHash !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(value.contentHash) ||
    value.contentIdentity !== `sha256:${value.contentHash}` ||
    !isNonBlankString(value.role, MAX_ROLE_LENGTH) ||
    !Number.isSafeInteger(value.order) ||
    (value.order as number) < 0 ||
    (Object.hasOwn(value, 'edgeId') && !isNonBlankString(value.edgeId, MAX_IDENTIFIER_LENGTH))
  ) {
    return undefined
  }

  if (!isPlainRecord(value.source)) return undefined
  const hasAssetId = Object.hasOwn(value, 'assetId')
  const hasArtifactId = Object.hasOwn(value, 'artifactId')
  const hasRunId = Object.hasOwn(value, 'runId')
  const hasBindingId = Object.hasOwn(value, 'bindingId')
  const hasBindingMode = Object.hasOwn(value, 'bindingMode')
  const bindingId = typeof value.bindingId === 'string' ? value.bindingId : undefined
  const source = value.source
  const isAssetReference =
    source.kind === 'asset' &&
    hasExactKeys(source, ['kind', 'assetId']) &&
    isNonBlankString(source.assetId, MAX_IDENTIFIER_LENGTH) &&
    (value.origin === 'uploaded_asset' || value.origin === 'legacy_static_asset')
  const isWorkbenchReference = source.kind === 'workbench_content' && value.origin === 'storyboard' &&
    hasExactKeys(source, ['kind', 'contentId', 'snapshotId', 'bookId', 'rowId', 'ownerNodeId']) &&
    ['contentId', 'snapshotId', 'bookId', 'rowId', 'ownerNodeId'].every(key => isNonBlankString(source[key], MAX_IDENTIFIER_LENGTH))
  const isArtifactReference =
    source.kind === 'generation_artifact' &&
    hasExactKeys(source, ['kind', 'runId', 'artifactId']) &&
    isNonBlankString(source.runId, MAX_IDENTIFIER_LENGTH) &&
    isNonBlankString(source.artifactId, MAX_IDENTIFIER_LENGTH) &&
    (value.origin === 'provider_generation' || value.origin === 'transferred_generation')
  if (
    (!isAssetReference && !isArtifactReference && !isWorkbenchReference) ||
    hasAssetId !== isAssetReference ||
    hasArtifactId !== isArtifactReference ||
    hasRunId !== isArtifactReference ||
    (isAssetReference && value.assetId !== source.assetId) ||
    (isArtifactReference && (value.artifactId !== source.artifactId || value.runId !== source.runId)) ||
    hasBindingId !== hasBindingMode ||
    (hasBindingId && (!bindingId || !isWorkflowMaterialMentionBindingId(bindingId))) ||
    (hasBindingMode && !MATERIAL_MENTION_BINDING_MODES.has(value.bindingMode as WorkflowMaterialMentionBindingMode)) ||
    (hasBindingId &&
      (bindingId?.startsWith('direct:')
        ? value.bindingMode !== 'direct' ||
          (bindingId !== `direct:${value.sourceNodeId}` &&
            // Main-authored storyboard slots are stable within an owned frozen shot,
            // not Canvas assets or synthetic graph nodes. Run acceptance still verifies
            // the complete graph against its immutable SQLite snapshot.
            !(isWorkbenchReference && /^direct:storyboard-[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(bindingId)) &&
            !(isAssetReference &&
              (bindingId === `direct:${value.sourceNodeId}:reference:${source.assetId}` ||
                (value.mediaKind === 'audio' &&
                  bindingId === `direct:${value.sourceNodeId}:asset:${source.assetId}`)))) ||
          Object.hasOwn(value, 'edgeId')
        : value.bindingMode === 'direct' || !Object.hasOwn(value, 'edgeId') || bindingId !== `edge:${value.edgeId}`))
  ) {
    return undefined
  }

  return Object.freeze({
    sourceNodeId: value.sourceNodeId,
    sourcePortId: value.mediaKind as GenerationInputReferenceSnapshot['mediaKind'],
    targetPortId: value.targetPortId as GenerationInputReferenceSnapshot['targetPortId'],
    source: isWorkbenchReference
      ? Object.freeze({ kind: 'workbench_content' as const, contentId: source.contentId as string, snapshotId: source.snapshotId as string, bookId: source.bookId as string, rowId: source.rowId as string, ownerNodeId: source.ownerNodeId as string })
      : isAssetReference
      ? Object.freeze({ kind: 'asset' as const, assetId: source.assetId as string })
      : Object.freeze({
          kind: 'generation_artifact' as const,
          runId: source.runId as string,
          artifactId: source.artifactId as string,
        }),
    origin: value.origin as GenerationInputReferenceSnapshot['origin'],
    mediaKind: value.mediaKind as GenerationInputReferenceSnapshot['mediaKind'],
    contentIdentity: value.contentIdentity,
    contentHash: value.contentHash,
    role: value.role,
    order: value.order as number,
    ...(hasBindingId
      ? {
          bindingId: bindingId as string,
          bindingMode: value.bindingMode as WorkflowMaterialMentionBindingMode,
        }
      : {}),
    ...(Object.hasOwn(value, 'edgeId') ? { edgeId: value.edgeId as string } : {}),
    ...(isAssetReference ? { assetId: source.assetId as string } : {}),
    ...(isArtifactReference ? { artifactId: source.artifactId as string, runId: source.runId as string } : {}),
  })
}

const sanitizeInvocationInput = (value: unknown): GenerationInvocationInputSnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !isNonBlankString(value.contentIdentity, MAX_CONFIGURATION_STRING_LENGTH) ||
    (value.role !== 'image' && value.role !== 'mask') ||
    !Number.isSafeInteger(value.order) ||
    (value.order as number) < 0
  ) {
    return undefined
  }
  const base = {
    role: value.role,
    order: value.order as number,
    contentIdentity: value.contentIdentity,
  } as const
  if (
    value.kind === 'asset' &&
    hasExactKeys(value, ['kind', 'origin', 'role', 'order', 'contentIdentity', 'contentHash', 'assetId']) &&
    (value.origin === 'uploaded_asset' || value.origin === 'legacy_static_asset') &&
    isNonBlankString(value.assetId, MAX_IDENTIFIER_LENGTH) &&
    typeof value.contentHash === 'string' &&
    /^[a-f0-9]{64}$/u.test(value.contentHash) &&
    value.contentIdentity === `sha256:${value.contentHash}`
  ) {
    return Object.freeze({
      ...base,
      kind: value.kind,
      origin: value.origin,
      assetId: value.assetId,
      contentHash: value.contentHash,
    })
  }
  if (
    value.kind === 'generation_artifact' &&
    hasExactKeys(value, ['kind', 'origin', 'role', 'order', 'contentIdentity', 'artifactId', 'runId', 'contentHash']) &&
    (value.origin === 'provider_generation' || value.origin === 'transferred_generation') &&
    isNonBlankString(value.artifactId, MAX_IDENTIFIER_LENGTH) &&
    isNonBlankString(value.runId, MAX_IDENTIFIER_LENGTH) &&
    typeof value.contentHash === 'string' &&
    /^[a-f0-9]{64}$/u.test(value.contentHash) &&
    value.contentIdentity === `sha256:${value.contentHash}`
  ) {
    return Object.freeze({
      ...base,
      kind: value.kind,
      origin: value.origin,
      artifactId: value.artifactId,
      runId: value.runId,
      contentHash: value.contentHash,
    })
  }
  if (
    value.kind === 'legacy_artifact' &&
    hasExactKeys(value, ['kind', 'role', 'order', 'contentIdentity', 'legacyArtifactId', 'contentHash']) &&
    isNonBlankString(value.legacyArtifactId, MAX_IDENTIFIER_LENGTH) &&
    typeof value.contentHash === 'string' &&
    /^[a-f0-9]{64}$/u.test(value.contentHash) &&
    value.contentIdentity === `sha256:${value.contentHash}`
  ) {
    return Object.freeze({
      ...base,
      kind: value.kind,
      legacyArtifactId: value.legacyArtifactId,
      contentHash: value.contentHash,
    })
  }
  if (
    value.kind === 'managed_input' &&
    hasExactKeys(value, [
      'kind',
      'role',
      'order',
      'contentIdentity',
      'inputId',
      'contentHash',
      'mimeType',
      'width',
      'height',
      'sizeBytes',
    ]) &&
    typeof value.inputId === 'string' &&
    /^[a-f0-9]{64}$/u.test(value.inputId) &&
    value.contentHash === value.inputId &&
    value.contentIdentity === `sha256:${value.inputId}` &&
    (value.mimeType === 'image/png' || value.mimeType === 'image/jpeg' || value.mimeType === 'image/webp') &&
    Number.isSafeInteger(value.width) &&
    (value.width as number) > 0 &&
    Number.isSafeInteger(value.height) &&
    (value.height as number) > 0 &&
    Number.isSafeInteger(value.sizeBytes) &&
    (value.sizeBytes as number) > 0
  ) {
    return Object.freeze({
      ...base,
      kind: value.kind,
      inputId: value.inputId,
      contentHash: value.inputId,
      mimeType: value.mimeType,
      width: value.width as number,
      height: value.height as number,
      sizeBytes: value.sizeBytes as number,
    })
  }
  return undefined
}

export const sanitizeGenerationInputSnapshot = (value: unknown): GenerationInputSnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, [
      'workflowId',
      'workflowRevision',
      'targetNodeId',
      'outputMediaKind',
      'model',
      'prompt',
      'references',
      'invocationInputs',
      'configuration',
    ], ['storyboard']) ||
    !isNonBlankString(value.workflowId, MAX_IDENTIFIER_LENGTH) ||
    !Number.isSafeInteger(value.workflowRevision) ||
    (value.workflowRevision as number) < 0 ||
    !isNonBlankString(value.targetNodeId, MAX_IDENTIFIER_LENGTH) ||
    !MEDIA_KINDS.has(value.outputMediaKind as CanvasMediaKind) ||
    !isPlainRecord(value.model) ||
    !hasExactKeys(value.model, ['providerId', 'modelId'], ['modelConfigId']) ||
    !isNonBlankString(value.model.providerId, MAX_IDENTIFIER_LENGTH) ||
    !isNonBlankString(value.model.modelId, MAX_IDENTIFIER_LENGTH) ||
    (Object.hasOwn(value.model, 'modelConfigId') &&
      !isNonBlankString(value.model.modelConfigId, MAX_IDENTIFIER_LENGTH)) ||
    !Array.isArray(value.references) ||
    value.references.length > MAX_REFERENCES ||
    Object.keys(value.references).length !== value.references.length ||
    Reflect.ownKeys(value.references).some((key) => key !== 'length' && !/^(?:0|[1-9]\d*)$/u.test(String(key))) ||
    !Array.isArray(value.invocationInputs) ||
    value.invocationInputs.length > MAX_INVOCATION_INPUTS ||
    Object.keys(value.invocationInputs).length !== value.invocationInputs.length ||
    Reflect.ownKeys(value.invocationInputs).some((key) => key !== 'length' && !/^(?:0|[1-9]\d*)$/u.test(String(key)))
  ) {
    return undefined
  }

  if (value.storyboard !== undefined && (!isPlainRecord(value.storyboard) || !hasExactKeys(value.storyboard, ['snapshotId', 'bookId', 'rowId', 'semanticHash']) || !['snapshotId', 'bookId', 'rowId'].every(key => isNonBlankString(value.storyboard && (value.storyboard as Record<string, unknown>)[key], MAX_IDENTIFIER_LENGTH)) || !/^[a-f0-9]{64}$/u.test(String(value.storyboard.semanticHash)))) return undefined
  const operation = isPlainRecord(value.configuration) ? parseVideoOperationParameters(value.configuration) : undefined
  const annotatedEdit = value.outputMediaKind === 'video' && isPlainRecord(value.configuration) &&
    value.configuration.generationMode === 'edit' && Boolean(operation?.annotationDocument && operation.primarySource)
  const imageConfiguration = value.outputMediaKind === 'image' && isPlainRecord(value.configuration) ? value.configuration : undefined
  const imageService = imageConfiguration?.adapterId === 'kling.image-expand' && imageConfiguration.upstreamModel === 'image-expand' ||
    imageConfiguration?.adapterId === 'kling.subject-completion' && imageConfiguration.upstreamModel === 'subject-completion'
  const imageLayers = imageConfiguration?.adapterId === 'volcengine.ark-images' &&
    ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'].includes(String(imageConfiguration.upstreamModel)) &&
    isPlainRecord(imageConfiguration.advancedOptions) && imageConfiguration.advancedOptions.layerDecomposition === true
  const imageOptionalPrompt = (imageService || imageLayers) && value.references.length === 1 &&
    isPlainRecord(value.references[0]) && value.references[0].mediaKind === 'image' && value.invocationInputs.length === 0
  const prompt = sanitizePrompt(value.prompt, value.outputMediaKind === 'audio' || annotatedEdit || imageOptionalPrompt)
  if (imageConfiguration?.adapterId === 'kling.subject-completion' && prompt?.text.trim()) return undefined
  if (!prompt || (prompt.textContext && value.outputMediaKind !== 'text')) return undefined
  const references: GenerationInputReferenceSnapshot[] = []
  const edgeIds = new Set<string>()
  let previousOrder = -1
  for (const candidate of value.references) {
    const reference = sanitizeReference(candidate)
    if (
      !reference ||
      (reference.edgeId !== undefined && edgeIds.has(reference.edgeId)) ||
      reference.order <= previousOrder
    ) {
      return undefined
    }
    if (reference.edgeId !== undefined) edgeIds.add(reference.edgeId)
    previousOrder = reference.order
    references.push(reference)
  }
  if (!hasValidPromptMentionReferences(prompt, references)) return undefined
  const invocationInputs: GenerationInvocationInputSnapshot[] = []
  let previousInvocationOrder = -1
  for (const [index, candidate] of value.invocationInputs.entries()) {
    const input = sanitizeInvocationInput(candidate)
    if (
      !input ||
      input.order <= previousInvocationOrder ||
      (index === 0 && input.role !== 'image') ||
      (input.role === 'mask' && index !== value.invocationInputs.length - 1)
    ) {
      return undefined
    }
    previousInvocationOrder = input.order
    invocationInputs.push(input)
  }

  const configuration = cloneConfiguration(value.configuration, 0, new WeakSet(), {
    remaining: MAX_CONFIGURATION_ENTRIES,
  })
  if (!isPlainRecord(configuration)) return undefined

  return Object.freeze({
    ...(value.storyboard ? { storyboard: Object.freeze({ ...(value.storyboard as NonNullable<GenerationInputSnapshot['storyboard']>) }) } : {}),
    workflowId: value.workflowId,
    workflowRevision: value.workflowRevision as number,
    targetNodeId: value.targetNodeId,
    outputMediaKind: value.outputMediaKind as CanvasMediaKind,
    model: Object.freeze({
      providerId: value.model.providerId,
      modelId: value.model.modelId,
      ...(Object.hasOwn(value.model, 'modelConfigId') ? { modelConfigId: value.model.modelConfigId as string } : {}),
    }),
    prompt,
    references: Object.freeze(references),
    invocationInputs: Object.freeze(invocationInputs),
    configuration,
  })
}

