import { describe, expect, it } from 'vitest'
import { sanitizeImageParameterEvidence } from './imageParameterEvidence'

describe('parameter evidence whitelist', () => {
  it('retains numeric request/decoder facts and strips secrets at every level', () => {
    const secret = 'https://private.example/token?secret=123'
    const result = sanitizeImageParameterEvidence({
      version: 1,
      stage: 'output',
      prompt: secret,
      intent: { size: '1536x2048', quality: 'auto', n: 2, prompt: secret },
      frozen: { size: '1536x2048', adapterId: 'openai.images', contractVersion: 1, credential: secret },
      sent: { size: '1536x2048', outputFormat: 'png', finalEndpoint: secret, referenceImageNames: [secret] },
      transport: {
        encoding: 'multipart',
        size: '1344x2016',
        imageCount: 2,
        hasMask: true,
        fieldNames: ['image[]', 'mask', 'size', secret],
        body: secret,
      },
      response: {
        httpStatus: 200,
        requestId: secret,
        raw: secret,
        returnedCount: 2,
        declaredSize: '1254x1254',
        declaredQuality: secret,
        imageFields: ['b64_json', secret],
      },
      outputs: [
        {
          outputIndex: 0,
          width: 1312,
          height: 1199,
          format: 'png',
          source: 'base64',
          status: 'rejected',
          bytes: secret,
        },
        { outputIndex: 1, width: 1536, height: 2048, format: 'png', source: 'url', status: 'accepted', url: secret },
      ],
    })
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(result?.outputs).toHaveLength(2)
    expect(result?.sent).toEqual({ size: '1536x2048', outputFormat: 'png' })
    expect(result?.transport).toEqual({
      encoding: 'multipart',
      size: '1344x2016',
      imageCount: 2,
      hasMask: true,
      fieldNames: ['image[]', 'mask', 'size'],
    })
    expect(result?.response).toEqual({
      httpStatus: 200,
      returnedCount: 2,
      declaredSize: '1254x1254',
      imageFields: ['b64_json'],
    })
    expect(sanitizeImageParameterEvidence(JSON.parse(JSON.stringify(result)))).toEqual(result)
  })
})
