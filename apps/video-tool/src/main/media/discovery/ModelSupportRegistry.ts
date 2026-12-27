import { reviewedVideoProduct } from '../registry/VideoProductPolicy'
import { isOfficialModelRetired } from '../registry/officialModelRetirements'
import type { MediaKind, ModelCapabilityValue, ModelPreset } from '../registry/ProviderCapabilityRegistry.types'

export type ExecutionSurface = 'chat' | 'canvas'

export type ModelSupportDescriptor = Readonly<{
  id: string
  providerDefinitionId: string
  upstreamModelIds: readonly string[]
  modelFamily: string
  adapterId: string
  contractVersion: 1
  mediaKind: MediaKind
  capabilitySchemaId: string
  capabilityValues: Readonly<Record<string, ModelCapabilityValue>>
  requiredSurfaces: readonly ExecutionSurface[]
  evidence: Readonly<{
    sourceKind: 'official_documentation' | 'captured_contract'
    sourceId: string
    verifiedAt: string
    contractRevision: string
  }> | Readonly<{
    /** Evidence of an implemented protocol only; never upstream model verification. */
    sourceKind: 'protocol_template'
    sourceId: string
    contractRevision: string
  }>
}>

export type DiscoveredModelIdentity = Readonly<{
  providerDefinitionId: string
  upstreamModel: string
  /**
   * Discovery-only provider metadata. This cannot admit an arbitrary upstream
   * model because it is not persisted on the runnable model configuration.
   */
  modelFamily?: string
}>

export type ExactModelSupportIdentity = Readonly<{
  providerDefinitionId: string
  upstreamModel: string
  adapterId?: string
  contractVersion?: 1
  mediaKind?: MediaKind
}>

const descriptorIdentity = (descriptor: ModelSupportDescriptor): string => descriptor.id

const isNonBlankUnpaddedString = (value: string): boolean => value.length > 0 && value.trim() === value

/**
 * Both discovery and runtime admission are keyed by the literal upstream
 * model ID. A provider-supplied family is useful discovery metadata, but it
 * cannot prove that an alias has the reviewed request/response contract of a
 * preset. A family rule may only become runnable after its exact upstream ID
 * is registered in a reviewed descriptor.
 */
type ProtocolDescriptor = Pick<ModelSupportDescriptor, 'providerDefinitionId' | 'upstreamModelIds' | 'adapterId' | 'contractVersion' | 'mediaKind'>

export const findExactModelSupportDescriptor = <T extends ProtocolDescriptor>(
  descriptors: readonly T[], candidate: ExactModelSupportIdentity,
): T | undefined => {
  const descriptor = findExactProtocolDescriptor(descriptors, candidate)
  if (descriptor?.mediaKind === 'video' && !reviewedVideoProduct({ ...descriptor, upstreamModel: candidate.upstreamModel })) return undefined
  return descriptor
}

/** Protocol metadata for audits and old receipts only. Not an admission decision. */
export const findExactProtocolDescriptor = <T extends ProtocolDescriptor>(
  descriptors: readonly T[], candidate: ExactModelSupportIdentity,
): T | undefined => {
  if (isOfficialModelRetired(candidate.providerDefinitionId, candidate.upstreamModel)) return undefined
  const matches = descriptors.filter(
    (descriptor) =>
      descriptor.providerDefinitionId === candidate.providerDefinitionId &&
      descriptor.upstreamModelIds.includes(candidate.upstreamModel) &&
      (candidate.adapterId === undefined || descriptor.adapterId === candidate.adapterId) &&
      (candidate.contractVersion === undefined || descriptor.contractVersion === candidate.contractVersion) &&
      (candidate.mediaKind === undefined || descriptor.mediaKind === candidate.mediaKind),
  )
  if (matches.length === 1) return matches[0]
  if (candidate.adapterId === undefined && ['minimax','bailian'].includes(candidate.providerDefinitionId) && matches.length > 1 &&
    matches.every(item => item.mediaKind === 'text' && ['minimax.chat-completions', 'minimax.responses', 'minimax.anthropic', 'bailian.chat-completions', 'bailian.responses', 'bailian.anthropic', 'bailian.dashscope'].includes(item.adapterId)))
    return matches.find(item => item.adapterId === candidate.providerDefinitionId + '.chat-completions')
  // Discovery has no protocol selector. Prefer the reviewed generateContent default only
  // for the two exact models that independently support both protocols. Runtime
  // requests always carry adapterId and therefore retain their frozen protocol.
  if (
    candidate.adapterId === undefined &&
    candidate.providerDefinitionId === 'google' &&
    ['gemini-3-pro-image-preview', 'gemini-3.1-flash-image'].includes(candidate.upstreamModel) &&
    matches.length === 2 &&
    matches.some((value) => value.adapterId === 'google.gemini-interactions')
  )
    return matches.find((value) => value.adapterId === 'google.gemini-images')
  return undefined
}

const cloneCapabilityValue = (value: ModelCapabilityValue): ModelCapabilityValue =>
  Array.isArray(value) ? Object.freeze([...value]) : value

