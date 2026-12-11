import type { VideoTask } from '@hoodmagic/video-core'

import { parseLegacyVideoToolDataV1 } from './legacyVideoToolData'
import type { LocalAssetCache, PendingProjectCleanup, VideoToolSettings } from './schema/types'
import type { ActiveWorkspaceItem, VideoFolder, WorkspaceItem } from './workspace'

export type LegacyVideoToolDataV2 = {
  version: 2
  settings: VideoToolSettings
  folders: VideoFolder[]
  workspaceItems: WorkspaceItem[]
  activeWorkspaceItem?: ActiveWorkspaceItem
  tasks: VideoTask[]
  assetCache: LocalAssetCache
  pendingProjectCleanups: PendingProjectCleanup[]
}

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isString = (value: unknown): value is string => typeof value === 'string'
const isNonEmptyString = (value: unknown): value is string => isString(value) && value.trim().length > 0
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isOptionalString = (record: UnknownRecord, key: string): boolean =>
  record[key] === undefined || isString(record[key])

const isFolder = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isFiniteNumber(value.sortOrder)
  )
}

const hasWorkspaceBase = (value: UnknownRecord): boolean =>
  isNonEmptyString(value.id) &&
  isNonEmptyString(value.title) &&
  isOptionalString(value, 'folderId') &&
  isString(value.createdAt) &&
  isString(value.updatedAt) &&
  isFiniteNumber(value.sortOrder)

const isWorkspaceItem = (value: unknown): boolean => {
  if (!isRecord(value) || !hasWorkspaceBase(value)) {
    return false
  }

  if (value.kind === 'chat') {
    return isOptionalString(value, 'lastMessageAt') && Array.isArray(value.taskIds) && value.taskIds.every(isString)
  }

  return value.kind === 'canvas' && isNonEmptyString(value.workflowOwnerId)
}

const isActiveWorkspaceItem = (value: unknown): boolean =>
  isRecord(value) && isNonEmptyString(value.id) && (value.kind === 'chat' || value.kind === 'canvas')

const isLegacyVideoToolDataV2 = (value: unknown): value is LegacyVideoToolDataV2 => {
  if (
    !isRecord(value) ||
    value.version !== 2 ||
    !Array.isArray(value.folders) ||
    !value.folders.every(isFolder) ||
    !Array.isArray(value.workspaceItems) ||
    !value.workspaceItems.every(isWorkspaceItem) ||
    (value.activeWorkspaceItem !== undefined && !isActiveWorkspaceItem(value.activeWorkspaceItem)) ||
    !Array.isArray(value.pendingProjectCleanups)
  ) {
    return false
  }

  try {
    parseLegacyVideoToolDataV1({
      version: 1,
      settings: value.settings,
      projects: value.folders,
      conversations: [],
      tasks: value.tasks,
      assetCache: value.assetCache,
      pendingProjectCleanups: value.pendingProjectCleanups,
    })
    return true
  } catch {
    return false
  }
}

export const parseLegacyVideoToolDataV2 = (value: unknown): LegacyVideoToolDataV2 => {
  if (!isLegacyVideoToolDataV2(value)) {
    throw new TypeError('Value is not a complete legacy VideoToolData version-2 document.')
  }
  return value
}
