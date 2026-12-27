import { describe, expect, it } from 'vitest'
import { getVideoOperationAvailability, getReviewedVideoModelCapabilities } from '@hoodmagic/video-core'
import { projectVideoOperations } from './videoOperationProjection'

describe('video input operations remain independent from output-tail flags', () => {
  it.each(['doubao-seedance-1-5-Pro-251215', 'doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628'])(
    'keeps %s output tails while advertising only supported input modes', upstreamModel => {
      const capabilityValues = getReviewedVideoModelCapabilities(upstreamModel)!
      expect(capabilityValues.supportsLastFrame).toBe(true)
      expect(projectVideoOperations({ contractVersion:1, adapterId: 'volcengine.seedance', upstreamModel, capabilityValues }, 'volcengine'))
        .toMatchObject({ reference: upstreamModel.includes('1-5') ? 'unsupported' : 'ready', first_frame: 'unsupported', first_last_frame: 'unsupported', last_frame: 'unsupported' })
      expect(Object.fromEntries((['text_only','first_frame','first_last_frame','last_frame'] as const).map(mode => [mode,getVideoOperationAvailability(upstreamModel,mode)])))
        .toMatchObject({ text_only: 'ready', first_frame: 'ready', first_last_frame: 'ready', last_frame: 'unsupported' })
    },
  )
  it('does not promote an unknown official Seedance contract using a legacy output flag', () => {
    expect(projectVideoOperations({ contractVersion:1, adapterId: 'volcengine.seedance', upstreamModel: 'doubao-seedance-1-5-pro-251215',
      capabilityValues: { supportsLastFrame: true } }, 'volcengine').last_frame).toBe('unsupported')
    expect(getVideoOperationAvailability('doubao-seedance-1-5-pro-251215','last_frame')).toBe('unintegrated')
  })
  it('preserves H3 tail-image input despite its absent output-tail capability', () => {
    expect(projectVideoOperations({ contractVersion:1, adapterId: 'minimax.h3', upstreamModel: 'MiniMax-H3',
      capabilityValues: getReviewedVideoModelCapabilities('MiniMax-H3')! }, 'minimax').last_frame).toBe('unsupported')
    expect(getVideoOperationAvailability('MiniMax-H3','last_frame')).toBe('ready')
  })
})
