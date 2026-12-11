import type { CreativeInputReference } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import type { LibraryImportBatch } from '../../../../shared/workbench/libraryContracts'
import { creativeInputReferences } from './creativeInputReferences'

const IMPORT_POLL_MS = 700
const IMPORT_TIMEOUT_MS = 120_000
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Main rejects drafts with more than 50 references; imported files beyond
 * the remaining capacity stay in the library rather than blocking draft save. */
export function mergeCreativeImportedReferences(
  existing: readonly CreativeInputReference[],
  incoming: readonly CreativeInputReference[],
): { references: readonly CreativeInputReference[]; overflow: boolean } {
  const key = (ref: CreativeInputReference) => JSON.stringify([ref.kind, ref.id, ref.placementId ?? null])
  const seen = new Set(existing.map(key))
  const references = [...existing]
  let overflow = false
  for (const ref of incoming) {
    const identity = key(ref)
    if (seen.has(identity)) continue
    seen.add(identity)
    if (references.length < 50) references.push(ref)
    else overflow = true
  }
  return { references, overflow }
}

export function creativeTransferHasFiles(transfer: Pick<DataTransfer, 'types' | 'files'>): boolean {
  return transfer.files.length > 0 || Array.from(transfer.types).includes('Files')
}

export function creativeBatchReferences(batch: LibraryImportBatch, input: unknown) {
  const references = creativeInputReferences(input)
  const byPlacement = new Map(references.flatMap(ref => ref.kind === 'library_entry' && ref.placementId && ref.revision !== undefined && ref.placementRevision !== undefined && ref.inputSupport !== 'unsupported'
    ? [[JSON.stringify([ref.id, ref.placementId]), ref] as const] : []))
  const refs = new Set<(typeof references)[number]>()
  let verified = 0
  for (const item of batch.items) {
    if (item.state !== 'succeeded' || !item.entryId || !item.placementId) continue
    const ref = byPlacement.get(JSON.stringify([item.entryId, item.placementId]))
    if (!ref) continue
    verified++
    refs.add(ref)
  }
  return { refs: [...refs], incomplete: batch.state !== 'completed' || verified !== batch.items.length }
}

/** Submit native File objects to the existing preload once. Adopt only the
 * original local batch's successful entry+placement pairs, after Main lists
 * their current reference identity for the original project. */
export async function importCreativeComposerFiles({ api, files, projectId, isCurrent }: Readonly<{
  api: Pick<VideoToolApi, 'creative' | 'importWorkbenchFiles' | 'listWorkbenchImports'>
  files: readonly File[]
  projectId: string
  isCurrent: () => boolean
}>) {
  if (!files.length || !isCurrent()) return
  const request = { operationId: crypto.randomUUID(), target: { scope: { kind: 'local' as const }, folderId: null } }
  let batch = await api.importWorkbenchFiles(request, files)
  if (!isCurrent()) throw new Error('creative_attachment_scope_changed')
  if (!batch) throw new Error('creative_attachment_reference_unavailable')
  if (batch.scope.kind !== 'local') throw new Error('Invalid attachment import scope.')
  const batchId = batch.id, deadline = Date.now() + IMPORT_TIMEOUT_MS
  while (batch.state === 'running') {
    if (Date.now() >= deadline) throw new Error('creative_attachment_pending')
    await pause(IMPORT_POLL_MS)
    if (!isCurrent()) throw new Error('creative_attachment_scope_changed')
    const updated = (await api.listWorkbenchImports()).find(value => value.id === batchId && value.scope.kind === 'local')
    if (!isCurrent()) throw new Error('creative_attachment_scope_changed')
    if (updated) batch = updated
  }
  const result = await api.creative({ type: 'inputReferences', projectId })
  if (!isCurrent()) throw new Error('creative_attachment_scope_changed')
  if (result.error) throw new Error('creative_attachment_reference_unavailable')
  return creativeBatchReferences(batch, result.result)
}
