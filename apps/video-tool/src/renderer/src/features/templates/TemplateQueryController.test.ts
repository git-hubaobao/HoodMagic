import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  WorkbenchTemplateDetail,
  WorkbenchTemplatePage,
  WorkbenchTemplatesApi,
} from '../../../../shared/workbench/templates'
import { TemplateDetailController, TemplateQueryController } from './TemplateQueryController'

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const page = (title: string, revision = 1): WorkbenchTemplatePage => ({
  revision,
  folders: [],
  total: 1,
  items: [
    {
      id: title,
      title,
      kind: 'prompt',
      description: '',
      tags: [],
      favorite: false,
      folderId: null,
      revision: 1,
      version: 0,
      createdAt: '2026-09-30T00:00:00.000Z',
      updatedAt: '2026-09-30T00:00:00.000Z',
      legacyCompatibility: false,
      previewText: title,
    },
  ],
})
const detail = (title: string): WorkbenchTemplateDetail => ({
  template: page(title).items[0]!,
  prompt: title,
  versions: [],
})
afterEach(() => vi.useRealTimers())
function fixture() {
  const list = vi.fn<WorkbenchTemplatesApi['queryWorkbenchTemplates']>(async () => page('Initial'))
  const operations = vi.fn<WorkbenchTemplatesApi['listWorkbenchTemplateOperations']>(async () => [])
  const unsubscribe = vi.fn()
  let changed = () => {}
  const api = {
    queryWorkbenchTemplates: list,
    listWorkbenchTemplateOperations: operations,
    onWorkbenchTemplatesChanged: (listener: () => void) => {
      changed = listener
      return unsubscribe
    },
  }
  const controller = new TemplateQueryController(api)
  return { controller, list, operations, unsubscribe, changed: () => changed() }
}
describe('template query and action ownership', () => {
  it('does not let an older folder response replace a newer folder or its busy state', async () => {
    const f = fixture(),
      old = deferred<WorkbenchTemplatePage>(),
      current = deferred<WorkbenchTemplatePage>()
    f.list.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const disconnect = f.controller.connect()
    f.controller.setQuery({ kind: 'prompt', folderId: 'new-folder' })
    current.resolve(page('New'))
    await f.controller.settled()
    old.resolve(page('Old'))
    await Promise.resolve()
    await Promise.resolve()
    expect(f.controller.snapshot().page?.items[0]?.title).toBe('New')
    expect(f.controller.snapshot().loading).toBe(false)
    disconnect()
  })
  it('ignores late failures and successes after disconnection', async () => {
    const f = fixture(),
      old = deferred<WorkbenchTemplatePage>()
    f.list.mockReturnValueOnce(old.promise)
    const disconnect = f.controller.connect()
    disconnect()
    const previous = f.controller.snapshot()
    old.reject(new Error('Late read failure'))
    await f.controller.settled()
    expect(f.controller.snapshot()).toBe(previous)
    expect(f.unsubscribe).toHaveBeenCalledOnce()
  })
  it('deduplicates the same action and preserves accepted success when list refresh fails', async () => {
    const f = fixture(),
      disconnect = f.controller.connect()
    await f.controller.settled()
    const pending = deferred<{ id: string }>(),
      action = vi.fn(() => pending.promise)
    const first = f.controller.run('command-A', action),
      repeated = f.controller.run('command-A', action)
    expect(first).toBe(repeated)
    expect(f.controller.snapshot().pending).toBe(1)
    f.list.mockRejectedValueOnce(new Error('Refresh unavailable'))
    pending.resolve({ id: 'saved-template' })
    await expect(first).resolves.toEqual({ id: 'saved-template' })
    await f.controller.settled()
    expect(action).toHaveBeenCalledOnce()
    expect(f.controller.snapshot().pending).toBe(0)
    expect(f.controller.snapshot().error).toBeInstanceOf(Error)
    disconnect()
  })
  it('keeps independent actions busy until each owner finishes', async () => {
    const f = fixture(),
      disconnect = f.controller.connect()
    await f.controller.settled()
    const a = deferred<void>(),
      b = deferred<void>()
    const pa = f.controller.run('A', () => a.promise),
      pb = f.controller.run('B', () => b.promise)
    expect(f.controller.snapshot().pending).toBe(2)
    a.resolve()
    await pa
    expect(f.controller.snapshot().pending).toBe(1)
    b.resolve()
    await pb
    expect(f.controller.snapshot().pending).toBe(0)
    disconnect()
  })
  it('converges a confirmed purge locally even when refresh fails, and retries only refresh', async () => {
    const f = fixture(), off = f.controller.connect()
    await f.controller.settled()
    const action = vi.fn(async () => ({ operationId: 'purge', templateIds: ['Initial'], revision: 2 }))
    const id = f.controller.snapshot().page?.items[0]?.id
    if (!id) throw new Error('Expected initial visible template')
    f.list.mockRejectedValueOnce(new Error('Refresh unavailable'))
    await f.controller.run('purge', action, { purgedIds: [id] })
    await f.controller.settled()
    expect(f.controller.snapshot().page?.items).toEqual([])
    expect(f.controller.snapshot().page?.total).toBe(0)
    expect(f.controller.snapshot().purgeRefreshFailed).toBe(true)
    await f.controller.refresh()
    expect(f.controller.snapshot().purgeRefreshFailed).toBe(false)
    expect(action).toHaveBeenCalledOnce()
    off()
  })
  it('coalesces source events and cancels its scheduled refresh on disconnect', async () => {
    vi.useFakeTimers()
    const f = fixture(),
      disconnect = f.controller.connect()
    await f.controller.settled()
    f.changed()
    f.changed()
    f.changed()
    await vi.advanceTimersByTimeAsync(140)
    expect(f.list).toHaveBeenCalledTimes(2)
    f.changed()
    disconnect()
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.list).toHaveBeenCalledTimes(2)
  })
})
it('retains and revalidates all loaded pages when returning to a template type', async () => {
  const f = fixture()
  f.list.mockImplementation(async query => query.kind === 'canvas' ? page('Canvas') : query.cursor ? page('Second') : { ...page('First'), nextCursor: 'page-2', total: 2 })
  const off = f.controller.connect()
  await f.controller.settled()
  await f.controller.refresh(true)
  expect(f.controller.snapshot().page?.items.map(item => item.id)).toEqual(['First', 'Second'])
  const promptQuery = f.controller.snapshot().query
  f.controller.setQuery({ kind: 'canvas', recursive: true, limit: 60 })
  await f.controller.settled()
  expect(f.controller.snapshot().page?.items.map(item => item.id)).toEqual(['Canvas'])
  f.controller.setQuery(promptQuery)
  await f.controller.settled()
  expect(f.controller.snapshot().page?.items.map(item => item.id)).toEqual(['First', 'Second'])
  await f.controller.refresh()
  expect(f.controller.snapshot().page?.items.map(item => item.id)).toEqual(['First', 'Second'])
  off()
})

