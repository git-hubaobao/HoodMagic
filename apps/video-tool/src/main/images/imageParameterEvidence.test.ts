import { describe, expect, it } from 'vitest'
import type { ImageParameterEvidence } from '@hoodmagic/image-core'
import type { Image2RequestSummary } from '@hoodmagic/provider-adapters'
import { withImageRequestEvidence } from './imageParameterEvidence'

describe('durable image wire evidence on HTTP errors', () => {
  it.each([false, true])('retains the actual transport before a narrowed error summary (native=%s)', (native) => {
    const initial: ImageParameterEvidence = {
      version: 1,
      intent: { size: '1536x2048' },
      frozen: { size: '1536x2048' },
      stage: 'prepared',
      outputs: [],
    }
    const summary: Image2RequestSummary = {
      model: native ? 'gemini-3-pro-image-preview' : 'gpt-image-2',
      size: '1536x2048',
      n: 1,
      quality: 'not_sent',
      outputFormat: 'not_sent',
      responseFormat: 'not_sent',
      ...(native ? { nativeImageConfig: { aspectRatio: '3:4', imageSize: '2K' } } : {}),
      transport: {
        encoding: 'json',
        imageCount: 0,
        hasMask: false,
        size: native ? 'not_sent' : '1536x2048',
        quality: 'not_sent',
        outputFormat: 'not_sent',
        responseFormat: 'not_sent',
        fieldNames: native ? ['contents', 'generationConfig'] : ['model', 'prompt', 'size', 'n'],
      },
    }
    const request = withImageRequestEvidence(initial, summary)
    const error = withImageRequestEvidence(request, {
      model: summary.model,
      size: '1536x2048',
      n: 1,
      quality: 'not_sent',
      outputFormat: 'not_sent',
      responseFormat: 'not_sent',
      httpStatus: 404,
    })
    expect(error.transport).toEqual(request.transport)
    expect(error.sent).toEqual(request.sent)
    expect(error.response?.httpStatus).toBe(404)
    expect(error.stage).toBe('response')
    expect(JSON.stringify(error)).not.toContain('finalEndpoint')
  })
})
