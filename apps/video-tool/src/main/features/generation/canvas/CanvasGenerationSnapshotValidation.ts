import type { JsonObject, StartGenerationCommand } from '@hoodmagic/generation-core'
import { parseVideoOperationParameters, type CanvasCatalogModelCapability, type GenerationInputSnapshot } from '@hoodmagic/video-core'

export type CanvasGenerationIdentity = Readonly<{
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
}>

export type CanvasGenerationStartIdentity = CanvasGenerationIdentity & Readonly<{ commandId: string }>

export type BindAndAdoptCanvasAssetIdentity = CanvasGenerationIdentity &
  Readonly<{
    commandId: string
    assetId: string
    expectedExistingAssetId?: string
  }>

export type DetachCanvasAssetIdentity = CanvasGenerationIdentity &
  Readonly<{
    commandId: string
    expectedAssetId: string
  }>

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Canvas generation identity is invalid.')
  return value as Record<string, unknown>
}

const assertExactKeys = (value: Record<string, unknown>, allowed: readonly string[]): void => {
  const keys = Object.keys(value)
  if (keys.some((key) => !allowed.includes(key)) || allowed.some((key) => !Object.hasOwn(value, key))) {
    throw new Error('Canvas generation identity contains unsupported fields.')
  }
}

function assertId(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new Error(`Canvas ${field} is invalid.`)
}

export const decodeCanvasGenerationIdentity = (value: unknown): CanvasGenerationIdentity => {
  const input = record(value)
  assertExactKeys(input, ['workflowId', 'nodeId', 'expectedWorkflowRevision'])
  assertId(input.workflowId, 'workflowId')
  assertId(input.nodeId, 'nodeId')
  if (!Number.isSafeInteger(input.expectedWorkflowRevision) || (input.expectedWorkflowRevision as number) < 0) {
    throw new Error('Canvas expectedWorkflowRevision is invalid.')
  }
  return Object.freeze({
    workflowId: input.workflowId,
    nodeId: input.nodeId,
    expectedWorkflowRevision: input.expectedWorkflowRevision as number,
  })
}

export const decodeCanvasGenerationStartIdentity = (value: unknown): CanvasGenerationStartIdentity => {
  const input = record(value)
  assertExactKeys(input, ['commandId', 'workflowId', 'nodeId', 'expectedWorkflowRevision'])
  assertId(input.commandId, 'commandId')
  const identity = decodeCanvasGenerationIdentity({
    workflowId: input.workflowId,
    nodeId: input.nodeId,
    expectedWorkflowRevision: input.expectedWorkflowRevision,
  })
  return Object.freeze({ commandId: input.commandId, ...identity })
}

/** Rejects every Renderer-supplied locator, preview, hash, media kind, or asset metadata field. */
export const decodeBindAndAdoptCanvasAssetIdentity = (value: unknown): BindAndAdoptCanvasAssetIdentity => {
  const input = record(value)
  const allowed = [
    'commandId',
    'workflowId',
    'nodeId',
    'expectedWorkflowRevision',
    'assetId',
    'expectedExistingAssetId',
  ]
  const keys = Object.keys(input)
  if (keys.some((key) => !allowed.includes(key)) || allowed.slice(0, 5).some((key) => !Object.hasOwn(input, key))) {
    throw new Error('Canvas asset binding contains unsupported fields.')
  }
  assertId(input.commandId, 'commandId')
  assertId(input.assetId, 'assetId')
  if (input.expectedExistingAssetId !== undefined) assertId(input.expectedExistingAssetId, 'expectedExistingAssetId')
  const identity = decodeCanvasGenerationIdentity({
    workflowId: input.workflowId,
    nodeId: input.nodeId,
    expectedWorkflowRevision: input.expectedWorkflowRevision,
  })
  return Object.freeze({
    commandId: input.commandId,
    assetId: input.assetId,
    ...(input.expectedExistingAssetId !== undefined ? { expectedExistingAssetId: input.expectedExistingAssetId } : {}),
    ...identity,
  })
}

