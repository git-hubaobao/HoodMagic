import { describe, expect, it } from 'vitest'
import { withContentPublication } from './ContentPublicationGate'

describe('content publication / garbage collection barrier', () => {
  it('serializes publication against a sweep and supports nested operations', async () => {
    const calls: string[] = []
    let finish!: () => void
    const first = withContentPublication('/fixture/A', async () => {
      calls.push('publish-start')
      await withContentPublication('/fixture/A', async () => { calls.push('nested') })
      await new Promise<void>((resolve) => { finish = resolve })
      calls.push('publish-end')
    })
    const second = withContentPublication('/fixture/A', async () => { calls.push('sweep') })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual(['publish-start', 'nested'])
    finish(); await Promise.all([first, second])
    expect(calls).toEqual(['publish-start', 'nested', 'publish-end', 'sweep'])
  })
  it('releases after failure and allows independent workspace roots', async () => {
    await expect(withContentPublication('/fixture/A', async () => { throw new Error('failed') })).rejects.toThrow('failed')
    expect(await withContentPublication('/fixture/A', () => 2)).toBe(2)
    expect(await withContentPublication('/fixture/B', () => 3)).toBe(3)
  })
})
