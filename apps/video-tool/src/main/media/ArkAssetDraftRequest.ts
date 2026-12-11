import type { ArkAssetDraftRequest } from '../../shared/ipc/arkAssetDrafts'

export const arkAssetDraftFields = {
  availableModels: [],
  list: ['modelConfigId'],
  addLocal: ['modelConfigId', 'label', 'assetUri', 'mediaKind'],
  selectLocal: ['modelConfigId', 'draftId'],
  removeLocal: ['modelConfigId', 'draftId'],
} as const

export const arkDraftText = (value: unknown, maximum = 256): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/u.test(value))
    throw new TypeError('ark_asset_draft_invalid')
  return value.trim()
}
export const arkDraftUri = (value: unknown): string => {
  const uri = arkDraftText(value, 256)
  if (!/^asset:\/\/[A-Za-z0-9][A-Za-z0-9_-]{0,239}$/u.test(uri)) throw new TypeError('ark_asset_draft_invalid')
  return uri
}
export const parseArkAssetDraftRequest = (value: unknown): ArkAssetDraftRequest => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('ark_asset_draft_invalid')
  const row = value as Record<string, unknown>
  if (Object.getPrototypeOf(row) !== Object.prototype && Object.getPrototypeOf(row) !== null)
    throw new TypeError('ark_asset_draft_invalid')
  const operation = row.operation
  if (typeof operation !== 'string' || !Object.hasOwn(arkAssetDraftFields, operation))
    throw new TypeError('ark_asset_draft_invalid')
  const fields = arkAssetDraftFields[operation as keyof typeof arkAssetDraftFields] as readonly string[]
  if (Reflect.ownKeys(row).length !== fields.length + 1 || fields.some(key => !Object.hasOwn(row, key)) ||
      Object.keys(row).some(key => key !== 'operation' && !fields.includes(key)))
    throw new TypeError('ark_asset_draft_invalid')
  const normalized: Record<string, unknown> = { operation }
  for (const key of fields) {
    if (key === 'draftId' && operation === 'selectLocal' && row[key] === null) normalized[key] = null
    else if (key === 'assetUri') normalized[key] = arkDraftUri(row[key])
    else normalized[key] = arkDraftText(row[key], key === 'label' ? 120 : 256)
  }
  if (operation === 'addLocal' && !['image', 'video', 'audio'].includes(String(normalized.mediaKind)))
    throw new TypeError('ark_asset_draft_invalid')
  return normalized as ArkAssetDraftRequest
}
