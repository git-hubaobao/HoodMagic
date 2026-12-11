import { describe, expect, it } from 'vitest'
import { ResponsesSseDecoder } from './ResponsesSseDecoder'

const encoder = new TextEncoder()
const terminal = 'data: ' + JSON.stringify({
  type: 'response.completed', response: { status: 'completed', output_text: 'answer' },
}) + '\n\n'
const optionalMarkers = [
  'data: [DONE]\n\n',
  'data:[DONE]\r\n\r\n',
  'data:   [DONE]  \r\n\r\n',
  'event: done\ndata: [DONE]\n\n',
  'data: \ndata: [DONE]\n\n',
]

const consumeUntilComplete = (chunks: readonly Uint8Array[]) => {
  const decoder = new ResponsesSseDecoder()
  for (const chunk of chunks) {
    decoder.write(chunk)
    if (decoder.isComplete()) return decoder.finish()
  }
  return decoder.finish()
}

describe('Responses terminal and optional DONE transport boundaries', () => {
  it.each(optionalMarkers)('accepts every two-chunk split of a completed response plus %j', marker => {
    const bytes = encoder.encode(terminal + marker)
    for (let split = 1; split < bytes.byteLength; split += 1) {
      expect(consumeUntilComplete([bytes.subarray(0, split), bytes.subarray(split)]), `split=${split}`)
        .toMatchObject({ output_text: 'answer', status: 'completed' })
    }
  })

  it.each([1, 2, 3, 7, 13])('accepts %i-byte chunks while honoring the first validated terminal', width => {
    const bytes = encoder.encode(terminal + optionalMarkers[0])
    const chunks = []
    for (let offset = 0; offset < bytes.byteLength; offset += width) chunks.push(bytes.subarray(offset, offset + width))
    expect(consumeUntilComplete(chunks)).toMatchObject({ output_text: 'answer', status: 'completed' })
  })

  it.each([
    'data: {"type":"response.output_text.delta","delta":"late"}\n\n',
    'data: {"type":"response.created"}\n\n',
    'data: [BOGUS]\n\n',
    'data: [DONE]garbage',
    'data: [DO ',
    'data: [DONE]\n\ndata: [DONE]\n\n',
    'data: [DONE]\n\ndata: [DO',
  ])('still rejects illegal data already received after completion: %j', suffix => {
    const decoder = new ResponsesSseDecoder()
    expect(() => {
      decoder.write(encoder.encode(terminal + suffix))
      decoder.finish()
    }).toThrowError(expect.objectContaining({ code: 'responses_stream_trailing_data' }))
  })
})
