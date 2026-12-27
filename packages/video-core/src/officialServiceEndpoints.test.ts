import { describe, expect, it } from 'vitest'
import { bailianServiceBaseUrl, isBailianAudioBaseUrl } from './officialServiceEndpoints'
describe('Bailian service address selection and reset', () => {
  it('switches images to the native API without replacing a workspace or rewriting an unknown root', () => {
    const workspace = 'https://workspace.cn-beijing.maas.aliyuncs.com'
    expect(bailianServiceBaseUrl(workspace + '/compatible-mode/v1', 'bailian.image')).toBe(workspace + '/api/v1')
    expect(bailianServiceBaseUrl('', 'bailian.image')).toBe('https://dashscope.aliyuncs.com/api/v1')
    expect(bailianServiceBaseUrl('https://relay.example/compatible-mode/v1', 'bailian.image')).toBe('https://relay.example/compatible-mode/v1')
  })
  it('selects the hosted speech root only for the main Beijing account', () => {
    expect(bailianServiceBaseUrl('https://dashscope.aliyuncs.com/api/v1', 'bailian.hosted-speech')).toBe('https://dashscope.aliyuncs.com/')
    const workspace = 'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1'
    expect(bailianServiceBaseUrl(workspace, 'bailian.hosted-speech')).toBe(workspace)
  })
  it('retains the workspace and region when choosing audio service', () => {
    expect(bailianServiceBaseUrl('https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', 'bailian.audio'))
      .toBe('https://workspace.cn-beijing.maas.aliyuncs.com/api/v1')
  })
  it.each(['workspace.cn-beijing.maas.aliyuncs.com', 'workspace.eu-central-1.maas.aliyuncs.com', 'dashscope-intl.aliyuncs.com'])('preserves %s for service switches and reset', host => {
    const text = `https://${host}/compatible-mode/v1`
    const video = bailianServiceBaseUrl(text, 'bailian.video')
    expect(video).toBe(`https://${host}/api/v1`)
    expect(bailianServiceBaseUrl(video, 'bailian.video')).toBe(video)
    expect(bailianServiceBaseUrl(video, 'bailian.text')).toBe(text)
  })
  it.each(['https://relay.example/prefix/v1', 'https://dashscope.aliyuncs.com/api/v1/tasks/task-1', 'https://dashscope.aliyuncs.com/api/v1?key=placeholder', 'https://dashscope.aliyuncs.com:444/api/v1'])('does not rewrite unreviewed input %s', value => {
    expect(bailianServiceBaseUrl(value, 'bailian.video')).toBe(value)
  })
})

describe('Bailian Audio and Music service contract', () => {
  it.each(['bailian.audio', 'bailian.music'])('routes new %s from the text preset to the accepted API root', scope => {
    for (const host of ['dashscope.aliyuncs.com', 'workspace.cn-beijing.maas.aliyuncs.com']) {
      const result = bailianServiceBaseUrl(`https://${host}/compatible-mode/v1`, scope)
      expect(result).toBe(`https://${host}/api/v1`)
      expect(isBailianAudioBaseUrl(new URL(result))).toBe(true)
      expect(isBailianAudioBaseUrl(new URL(`${result}/`))).toBe(true)
    }
  })
  it.each([
    'https://dashscope.aliyuncs.com',
    'https://dashscope.aliyuncs.com/v1',
    'https://dashscope.aliyuncs.com/compatible-mode/v1',
    'https://dashscope-intl.aliyuncs.com/api/v1',
    'https://workspace.eu-central-1.maas.aliyuncs.com/api/v1',
    'https://workspace.cn-beijing.maas.aliyuncs.com.evil.test/api/v1',
    'https://dashscope.aliyuncs.com/api/v1/services/audio/generation',
    'https://dashscope.aliyuncs.com:444/api/v1',
    'https://dashscope.aliyuncs.com/api/v1?key=test-placeholder',
    'https://user:password@dashscope.aliyuncs.com/api/v1',
    'http://dashscope.aliyuncs.com/api/v1',
  ])('rejects incompatible Audio/Music root %s', value => {
    expect(isBailianAudioBaseUrl(new URL(value))).toBe(false)
  })
})