/** Rejects every Renderer-supplied selection, locator, storage, and artifact field. */
export const decodeDetachCanvasAssetIdentity = (value: unknown): DetachCanvasAssetIdentity => {
  const input = record(value)
  assertExactKeys(input, ['commandId', 'workflowId', 'nodeId', 'expectedWorkflowRevision', 'expectedAssetId'])
  assertId(input.commandId, 'commandId')
  assertId(input.expectedAssetId, 'expectedAssetId')
  const identity = decodeCanvasGenerationIdentity({
    workflowId: input.workflowId,
    nodeId: input.nodeId,
    expectedWorkflowRevision: input.expectedWorkflowRevision,
  })
  return Object.freeze({
    commandId: input.commandId,
    expectedAssetId: input.expectedAssetId,
    ...identity,
  })
}

/** Ensures the compiler output is an immutable, Main-owned input snapshot. */
export const validateCanvasGenerationSnapshot = (
  snapshot: GenerationInputSnapshot,
  identity: CanvasGenerationIdentity,
  capability?: CanvasCatalogModelCapability,
): void => {
  const operation = parseVideoOperationParameters(snapshot.configuration)
  const annotatedEdit = snapshot.outputMediaKind === 'video' && snapshot.configuration.generationMode === 'edit' &&
    Boolean(operation?.annotationDocument && operation.primarySource)
  // Only a Main-resolved exact catalog capability may waive a generation prompt.
  // A saved node flag, a model-name prefix, or a Renderer claim cannot do so.
  const exactCapability = capability?.outputMediaKind === snapshot.outputMediaKind && capability.providerId === snapshot.model.providerId &&
    capability.modelId === snapshot.model.modelId && capability.modelConfigId === snapshot.model.modelConfigId
  const promptUnused = exactCapability && (snapshot.outputMediaKind === 'video' && capability.videoPromptRequirement === 'none' ||
    snapshot.outputMediaKind === 'image' && (capability.imagePromptRequirement === 'optional' || capability.imagePromptRequirement === 'none') &&
    snapshot.references.length === 1 && snapshot.references[0]?.mediaKind === 'image' &&
    (capability.imagePromptRequirement !== 'none' || snapshot.prompt.text === ''))
  const invalidImageService = exactCapability && snapshot.outputMediaKind === 'image' && capability.imagePromptRequirement !== undefined &&
    (snapshot.references.length !== 1 || snapshot.references[0]?.mediaKind !== 'image' ||
      capability.imagePromptRequirement === 'none' && snapshot.prompt.text !== '')
  if (
    invalidImageService || snapshot.workflowId !== identity.workflowId ||
    snapshot.targetNodeId !== identity.nodeId ||
    snapshot.workflowRevision !== identity.expectedWorkflowRevision ||
    (snapshot.outputMediaKind !== 'audio' && !annotatedEdit && !promptUnused && !snapshot.prompt.text.trim()) ||
    !snapshot.prompt.contentIdentity.trim() ||
    !snapshot.model.providerId.trim() ||
    !snapshot.model.modelId.trim()
  ) {
    throw Object.assign(new Error('Canvas generation snapshot does not match the requested identity.'), {
      code: 'snapshot_mismatch',
    })
  }
  const serialized = JSON.stringify(snapshot)
  if (serialized.includes('credential') || serialized.includes('apiKey') || serialized.includes('secret')) {
    throw Object.assign(new Error('Canvas generation snapshot contains credential data.'), {
      code: 'snapshot_mismatch',
    })
  }
}

export const commandFromCanvasSnapshot = (
  identity: CanvasGenerationStartIdentity,
  snapshot: GenerationInputSnapshot,
  inputSnapshot: JsonObject,
  configurationSnapshot: JsonObject,
  capability?: CanvasCatalogModelCapability,
): StartGenerationCommand => {
  validateCanvasGenerationSnapshot(snapshot, identity, capability)
  return Object.freeze({
    type: 'start_generation',
    commandId: identity.commandId,
    workflowId: identity.workflowId,
    nodeId: identity.nodeId,
    mediaKind: snapshot.outputMediaKind,
    inputSnapshot,
    configurationSnapshot,
    submittedBy: 'user',
    expectedNodeRevision: identity.expectedWorkflowRevision,
    graphSnapshot: snapshot as unknown as JsonObject,
  })
}
