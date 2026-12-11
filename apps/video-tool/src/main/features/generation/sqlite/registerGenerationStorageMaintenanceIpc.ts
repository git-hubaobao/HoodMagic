import {
  GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS,
  parseCreateGenerationStorageBackupRequest,
  parseImportGenerationStorageBackupRequest,
  parseMarkGenerationStorageOrphansRequest,
  parseSweepGenerationStorageOrphansRequest,
} from '../../../../shared/ipc/generationStorageMaintenance'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../../workflows/WorkflowRuntimeSenderTrust'
import type { GenerationStorageMaintenanceService } from './GenerationStorageMaintenanceService'

export type GenerationStorageMaintenanceIpcEvent = Readonly<{
  sender: Readonly<{ id: number; mainFrame?: unknown }>
  senderFrame?: unknown
}>

export type GenerationStorageMaintenanceIpcRegistrar = Readonly<{
  handle: (
    channel: string,
    handler: (event: GenerationStorageMaintenanceIpcEvent, ...args: unknown[]) => unknown,
  ) => void
  removeHandler?: (channel: string) => void
}>

const noArguments = (args: readonly unknown[]): void => {
  if (args.length !== 0) throw new TypeError('Generation storage maintenance IPC handler does not accept arguments.')
}

const oneArgument = (args: readonly unknown[], label: string): unknown => {
  if (args.length !== 1) throw new TypeError(`${label} requires exactly one argument.`)
  return args[0]
}

export const registerGenerationStorageMaintenanceIpc = (
  registrar: GenerationStorageMaintenanceIpcRegistrar,
  service: Pick<
    GenerationStorageMaintenanceService,
    | 'createBackup'
    | 'getSnapshot'
    | 'importBackup'
    | 'listOrphanPlans'
    | 'markOrphans'
    | 'sweepOrphans'
    | 'verifyActiveDatabase'
  >,
  isTrustedSender: WorkflowRuntimeSenderTrustPolicy,
): Readonly<{ dispose: () => void }> => {
  const assertTrusted = (event: GenerationStorageMaintenanceIpcEvent): void => {
    if (!isTrustedSender(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) {
      throw new Error('Generation storage maintenance IPC sender is not trusted.')
    }
  }
  registrar.handle(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.getSnapshot, (event, ...args) => {
    assertTrusted(event)
    noArguments(args)
    return service.getSnapshot()
  })
  registrar.handle(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.createBackup, (event, ...args) => {
    assertTrusted(event)
    return service.createBackup(
      parseCreateGenerationStorageBackupRequest(oneArgument(args, 'Generation storage backup')),
    )
  })
  registrar.handle(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.verifyActive, (event, ...args) => {
    assertTrusted(event)
    noArguments(args)
    return service.verifyActiveDatabase()
  })
  registrar.handle(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.importBackup, (event, ...args) => {
    assertTrusted(event)
    return service.importBackup(
      parseImportGenerationStorageBackupRequest(oneArgument(args, 'Generation storage import')),
    )
  })
  registrar.handle(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.listOrphanPlans, (event, ...args) => {
    assertTrusted(event)
    noArguments(args)
    return service.listOrphanPlans()
  })
  registrar.handle(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.markOrphans, (event, ...args) => {
    assertTrusted(event)
    return service.markOrphans(
      parseMarkGenerationStorageOrphansRequest(oneArgument(args, 'Generation storage orphan mark')),
    )
  })
  registrar.handle(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.sweepOrphans, (event, ...args) => {
    assertTrusted(event)
    return service.sweepOrphans(
      parseSweepGenerationStorageOrphansRequest(oneArgument(args, 'Generation storage orphan sweep')),
    )
  })
  return Object.freeze({
    dispose: () => {
      for (const channel of Object.values(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS)) {
        registrar.removeHandler?.(channel)
      }
    },
  })
}
