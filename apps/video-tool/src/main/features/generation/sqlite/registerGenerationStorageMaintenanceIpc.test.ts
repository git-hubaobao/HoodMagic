import { describe, expect, it, vi } from 'vitest'

import {
  GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS,
  GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS,
} from '../../../../shared/ipc/generationStorageMaintenance'
import {
  type GenerationStorageMaintenanceIpcEvent,
  type GenerationStorageMaintenanceIpcRegistrar,
  registerGenerationStorageMaintenanceIpc,
} from './registerGenerationStorageMaintenanceIpc'

type Handler = (event: GenerationStorageMaintenanceIpcEvent, ...args: unknown[]) => unknown

const createHarness = () => {
  const handlers = new Map<string, Handler>()
  const registrar: GenerationStorageMaintenanceIpcRegistrar = {
    handle: vi.fn((channel, handler) => handlers.set(channel, handler)),
    removeHandler: vi.fn((channel) => handlers.delete(channel)),
  }
  const service = {
    getSnapshot: vi.fn(async () => ({ available: true })),
    createBackup: vi.fn(async () => ({ backupId: 'backup-20260803T010203Z-123456abcdef' })),
    verifyActiveDatabase: vi.fn(async () => ({ evidenceId: 'integrity-test' })),
    importBackup: vi.fn(async () => ({ importId: 'import-20260803T010203Z-123456abcdef' })),
    listOrphanPlans: vi.fn(async () => []),
    markOrphans: vi.fn(async () => ({ planId: 'orphan-1234567890abcdef12345678' })),
    sweepOrphans: vi.fn(async () => ({ evidenceId: 'sweep-test' })),
  }
  const invoke = (channel: string, event: GenerationStorageMaintenanceIpcEvent, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`Missing handler: ${channel}`)
    return handler(event, ...args)
  }
  return { handlers, registrar, service, invoke }
}

const trustedEvent = { sender: { id: 8, mainFrame: {} }, senderFrame: {} }

describe('registerGenerationStorageMaintenanceIpc', () => {
  it('registers fixed channels and forwards exact trusted requests', async () => {
    const harness = createHarness()
    registerGenerationStorageMaintenanceIpc(harness.registrar, harness.service as never, () => true)

    await harness.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.getSnapshot, trustedEvent)
    await harness.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.createBackup, trustedEvent, {
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
    })
    await harness.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.importBackup, trustedEvent, {
      backupId: 'backup-20260803T010203Z-123456abcdef',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup,
    })
    await harness.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.markOrphans, trustedEvent, {
      root: 'local_assets',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
    })
    await harness.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.sweepOrphans, trustedEvent, {
      planId: 'orphan-1234567890abcdef12345678',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans,
    })

    expect(harness.registrar.handle).toHaveBeenCalledTimes(
      Object.keys(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS).length,
    )
    expect(harness.service.createBackup).toHaveBeenCalledWith({
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
    })
    expect(harness.service.markOrphans).toHaveBeenCalledWith({
      root: 'local_assets',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
    })
  })

  it.each(Object.values(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS))(
    'rejects an untrusted sender on %s',
    async (channel) => {
      const harness = createHarness()
      registerGenerationStorageMaintenanceIpc(harness.registrar, harness.service as never, () => false)

      await expect(Promise.resolve().then(() => harness.invoke(channel, trustedEvent))).rejects.toThrow('not trusted')
      expect(harness.service.getSnapshot).not.toHaveBeenCalled()
    },
  )

  it('rejects extra fields and no-argument smuggling before service dispatch', async () => {
    const harness = createHarness()
    registerGenerationStorageMaintenanceIpc(harness.registrar, harness.service as never, () => true)

    await expect(
      Promise.resolve().then(() =>
        harness.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.createBackup, trustedEvent, {
          confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
          path: 'C:/must-not-cross-ipc',
        }),
      ),
    ).rejects.toThrow('unknown or missing fields')
    await expect(
      Promise.resolve().then(() =>
        harness.invoke(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.getSnapshot, trustedEvent, 'smuggled'),
      ),
    ).rejects.toThrow('does not accept arguments')
    expect(harness.service.createBackup).not.toHaveBeenCalled()
    expect(harness.service.getSnapshot).not.toHaveBeenCalled()
  })

  it('removes all handlers on disposal', () => {
    const harness = createHarness()
    const registration = registerGenerationStorageMaintenanceIpc(
      harness.registrar,
      harness.service as never,
      () => true,
    )

    registration.dispose()

    expect(harness.registrar.removeHandler).toHaveBeenCalledTimes(
      Object.keys(GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS).length,
    )
    expect(harness.handlers.size).toBe(0)
  })
})