const freezeDescriptor = (descriptor: ModelSupportDescriptor): ModelSupportDescriptor =>
  Object.freeze({
    ...descriptor,
    upstreamModelIds: Object.freeze([...descriptor.upstreamModelIds]),
    capabilityValues: Object.freeze(
      Object.fromEntries(
        Object.entries(descriptor.capabilityValues).map(([key, value]) => [key, cloneCapabilityValue(value)]),
      ),
    ),
    requiredSurfaces: Object.freeze([...descriptor.requiredSurfaces]),
    evidence: Object.freeze({ ...descriptor.evidence }),
  })

const validateDescriptor = (descriptor: ModelSupportDescriptor): void => {
  const identifiers = [
    descriptor.id,
    descriptor.providerDefinitionId,
    descriptor.modelFamily,
    descriptor.adapterId,
    descriptor.capabilitySchemaId,
    descriptor.evidence.sourceId,
    descriptor.evidence.contractRevision,
  ]
  if (
    identifiers.some((value) => !isNonBlankUnpaddedString(value)) ||
    descriptor.contractVersion !== 1 ||
    descriptor.upstreamModelIds.length === 0 ||
    descriptor.upstreamModelIds.some((value) => !isNonBlankUnpaddedString(value)) ||
    new Set(descriptor.upstreamModelIds).size !== descriptor.upstreamModelIds.length ||
    descriptor.requiredSurfaces.length === 0 ||
    descriptor.requiredSurfaces.some((surface) => surface !== 'chat' && surface !== 'canvas') ||
    new Set(descriptor.requiredSurfaces).size !== descriptor.requiredSurfaces.length ||
    descriptor.evidence.sourceKind === 'protocol_template' ||
    !Number.isFinite(Date.parse(descriptor.evidence.verifiedAt))
  ) {
    throw new Error('model_support_descriptor_invalid')
  }
}

/**
 * Owns the reviewed support identity used by discovery and runtime. Family
 * metadata intentionally remains non-runnable until it is materialized as an
 * exact reviewed upstream ID in a descriptor.
 */
export class ModelSupportRegistry {
  private readonly descriptors: readonly ModelSupportDescriptor[]

  constructor(descriptors: readonly ModelSupportDescriptor[]) {
    const identities = new Set<string>()
    const upstreamClaims = new Set<string>()
    const frozenDescriptors: ModelSupportDescriptor[] = []
    for (const descriptor of descriptors) {
      validateDescriptor(descriptor)
      const identity = descriptorIdentity(descriptor)
      if (identities.has(identity)) throw new Error('model_support_descriptor_duplicate')
      identities.add(identity)
      for (const upstreamModel of descriptor.upstreamModelIds) {
        const claim = `${descriptor.providerDefinitionId}\u0000${upstreamModel}\u0000${descriptor.adapterId}\u0000${descriptor.contractVersion}`
        if (upstreamClaims.has(claim)) throw new Error('model_support_descriptor_upstream_duplicate')
        upstreamClaims.add(claim)
      }
      frozenDescriptors.push(freezeDescriptor(descriptor))
    }
    this.descriptors = Object.freeze(frozenDescriptors)
  }

  list(): readonly ModelSupportDescriptor[] {
    return this.descriptors
  }

  match(candidate: DiscoveredModelIdentity): ModelSupportDescriptor | undefined {
    return findExactModelSupportDescriptor(this.descriptors, candidate)
  }

  getAdmissionReason(
    candidate: ExactModelSupportIdentity,
  ): 'model_support_evidence_missing' | 'model_support_evidence_conflict' | undefined {
    if (this.matchRuntime(candidate)) return undefined
    return this.descriptors.some(
      (descriptor) =>
        descriptor.providerDefinitionId === candidate.providerDefinitionId &&
        descriptor.upstreamModelIds.includes(candidate.upstreamModel),
    )
      ? 'model_support_evidence_conflict'
      : 'model_support_evidence_missing'
  }

  matchRuntime(candidate: ExactModelSupportIdentity): ModelSupportDescriptor | undefined {
    return findExactModelSupportDescriptor(this.descriptors, candidate)
  }
}

const requiredSurfacesFor = (mediaKind: MediaKind): readonly ExecutionSurface[] =>
  mediaKind === 'text' || mediaKind === 'video' ? ['canvas'] : ['chat', 'canvas']

/**
 * Existing reviewed presets are the only initial builtin descriptor source.
 * Compatible custom model names intentionally have no descriptor until an
 * audited provider contract is introduced.
 */
export const createBuiltInModelSupportDescriptors = (
  presets: readonly ModelPreset[],
): readonly ModelSupportDescriptor[] =>
  presets.map((preset) => ({
    id: `support.${preset.id}`,
    providerDefinitionId: preset.providerDefinitionId,
    upstreamModelIds: [preset.upstreamModel],
    modelFamily: preset.upstreamModel,
    adapterId: preset.adapterId,
    contractVersion: preset.contractVersion,
    mediaKind: preset.mediaKind,
    capabilitySchemaId: preset.capabilitySchemaId,
    capabilityValues: preset.capabilityValues,
    requiredSurfaces: requiredSurfacesFor(preset.mediaKind),
    evidence: preset.evidence,
  }))
