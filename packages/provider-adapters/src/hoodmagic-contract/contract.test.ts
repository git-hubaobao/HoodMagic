import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import videoCancelSucceeded from '../../../../contracts/hoodmagic/2026-07-28/samples/video.cancel.succeeded.json'
import videoCreateSucceeded from '../../../../contracts/hoodmagic/2026-07-28/samples/video.create.succeeded.json'
import videoGetFailed from '../../../../contracts/hoodmagic/2026-07-28/samples/video.get.failed.json'
import videoGetQueued from '../../../../contracts/hoodmagic/2026-07-28/samples/video.get.queued.json'
import videoGetRunning from '../../../../contracts/hoodmagic/2026-07-28/samples/video.get.running.json'
import videoGetSucceeded from '../../../../contracts/hoodmagic/2026-07-28/samples/video.get.succeeded.json'
import {
  ContractDecodeError,
  decodeVideoCancelResponse,
  decodeVideoCreateResponse,
  decodeVideoTaskResponse,
  HOODMAGIC_DOCUMENTATION_CAPTURE,
  mapProviderError,
  mapVideoTaskWire,
} from './index'

describe('Historical generic video decoder fixtures', () => {
  it('decodes the synthetic video create and lifecycle examples', () => {
    expect(decodeVideoCreateResponse(videoCreateSucceeded)).toMatchObject({
      taskId: '<TASK_ID_1>',
      variant: 'seedance',
    })

    expect(mapVideoTaskWire(decodeVideoTaskResponse(videoGetQueued))).toMatchObject({
      providerTaskId: '<TASK_ID_1>',
      status: 'queued',
      rawStatus: 'queued',
    })
    expect(mapVideoTaskWire(decodeVideoTaskResponse(videoGetRunning))).toMatchObject({
      providerTaskId: '<TASK_ID_1>',
      status: 'running',
      rawStatus: 'IN_PROGRESS',
    })
    expect(mapVideoTaskWire(decodeVideoTaskResponse(videoGetSucceeded))).toMatchObject({
      providerTaskId: '<TASK_ID_1>',
      status: 'succeeded',
      videoUrl: 'https://media.example.test/video/<TASK_ID_1>.mp4',
    })
    expect(mapVideoTaskWire(decodeVideoTaskResponse(videoGetFailed))).toMatchObject({
      providerTaskId: '<TASK_ID_1>',
      status: 'failed',
      error: {
        providerCode: 'OutputVideoSensitiveContentDetected',
        message: 'The request failed because the output video may contain sensitive information.',
      },
    })
    expect(mapVideoTaskWire(decodeVideoCancelResponse(videoCancelSucceeded))).toMatchObject({
      providerTaskId: '<TASK_ID_1>',
      status: 'cancelled',
    })
  })


})

describe('HoodMagic contract evidence identity', () => {
  it('matches every local fixture specification byte hash', () => {
    for (const [name, expectedHash] of Object.entries(HOODMAGIC_DOCUMENTATION_CAPTURE.sourceDocumentSha256)) {
      const source = readFileSync(new URL(`../../../../contracts/hoodmagic/2026-07-28/source/${name}`, import.meta.url))
      expect(createHash('sha256').update(source).digest('hex')).toBe(expectedHash)
    }
  })

  it('records missing OpenAPI evidence instead of inventing a hash', () => {
    expect(HOODMAGIC_DOCUMENTATION_CAPTURE).toMatchObject({
      provider: 'hoodmagic',
      contractVersion: 'docs-2026-07-28',
      openApiSha256: null,
      openApiUnavailableReason: 'http_404',
    })
  })
})

describe('HoodMagic fail-closed wire policy', () => {
  it('rejects missing video identities with a structured path', () => {
    expect(() => decodeVideoCreateResponse({})).toThrowError(ContractDecodeError)
    expect(() => decodeVideoCreateResponse({})).toThrowError(/task_id/)


  })

  it('keeps terminal success decodable while an output locator propagates', () => {
    const missingOutput = structuredClone(videoGetSucceeded) as Record<string, unknown>
    const data = missingOutput.data as Record<string, unknown>
    const nested = data.data as Record<string, unknown>
    nested.content = {}

    expect(mapVideoTaskWire(decodeVideoTaskResponse(missingOutput))).toMatchObject({ status: 'succeeded' })
    expect(mapVideoTaskWire(decodeVideoTaskResponse(missingOutput))).not.toHaveProperty('videoUrl')

    nested.content = { video_url: 42 }
    expect(() => decodeVideoTaskResponse(missingOutput)).toThrowError(/video_url/)
  })

  it('preserves an unknown status without treating it as success', () => {
    const unknownStatus = structuredClone(videoGetRunning) as Record<string, unknown>
    ;(unknownStatus.data as Record<string, unknown>).status = 'WAITING_FOR_REVIEW'
    const mapped = mapVideoTaskWire(decodeVideoTaskResponse(unknownStatus))

    expect(mapped.status).toBe('unknown')
    expect(mapped.rawStatus).toBe('WAITING_FOR_REVIEW')
    expect(mapped).not.toHaveProperty('raw')
  })

  it('maps provider errors to stable codes without retaining the raw body', () => {
    const mapped = mapProviderError(
      {
        error: {
          code: 'TooManyRequests',
          message: 'request throttled',
        },
        request_id: '<REQUEST_ID_1>',
        authorization: 'must-not-survive',
      },
      { httpStatus: 429 },
    )

    expect(mapped).toEqual({
      code: 'hoodmagic_rate_limited',
      message: 'request throttled',
      providerCode: 'TooManyRequests',
      requestId: '<REQUEST_ID_1>',
      httpStatus: 429,
    })
    expect(mapped).not.toHaveProperty('raw')
  })

})
