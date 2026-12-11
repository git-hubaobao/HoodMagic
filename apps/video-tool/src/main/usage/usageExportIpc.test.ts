import { readFile } from 'node:fs/promises'
import {
  createDefaultVideoToolData,
  type ImageUsageRecord,
  type UsageFilters,
  type UsageRecord,
} from '@hoodmagic/storage'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageCsvKind } from '../../shared/usageCsv'
import { USAGE_IPC_CHANNELS } from '../../shared/video'
import {
  registerUsageExportIpc,
  UsageExportBoundaryError,
  type UsageIpcDependencies,
  type UsageIpcHandler,
  UsageIpcValidationError,
} from './registerUsageExportIpc'

const usage = (overrides: Partial<ImageUsageRecord> = {}): ImageUsageRecord => ({
  id: 'usage-1',
  taskId: 'task-1',
  mediaKind: 'image',
  operation: 'text_to_image',
  providerProfileId: 'deleted-provider',
  providerNameSnapshot: 'Deleted Provider Snapshot',
  modelConfigId: 'deleted-model',
  upstreamModelSnapshot: 'historical-model-name',
  status: 'succeeded',
  createdAt: '2026-07-17T00:00:00.000Z',
  completedAt: '2026-07-17T00:00:10.000Z',
  requestedImages: 1,
  successfulImages: 1,
  billingUnit: 'image',
  ...overrides,
})

const handlers = new Map<string, UsageIpcHandler>()
let dependencies: UsageIpcDependencies

const handler = (channel: string): UsageIpcHandler => {
  const registered = handlers.get(channel)
  if (!registered) throw new Error(`Missing handler ${channel}`)
  return registered
}

beforeEach(() => {
  handlers.clear()
  dependencies = {
    dataStore: {
      readStrict: vi.fn(async () => ({ ...createDefaultVideoToolData(), usageRecords: [usage()] })),
    },
    formatCsv: vi.fn(
      (kind: UsageCsvKind, records: readonly UsageRecord[]) =>
        `${kind}:${records.map((record) => record.id).join('|')}`,
    ),
    showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: 'C:\\exports\\usage.csv' })),
    confirmOverwrite: vi.fn(async () => true),
    publishTextIfAbsent: vi.fn(async (): Promise<'published' | 'exists'> => 'published'),
    writeText: vi.fn(async () => undefined),
    now: vi.fn(() => new Date('2026-07-17T12:00:00.000Z')),
  }
  registerUsageExportIpc({ handle: (channel, value) => handlers.set(channel, value) }, dependencies)
})

