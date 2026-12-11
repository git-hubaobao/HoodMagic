import { isDeepStrictEqual } from 'node:util'
import { type AssetItem, getAssetLibraryKind, type LocalAssetImportResult } from '@hoodmagic/video-core'
import type { BrowserWindow } from 'electron'
import {
  type ChatMediaLocalAssetImportRequest,
  type ChatMediaWindowSession,
  mediaWindowIdentifier,
  parseChatMediaLocalAssetImport,
} from '../../../shared/ipc/chatMediaWindow'
import { toControlledImageArtifactUrl } from '../../images/registerImageArtifactProtocol'
import { toControlledMediaArtifactUrl } from '../registerMediaArtifactProtocol'
import { ChatMediaWindowInputError } from './ChatMediaWindowService'

/** Explicit fields only: raw paths, hashes, storage URLs and importer diagnostics stay in Main. */
export function projectChatMediaWindowAsset(asset: AssetItem): AssetItem {
  const facts = asset.videoInputMediaFacts
  const libraryKind = getAssetLibraryKind(asset)
  return {
    id: asset.id,
    name: asset.name,
    assetType: asset.assetType,
    status: asset.status,
    libraryKind,
    // The shared reference selector uses IDs/names, not remote thumbnails. Keep
    // cloud/Volcano selectable without exposing a provider or signed HTTP URL.
    // Main resolves the original transport from referenceAssetIds on submission.
    assetUrl:
      libraryKind !== 'local'
        ? `asset://${asset.id}`
        : asset.assetType === 'Image'
          ? toControlledImageArtifactUrl(asset.id)
          : toControlledMediaArtifactUrl(asset.id),
    ...(asset.createdAt !== undefined ? { createdAt: asset.createdAt } : {}),
    ...(asset.updatedAt !== undefined ? { updatedAt: asset.updatedAt } : {}),
    ...(asset.width !== undefined ? { width: asset.width } : {}),
    ...(asset.height !== undefined ? { height: asset.height } : {}),
    ...(facts
      ? {
          videoInputMediaFacts: {
            mimeType: facts.mimeType,
            sizeBytes: facts.sizeBytes,
            ...(facts.width !== undefined ? { width: facts.width } : {}),
            ...(facts.height !== undefined ? { height: facts.height } : {}),
            ...(facts.durationSeconds !== undefined ? { durationSeconds: facts.durationSeconds } : {}),
            ...(facts.framesPerSecond !== undefined ? { framesPerSecond: facts.framesPerSecond } : {}),
            ...(facts.codec !== undefined ? { codec: facts.codec } : {}),
          },
        }
      : {}),
  }
}

export function projectChatMediaWindowReferenceAssets(items: readonly AssetItem[]): AssetItem[] {
  return items.filter((asset) => asset.status === 'Active').map(projectChatMediaWindowAsset)
}

const denied = (message: string): never => {
  throw new ChatMediaWindowInputError(message)
}

export function createChatMediaWindowLocalAssetImporter(dependencies: {
  readSession(child: number, sessionId: string): Promise<ChatMediaWindowSession>
  windowFor(child: number): BrowserWindow | undefined
  importAssets(
    request: Required<ChatMediaLocalAssetImportRequest>,
    owner: BrowserWindow,
  ): Promise<LocalAssetImportResult>
  pendingImports?: Set<number>
}) {
  const pending = dependencies.pendingImports ?? new Set<number>()
  return async (child: number, sessionId: string, input: unknown): Promise<LocalAssetImportResult> => {
    const request = parseChatMediaLocalAssetImport(input)
    if (pending.has(child)) return denied('A reference import is already pending in this window.')
    pending.add(child)
    try {
      // readSession verifies the originating Chat, the immutable source and the caller's live session.
      const before = await dependencies.readSession(child, sessionId)
      if (before.kind !== 'video' || before.mode !== 'edit')
        return denied('Open the video editor before importing a reference.')
      const owner = dependencies.windowFor(child)
      if (!owner || owner.isDestroyed() || owner.webContents.isDestroyed() || owner.webContents.id !== child)
        return denied('The importing media window is closed.')
      const result = await dependencies.importAssets(request, owner)
      // A native picker and byte verification are asynchronous. Never apply their result to
      // a closed/replaced editor or a changed project/source, even if a caller ID is reused.
      const after = await dependencies.readSession(child, sessionId)
      if (
        dependencies.windowFor(child) !== owner ||
        owner.isDestroyed() ||
        owner.webContents.isDestroyed() ||
        after.sessionId !== before.sessionId ||
        after.workspaceItemId !== before.workspaceItemId ||
        after.kind !== before.kind ||
        after.mode !== 'edit' ||
        !isDeepStrictEqual(after.source, before.source) ||
        !isDeepStrictEqual(after.primarySource, before.primarySource)
      )
        return denied('The importing editor source changed. Reopen it before adding references.')
      if (result.cancelled) return { cancelled: true, items: [] }
      if (
        result.items.length > (request.allowMultiple ? 20 : 1) ||
        result.items.some(
          (asset) =>
            !mediaWindowIdentifier(asset.id) ||
            asset.assetType !== request.assetType ||
            asset.status !== 'Active' ||
            asset.libraryKind !== 'local',
        )
      )
        return denied('The imported reference does not match the selected local media type.')
      return { cancelled: false, items: result.items.map(projectChatMediaWindowAsset) }
    } finally {
      pending.delete(child)
    }
  }
}
