import { expect, it } from 'vitest'
import { minimaxVoiceOptions, publishVoiceResources } from './VoiceResourceCatalog'

it('preserves custom labels and kind even when a custom voice reuses a system id', () => {
  publishVoiceResources('custom-label-account', [
    {
      providerConnectionId: 'custom-label-account',
      voiceId: 'male-qn-qingse',
      label: 'My own voice',
      kind: 'cloned',
      state: 'ready',
      enabled: true,
    },
  ])
  expect(minimaxVoiceOptions('custom-label-account')).toEqual([
    { value: 'male-qn-qingse', label: 'My own voice', kind: 'cloned' },
  ])
  expect(minimaxVoiceOptions('unconfigured-account').every((option) => option.kind === 'system')).toBe(true)
  expect(minimaxVoiceOptions('another-account').find((option) => option.value === 'male-qn-qingse')?.label).not.toBe(
    'My own voice',
  )
})
