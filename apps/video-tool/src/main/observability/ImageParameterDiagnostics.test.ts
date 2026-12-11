import type { ImageTaskEvent } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'
import { imageParameterDiagnosticRecords } from './ImageParameterDiagnostics'
import { createLogRecord, serializeLogRecord } from './StructuredLogRecord'

describe('image parameter diagnostics', () => {
  it('keeps every output index and four stages while stripping unapproved values before existing log export', () => {
    const event = {
      type: 'failed',
      task: {
        id: 'task-local-1',
        status: 'failed',
        request: { origin: { kind: 'chat' }, prompt: 'PRIVATE_PROMPT' },
        parameterEvidence: {
          version: 1,
          stage: 'output',
          intent: { size: '1536x2048', prompt: 'PRIVATE_PROMPT' },
          frozen: { size: '1536x2048', adapterId: 'openai.images', contractVersion: 1 },
          sent: { size: '1536x2048', finalEndpoint: 'https://private.invalid/key', apiKey: 'PRIVATE_KEY' },
          response: { httpStatus: 200, requestId: 'req_safe', raw: 'PRIVATE_RESPONSE' },
          outputs: Array.from({ length: 10 }, (_, outputIndex) => ({
            outputIndex,
            source: 'base64',
            status: 'rejected',
            width: 1312,
            height: 1199,
            format: 'png',
            bytes: 'PRIVATE_BYTES',
          })),
        },
      },
    } as unknown as ImageTaskEvent
    const records = imageParameterDiagnosticRecords(event)
    expect(records).toHaveLength(11)
    expect(records[0]?.fields).toMatchObject({ sent: { size: '1536x2048' }, response: { httpStatus: 200 } })
    expect(records[10]?.fields).toMatchObject({ outputIndex: 9, width: 1312, height: 1199 })
    const serialized = records
      .map((record) => serializeLogRecord(createLogRecord(record, '2026-09-10T00:00:00Z')))
      .join('')
    expect(serialized).not.toMatch(/PRIVATE_|private.invalid|finalEndpoint|apiKey/u)
    expect(serialized).toContain('1536x2048')
    expect(imageParameterDiagnosticRecords({ ...event, type: 'updated' })).toEqual([])
  })
})
