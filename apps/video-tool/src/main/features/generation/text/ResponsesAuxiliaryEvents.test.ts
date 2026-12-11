import { describe, expect, it } from 'vitest'
import { ResponsesSseDecoder } from './ResponsesSseDecoder'

const arkAdapter = 'volcengine.ark-chat-completions'
const auxiliaryEvents = [
  { type: 'response.code_interpreter_call.interpreting', adapterId: 'openai.chat-completions' },
  { type: 'response.code_interpreter_call.completed', adapterId: 'openai.chat-completions' },
  { type: 'response.output_text.annotation.added', adapterId: 'openai.chat-completions' },
  { type: 'response.image_process_call.progressing', adapterId: arkAdapter },
  { type: 'response.mcp_approval_request', adapterId: arkAdapter },
] as const
const auxiliaryFrame = (type: string) => ({
  type,
  delta: 'private auxiliary text',
  annotation: { type: 'url_citation', title: 'private annotation', url: 'https://private.example.test/' },
  function_mcp_approval_request: { type: 'mcp_approval_request', arguments: 'private tool arguments' },
  action: { type: 'private tool action', result_image_url: 'https://private.example.test/result.png' },
})
const write = (decoder: ResponsesSseDecoder, payload: unknown) =>
  decoder.write(new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`))

describe('documented Responses auxiliary event compatibility', () => {
  it.each(auxiliaryEvents)('accepts $type without publishing auxiliary content', ({ type, adapterId }) => {
    const decoder = new ResponsesSseDecoder(adapterId)
    write(decoder, auxiliaryFrame(type))
    expect(decoder.getProgressSnapshot()).toEqual({ eventCount: 1, terminal: false, sawText: false })
    write(decoder, { type: 'response.completed', response: { status: 'completed', output_text: 'answer' } })
    const result = decoder.finish()
    expect(result).toMatchObject({ output_text: 'answer' })
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it.each(['response.image_process_call.progressing', 'response.mcp_approval_request'])(
    'does not open the Ark-specific %s event on another adapter',
    type => {
      expect(() => write(new ResponsesSseDecoder('openai.chat-completions'), auxiliaryFrame(type)))
        .toThrowError(expect.objectContaining({ code: 'responses_stream_unknown_event' }))
    },
  )

  it.each([
    { label: 'empty', output: [] },
    { label: 'tool-only', output: [{ type: 'function_call', arguments: 'private tool arguments' }] },
  ])(
    'still rejects a $label completed result with no visible message',
    ({ output }) => {
      const decoder = new ResponsesSseDecoder(arkAdapter)
      for (const event of auxiliaryEvents) write(decoder, auxiliaryFrame(event.type))
      expect(() => write(decoder, { type: 'response.completed', response: { status: 'completed', output } }))
        .toThrowError(expect.objectContaining({ code: 'responses_no_visible_content' }))
      expect(() => decoder.finish()).toThrow()
    },
  )
})
