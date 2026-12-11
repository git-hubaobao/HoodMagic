import { describe, expect, it } from 'vitest'

import {
  matchesWorkflowProviderModelIdentity,
  matchesWorkflowVideoModelIdentity,
  normalizeVideoNodeParameters,
  type MediaVideoModelUiCapabilities,
} from './mediaModelCapabilities'

describe('matchesWorkflowVideoModelIdentity', () => {
  it('uses only V5 model identity for configured nodes and provider identity for legacy nodes', () => {
    const hoodmagic = { id: 'shared-id', model: 'shared-upstream', provider: 'hoodmagic' as const }
    const volcengine = { ...hoodmagic, provider: 'volcengine' as const }

    expect(
      matchesWorkflowVideoModelIdentity(
        { modelConfigId: 'shared-id', model: 'shared-upstream', provider: 'hoodmagic' },
        hoodmagic,
      ),
    ).toBe(true)
    expect(
      matchesWorkflowVideoModelIdentity(
        { modelConfigId: 'shared-id', model: 'shared-upstream', provider: 'hoodmagic' },
        volcengine,
      ),
    ).toBe(true)
    expect(matchesWorkflowVideoModelIdentity({ model: 'shared-upstream', provider: 'hoodmagic' }, hoodmagic)).toBe(true)
    expect(matchesWorkflowVideoModelIdentity({ model: 'shared-upstream', provider: 'hoodmagic' }, volcengine)).toBe(
      false,
    )
    expect(
      matchesWorkflowVideoModelIdentity(
        { modelConfigId: '', model: 'shared-upstream', provider: 'hoodmagic' },
        hoodmagic,
      ),
    ).toBe(false)
  })
})

describe('matchesWorkflowProviderModelIdentity', () => {
  const candidate = {
    id: 'reviewed-config',
    providerId: 'legacy-provider',
    model: 'legacy-model',
  }

  it('uses an explicit modelConfigId without falling back to legacy display fields', () => {
    expect(
      matchesWorkflowProviderModelIdentity(
        { modelConfigId: 'reviewed-config', providerId: 'other-provider', model: 'other-model' },
        candidate,
      ),
    ).toBe(true)
    expect(
      matchesWorkflowProviderModelIdentity(
        { modelConfigId: 'unknown-config', providerId: 'legacy-provider', model: 'legacy-model' },
        candidate,
      ),
    ).toBe(false)
    expect(
      matchesWorkflowProviderModelIdentity(
        { modelConfigId: '', providerId: 'legacy-provider', model: 'legacy-model' },
        candidate,
      ),
    ).toBe(false)
  })

  it('allows legacy matching only when modelConfigId is absent', () => {
    expect(
      matchesWorkflowProviderModelIdentity({ providerId: 'legacy-provider', model: 'legacy-model' }, candidate),
    ).toBe(true)
  })
})

describe('normalizeVideoNodeParameters', () => {
  const capabilities: MediaVideoModelUiCapabilities = {
    supportedResolutions: ['480p', '720p'],
    supportedRatios: ['16:9', '9:16'],
    durationMin: 4,
    durationMax: 15,
    allowSmartDuration: true,
    supportsAudio: true,
    supportsWebSearch: true,
    supportsLastFrame: true,
    supportsOmniReference: false,
    supportsFirstFrame: false,
    supportsFirstLastFrame: false,
  }

  it('keeps already supported parameters unchanged', () => {
    expect(
      normalizeVideoNodeParameters(capabilities, {
        resolution: '720p',
        ratio: '9:16',
        duration: 8,
        generateAudio: true,
        enableWebSearch: true,
        returnLastFrame: true,
      }),
    ).toEqual({
      resolution: '720p',
      ratio: '9:16',
      duration: 8,
      generateAudio: true,
      enableWebSearch: true,
      returnLastFrame: true,
    })
  })

  it('falls back enum values, clamps integer duration, and disables unsupported features', () => {
    expect(
      normalizeVideoNodeParameters(
        { ...capabilities, supportsAudio: false, supportsWebSearch: false, supportsLastFrame: false },
        {
          resolution: '1080p',
          ratio: '1:1',
          duration: 99.4,
          generateAudio: true,
          enableWebSearch: true,
          returnLastFrame: true,
        },
      ),
    ).toEqual({
      resolution: '480p',
      ratio: '16:9',
      duration: 15,
      generateAudio: false,
      enableWebSearch: false,
      returnLastFrame: false,
    })
  })

  it('retains smart duration only for models that support it', () => {
    const current = {
      resolution: '720p' as const,
      ratio: '16:9' as const,
      duration: -1,
      generateAudio: false,
      enableWebSearch: false,
      returnLastFrame: false,
    }

    expect(normalizeVideoNodeParameters(capabilities, current).duration).toBe(-1)
    expect(normalizeVideoNodeParameters({ ...capabilities, allowSmartDuration: false }, current).duration).toBe(4)
  })

  it('normalizes non-finite duration and retains enum values for an empty catalog list', () => {
    expect(
      normalizeVideoNodeParameters(
        {
          ...capabilities,
          supportedResolutions: [],
          supportedRatios: [],
        },
        {
          resolution: '1080p',
          ratio: '21:9',
          duration: Number.NaN,
          generateAudio: false,
          enableWebSearch: false,
          returnLastFrame: false,
        },
      ),
    ).toEqual({
      resolution: '1080p',
      ratio: '21:9',
      duration: 4,
      generateAudio: false,
      enableWebSearch: false,
      returnLastFrame: false,
    })
  })
})
