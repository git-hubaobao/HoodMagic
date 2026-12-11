import type { GenerationRuntimeAdmissionGuard, GenerationRuntimeAdmissionTarget } from '../features/generation/GenerationRuntimeHost'
import { CreativeConflictError } from './CreativeStore'

type ProjectResolver = () => readonly string[] | Promise<readonly string[]>
type Operation<T> = () => T | Promise<T>
export type CreativeGenerationProjectResolver = (target: GenerationRuntimeAdmissionTarget) => readonly string[] | Promise<readonly string[]>

/**
 * Main-only read admission / exclusive deletion barrier. A lease ends once the
 * command is durably admitted; it does not wait for a remote generation result.
 * Deletion must include native preflight and the final SQLite transaction.
 * Domain/native document edits deliberately do not acquire this barrier.
 */
export class CreativeProjectAdmissionBarrier {
  private readonly active = new Map<string, number>()
  private readonly deleting = new Set<string>()
  private readonly epochs = new Map<string, number>()
  private readonly waiters = new Set<() => void>()

  constructor(private readonly d: Readonly<{ resolveGenerationProjects: CreativeGenerationProjectResolver }>) {}

  readonly generationGuard: GenerationRuntimeAdmissionGuard = target => this.acquireResolved(() => this.d.resolveGenerationProjects(target))

  async runProject<T>(projectId: string, operation: Operation<T>): Promise<T> {
    const release = this.acquire([projectId])
    try { return await operation() } finally { release() }
  }

  async runResolved<T>(resolve: ProjectResolver, operation: Operation<T>): Promise<T> {
    const release = await this.acquireResolved(resolve)
    try { return await operation() } finally { release() }
  }

  async runDeletion<T>(projectId: string, operation: Operation<T>): Promise<T> {
    this.validate(projectId)
    if (this.deleting.has(projectId)) throw this.closed()
    // Closing admission is synchronous, before the first await. Unknown-owner
    // lookups carry a per-project epoch and cannot publish a stale owner later.
    this.deleting.add(projectId); this.advance(projectId)
    try {
      while ((this.active.get(projectId) ?? 0) > 0) await new Promise<void>(resolve => this.waiters.add(resolve))
      return await operation()
    } finally {
      this.advance(projectId); this.deleting.delete(projectId); this.notify()
    }
  }

  /** Registration adapters release this lease after their durable local acceptance. */
  async acquireResolved(resolve: ProjectResolver): Promise<() => void> {
    const before = new Map(this.epochs), projectIds = this.identities(await resolve())
    for (const projectId of projectIds) if ((this.epochs.get(projectId) ?? 0) !== (before.get(projectId) ?? 0)) {
      throw new CreativeConflictError('project_admission_stale', 'Project ownership changed across a deletion boundary. Review the current task and submit explicitly again.')
    }
    return this.acquire(projectIds)
  }

  private acquire(raw: readonly string[]): () => void {
    const projectIds = this.identities(raw)
    if (projectIds.some(projectId => this.deleting.has(projectId))) throw this.closed()
    for (const projectId of projectIds) this.active.set(projectId, (this.active.get(projectId) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      for (const projectId of projectIds) {
        const count = (this.active.get(projectId) ?? 1) - 1
        if (count) this.active.set(projectId, count); else this.active.delete(projectId)
      }
      this.notify()
    }
  }

  private identities(raw: readonly string[]): readonly string[] {
    if (!Array.isArray(raw)) throw new Error('Creative project admission requires authoritative project identities.')
    for (const projectId of raw) this.validate(projectId)
    return [...new Set(raw)]
  }
  private validate(projectId: string): void { if (typeof projectId !== 'string' || !projectId.trim() || projectId !== projectId.trim() || projectId.length > 200) throw new Error('A valid creative project identity is required for admission.') }
  private advance(projectId: string): void { this.epochs.set(projectId, (this.epochs.get(projectId) ?? 0) + 1) }
  private notify(): void { for (const wake of this.waiters) wake(); this.waiters.clear() }
  private closed(): CreativeConflictError { return new CreativeConflictError('project_deletion_in_progress', 'This project is being permanently deleted. New Agent and generation admissions are closed.') }
}

export const createCreativeProjectAdmissionBarrier = (options: Readonly<{ resolveGenerationProjects: CreativeGenerationProjectResolver }>): CreativeProjectAdmissionBarrier => new CreativeProjectAdmissionBarrier(options)
