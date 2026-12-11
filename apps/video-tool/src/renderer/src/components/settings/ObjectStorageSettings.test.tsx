import { createDefaultObjectStorageConfig } from '@hoodmagic/storage'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { VideoToolApi } from '../../../../shared/video'
import { ObjectStorageSettings } from './ObjectStorageSettings'

describe('ObjectStorageSettings vendor forms', () => {
  it.each([
    ['aliyun-oss', 'Alibaba Cloud OSS'],
    ['volcengine-tos', 'Volcengine TOS'],
    ['tencent-cos', 'Tencent Cloud COS'],
  ] as const)('renders the %s connection form without retired registration controls', (vendor, label) => {
    const markup = renderToStaticMarkup(
      createElement(ObjectStorageSettings, {
        api: {} as VideoToolApi,
        initialConfig: { ...createDefaultObjectStorageConfig(), enabled: true, vendor },
        language: 'en',
        onSaved: () => undefined,
        onToast: () => undefined,
        onError: () => undefined,
      }),
    )
    expect(markup).toContain(label)
    expect(markup).toContain('New connection')
    expect(markup).toContain('Public HTTPS objects only')
    expect(markup).not.toContain('Seedance asset registration')
    expect(markup).not.toContain('Save registration')
    expect(markup).not.toContain('seedance-registration-panel')
    expect(markup).not.toContain('unsupported by the current runtime')
  })
})