describe('template detail intent ordering', () => {
  it('keeps the newer selected version of the same Canvas when an old successful preview arrives late', async () => {
    const old = deferred<WorkbenchTemplateDetail>(),
      latest = deferred<WorkbenchTemplateDetail>()
    const get = vi
      .fn<WorkbenchTemplatesApi['getWorkbenchTemplate']>()
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(latest.promise)
    const controller = new TemplateDetailController({ getWorkbenchTemplate: get })
    const first = controller.open('canvas-A', 2),
      second = controller.open('canvas-A', 1)
    latest.resolve(detail('immutable-version-1'))
    await second
    old.resolve(detail('immutable-version-2'))
    await first
    expect(controller.snapshot()).toMatchObject({
      target: { id: 'canvas-A', version: 1 },
      detail: { prompt: 'immutable-version-1' },
      loading: false,
    })
    expect(get.mock.calls).toEqual([
      ['canvas-A', 2],
      ['canvas-A', 1],
    ])
  })
  it('shows only the latest chosen immutable version and ignores the old failure', async () => {
    const a = deferred<WorkbenchTemplateDetail>(),
      b = deferred<WorkbenchTemplateDetail>()
    const get = vi
      .fn<WorkbenchTemplatesApi['getWorkbenchTemplate']>()
      .mockReturnValueOnce(a.promise)
      .mockReturnValueOnce(b.promise)
    const controller = new TemplateDetailController({ getWorkbenchTemplate: get })
    const first = controller.open('A', 1),
      second = controller.open('B', 3)
    b.resolve(detail('B'))
    await second
    a.reject(new Error('Old error'))
    await first
    expect(controller.snapshot()).toMatchObject({
      target: { id: 'B', version: 3 },
      detail: { prompt: 'B' },
      loading: false,
    })
  })
  it('does not reopen a closed detail when its read finishes', async () => {
    const pending = deferred<WorkbenchTemplateDetail>(),
      controller = new TemplateDetailController({ getWorkbenchTemplate: () => pending.promise })
    const read = controller.open('A')
    controller.close()
    pending.resolve(detail('A'))
    await read
    expect(controller.snapshot()).toEqual({ loading: false })
  })
})
