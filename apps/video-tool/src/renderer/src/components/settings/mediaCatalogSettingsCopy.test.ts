import { describe, expect, it } from 'vitest'
import { getMediaCatalogCopy } from './mediaCatalogSettingsCopy'

describe('media catalog text execution status copy', () => {
  it.each(['zh', 'en'] as const)('limits the verified compatibility label to text protocol execution in %s', (language) => {
    const copy = getMediaCatalogCopy(language)

    expect(copy.compatibleTextVerified).toMatch(
      language === 'zh' ? /文本协议执行已验证/ : /text protocol execution verified/i,
    )
    expect(copy.compatibleTextVerified).not.toMatch(/图片|视觉|视频|音频|image|vision|video|audio/i)
    expect(copy.compatibleTextVerified).not.toBe(copy.compatibleTextUnverified)
  })

  it.each(['zh', 'en'] as const)('limits a succeeded execution to the text protocol in %s', (language) => {
    const copy = getMediaCatalogCopy(language)

    expect(copy.textExecutionStates.succeeded).toMatch(
      language === 'zh' ? /文本协议执行成功/ : /text protocol execution succeeded/i,
    )
    expect(copy.textExecutionStates.succeeded).not.toMatch(/图片|视觉|视频|音频|image|vision|video|audio/i)
    expect(copy.textExecutionStates.succeeded).not.toBe(copy.textExecutionStates.unverified)
    expect(copy.textExecutionStates.succeeded).not.toBe(copy.textExecutionStates.failed)
  })
})
