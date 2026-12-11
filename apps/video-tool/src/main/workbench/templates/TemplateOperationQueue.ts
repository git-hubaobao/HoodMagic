import { createHash } from 'node:crypto'
import type { ProjectTransferProgress } from '../../../shared/workbench/portableProject'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'

/** A service-local queue, not a second task store. Durable receipts remain in the owned SQLite worker. */
export class TemplateOperationQueue {
  private readonly active = new Map<string, { fingerprint: string; abort: AbortController; work: Promise<unknown> }>()
  private readonly cancellations = new Map<string, Promise<unknown>>()
  private readonly changedListeners = new Set<() => void>()
  private readonly progressListeners = new Set<(value: ProjectTransferProgress) => void>()
  private readonly progressTimes = new Map<string, { phase: string; time: number }>()
  private closing = false
  constructor(private readonly reportFailure: (code: string) => void = () => {}) {}

  run<T>(id: string, input: unknown, action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    libraryIdentity(id)
    if (this.closing) return Promise.reject(new WorkbenchInputError('runtime_closing', 'The template library is closing.'))
    if (this.cancellations.has(id)) return Promise.reject(new WorkbenchInputError('template_operation_in_progress', 'This operation is being cancelled. Query its final result before continuing.'))
    const fingerprint = workbenchFingerprint(input), previous = this.active.get(id)
    if (previous) return previous.fingerprint === fingerprint ? previous.work as Promise<T> : Promise.reject(new WorkbenchInputError('template_operation_in_progress', 'This accepted template operation is already performing another action.'))
    if (this.active.size >= 8) return Promise.reject(new WorkbenchInputError('template_operation_limit', 'Finish or cancel an active template operation before starting another.'))
    const abort = new AbortController()
    const work = Promise.resolve().then(() => { abort.signal.throwIfAborted(); return action(abort.signal) }).finally(() => {
      if (this.active.get(id)?.work === work) this.active.delete(id)
      this.changed()
    })
    this.active.set(id, { fingerprint, abort, work }); this.changed()
    return work
  }
  cancel<T>(id: string, action: () => Promise<T>): Promise<T> {
    libraryIdentity(id)
    const previous = this.cancellations.get(id)
    if (previous) return previous as Promise<T>
    this.abort(id)
    const work = this.wait(id).then(action).finally(() => { if (this.cancellations.get(id) === work) this.cancellations.delete(id); this.changed() })
    this.cancellations.set(id, work)
    return work
  }
  activeIds(): readonly string[] { return [...this.active.keys()] }
  isRunning(id: string): boolean { return this.active.has(id) }
  abort(id: string): void { this.active.get(id)?.abort.abort(new WorkbenchInputError('template_operation_cancelled', 'The template operation was cancelled.')) }
  async wait(id: string): Promise<void> { await this.active.get(id)?.work.catch(() => {}) }
  subscribe(listener: () => void): () => void { this.changedListeners.add(listener); return () => { this.changedListeners.delete(listener) } }
  subscribeProgress(listener: (value: ProjectTransferProgress) => void): () => void { this.progressListeners.add(listener); return () => { this.progressListeners.delete(listener) } }
  changed(): void {
    for (const listener of this.changedListeners) { try { listener() } catch { this.reportFailure('template_observer_failed') } }
  }
  progress(value: ProjectTransferProgress): void {
    const previous = this.progressTimes.get(value.operationId), time = Date.now()
    if (previous?.phase === value.phase && time - previous.time < 100 && value.completed !== value.total) return
    this.progressTimes.set(value.operationId, { phase: value.phase, time })
    if (this.progressTimes.size > 200) this.progressTimes.delete(this.progressTimes.keys().next().value!)
    for (const listener of this.progressListeners) { try { listener(value) } catch { this.reportFailure('template_progress_observer_failed') } }
  }
  async dispose(): Promise<void> {
    this.closing = true
    for (const id of this.active.keys()) this.abort(id)
    await Promise.allSettled([...this.active.values()].map((operation) => operation.work))
    await Promise.allSettled([...this.cancellations.values()])
    this.changedListeners.clear(); this.progressListeners.clear(); this.progressTimes.clear()
  }
}
export const templateChildOperationId = (operationId: string, purpose: 'version' | 'prompt-import' | 'source-import' | 'library-copy'): string => `template-${purpose}:${createHash('sha256').update(libraryIdentity(operationId)).digest('hex')}`
