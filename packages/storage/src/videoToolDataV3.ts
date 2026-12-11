import { migrateProviderConfigurationV4ToV5 } from './providerConfigurationV5'
import type { CanonicalVideoToolData, VideoToolData } from './schema/types'

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export class UnsupportedVideoToolDataVersionError extends Error {
  readonly version: unknown

  constructor(version: unknown) {
    super(`Unsupported VideoToolData version: ${String(version)}`)
    this.name = 'UnsupportedVideoToolDataVersionError'
    this.version = version
  }
}

export function assertCompleteVideoToolDataV3(value: unknown): asserts value is {
  version: 3
  settings: UnknownRecord
  folders: unknown[]
  workspaceItems: unknown[]
  tasks: unknown[]
  assetCache: { groups: unknown[]; items: unknown[] }
  pendingProjectCleanups: unknown[]
  imageProviderProfiles: unknown[]
  imageTasks: unknown[]
  imageArtifacts: unknown[]
  usageRecords: unknown[]
  promptTemplateCategories: unknown[]
  promptTemplates: unknown[]
  textLibraryItems?: unknown[]
} {
  if (
    !isRecord(value) ||
    value.version !== 3 ||
    !isRecord(value.settings) ||
    !Array.isArray(value.folders) ||
    !Array.isArray(value.workspaceItems) ||
    !Array.isArray(value.tasks) ||
    !isRecord(value.assetCache) ||
    !Array.isArray(value.assetCache.groups) ||
    !Array.isArray(value.assetCache.items) ||
    !Array.isArray(value.pendingProjectCleanups) ||
    !Array.isArray(value.imageProviderProfiles) ||
    !Array.isArray(value.imageTasks) ||
    !Array.isArray(value.imageArtifacts) ||
    !Array.isArray(value.usageRecords) ||
    !Array.isArray(value.promptTemplateCategories) ||
    !Array.isArray(value.promptTemplates)
  ) {
    throw new TypeError('Value is not a complete VideoToolData version-3 document.')
  }
}

/**
 * Validates the durable V4 document before its provider catalog has been
 * canonicalized. V4 documents written before the V5 configuration upgrade
 * legitimately omit `providerConfigurationV5`; Main must admit that form so
 * it can fan out encrypted credentials before publishing the canonical V5
 * catalog.
 */
export function assertCompleteVideoToolDataV4Input(value: unknown): asserts value is VideoToolData {
  if (
    !isRecord(value) ||
    value.version !== 4 ||
    !isRecord(value.settings) ||
    !Array.isArray(value.folders) ||
    !Array.isArray(value.workspaceItems) ||
    !Array.isArray(value.tasks) ||
    !isRecord(value.assetCache) ||
    !Array.isArray(value.assetCache.groups) ||
    !Array.isArray(value.assetCache.items) ||
    !Array.isArray(value.pendingProjectCleanups) ||
    !Array.isArray(value.mediaProviderProfiles) ||
    !Array.isArray(value.imageProviderProfiles) ||
    !Array.isArray(value.imageTasks) ||
    !Array.isArray(value.imageArtifacts) ||
    !Array.isArray(value.usageRecords) ||
    !Array.isArray(value.promptTemplateCategories) ||
    !Array.isArray(value.promptTemplates) ||
    !Array.isArray(value.textLibraryItems)
  ) {
    throw new TypeError('Value is not a complete VideoToolData version-4 document.')
  }
  if (value.providerConfigurationV5 === undefined) return
  try {
    migrateProviderConfigurationV4ToV5(value.providerConfigurationV5)
  } catch {
    throw new TypeError('Value is not a complete VideoToolData version-4 document.')
  }
}

/** Validates the canonical V4 document written after the V5 upgrade. */
export function assertCompleteVideoToolDataV4(value: unknown): asserts value is CanonicalVideoToolData {
  assertCompleteVideoToolDataV4Input(value)
  if (!isRecord(value.providerConfigurationV5)) {
    throw new TypeError('Value is not a complete VideoToolData version-4 document.')
  }
}
