import { describe, expect, it } from 'vitest'
import { imageFailureMessage, safeImageFailureDetails } from './imageFailurePresentation'

describe('image failure presentation after persistence and restart', () => {
  it('localizes format rejection by code without claiming a network failure', () => {
    const error = { code: 'image_output_format_mismatch', message: 'SECRET' }
    expect(imageFailureMessage(error, 'zh')).toBe('图片生成未完成，请调整格式后重试。')
    expect(imageFailureMessage(error, 'en')).toBe('Image generation did not complete. Adjust the format and try again.')
    expect(imageFailureMessage(error, 'zh')).not.toContain('SECRET')
  })
  it('copies persisted four-stage facts for Chat and Canvas while stripping unexpected fields', () => {
    const parameterEvidence = {
      version: 1,
      stage: 'output',
      intent: { size: '1536x2048', quality: 'auto', n: 1, prompt: 'SECRET' },
      frozen: { size: '1536x2048', adapterId: 'openai.images', contractVersion: 1, key: 'SECRET' },
      sent: { size: '1536x2048', quality: 'auto', outputFormat: 'png', n: 1, finalEndpoint: 'SECRET' },
      response: { httpStatus: 200, returnedCount: 1, raw: 'SECRET' },
      outputs: [
        {
          outputIndex: 0,
          source: 'base64',
          width: 1312,
          height: 1199,
          format: 'png',
          status: 'rejected',
          bytes: 'SECRET',
        },
      ],
    }
    const error = { code: 'image_output_size_mismatch' }
    const chat = safeImageFailureDetails(error, JSON.parse(JSON.stringify(parameterEvidence)))
    const canvas = safeImageFailureDetails({ ...error, parameterEvidence })
    expect(chat).toBe(canvas)
    expect(chat).not.toContain('SECRET')
    expect(JSON.parse(chat).parameterEvidence).toMatchObject({
      intent: { size: '1536x2048' },
      frozen: { size: '1536x2048' },
      sent: { size: '1536x2048' },
      outputs: [{ outputIndex: 0, width: 1312, height: 1199, status: 'rejected' }],
    })
  })

  it.each([
    [1312, 1199],
    [1370, 1148],
    [768, 1024],
  ])('localizes decoded %s × %s without using provider prose', (actualWidth, actualHeight) => {
    const restored = JSON.parse(
      JSON.stringify({
        code: 'image_output_size_mismatch',
        message: 'https://private.invalid/?key=SECRET',
        outputSize: { expectedWidth: 1536, expectedHeight: 2048, actualWidth, actualHeight },
      }),
    )
    expect(imageFailureMessage(restored, 'zh')).not.toContain(`请求1536×2048，实际收到${actualWidth}×${actualHeight}`)
    expect(imageFailureMessage(restored, 'en')).not.toContain(
      `Requested 1536×2048; received ${actualWidth}×${actualHeight}`,
    )
    expect(imageFailureMessage(restored, 'zh')).not.toContain('SECRET')
  })

  it('keeps legacy errors without dimension facts readable without inventing dimensions', () => {
    const error = { code: 'image_output_size_mismatch', message: 'Old English failure.' }
    expect(imageFailureMessage(error, 'zh')).toContain('图片生成未完成')
    expect(imageFailureMessage(error, 'zh')).not.toContain('Old English')
    expect(imageFailureMessage(error, 'en')).not.toContain('Requested ')
  })

  it('copies only safe facts and exposes a selectable fallback, excluding injected raw diagnostics', () => {
    const error = {
      code: 'image_output_size_mismatch',
      message: 'SECRET',
      prompt: 'SECRET',
      requestSummary: { finalEndpoint: 'https://private.invalid/SECRET', model: 'SECRET' },
      outputSize: { expectedWidth: 1536, expectedHeight: 2048, actualWidth: 1312, actualHeight: 1199 },
    }
    expect(JSON.parse(safeImageFailureDetails(error))).toEqual({
      code: error.code,
      outputSize: { expectedWidth: 1536, expectedHeight: 2048, actualWidth: 1312, actualHeight: 1199 },
    })
    expect(
      JSON.parse(safeImageFailureDetails({ ...error, outputSize: { ...error.outputSize, path: 'SECRET' } })),
    ).toEqual({ code: error.code })
  })
})
