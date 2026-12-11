import { describe, expect, it } from 'vitest'
import type { CreativeRequest } from '../../../../shared/creative/contracts'
import { CreativePendingOperations } from './CreativePendingOperations'

function storage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('creative admission retry identities', () => {
  it.each(['createProject', 'send', 'reorderProjects'] as const)('retains %s identity after a committed acknowledgement is lost and the Renderer reloads', async type => {
    const cache = storage(), receipts = new Set<string>(), calls: string[] = []
    const input = (id: string): CreativeRequest => type === 'createProject'
      ? { type, operationId: id, title: 'Product', creationMode: 'mixed' }
      : type === 'send' ? { type, operationId: id, sessionId: 'primary', text: 'Create one result' }
      : {type,operationId:id,scope:'active',projects:[{projectId:'first',expectedRevision:1},{projectId:'second',expectedRevision:3}]}
    const execute = async (request: CreativeRequest) => {
      if (!('operationId' in request)) throw new Error('operation required')
      calls.push(request.operationId)
      const existed = receipts.has(request.operationId)
      receipts.add(request.operationId)
      if (!existed) throw new Error('acknowledgement lost after durable admission')
      return 'original receipt'
    }
    await expect(new CreativePendingOperations(cache).run(input('first'), execute)).rejects.toThrow('acknowledgement lost')
    await expect(new CreativePendingOperations(cache).run(input('retry'), execute)).resolves.toBe('original receipt')
    expect(calls).toEqual(['first', 'first'])
    expect(receipts.size).toBe(1)
    await expect(new CreativePendingOperations(cache).run(input('intentional-new'), execute)).rejects.toThrow('acknowledgement lost')
    expect(receipts.size).toBe(2)
  })

  it('retains the receipt when admission succeeds but refreshing the view fails', async () => {
    const ledger = new CreativePendingOperations(storage()), ids: string[] = []
    const request = { type: 'createTask', operationId: 'first', projectId: 'parent', kind: 'chat', title: 'Chat' } as const
    await expect(ledger.run(request, async input => { ids.push((input as typeof request).operationId); throw new Error('snapshot failed') })).rejects.toThrow('snapshot failed')
    await ledger.run({ ...request, operationId: 'retry' }, async input => { ids.push((input as typeof request).operationId) })
    expect(ids).toEqual(['first', 'first'])
  })

  it('keeps the original identity if clearing the browser cache fails after acknowledgement', async () => {
    const cache = storage(), ids: string[] = []
    let failClear = true
    const ledger = new CreativePendingOperations({ ...cache, setItem: (key, value) => {
      if (value === '{}' && failClear) throw new Error('cache temporarily unavailable')
      cache.setItem(key, value)
    } })
    const request = { type: 'createSession', operationId: 'first', projectId: 'parent', title: 'Next conversation' } as const
    const execute = async (input: CreativeRequest) => { ids.push((input as typeof request).operationId); return 'receipt' }
    await expect(ledger.run(request, execute)).rejects.toThrow('cache temporarily unavailable')
    failClear = false
    await expect(ledger.run({ ...request, operationId: 'retry' }, execute)).resolves.toBe('receipt')
    expect(ids).toEqual(['first', 'first'])
  })
})
