import { describe, expect, it } from 'vitest'
import { TextSseDecoder } from './TextSseDecoder'

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`
const bytes = (value: string) => new TextEncoder().encode(value)

describe('text stream usage receipts', () => {
  it('retains the final 12, not the sum of cumulative 5 and 9 and 12', () => {
    const decoder = new TextSseDecoder()
    decoder.write(bytes(frame({ choices: [{ delta: { content: 'Hello ' } }], usage: { total_tokens: 5 } })))
    decoder.write(bytes(frame({ choices: [{ delta: { content: 'world' } }], usage: { total_tokens: 9 } })))
    decoder.write(bytes(frame({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12, secret: 999 } }) + 'data: [DONE]\n\n'))
    expect(decoder.finish()).toMatchObject({ choices: [{ message: { content: 'Hello world' } }], usage: { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 } })
    expect(decoder.getUsageSnapshot()).toEqual({ usage: { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 }, completeness: 'complete' })
  })
  it('preserves partial counters across an incomplete stream without claiming a final total', () => {
    const decoder = new TextSseDecoder()
    decoder.write(bytes(frame({ choices: [{ delta: { content: 'Partial' } }], usage: { total_tokens: 9 } })))
    expect(() => decoder.finish()).toThrow('incomplete')
    expect(decoder.getUsageSnapshot()).toEqual({ usage: { total_tokens: 9 }, completeness: 'partial' })
  })
  it('retains a final receipt even if the result body is unusable', () => {
    const decoder = new TextSseDecoder()
    decoder.write(bytes(frame({ choices: [], usage: { total_tokens: 7 } }) + 'data: [DONE]\n\n'))
    expect(() => decoder.finish()).toThrow('incomplete')
    expect(decoder.getUsageSnapshot()).toEqual({ usage: { total_tokens: 7 }, completeness: 'complete' })
  })
  it('handles split UTF-8 input and distinguishes zero from absent usage', () => {
    const decoder = new TextSseDecoder()
    const input = bytes(frame({ choices: [{ delta: { content: '镜头' } }] }) + frame({ choices: [], usage: { total_tokens: 0 } }) + 'data: [DONE]\n\n')
    for (const byte of input) decoder.write(new Uint8Array([byte]))
    expect(decoder.finish()).toMatchObject({ usage: { total_tokens: 0 } })
    expect(new TextSseDecoder().getUsageSnapshot()).toEqual({ completeness: 'partial' })
  })
})
