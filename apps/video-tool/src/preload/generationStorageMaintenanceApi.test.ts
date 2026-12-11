import { describe, expect, it, vi } from 'vitest'

import {
  GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS,
  GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS,
} from '../shared/ipc/generationStorageMaintenance'
import { createGenerationStorageMaintenanceIpcApi } from './generationStorageMaintenanceApi'

describe('generation storage maintenance preload API', () => {
  it('invokes only fixed maintenance channels with exact arguments', async () => {
    const invoke = vi.fn(async () => undefined)
    const api = createGenerationStorageMaintenanceIpcApi({ invoke })

    await api.getGenerationStorageMaintenanceSnapshot()
    await api.createGenerationStorageBackup({
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
    })
    await api.verifyActiveGenerationStorage()
    await api.importGenerationStorageBackup({
      backupId: 'backup-20260803T010203Z-123456abcdef',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup,
    })
    await api.listGenerationStorageOrphanPlans()
    await api.markGenerationStorageOrphans({
      root: 'text_content',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
    })
    await api.sweepGenerationStorageOrphans({
      planId: 'orphan-1234567890abcdef12345678',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans,
    })

    expect(invoke.mock.calls).toEqual([
      [GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.getSnapshot],
      [
        GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.createBackup,
        {
          confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
        },
      ],
      [GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.verifyActive],
      [
        GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.importBackup,
        {
          backupId: 'backup-20260803T010203Z-123456abcdef',
          confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup,
        },
      ],
      [GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.listOrphanPlans],
      [
        GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.markOrphans,
        {
          root: 'text_content',
          confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
        },
      ],
      [
        GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS.sweepOrphans,
        {
          planId: 'orphan-1234567890abcdef12345678',
          confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans,
        },
      ],
    ])
  })
})
