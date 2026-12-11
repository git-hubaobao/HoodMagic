import { describe, expect, it, vi } from 'vitest'
import { CANONICAL_USAGE_IPC_CHANNELS } from '../../shared/ipc/canonicalUsage'
import type { CanonicalTaskDetails, CanonicalTaskTarget } from '../../shared/usage/canonicalTaskDetails'
import { CanonicalUsageError, emptyCanonicalUsageSummary } from '../../shared/usage/canonicalUsage'
import { usageFixtureRecord } from '../../shared/usage/canonicalUsageFixtures'
import { type CanonicalUsageIpcRegistrar, registerCanonicalUsageIpc } from './registerCanonicalUsageIpc'

const fixture = (trusted = true) => {
  const handlers = new Map<string, Parameters<CanonicalUsageIpcRegistrar['handle']>[1]>()
  const unsubscribed = vi.fn()
  let changed = () => {}
  const service = {
    readTaskDetails: vi.fn(async (_target: CanonicalTaskTarget): Promise<CanonicalTaskDetails> => {
      throw new CanonicalUsageError('usage_task_unavailable', 'Unavailable test detail.')
    }),
    query: vi.fn(async () => ({ items: [], revision: 0, summary: emptyCanonicalUsageSummary() })),
    locate: vi.fn(async () => ({ available: false as const, reason: 'deleted' as const })),
    subscribe: vi.fn((listener: () => void) => {
      changed = listener
      return unsubscribed
    }),
  }
  const getService = vi.fn(() => service)
  const registration = registerCanonicalUsageIpc(
    {
      handle: (name, handler) => {
        handlers.set(name, handler)
      },
      removeHandler: (name) => {
        handlers.delete(name)
      },
    },
    getService,
    () => trusted,
  )
  const sender = { id: 1, send: vi.fn(), isDestroyed: () => false }
  return {
    handlers,
    service,
    registration,
    getService,
    sender,
    unsubscribed,
    emit: () => changed(),
    call: (channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error('The requested read-only channel was not registered.')
      return handler({ sender }, ...args)
    },
  }
}

describe('read-only canonical usage IPC', () => {
  it('rejects untrusted senders and unexpected arguments before reading any history', async () => {
    const f = fixture(false)
    await expect(f.call(CANONICAL_USAGE_IPC_CHANNELS.query, { timezone: 'UTC' })).rejects.toThrow('not trusted')
    expect(f.getService).not.toHaveBeenCalled()
    const trusted = fixture()
    await expect(trusted.call(CANONICAL_USAGE_IPC_CHANNELS.query, {}, {})).rejects.toThrow('exactly one')
    expect(trusted.getService).not.toHaveBeenCalled()
  })
  it('passes normalized filters and returns stable error codes without leaking private errors', async () => {
    const f = fixture()
    expect(await f.call(CANONICAL_USAGE_IPC_CHANNELS.query, { timezone: 'UTC', limit: 4 })).toMatchObject({ ok: true })
    expect(f.service.query).toHaveBeenCalledWith({ timezone: 'UTC', limit: 4 })
    f.service.query.mockRejectedValueOnce(new CanonicalUsageError('usage_page_changed', 'History changed.'))
    expect(await f.call(CANONICAL_USAGE_IPC_CHANNELS.query, { timezone: 'UTC' })).toEqual({
      ok: false,
      error: { code: 'usage_page_changed', message: 'History changed.' },
    })
    f.service.query.mockRejectedValueOnce(new Error('private-file-path fixture-token'))
    const reply = await f.call(CANONICAL_USAGE_IPC_CHANNELS.query, { timezone: 'UTC' })
    expect(JSON.stringify(reply)).not.toMatch(/private-file-path|fixture-token/)
    expect(reply).toMatchObject({ ok: false, error: { code: 'usage_query_failed' } })
  })
  it('rejects oversized page sizes and exposes no receipt-write or mutation channel', async () => {
    const f = fixture()
    expect(await f.call(CANONICAL_USAGE_IPC_CHANNELS.query, { timezone: 'UTC', limit: 1000 })).toMatchObject({
      ok: false,
    })
    expect(f.service.query).not.toHaveBeenCalled()
    expect([...f.handlers.keys()].sort()).toEqual(
      [
        CANONICAL_USAGE_IPC_CHANNELS.query,
        CANONICAL_USAGE_IPC_CHANNELS.locate,
        CANONICAL_USAGE_IPC_CHANNELS.taskDetails,
      ].sort(),
    )
  })
  it('applies sender trust and the exact task identity contract to read-only details', async () => {
    const untrusted = fixture(false)
    await expect(
      untrusted.call(CANONICAL_USAGE_IPC_CHANNELS.taskDetails, { workspaceItemId: 'chat-A', runId: 'run-A' }),
    ).rejects.toThrow('not trusted')
    expect(untrusted.service.readTaskDetails).not.toHaveBeenCalled()
    const f = fixture(),
      target = { workspaceItemId: 'chat-A', taskId: 'task-A', runId: 'run-A' }
    const details = {
      record: usageFixtureRecord('A'),
      parameters: [],
      outputs: [],
      attempts: [],
      attemptsTruncated: false,
    }
    f.service.readTaskDetails.mockResolvedValueOnce(details)
    expect(await f.call(CANONICAL_USAGE_IPC_CHANNELS.taskDetails, target)).toEqual({ ok: true, value: details })
    expect(f.service.readTaskDetails).toHaveBeenCalledWith(target)
    expect(
      await f.call(CANONICAL_USAGE_IPC_CHANNELS.taskDetails, { ...target, previewUrl: 'not-identity' }),
    ).toMatchObject({ ok: false, error: { code: 'usage_invalid' } })
    expect(f.service.readTaskDetails).toHaveBeenCalledTimes(1)
    f.service.readTaskDetails.mockRejectedValueOnce(new Error('C:\\private\\task.json raw-provider-token'))
    expect(JSON.stringify(await f.call(CANONICAL_USAGE_IPC_CHANNELS.taskDetails, target))).not.toMatch(
      /private|raw-provider-token/,
    )
  })
  it('notifies only readers, with no event payload, and tears down subscriptions', async () => {
    const f = fixture()
    f.emit()
    expect(f.sender.send).not.toHaveBeenCalled()
    await f.call(CANONICAL_USAGE_IPC_CHANNELS.query, { timezone: 'UTC' })
    f.emit()
    expect(f.sender.send).toHaveBeenCalledWith(CANONICAL_USAGE_IPC_CHANNELS.changed)
    f.registration.dispose()
    expect(f.unsubscribed).toHaveBeenCalledTimes(1)
    expect(f.handlers.size).toBe(0)
  })
})
