import { parseDesktopPreferences } from './desktopPreferences'
import type { VideoToolData, VideoToolSettings } from './schema/types'
import { parseLibraryViewPreferences } from './libraryViewPreferences'
import { parseProviderOrderPreferences } from './providerOrderPreferences'

export const USER_PREFERENCE_KEYS = ['appearanceTheme', 'interfaceLanguage', 'libraryViewPreferences', 'providerOrderPreferences', 'desktopPreferences'] as const
export type UserPreferenceKey = typeof USER_PREFERENCE_KEYS[number]
export type UserPreferences = Pick<VideoToolSettings, UserPreferenceKey>
export type UserPreferencePatch = Partial<UserPreferences>
export type PatchUserPreferencesRequest = {
  operationId: string
  clientId: string
  sequence: number
  patch: UserPreferencePatch
}
export type UserPreferenceReceipt = {
  operationId: string
  revision: number
  preferences: UserPreferences
}
export type UserPreferenceMutationState = {
  version: 1
  revision: number
  fields: Partial<Record<UserPreferenceKey, { clientId: string; sequence: number }>>
  receipts: { operationId: string; fingerprint: string }[]
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value)
const sequence = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0

export function parseUserPreferencePatch(value: unknown): UserPreferencePatch {
  if (!object(value)) throw new TypeError('Preference patch must be an object.')
  const keys = Object.keys(value)
  if (!keys.length || keys.some((key) => !USER_PREFERENCE_KEYS.includes(key as UserPreferenceKey))) throw new TypeError('Unsupported preference field.')
  if (Object.hasOwn(value, 'appearanceTheme') && value.appearanceTheme !== 'dark' && value.appearanceTheme !== 'light') throw new TypeError('Invalid appearance theme.')
  if (Object.hasOwn(value, 'interfaceLanguage') && value.interfaceLanguage !== 'zh' && value.interfaceLanguage !== 'en') throw new TypeError('Invalid interface language.')
  return {
    ...(value.appearanceTheme === 'dark' || value.appearanceTheme === 'light' ? { appearanceTheme: value.appearanceTheme } : {}),
    ...(value.interfaceLanguage === 'zh' || value.interfaceLanguage === 'en' ? { interfaceLanguage: value.interfaceLanguage } : {}),
    ...(Object.hasOwn(value, 'desktopPreferences') ? { desktopPreferences: parseDesktopPreferences(value.desktopPreferences) } : {}),
    ...(Object.hasOwn(value, 'libraryViewPreferences') ? { libraryViewPreferences: parseLibraryViewPreferences(value.libraryViewPreferences) } : {}),
    ...(Object.hasOwn(value, 'providerOrderPreferences') ? { providerOrderPreferences: parseProviderOrderPreferences(value.providerOrderPreferences) } : {}),
  }
}

export function parsePatchUserPreferencesRequest(value: unknown): PatchUserPreferencesRequest {
  if (!object(value) || Object.keys(value).some((key) => !['operationId', 'clientId', 'sequence', 'patch'].includes(key)) || !identifier(value.operationId) || !identifier(value.clientId) || !sequence(value.sequence)) throw new TypeError('Invalid preference operation.')
  return { operationId: value.operationId, clientId: value.clientId, sequence: value.sequence, patch: parseUserPreferencePatch(value.patch) }
}

/** This state has no settings snapshots, URLs, keys, or provider payloads. */
export function sanitizeUserPreferenceMutationState(value: unknown): UserPreferenceMutationState | undefined {
  if (value === undefined) return undefined
  if (!object(value) || value.version !== 1 || !sequence(value.revision) || !object(value.fields) || !Array.isArray(value.receipts) || value.receipts.length > 64) throw new TypeError('Invalid persisted preference mutation state.')
  const fields: UserPreferenceMutationState['fields'] = {}
  for (const key of USER_PREFERENCE_KEYS) {
    const field = value.fields[key]
    if (field === undefined) continue
    if (!object(field) || !identifier(field.clientId) || !sequence(field.sequence)) throw new TypeError('Invalid persisted preference intent.')
    fields[key] = { clientId: field.clientId, sequence: field.sequence }
  }
  const receipts = value.receipts.map((receipt) => {
    if (!object(receipt) || !identifier(receipt.operationId) || typeof receipt.fingerprint !== 'string' || receipt.fingerprint.length > 8192) throw new TypeError('Invalid persisted preference receipt.')
    return { operationId: receipt.operationId, fingerprint: receipt.fingerprint }
  })
  return { version: 1, revision: value.revision, fields, receipts }
}

/** Invoke only inside the data store's latest-value transaction. */
export function applyUserPreferencesPatch<T extends VideoToolData>(data: T, request: PatchUserPreferencesRequest): T {
  const parsed = parsePatchUserPreferencesRequest(request)
  const state = data.userPreferenceMutationState ?? { version: 1 as const, revision: 0, fields: {}, receipts: [] }
  const fingerprint = JSON.stringify([parsed.clientId, parsed.sequence, USER_PREFERENCE_KEYS.filter(key => ['appearanceTheme', 'interfaceLanguage'].includes(key) || parsed.patch[key] !== undefined).map((key) => [key, parsed.patch[key] ?? null])])
  const previous = state.receipts.find((receipt) => receipt.operationId === parsed.operationId)
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('Preference operation identity was reused with different input.')
    return data
  }
  const next = { ...data.settings }
  const fields = { ...state.fields }
  for (const key of USER_PREFERENCE_KEYS) {
    const value = parsed.patch[key]
    if (value === undefined) continue
    const last = fields[key]
    if (last?.clientId === parsed.clientId && last.sequence >= parsed.sequence) continue
    if (key === 'appearanceTheme') next.appearanceTheme = parsed.patch.appearanceTheme!
    else if (key === 'interfaceLanguage') next.interfaceLanguage = parsed.patch.interfaceLanguage!
    else if (key === 'libraryViewPreferences') next.libraryViewPreferences = parsed.patch.libraryViewPreferences!
    else if (key === 'desktopPreferences') next.desktopPreferences = parsed.patch.desktopPreferences!
    else next.providerOrderPreferences = parsed.patch.providerOrderPreferences!
    fields[key] = { clientId: parsed.clientId, sequence: parsed.sequence }
  }
  return {
    ...data,
    settings: next,
    userPreferenceMutationState: {
      version: 1,
      revision: state.revision + 1,
      fields,
      receipts: [...state.receipts, { operationId: parsed.operationId, fingerprint }].slice(-64),
    },
  }
}

export function userPreferenceReceipt(data: VideoToolData, operationId: string): UserPreferenceReceipt {
  return {
    operationId,
    revision: data.userPreferenceMutationState?.revision ?? 0,
    preferences: { ...(data.settings.desktopPreferences ? {desktopPreferences:data.settings.desktopPreferences} : {}), appearanceTheme: data.settings.appearanceTheme, interfaceLanguage: data.settings.interfaceLanguage, ...(data.settings.libraryViewPreferences ? { libraryViewPreferences: data.settings.libraryViewPreferences } : {}), ...(data.settings.providerOrderPreferences ? { providerOrderPreferences: data.settings.providerOrderPreferences } : {}) },
  }
}
