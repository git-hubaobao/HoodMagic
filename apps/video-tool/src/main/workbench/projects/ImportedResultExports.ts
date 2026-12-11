import { basename } from 'node:path'
import type { Dialog } from 'electron'
import type { WorkflowImportedResultRef } from '@hoodmagic/video-core'
import { WorkbenchInputError, libraryIdentity } from '../../../shared/workbench/libraryValidation'
import { exportWorkbenchOriginal } from '../library/WorkbenchOriginalExport'
import type { ImportedCanvasResultService } from './ImportedCanvasResultService'
import type { ManagedContentStore } from '../library/ManagedContentStore'

/** Downloads a verified historical original, never the preview or a remote task URL. */
export class ImportedResultExports {
  private readonly jobs = new Map<AbortController, Promise<{ cancelled: boolean }>>()
  private closing = false
  constructor(private readonly d: { dataDirectory: string; managed: ManagedContentStore; results: ImportedCanvasResultService; dialog: Pick<Dialog, 'showSaveDialog'> }) {}
  export(workflowId: string, reference: WorkflowImportedResultRef): Promise<{ cancelled: boolean }> {
    if (this.closing) return Promise.reject(new WorkbenchInputError('runtime_closing', 'The project runtime is closing.'))
    const controller = new AbortController()
    const job = this.run(libraryIdentity(workflowId), reference, controller.signal)
    this.jobs.set(controller, job)
    void job.finally(() => this.jobs.delete(controller)).catch(() => {})
    return job
  }
  async dispose(): Promise<void> { this.closing = true; for (const controller of this.jobs.keys()) controller.abort(); await Promise.allSettled([...this.jobs.values()]) }
  private async run(workflowId: string, reference: WorkflowImportedResultRef, signal: AbortSignal): Promise<{ cancelled: boolean }> {
    const result = await this.d.results.original(workflowId, reference)
    if (result.output.content.kind !== 'managed') throw new WorkbenchInputError('imported_content_missing', 'The historical original is unavailable.')
    const original = await this.d.managed.resolve(result.output.content.contentId)
    signal.throwIfAborted()
    const selected = await this.d.dialog.showSaveDialog({ title: '导出历史原件 / Export historical original', defaultPath: basename(original.content.originalName), properties: ['showOverwriteConfirmation', 'createDirectory'] })
    if (selected.canceled || !selected.filePath) return { cancelled: true }
    signal.throwIfAborted()
    await exportWorkbenchOriginal({ dataDirectory: this.d.dataDirectory, targetPath: selected.filePath, source: { filePath: original.filePath, expectedHash: original.content.sha256, expectedBytes: original.content.sizeBytes }, signal,
      fetchImpl: async () => { throw new WorkbenchInputError('unexpected_remote_download', 'An imported original must be available locally.') },
    })
    return { cancelled: false }
  }
}
