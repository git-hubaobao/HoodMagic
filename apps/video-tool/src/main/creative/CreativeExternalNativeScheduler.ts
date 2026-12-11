import type { CreativeSettings } from '../../shared/creative/contracts'
import { CreativeProjectService } from './CreativeProjectService'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { HarnessScheduler, type HarnessSchedulerSnapshot } from './runtime/HarnessScheduler'
import type { CreativeRuntimeAdapter } from './runtime/contracts'

type Kind = 'media' | 'render'
type Outcome = 'completed' | 'not_submitted' | 'unknown'
export type CreativeNativeSchedulerLimits = Pick<CreativeSettings, 'generationBudget' | 'mediaConcurrency'>
const forbidden = async (): Promise<never> => { throw new KnownToolRejectionError('external_native_runtime_forbidden', 'Native admission does not start a model runtime.') }
const noRuntime: CreativeRuntimeAdapter = {
  start: forbidden, health: forbidden, createSession: forbidden, listSessions: forbidden,
  messages: forbidden, send: forbidden, stop: forbidden, close: async () => {},
  events: async function* () { await forbidden() },
}

/** The existing scheduler's budget/reservation state, without a model process.
 * Both internal and external native admission may share this one project owner;
 * it stores scheduling state in the existing operation collection only. */
export class CreativeExternalNativeScheduler {
  private readonly tails = new Map<string, Promise<unknown>>()
  constructor(private readonly d: Readonly<{
    projects: CreativeProjectService
    settings: () => Promise<CreativeNativeSchedulerLimits>
  }>) {}
  static storeId(projectId: string): string { return `native-scheduler-${projectId}` }
  private serial<T>(projectId: string, action: () => Promise<T>): Promise<T> {
    const prior = this.tails.get(projectId) ?? Promise.resolve()
    const next = prior.catch(() => {}).then(action)
    this.tails.set(projectId, next)
    void next.finally(() => { if (this.tails.get(projectId) === next) this.tails.delete(projectId) }).catch(() => {})
    return next
  }
  private async scheduler(projectId: string, frozenLimits?: CreativeNativeSchedulerLimits): Promise<HarnessScheduler> {
    const settings = frozenLimits ?? await this.d.settings(), storeId = CreativeExternalNativeScheduler.storeId(projectId)
    return new HarnessScheduler({
      projectId, runtime: noRuntime, maxAgents: 1, mediaBudget: settings.generationBudget,
      mediaConcurrency: settings.mediaConcurrency ?? 2, renderBudget: 10,
      verifyDelivery: async () => false,
      store: {
        load: async () => {
          const record = await this.d.projects.get('operation', storeId)
          if (!record) {
            // One-time adoption of old runtime-specific scheduler holds. Both
            // transports subsequently use this project owner, never a fresh
            // budget. Reservations win over completion when history conflicts.
            const legacy = (await this.d.projects.list('operation', projectId)).filter(row => row.id === `scheduler-${projectId}` || row.id.startsWith(`scheduler-${projectId}:`)).map(row => row.value.snapshot as HarnessSchedulerSnapshot).filter(snapshot => snapshot?.projectId === projectId)
            if (!legacy.length) return undefined
            const budget = (kind: Kind, limit: number) => {
              const reservations = [...new Set(legacy.flatMap(snapshot => snapshot.budgets[kind]?.reservations ?? []))]
              const completed = [...new Set(legacy.flatMap(snapshot => snapshot.budgets[kind]?.completed ?? []))].filter(id => !reservations.includes(id))
              return { limit, reservations, completed }
            }
            return { projectId, revision: 0, paused: false, works: [], takenOverTargets: [], maxAgents: 1, mediaConcurrency: settings.mediaConcurrency ?? 2, budgets: { media: budget('media', settings.generationBudget), render: budget('render', 10) } }
          }
          const snapshot = record.value.snapshot as HarnessSchedulerSnapshot
          if (!snapshot || snapshot.projectId !== projectId || snapshot.revision !== record.revision || snapshot.works.length) throw new KnownToolRejectionError('native_scheduler_snapshot_invalid', 'The native scheduler snapshot requires inspection.')
          // Settings changes adjust new admission, preserving every previous
          // reservation/completion and therefore all unknown holds.
          return { ...snapshot, mediaConcurrency: settings.mediaConcurrency ?? 2, budgets: { ...snapshot.budgets, media: { ...snapshot.budgets.media, limit: settings.generationBudget } } }
        },
        save: async (snapshot, expectedRevision) => {
          const current = await this.d.projects.get('operation', storeId)
          if ((current?.revision ?? 0) !== expectedRevision) throw new KnownToolRejectionError('native_scheduler_revision_conflict', 'The project native scheduler changed. Read its reservation before continuing.')
          await this.d.projects.commit(`${storeId}:${snapshot.revision}`, { snapshot }, [{ kind: 'operation', id: storeId, projectId, expectedRevision, value: { kind: 'native_scheduler', snapshot } }], { revision: snapshot.revision })
        },
      },
    })
  }
  reserve(projectId: string, kind: Kind, operationId: string, frozenLimits?: CreativeNativeSchedulerLimits): Promise<void> {
    return this.serial(projectId, async () => {
      await this.d.projects.requireProject(projectId)
      if (!operationId || operationId.length > 500) throw new KnownToolRejectionError('native_scheduler_operation_invalid', 'A fixed native operation identity is required.')
      const scheduler = await this.scheduler(projectId, frozenLimits)
      try { await scheduler.reserve(kind, operationId) }
      catch (error) {
        // These refusals arise solely before native submission, from the trusted
        // local scheduler. Arbitrary error strings are never reclassified.
        if (error instanceof Error && [`${kind}_budget_exceeded`, 'media_concurrency_limit', 'render_concurrency_limit'].includes(error.message)) throw new KnownToolRejectionError(error.message, 'The project native generation budget or concurrency limit is reached.')
        throw error
      }
    })
  }
  settle(projectId: string, kind: Kind, operationId: string, outcome: Outcome): Promise<void> {
    return this.serial(projectId, async () => {
      await this.d.projects.requireProject(projectId, false)
      await (await this.scheduler(projectId)).settle(kind, operationId, outcome)
    })
  }
  /** Reload scheduling state only. Unknown reservations remain held; no runtime
   * recovery, provider inspection, retry, cancellation or model start occurs. */
  recover(projectId: string): Promise<HarnessSchedulerSnapshot> {
    return this.serial(projectId, async () => {
      await this.d.projects.requireProject(projectId, false)
      const scheduler = await this.scheduler(projectId)
      await scheduler.initialize()
      return scheduler.snapshot()
    })
  }
  async snapshot(projectId: string): Promise<HarnessSchedulerSnapshot | undefined> {
    const record = await this.d.projects.get('operation', CreativeExternalNativeScheduler.storeId(projectId))
    return record?.value.snapshot as HarnessSchedulerSnapshot | undefined
  }
}
