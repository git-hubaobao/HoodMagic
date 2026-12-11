import {
  isWorkflowMaterialMentionBindingId,
  type GenerationPromptMaterialMentionSnapshot,
  type WorkflowMaterialMentionBindingMode,
} from './workflowMention'

const BINDING_MODES = new Set<WorkflowMaterialMentionBindingMode>(['follow_active', 'pinned', 'direct'])
const MEDIA_KINDS = new Set<GenerationPromptMaterialMentionSnapshot['mediaKind']>(['image', 'audio', 'video'])

const record = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const nonBlankString = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim().length > 0

export const sanitizeGenerationPromptMaterialMention = (
  value: unknown,
  maximumIdentifierLength: number,
  maximumTextLength: number,
): GenerationPromptMaterialMentionSnapshot | undefined => {
  if (!record(value) || Reflect.ownKeys(value).length !== 7) return undefined
  const keys = ['bindingId', 'mediaKind', 'ordinal', 'sourceNodeId', 'contentIdentity', 'contentHash', 'bindingMode']
  if (!keys.every((key) => Object.hasOwn(value, key)) || !isWorkflowMaterialMentionBindingId(value.bindingId))
    return undefined
  if (
    !MEDIA_KINDS.has(value.mediaKind as GenerationPromptMaterialMentionSnapshot['mediaKind']) ||
    !Number.isSafeInteger(value.ordinal) ||
    (value.ordinal as number) <= 0 ||
    !nonBlankString(value.sourceNodeId, maximumIdentifierLength) ||
    !nonBlankString(value.contentIdentity, maximumTextLength) ||
    typeof value.contentHash !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(value.contentHash) ||
    value.contentIdentity !== `sha256:${value.contentHash}` ||
    !BINDING_MODES.has(value.bindingMode as WorkflowMaterialMentionBindingMode) ||
    (value.bindingId.startsWith('direct:') ? value.bindingMode !== 'direct' : value.bindingMode === 'direct')
  ) {
    return undefined
  }
  return Object.freeze({
    bindingId: value.bindingId,
    mediaKind: value.mediaKind as GenerationPromptMaterialMentionSnapshot['mediaKind'],
    ordinal: value.ordinal as number,
    sourceNodeId: value.sourceNodeId,
    contentIdentity: value.contentIdentity,
    contentHash: value.contentHash,
    bindingMode: value.bindingMode as WorkflowMaterialMentionBindingMode,
  })
}
