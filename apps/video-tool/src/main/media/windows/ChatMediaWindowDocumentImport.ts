import { isDeepStrictEqual } from 'node:util'
import type { BrowserWindow } from 'electron'
import { type ChatMediaWindowSession, mediaWindowIdentifier } from '../../../shared/ipc/chatMediaWindow'
import { ChatMediaWindowInputError } from './ChatMediaWindowService'

type DocumentImportResult = { cancelled: boolean; document?: { assetId: string; name: string } }
const denied = (message: string): never => {
  throw new ChatMediaWindowInputError(message)
}

/** Main-owned native selection; the child supplies no path, owner or source identity. */
export function createChatMediaWindowDocumentImporter(dependencies: {
  readSession(child: number, sessionId: string): Promise<ChatMediaWindowSession>
  windowFor(child: number): BrowserWindow | undefined
  importDocument(owner: BrowserWindow): Promise<DocumentImportResult>
  pendingImports?: Set<number>
}) {
  const pending = dependencies.pendingImports ?? new Set<number>()
  return async (child: number, sessionId: string): Promise<DocumentImportResult> => {
    if (pending.has(child)) return denied('A reference import is already pending in this window.')
    pending.add(child)
    try {
      const before = await dependencies.readSession(child, sessionId)
      if (before.kind !== 'video' || before.mode !== 'edit' || !before.primarySource)
        return denied('Open the video editor before importing a document reference.')
      const owner = dependencies.windowFor(child)
      if (!owner || owner.isDestroyed() || owner.webContents.isDestroyed() || owner.webContents.id !== child)
        return denied('The importing media window is closed.')
      const result = await dependencies.importDocument(owner)
      // Native selection and byte validation can outlive the editor. Recheck
      // the captured Chat/source, not a current project or a preview URL.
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
      if (result.cancelled) return { cancelled: true }
      const document = result.document
      if (
        !document ||
        !mediaWindowIdentifier(document.assetId) ||
        typeof document.name !== 'string' ||
        !document.name.trim() ||
        document.name.length > 255 ||
        document.name.includes('/') ||
        document.name.includes('\\')
      )
        return denied('The imported document reference is unavailable.')
      // Only the opaque identity and display name cross the dedicated bridge.
      // Paths, hashes, bytes and native importer diagnostics remain in Main.
      return { cancelled: false, document: { assetId: document.assetId, name: document.name } }
    } finally {
      pending.delete(child)
    }
  }
}
