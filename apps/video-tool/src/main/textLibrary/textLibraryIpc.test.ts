import { readFile } from 'node:fs/promises'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createDefaultVideoToolData, type VideoToolData } from '@hoodmagic/storage'
import { TEXT_LIBRARY_IPC_CHANNELS } from '../../shared/video'
import {
  registerTextLibraryIpc,
  TextLibraryIpcBoundaryError,
  TextLibraryIpcValidationError,
  type TextLibraryIpcDependencies,
} from './registerTextLibraryIpc'

const makeHarness = () => {
  let data: VideoToolData = createDefaultVideoToolData()
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const dataStore = {
    readStrict: vi.fn(async () => structuredClone(data)),
    transact: vi.fn(async (mutator: (value: VideoToolData) => VideoToolData | Promise<VideoToolData>) => {
      data = await mutator(data)
      return structuredClone(data)
    }),
  }
  const dependencies: TextLibraryIpcDependencies = {
    dataStore,
    showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: 'C:\\exports\\brief.txt' })),
    confirmOverwrite: vi.fn(async () => false),
    publishTextIfAbsent: vi.fn(async () => 'published' as const),
    writeText: vi.fn(async () => undefined),
    now: vi.fn(() => '2026-08-06T12:00:00.000Z'),
    createId: vi.fn(() => 'text-library-1'),
  }
  registerTextLibraryIpc(
    {
      handle: (channel, handler) => handlers.set(channel, handler),
    },
    dependencies,
  )
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)?.({}, ...args)
  return { dataStore, dependencies, invoke }
}

describe('text-library Main IPC', () => {
  let harness: ReturnType<typeof makeHarness>

  beforeEach(() => {
    harness = makeHarness()
  })

  it('creates a bounded summary with deterministic content hashing and returns full content only by id', async () => {
    const created = await harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.create, {
      title: 'Brief',
      content: '# Hello\nWorld',
    })

    expect(created).toMatchObject({
      duplicate: false,
      item: {
        id: 'text-library-1',
        title: 'Brief',
        excerpt: '# Hello World',
        createdAt: '2026-08-06T12:00:00.000Z',
        updatedAt: '2026-08-06T12:00:00.000Z',
      },
    })
    expect(created).toHaveProperty('item.contentHash')
    expect(created).not.toHaveProperty('item.content')

    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.list)).resolves.toEqual([
      expect.objectContaining({ id: 'text-library-1', title: 'Brief' }),
    ])
    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.get, { id: 'text-library-1' })).resolves.toMatchObject({
      id: 'text-library-1',
      content: '# Hello\nWorld',
    })
  })

  it('reuses an existing item for duplicate content without creating another id', async () => {
    await harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.create, { title: 'First', content: 'Same body' })
    await expect(
      harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.create, { title: 'Second', content: 'Same body' }),
    ).resolves.toMatchObject({ duplicate: true, item: { title: 'First' } })
    expect(harness.dependencies.createId).toHaveBeenCalledOnce()
    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.list)).resolves.toHaveLength(1)
  })

  it('rejects malformed and oversized requests before touching storage', async () => {
    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.create, { title: 'x', content: '' })).rejects.toBeInstanceOf(
      TextLibraryIpcValidationError,
    )
    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.list, { search: 'x'.repeat(481) })).rejects.toBeInstanceOf(
      TextLibraryIpcValidationError,
    )
    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.get, { id: 'x', extra: true })).rejects.toBeInstanceOf(
      TextLibraryIpcValidationError,
    )
    expect(harness.dataStore.readStrict).not.toHaveBeenCalled()
    expect(harness.dataStore.transact).not.toHaveBeenCalled()
  })

  it('removes by stable id and reports a missing item without exposing storage paths', async () => {
    await harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.create, { title: 'Brief', content: 'Body' })
    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.remove, { id: 'text-library-1' })).resolves.toEqual({
      removed: true,
    })
    await expect(harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.remove, { id: 'missing' })).resolves.toEqual({
      removed: false,
    })
  })

  it('exports atomically with a controlled extension and silent cancellation', async () => {
    await expect(
      harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.exportDocument, {
        name: 'brief',
        content: 'Body',
        format: 'text',
      }),
    ).resolves.toEqual({ cancelled: false })
    expect(harness.dependencies.showSaveDialog).toHaveBeenCalledWith({
      defaultPath: 'brief.txt',
      filters: [{ name: 'Text', extensions: ['txt'] }],
    })
    expect(harness.dependencies.publishTextIfAbsent).toHaveBeenCalledWith('C:\\exports\\brief.txt', 'Body')

    vi.mocked(harness.dependencies.showSaveDialog).mockResolvedValue({ canceled: true })
    await expect(
      harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.exportDocument, { name: 'brief', content: 'Body', format: 'markdown' }),
    ).resolves.toEqual({ cancelled: true })
  })

  it('confirms overwrite only after an existing destination and maps dependency failures', async () => {
    vi.mocked(harness.dependencies.showSaveDialog).mockResolvedValue({
      canceled: false,
      filePath: 'C:\\exports\\brief.md',
    })
    vi.mocked(harness.dependencies.publishTextIfAbsent).mockResolvedValue('exists')
    vi.mocked(harness.dependencies.confirmOverwrite).mockResolvedValue(true)
    await expect(
      harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.exportDocument, { name: 'brief', content: 'Body', format: 'markdown' }),
    ).resolves.toEqual({ cancelled: false })
    expect(harness.dependencies.writeText).toHaveBeenCalledWith('C:\\exports\\brief.md', 'Body')

    vi.mocked(harness.dependencies.showSaveDialog).mockRejectedValue(new Error('C:\\private\\brief.md EACCES'))
    const rejection = harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.exportDocument, {
      name: 'brief',
      content: 'Body',
      format: 'markdown',
    })
    await expect(rejection).rejects.toBeInstanceOf(TextLibraryIpcBoundaryError)
    await expect(rejection).rejects.not.toHaveProperty('cause')
  })

  it('rejects changed file extensions without publishing text', async () => {
    vi.mocked(harness.dependencies.showSaveDialog).mockResolvedValue({
      canceled: false,
      filePath: 'C:\\exports\\brief.md',
    })
    await expect(
      harness.invoke(TEXT_LIBRARY_IPC_CHANNELS.exportDocument, { name: 'brief', content: 'Body', format: 'text' }),
    ).rejects.toBeInstanceOf(TextLibraryIpcValidationError)
    expect(harness.dependencies.publishTextIfAbsent).not.toHaveBeenCalled()
  })

  it('registers the text-library boundary exactly once from the Main support composition', async () => {
    const source = await readFile(new URL('../ipc/registerWorkflowSupportIpc.ts', import.meta.url), 'utf8')
    expect(source.match(/registerTextLibraryIpc\s*\(/gu)).toHaveLength(1)
    expect(source).toContain('atomicPublishTextIfAbsent')
    expect(source).toContain('atomicWriteText')
  })
})
