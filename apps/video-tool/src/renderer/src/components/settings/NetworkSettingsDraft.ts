import type {
  NetworkConfigurationDraft,
  NetworkConfigurationPublicDto,
} from '../../../../shared/ipc/networkConfiguration'

export type NetworkSettingsForm = Readonly<{
  mode: NetworkConfigurationPublicDto['mode']
  protocol: 'http' | 'https'
  host: string
  port: string
  authEnabled: boolean
  username: string
  password: string
  passwordAction: 'keep' | 'replace' | 'clear'
  hasSavedPassword: boolean
}>

export type NetworkSettingsDraftResult =
  | Readonly<{ ok: true; value: NetworkConfigurationDraft }>
  | Readonly<{ ok: false; code: 'network_manual_proxy_invalid' | 'network_proxy_password_required' }>

export const defaultNetworkSettingsForm = (): NetworkSettingsForm => ({
  mode: 'system',
  protocol: 'http',
  host: '',
  port: '',
  authEnabled: false,
  username: '',
  password: '',
  passwordAction: 'keep',
  hasSavedPassword: false,
})

export const networkSettingsFormFromPublicDto = (
  configuration: NetworkConfigurationPublicDto,
): NetworkSettingsForm => ({
  ...defaultNetworkSettingsForm(),
  mode: configuration.mode,
  ...(configuration.manualProxy
    ? {
        protocol: configuration.manualProxy.protocol,
        host: configuration.manualProxy.host,
        port: String(configuration.manualProxy.port),
        authEnabled: configuration.manualProxy.authEnabled,
        username: configuration.manualProxy.username ?? '',
        hasSavedPassword: configuration.manualProxy.hasSavedPassword,
        passwordAction: configuration.manualProxy.hasSavedPassword ? 'keep' : 'replace',
      }
    : {}),
})

export const defaultNetworkSettingsDto = (): NetworkConfigurationPublicDto => ({
  version: 1,
  mode: 'system',
  revision: 0,
})

export const buildNetworkConfigurationDraft = (
  form: NetworkSettingsForm,
  expectedRevision: number,
): NetworkSettingsDraftResult => {
  if (form.mode !== 'manual') {
    return {
      ok: true,
      value: {
        version: 1,
        mode: form.mode,
        expectedRevision,
      },
    }
  }

  const port = Number(form.port)
  if (!form.host.trim() || !Number.isSafeInteger(port) || port < 1 || port > 65535) {
    return { ok: false, code: 'network_manual_proxy_invalid' }
  }

  if (form.authEnabled && !form.hasSavedPassword && form.passwordAction !== 'replace') {
    return { ok: false, code: 'network_proxy_password_required' }
  }

  const manualProxy: NonNullable<NetworkConfigurationDraft['manualProxy']> = {
    protocol: form.protocol,
    host: form.host.trim(),
    port,
    authEnabled: form.authEnabled,
    ...(form.username.trim() ? { username: form.username.trim() } : {}),
    ...(form.authEnabled && form.passwordAction === 'replace'
      ? { passwordAction: 'replace' as const, password: form.password }
      : form.passwordAction === 'clear'
        ? { passwordAction: 'clear' as const }
        : { passwordAction: 'keep' as const }),
  }

  if (form.authEnabled && form.passwordAction === 'replace' && !form.password) {
    return { ok: false, code: 'network_proxy_password_required' }
  }

  return {
    ok: true,
    value: {
      version: 1,
      mode: 'manual',
      expectedRevision,
      manualProxy,
    },
  }
}

export const networkSettingsFormEquals = (left: NetworkSettingsForm, right: NetworkSettingsForm): boolean =>
  left.mode === right.mode &&
  left.protocol === right.protocol &&
  left.host === right.host &&
  left.port === right.port &&
  left.authEnabled === right.authEnabled &&
  left.username === right.username &&
  left.password === right.password &&
  left.passwordAction === right.passwordAction &&
  left.hasSavedPassword === right.hasSavedPassword

export const shouldAcceptNetworkTestResult = (
  input: Readonly<{
    activeTestId: string | undefined
    activeDraftVersion: number | undefined
    activeProviderInstallationId: string | undefined
    result: Readonly<{ testId: string; draftRevision: number }>
    currentDraftVersion: number
    currentProviderInstallationId: string | undefined
  }>,
): boolean =>
  input.activeTestId === input.result.testId &&
  input.activeDraftVersion === input.result.draftRevision &&
  input.currentDraftVersion === input.result.draftRevision &&
  input.activeProviderInstallationId === input.currentProviderInstallationId
