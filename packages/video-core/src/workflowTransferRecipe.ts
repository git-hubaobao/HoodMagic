/** Safe persisted state, not raw Main snapshots, paths or transport URLs. */
export type WorkflowTransferRecipeInput = Readonly<{
  key: string
  mediaKind: 'image' | 'video' | 'audio' | 'document'
  role: string
  order: number
  state: 'unretained' | 'retained' | 'missing'
  contentId?: string
  contentIdentity?: string
  assetId?: string
}>

export type WorkflowTransferRecipeState = Readonly<{
  version: 1
  source: 'chat_result'
  /** Required node fields not recorded historically; editing placeholders are not history. */
  missingFields: readonly string[]
  inputs: readonly WorkflowTransferRecipeInput[]
}>

export type WorkflowTransferRecipeData = { transferRecipe?: WorkflowTransferRecipeState }

/** Only an explicit user patch acknowledges unknown fields; mounting/catalog refresh never does. */
export const completeWorkflowTransferRecipeFields = (
  recipe: WorkflowTransferRecipeState | undefined,
  patch: object,
): WorkflowTransferRecipeState | undefined => {
  if (!recipe) return undefined
  const values = patch as Record<string, unknown>
  const content = record(values.audioContent) ? values.audioContent : {}
  const parameterValues = record(values.parameterState) && record(values.parameterState.values) ? values.parameterState.values : {}
  const inputs = recipe.inputs.filter(input => {
    if (Object.hasOwn(values, 'invocationInputs') && values.invocationInputs !== undefined && input.key.startsWith('image:')) return false
    if (Object.hasOwn(values, 'imageReferenceAssets') && values.imageReferenceAssets !== undefined && input.key.startsWith('image:')) return false
    if ((Object.hasOwn(values, 'primarySource') || Object.hasOwn(values, 'sourceAsset')) && (input.key === 'video:primary' || input.key.startsWith('video:annotation'))) return false
    if (Object.hasOwn(values, 'operationReferenceAssets') && values.operationReferenceAssets !== undefined && (input.key.startsWith('video:reference:') || input.key.startsWith('video:content:'))) return false
    if (Object.hasOwn(values, 'audioReferenceAssets') && values.audioReferenceAssets !== undefined && input.key.startsWith('audio:reference:')) return false
    if (Object.hasOwn(values, 'annotationDocument') && values.annotationDocument !== undefined && input.key.startsWith('video:annotation')) return false
    if (Object.hasOwn(values, 'attachments') && values.attachments !== undefined && input.key.startsWith('video:attachment:')) return false
    return true
  })
  return { ...recipe, inputs, missingFields: recipe.missingFields.filter(field =>
    !(Object.hasOwn(values, field) && values[field] !== undefined && values[field] !== null) &&
    !(Object.hasOwn(content, field) && content[field] !== undefined && content[field] !== null) &&
    !(field.startsWith('parameterState.') && Object.hasOwn(parameterValues, field.slice('parameterState.'.length)))),
  }
}

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const bounded = (value: unknown, max = 256): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f]/u.test(value)

export const sanitizeWorkflowTransferRecipe = (value: unknown): WorkflowTransferRecipeState | undefined => {
  if (!record(value) || Object.keys(value).some(key => !['version', 'source', 'missingFields', 'inputs'].includes(key)) ||
    value.version !== 1 || value.source !== 'chat_result' ||
    !Array.isArray(value.missingFields) || value.missingFields.length > 64 ||
    value.missingFields.some(field => !bounded(field)) ||
    new Set(value.missingFields).size !== value.missingFields.length ||
    !Array.isArray(value.inputs) || value.inputs.length > 128) return undefined
  const inputs: WorkflowTransferRecipeInput[] = []
  for (const input of value.inputs) {
    if (!record(input) || Object.keys(input).some(key => !['key', 'mediaKind', 'role', 'order', 'state', 'contentId', 'contentIdentity', 'assetId'].includes(key)) ||
      !bounded(input.key) || !bounded(input.role) || !['image', 'video', 'audio', 'document'].includes(String(input.mediaKind)) ||
      !Number.isSafeInteger(input.order) || (input.order as number) < 0 ||
      !['unretained', 'retained', 'missing'].includes(String(input.state)) ||
      (input.contentId !== undefined && !bounded(input.contentId)) ||
      (input.assetId !== undefined && !bounded(input.assetId)) ||
      (input.contentIdentity !== undefined && (typeof input.contentIdentity !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(input.contentIdentity))) ||
      (input.state === 'retained' && (!input.contentId || !input.contentIdentity)) ||
      (input.state !== 'retained' && (input.contentId !== undefined || input.contentIdentity !== undefined || input.assetId !== undefined)) ||
      inputs.some(previous => previous.key === input.key)) return undefined
    inputs.push({ key: input.key, role: input.role, order: input.order as number,
      mediaKind: input.mediaKind as WorkflowTransferRecipeInput['mediaKind'],
      state: input.state as WorkflowTransferRecipeInput['state'],
      ...(input.contentId === undefined ? {} : { contentId: input.contentId as string }),
      ...(input.assetId === undefined ? {} : { assetId: input.assetId as string }),
      ...(input.contentIdentity === undefined ? {} : { contentIdentity: input.contentIdentity as string }) })
  }
  return { version: 1, source: 'chat_result', missingFields: [...value.missingFields], inputs }
}
