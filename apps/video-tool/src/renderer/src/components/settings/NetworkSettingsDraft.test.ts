import { describe, expect, it } from 'vitest'

import {
  buildNetworkConfigurationDraft,
  defaultNetworkSettingsForm,
  networkSettingsFormFromPublicDto,
  shouldAcceptNetworkTestResult,
} from './NetworkSettingsDraft'

describe('network settings draft contract', () => {
  it('defaults to system routing and projects only the public proxy fields', () => {
    const form = networkSettingsFormFromPublicDto({
      version: 1,
      mode: 'manual',
      revision: 4,
      manualProxy: {
        protocol: 'https',
        host: '127.0.0.1',
        port: 8443,
        authEnabled: true,
        hasSavedPassword: true,
        username: 'proxy-user',
      },
    })

    expect(defaultNetworkSettingsForm().mode).toBe('system')
    expect(form).toMatchObject({
      mode: 'manual',
      protocol: 'https',
      host: '127.0.0.1',
      port: '8443',
      hasSavedPassword: true,
      password: '',
      passwordAction: 'keep',
    })
    expect(JSON.stringify(form)).not.toContain('passwordValue')
  })

  it('keeps the saved password when the renderer sends the keep action', () => {
    const form = {
      ...defaultNetworkSettingsForm(),
      mode: 'manual' as const,
      host: 'proxy.example',
      port: '8080',
      authEnabled: true,
      username: 'user',
      hasSavedPassword: true,
      passwordAction: 'keep' as const,
    }

    const result = buildNetworkConfigurationDraft(form, 5)

    expect(result).toEqual({
      ok: true,
      value: {
        version: 1,
        mode: 'manual',
        expectedRevision: 5,
        manualProxy: {
          protocol: 'http',
          host: 'proxy.example',
          port: 8080,
          authEnabled: true,
          username: 'user',
          passwordAction: 'keep',
        },
      },
    })
    expect(JSON.stringify(result)).not.toContain('fixture-secret')
  })

  it('requires a valid port and an explicit replacement password for new authentication', () => {
    const invalidPort = buildNetworkConfigurationDraft(
      {
        ...defaultNetworkSettingsForm(),
        mode: 'manual',
        host: '127.0.0.1',
        port: '0',
      },
      0,
    )
    const missingPassword = buildNetworkConfigurationDraft(
      {
        ...defaultNetworkSettingsForm(),
        mode: 'manual',
        host: '127.0.0.1',
        port: '8080',
        authEnabled: true,
      },
      0,
    )

    expect(invalidPort).toEqual({ ok: false, code: 'network_manual_proxy_invalid' })
    expect(missingPassword).toEqual({ ok: false, code: 'network_proxy_password_required' })
  })

  it('drops a late result after the draft or target changes', () => {
    const result = { testId: 'test-1', draftRevision: 2 }

    expect(
      shouldAcceptNetworkTestResult({
        activeTestId: 'test-1',
        activeDraftVersion: 2,
        activeProviderInstallationId: 'provider-a',
        result,
        currentDraftVersion: 2,
        currentProviderInstallationId: 'provider-a',
      }),
    ).toBe(true)
    expect(
      shouldAcceptNetworkTestResult({
        activeTestId: 'test-1',
        activeDraftVersion: 2,
        activeProviderInstallationId: 'provider-a',
        result,
        currentDraftVersion: 3,
        currentProviderInstallationId: 'provider-a',
      }),
    ).toBe(false)
    expect(
      shouldAcceptNetworkTestResult({
        activeTestId: 'test-1',
        activeDraftVersion: 2,
        activeProviderInstallationId: 'provider-a',
        result,
        currentDraftVersion: 2,
        currentProviderInstallationId: 'provider-b',
      }),
    ).toBe(false)
  })
})