describe('usage export IPC boundary', () => {
  it('registers exactly list and export channels', () => {
    expect([...handlers.keys()]).toEqual([USAGE_IPC_CHANNELS.listRecords, USAGE_IPC_CHANNELS.exportCsv])
  })

  it('strict-reads, sanitizes, filters and returns detached usage records only', async () => {
    const filters: UsageFilters = { providerProfileId: 'deleted-provider', mediaKind: 'image' }
    const result = (await handler(USAGE_IPC_CHANNELS.listRecords)({}, filters)) as UsageRecord[]

    expect(dependencies.dataStore.readStrict).toHaveBeenCalledOnce()
    expect(result).toEqual([
      expect.objectContaining({
        providerNameSnapshot: 'Deleted Provider Snapshot',
        upstreamModelSnapshot: 'historical-model-name',
      }),
    ])
    expect(result[0]).not.toBe((await dependencies.dataStore.readStrict()).usageRecords[0])
    expect(result[0]).not.toHaveProperty('settings')
  })

  it('accepts an unfiltered list only with zero arguments', async () => {
    await expect(handler(USAGE_IPC_CHANNELS.listRecords)({})).resolves.toHaveLength(1)
    await expect(handler(USAGE_IPC_CHANNELS.listRecords)({}, undefined)).rejects.toBeInstanceOf(UsageIpcValidationError)
    await expect(handler(USAGE_IPC_CHANNELS.listRecords)({}, {}, {})).rejects.toBeInstanceOf(UsageIpcValidationError)
  })

  it.each([
    { path: 'C:\\escape.csv' },
    { rows: [] },
    { headers: [] },
    { csv: 'unsafe' },
    { overwrite: true },
    { mediaKind: 'audio' },
    { providerProfileId: '' },
    { providerProfileId: 'x'.repeat(201) },
    { createdAtFrom: 'not-a-date' },
    { createdAtFrom: '2026-07-18T00:00:00.000Z', createdAtTo: '2026-07-17T00:00:00.000Z' },
  ])('rejects an invalid list filter without touching storage: %j', async (filters) => {
    vi.mocked(dependencies.dataStore.readStrict).mockClear()
    await expect(handler(USAGE_IPC_CHANNELS.listRecords)({}, filters)).rejects.toBeInstanceOf(UsageIpcValidationError)
    expect(dependencies.dataStore.readStrict).not.toHaveBeenCalled()
  })

  it('rejects accessor, symbol, inherited, explicit undefined and oversized inputs before dependencies', async () => {
    const values: unknown[] = [
      Object.defineProperty({}, 'mediaKind', { enumerable: true, get: () => 'image' }),
      Object.assign({ mediaKind: 'image' }, { [Symbol('x')]: true }),
      Object.create({ mediaKind: 'image' }),
      { mediaKind: undefined },
      { providerProfileId: 'x'.repeat(70 * 1024) },
    ]
    vi.mocked(dependencies.dataStore.readStrict).mockClear()

    for (const value of values) {
      await expect(handler(USAGE_IPC_CHANNELS.listRecords)({}, value)).rejects.toBeInstanceOf(UsageIpcValidationError)
    }
    expect(dependencies.dataStore.readStrict).not.toHaveBeenCalled()
  })

  it('filters by kind, formats once, proposes a deterministic CSV name and publishes exclusively', async () => {
    const second = usage({ id: 'usage-2', taskId: 'task-2' })
    vi.mocked(dependencies.dataStore.readStrict).mockResolvedValue({
      ...createDefaultVideoToolData(),
      usageRecords: [usage(), second],
    })

    await expect(
      handler(USAGE_IPC_CHANNELS.exportCsv)(
        {},
        {
          kind: 'image',
          filters: { status: 'succeeded' },
        },
      ),
    ).resolves.toEqual({ cancelled: false, filePath: 'C:\\exports\\usage.csv' })

    expect(dependencies.formatCsv).toHaveBeenCalledExactlyOnceWith('image', [usage(), second])
    expect(dependencies.showSaveDialog).toHaveBeenCalledWith({
      defaultPath: 'hoodmagic-usage-image-2026-07-17.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    expect(dependencies.publishTextIfAbsent).toHaveBeenCalledExactlyOnceWith(
      'C:\\exports\\usage.csv',
      'image:usage-1|usage-2',
    )
    expect(dependencies.confirmOverwrite).not.toHaveBeenCalled()
    expect(dependencies.writeText).not.toHaveBeenCalled()
  })

  it('returns silent cancellation when the save dialog is cancelled', async () => {
    vi.mocked(dependencies.showSaveDialog).mockResolvedValue({ canceled: true })

    await expect(handler(USAGE_IPC_CHANNELS.exportCsv)({}, { kind: 'mixed' })).resolves.toEqual({ cancelled: true })
    expect(dependencies.publishTextIfAbsent).not.toHaveBeenCalled()
    expect(dependencies.confirmOverwrite).not.toHaveBeenCalled()
    expect(dependencies.writeText).not.toHaveBeenCalled()
  })

  it('preserves existing bytes when overwrite is declined and replaces only after confirmation', async () => {
    vi.mocked(dependencies.publishTextIfAbsent).mockResolvedValue('exists')
    vi.mocked(dependencies.confirmOverwrite).mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    await expect(handler(USAGE_IPC_CHANNELS.exportCsv)({}, { kind: 'image' })).resolves.toEqual({ cancelled: true })
    expect(dependencies.writeText).not.toHaveBeenCalled()

    await expect(handler(USAGE_IPC_CHANNELS.exportCsv)({}, { kind: 'image' })).resolves.toEqual({
      cancelled: false,
      filePath: 'C:\\exports\\usage.csv',
    })
    expect(dependencies.writeText).toHaveBeenCalledExactlyOnceWith('C:\\exports\\usage.csv', 'image:usage-1')
  })

  it.each([
    { kind: 'image', path: 'C:\\escape.csv' },
    { kind: 'image', records: [] },
    { kind: 'image', text: 'unsafe' },
    { kind: 'image', overwrite: true },
    { kind: 'all' },
    { kind: 'image', filters: { status: null } },
  ])('rejects unsafe export input without any dependency call: %j', async (request) => {
    for (const dependency of Object.values(dependencies)) {
      if (typeof dependency === 'function' && 'mockClear' in dependency)
        (dependency as ReturnType<typeof vi.fn>).mockClear()
    }
    vi.mocked(dependencies.dataStore.readStrict).mockClear()

    await expect(handler(USAGE_IPC_CHANNELS.exportCsv)({}, request)).rejects.toBeInstanceOf(UsageIpcValidationError)
    expect(dependencies.dataStore.readStrict).not.toHaveBeenCalled()
    expect(dependencies.showSaveDialog).not.toHaveBeenCalled()
  })

  it('maps dependency failures to a stable path-free boundary error', async () => {
    vi.mocked(dependencies.showSaveDialog).mockRejectedValue(new Error('C:\\private\\secret.csv EACCES'))

    const rejection = handler(USAGE_IPC_CHANNELS.exportCsv)({}, { kind: 'video' })
    await expect(rejection).rejects.toBeInstanceOf(UsageExportBoundaryError)
    await expect(rejection).rejects.toMatchObject({ code: 'EXPORT_FAILED', message: 'Unable to export usage CSV.' })
    await expect(rejection).rejects.not.toHaveProperty('cause')
  })

  it('wires the registrar once from Main composition with the shared formatter and atomic writers', async () => {
    const mainSource = await readFile(new URL('../bootstrap/MainIpcComposition.ts', import.meta.url), 'utf8')
    const registrarSource = await readFile(new URL('../ipc/registerWorkflowSupportIpc.ts', import.meta.url), 'utf8')

    expect(mainSource.match(/registerWorkflowSupportIpc\s*\(/gu)).toHaveLength(1)
    expect(registrarSource.match(/registerUsageExportIpc\s*\(/gu)).toHaveLength(1)
    expect(registrarSource).toContain('formatUsageCsv')
    expect(registrarSource).toContain('atomicPublishTextIfAbsent')
    expect(registrarSource).toContain('atomicWriteText')
  })
})
