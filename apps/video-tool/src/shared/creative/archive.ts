/** Imported media is readable history, never a resumable supplier generation. */
export type ImportedChatOutput = Readonly<{
  id: string; mediaKind: 'image' | 'video' | 'audio'; name: string
  contentId?: string; sha256?: string; mimeType?: string; sizeBytes?: number
  availability: 'available' | 'missing'; previewUrl?: string
}>
export type ImportedChatHistoryEntry = Readonly<{
  id: string; workspaceItemId: string; kind: 'image' | 'video' | 'audio'
  prompt: string; createdAt: string; state: string; foreignHistory: boolean
  source?: Readonly<{ kind: 'animation'; animationId: string; sourceRevision: number; renderId: string }>
  outputs: readonly ImportedChatOutput[]
}>
export type CreativeArchiveReceipt = Readonly<{
  operationId: string; projectId: string; fileCount: number; originalCount: number
  taskCount: number; imported?: true; cancelled?: true
}>
export interface CreativeArchiveApi {
  listImportedChatHistory(workspaceItemId: string): Promise<readonly ImportedChatHistoryEntry[]>
}
