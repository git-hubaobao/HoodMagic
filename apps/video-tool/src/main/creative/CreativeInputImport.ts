import { setTimeout as delay } from 'node:timers/promises'
import type { CreativeInputReference } from '../../shared/creative/contracts'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { CreativeAssistantFailure } from './CreativeAssistantErrors'

/** A Library admission receipt is not yet a usable attachment. Observe the
 * original durable batch; never open another picker or retry its file work. */
type CreativeNativeImportLibrary = Pick<WorkbenchLibraryService, 'importNative'> & Readonly<{
  batches: Pick<WorkbenchLibraryService['batches'], 'get'>
}>

export function createCreativeInputFileImporter(library: CreativeNativeImportLibrary, references: (projectId: string) => Promise<readonly CreativeInputReference[]>) {
  const active = new Map<string, Promise<unknown>>()
  return (projectId: string, operationId: string): Promise<unknown> => {
    const key = `${projectId}:${operationId}`, prior = active.get(key)
    if (prior) return prior
    const pending = (async () => {
      let batch = await library.importNative({ operationId, target: { scope: { kind: 'local' }, folderId: null }, source: { kind: 'native_picker' } })
      if (!batch) return { cancelled: true, refs: [] }
      const deadline = Date.now() + 120_000
      while (batch.state === 'running') {
        if (Date.now() >= deadline) throw new CreativeAssistantFailure({ code: 'input_import_pending', scope: 'input', retryable: false, messageZh: '附件仍在导入，请在素材库查看原任务；无需再次导入。', messageEn: 'Attachments are still importing. Check the original task in the asset library; do not import them again.' })
        await delay(50)
        batch = await library.batches.get(batch.id)
      }
      const byPlacement = new Map((await references(projectId)).flatMap(ref => ref.kind === 'library_entry' && ref.placementId && ref.revision !== undefined && ref.placementRevision !== undefined && ref.inputSupport !== 'unsupported'
        ? [[JSON.stringify([ref.id, ref.placementId]), ref] as const] : []))
      const refs = new Set<CreativeInputReference>()
      let verified = 0
      for (const item of batch.items) {
        if (item.state !== 'succeeded' || !item.entryId || !item.placementId) continue
        const ref = byPlacement.get(JSON.stringify([item.entryId, item.placementId]))
        if (!ref) continue
        verified++
        refs.add(ref)
      }
      return { batchId: batch.id, state: batch.state, refs: [...refs], incomplete: batch.state !== 'completed' || verified !== batch.items.length }
    })()
    active.set(key, pending)
    void pending.finally(() => { if (active.get(key) === pending) active.delete(key) }).catch(() => {})
    return pending
  }
}
