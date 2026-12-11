import type { InterfaceLanguage } from '@hoodmagic/storage'
import { Eye, EyeOff, Globe2, RefreshCw, TestTube2, XCircle } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { NetworkTestResult } from '../../../../shared/ipc/networkConfiguration'
import type { VideoToolApi } from '../../../../shared/video'
import { getCopy } from '../../i18n'
import { SelectMenu } from '../SelectMenu'
import {
  buildNetworkConfigurationDraft,
  defaultNetworkSettingsForm,
  type NetworkSettingsForm,
  networkSettingsFormEquals,
  networkSettingsFormFromPublicDto,
  shouldAcceptNetworkTestResult,
} from './NetworkSettingsDraft'
import { networkSettingsErrorCode, networkSettingsErrorMessage } from './networkSettingsErrors'
import { useSettingsDraftSession, useSettingsDraftStatus } from './SettingsDraftContext'
import { SettingsSaveButton, type SettingsSaveState } from './SettingsSaveButton'

type NetworkSettingsPanelProps = Readonly<{
  api: VideoToolApi
  language: InterfaceLanguage
  enabled?: boolean
  onReturnToProviderSettings?(): void
  onToast(message: string, eventId?: string, kind?: 'info' | 'success'): void
  onError(message: string): void
}>

type CachedNetworkSettings = {
  draft: NetworkSettingsForm
  baseline: NetworkSettingsForm
  revision: number
  loaded: boolean
  providerInstallationId?: string | undefined
  useSavedProviderCredential: boolean
}

type ActiveNetworkTest = Readonly<{
  testId: string
  draftVersion: number
  providerInstallationId?: string
}>

const NETWORK_DRAFT_CACHE_KEY = 'network-settings-draft'

const createTestId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `network-test-${Date.now()}-${Math.random().toString(36).slice(2)}`

const createInitialCache = (): CachedNetworkSettings => {
  const form = defaultNetworkSettingsForm()
  return {
    draft: form,
    baseline: form,
    revision: 0,
    loaded: false,
    useSavedProviderCredential: false,
  }
}

/** Bound only reads and disposable tests. A pending save must remain owned by Main. */
const withNetworkSettingsDeadline = <T,>(operation: Promise<T>, timeoutMs = 10_000): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network_timeout')), timeoutMs)
    operation.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })

const testAuthentication = (
  result: NetworkTestResult,
  copy: ReturnType<typeof getCopy>['settings']['network'],
): string => {
  return result.status === 'passed' && result.authentication === 'accepted'
      ? copy.authenticationAccepted
      : result.status === 'passed' && result.authentication === 'rejected'
        ? copy.authenticationRejected
        : copy.authenticationNotChecked
}
const testDirectory = (
  result: NetworkTestResult,
  copy: ReturnType<typeof getCopy>['settings']['network'],
): string =>
  result.status === 'passed' && result.directory === 'valid'
      ? copy.directoryValid
      : result.status === 'passed' && result.directory === 'not_available'
        ? copy.directoryUnavailable
        : result.status === 'passed' && result.directory === 'invalid'
          ? copy.directoryInvalid
          : copy.directoryNotChecked

export function NetworkSettingsPanel({
  api,
  language,
  enabled = true,
  onReturnToProviderSettings,
  onError,
}: NetworkSettingsPanelProps): JSX.Element {
  const t = getCopy(language).settings.network
  const draftSession = useSettingsDraftSession()
  const cacheRef = useRef(
    draftSession?.cache<CachedNetworkSettings>(NETWORK_DRAFT_CACHE_KEY, createInitialCache, (cache) => {
      cache.draft = defaultNetworkSettingsForm()
      cache.baseline = defaultNetworkSettingsForm()
      cache.loaded = false
      cache.useSavedProviderCredential = false
    }) ?? createInitialCache(),
  )
  const [draft, setDraft] = useState<NetworkSettingsForm>(cacheRef.current.draft)
  const [baseline, setBaseline] = useState<NetworkSettingsForm>(cacheRef.current.baseline)
  const [revision, setRevision] = useState(cacheRef.current.revision)
  const [providers, setProviders] = useState<
    readonly {
      id: string
      label: string
      enabled: boolean
    }[]
  >([])
  const [providerLoading, setProviderLoading] = useState(true)
  const [loading, setLoading] = useState(!cacheRef.current.loaded)
  const [loadError, setLoadError] = useState<string>()
  const [validationError, setValidationError] = useState<string>()
  const [saveState, setSaveState] = useState<SettingsSaveState>('idle')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<NetworkTestResult>()
  const [testMessage, setTestMessage] = useState<string>()
  const [showPassword, setShowPassword] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [reloadRequired, setReloadRequired] = useState(false)
  const [useSavedProviderCredential, setUseSavedProviderCredential] = useState(
    cacheRef.current.useSavedProviderCredential,
  )
  const [selectedProviderId, setSelectedProviderId] = useState<string | undefined>(
    cacheRef.current.providerInstallationId,
  )
  const activeTestRef = useRef<ActiveNetworkTest | undefined>(undefined)
  const draftVersionRef = useRef(0)
  const mountedRef = useRef(true)
  const saveInFlightRef = useRef(false)
  const selectedProviderRef = useRef(selectedProviderId)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const titleId = useId()
  const fieldId = useId()

  const dirty = !networkSettingsFormEquals(draft, baseline)
  useSettingsDraftStatus('network-settings', dirty, saveState === 'saving')

  const copyError = useCallback(
    (error: unknown): string =>
      networkSettingsErrorMessage(error, {
        conflict: t.conflict,
        invalid: t.invalid,
        passwordRequired: t.passwordRequired,
        testUnavailable: t.testUnavailable,
        cancelled: t.testCancelled,
        failed: t.operationFailed,
        proxyUnreachable: t.proxyUnreachable,
        connectionFailed: t.connectionFailed,
        proxyAuthentication: t.proxyAuthentication,
        proxyCredentialsUnavailable: t.proxyCredentialsUnavailable,
        dns: t.dns,
        fakeIp: t.fakeIp,
        tls: t.tls,
        timeout: t.timeout,
        targetInvalid: t.targetInvalid,
        targetForbidden: t.targetForbidden,
        capacity: t.capacity,
        directoryInvalid: t.directoryInvalid,
        directoryUnavailable: t.directoryUnavailable,
        providerAuthentication: t.providerAuthentication,
        providerForbidden: t.providerForbidden,
        providerRateLimited: t.providerRateLimited,
        providerUnavailable: t.providerUnavailable,
        requestIncompatible: t.requestIncompatible,
        unsupportedProxy: t.unsupportedProxy,
      }),
    [t],
  )

  const invalidateTest = (): void => {
    const active = activeTestRef.current
    if (!active) return
    activeTestRef.current = undefined
    setTesting(false)
    setTestMessage(t.testCancelled)
    void api.cancelNetworkConfigurationTest(active.testId).catch(() => undefined)
  }

  const updateDraft = (patch: Partial<NetworkSettingsForm>): void => {
    invalidateTest()
    const next = { ...draft, ...patch }
    cacheRef.current.draft = next
    setDraft(next)
    draftVersionRef.current += 1
    setSaveState('idle')
    setValidationError(undefined)
    setTestResult(undefined)
    setTestMessage(undefined)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      const active = activeTestRef.current
      activeTestRef.current = undefined
      if (active) void api.cancelNetworkConfigurationTest(active.testId).catch(() => undefined)
    }
  }, [api])

  useEffect(() => {
    if (enabled) return
    const active = activeTestRef.current
    activeTestRef.current = undefined
    setTesting(false)
    setShowPassword(false)
    if (active) {
      setTestResult(undefined)
      setTestMessage(t.testCancelled)
      void api.cancelNetworkConfigurationTest(active.testId).catch(() => undefined)
    }
  }, [api, enabled, t.testCancelled])

  useEffect(() => {
    if (!enabled) return
    let active = true
    const shouldReadConfiguration = !cacheRef.current.loaded || loadAttempt > 0
    const startingDraftVersion = draftVersionRef.current
    const keepDraft = !networkSettingsFormEquals(cacheRef.current.draft, cacheRef.current.baseline)
    setLoading(shouldReadConfiguration)
    setProviderLoading(true)
    setLoadError(undefined)
    void Promise.allSettled([
      shouldReadConfiguration ? withNetworkSettingsDeadline(api.getNetworkConfiguration()) : Promise.resolve(undefined),
      withNetworkSettingsDeadline(api.listProviderInstallations()),
    ]).then(([configuration, providerList]) => {
      if (!active || !mountedRef.current) return
      if (configuration.status === 'fulfilled' && configuration.value) {
        const nextForm = networkSettingsFormFromPublicDto(configuration.value)
        cacheRef.current.baseline = nextForm
        cacheRef.current.revision = configuration.value.revision
        cacheRef.current.loaded = true
        setBaseline(nextForm)
        setRevision(configuration.value.revision)
        const nextDraft =
          keepDraft || startingDraftVersion !== draftVersionRef.current
            ? {
                ...cacheRef.current.draft,
                hasSavedPassword: cacheRef.current.draft.passwordAction === 'clear' ? false : nextForm.hasSavedPassword,
              }
            : nextForm
        cacheRef.current.draft = nextDraft
        setDraft(nextDraft)
        setReloadRequired(false)
        setValidationError(undefined)
        setSaveState('idle')
        draftVersionRef.current += 1
      } else if (configuration.status === 'rejected') {
        // A failed read is not a successfully loaded system configuration.
        // Preserve existing edits and the last known revision for a retry.
        setLoadError(copyError(configuration.reason))
      }
      if (providerList.status === 'fulfilled') {
        const nextProviders = providerList.value
          .map((provider) => ({
            id: provider.id,
            label: provider.displayName,
            enabled: provider.enabled,
          }))
          .sort((left, right) => Number(right.enabled) - Number(left.enabled) || left.label.localeCompare(right.label))
        setProviders(nextProviders)
        const preferred = cacheRef.current.providerInstallationId
        const selected =
          nextProviders.find((provider) => provider.id === preferred) ??
          nextProviders.find((provider) => provider.enabled) ??
          nextProviders[0]
        cacheRef.current.providerInstallationId = selected?.id
        selectedProviderRef.current = selected?.id
        setSelectedProviderId(selected?.id)
      } else {
        setLoadError((current) => current ?? copyError(providerList.reason))
      }
      setProviderLoading(false)
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [api, enabled, loadAttempt, copyError])

  const reload = (): void => {
    invalidateTest()
    setLoadAttempt((current) => current + 1)
  }

  const selectProvider = (providerInstallationId: string): void => {
    invalidateTest()
    cacheRef.current.providerInstallationId = providerInstallationId
    selectedProviderRef.current = providerInstallationId
    setSelectedProviderId(providerInstallationId)
    setTestResult(undefined)
    setTestMessage(undefined)
  }

  const save = async (): Promise<void> => {
    if (saveInFlightRef.current || !cacheRef.current.loaded || reloadRequired || loading) return
    const result = buildNetworkConfigurationDraft(draft, revision)
    if (!result.ok) {
      setValidationError(copyError(result.code))
      setSaveState('error')
      return
    }
    saveInFlightRef.current = true
    invalidateTest()
    const submittedVersion = draftVersionRef.current
    setSaveState('saving')
    setValidationError(undefined)
    try {
      const saved = await api.saveNetworkConfiguration(result.value)
      if (!mountedRef.current) return
      const nextBaseline = networkSettingsFormFromPublicDto(saved)
      cacheRef.current.baseline = nextBaseline
      cacheRef.current.revision = saved.revision
      setBaseline(nextBaseline)
      setRevision(saved.revision)
      if (submittedVersion === draftVersionRef.current) {
        cacheRef.current.draft = nextBaseline
        setDraft(nextBaseline)
      }
      setSaveState('idle')
      draftVersionRef.current += 1
    } catch (error) {
      if (mountedRef.current) {
        setSaveState('error')
        setValidationError(copyError(error))
        if (networkSettingsErrorCode(error) === 'network_configuration_conflict') setReloadRequired(true)
        onError(copyError(error))
      }
    } finally {
      saveInFlightRef.current = false
      if (mountedRef.current) setSaveState((current) => (current === 'saving' ? 'idle' : current))
    }
  }

  const test = async (): Promise<void> => {
    if (activeTestRef.current || providerLoading || !enabledRef.current || !cacheRef.current.loaded || loading) return
    const result = buildNetworkConfigurationDraft(draft, revision)
    if (!result.ok) {
      setValidationError(copyError(result.code))
      return
    }
    if (!selectedProviderId) {
      setValidationError(t.providerRequired)
      return
    }
    const testId = createTestId()
    const testVersion = draftVersionRef.current
    const active: ActiveNetworkTest = {
      testId,
      draftVersion: testVersion,
      providerInstallationId: selectedProviderId,
    }
    activeTestRef.current = active
    setTesting(true)
    setTestResult(undefined)
    setTestMessage(undefined)
    setValidationError(undefined)
    try {
      const response = await withNetworkSettingsDeadline(
        api.testNetworkConfiguration({
          testId,
          draftVersion: testVersion,
          draft: result.value,
          providerInstallationId: selectedProviderId,
          useSavedProviderCredential,
        }),
        25_000,
      )
      if (
        !mountedRef.current ||
        !enabledRef.current ||
        !shouldAcceptNetworkTestResult({
          activeTestId: activeTestRef.current?.testId,
          activeDraftVersion: activeTestRef.current?.draftVersion,
          activeProviderInstallationId: activeTestRef.current?.providerInstallationId,
          result: response,
          currentDraftVersion: draftVersionRef.current,
          currentProviderInstallationId: selectedProviderRef.current,
        })
      )
        return
      setTestResult(response)
      setTestMessage(response.status === 'failed' ? copyError(response.reasonCode) : undefined)
      if (response.status === 'failed' && response.reasonCode !== 'network_cancelled') {
        onError(copyError(response.reasonCode))
      }
    } catch (error) {
      if (mountedRef.current && activeTestRef.current?.testId === testId) {
        setTestMessage(copyError(error))
        void api.cancelNetworkConfigurationTest(testId).catch(() => undefined)
        onError(copyError(error))
      }
    } finally {
      if (activeTestRef.current?.testId === testId) {
        activeTestRef.current = undefined
        if (mountedRef.current) setTesting(false)
      }
    }
  }

  const cancelTest = async (): Promise<void> => {
    const active = activeTestRef.current
    if (!active) return
    activeTestRef.current = undefined
    setTesting(false)
    setTestMessage(t.testCancelled)
    try {
      await api.cancelNetworkConfigurationTest(active.testId)
    } catch {
      // Cancellation is best effort; the active test consumer was already detached.
    }
  }

  const restoreDefault = (): void => {
    updateDraft(defaultNetworkSettingsForm())
    setSaveState('idle')
  }

  const modeOptions = [
    { value: 'system', label: t.modes.system },
    { value: 'manual', label: t.modes.manual },
    { value: 'direct', label: t.modes.direct },
  ] as const

  const selectedProvider = providers.find((provider) => provider.id === selectedProviderId)
  const controlsDisabled = loading || saveState === 'saving'

  return (
    <section
      aria-busy={loading || saveState === 'saving' || testing}
      aria-labelledby={titleId}
      className="panel settings-panel network-settings-panel"
      data-testid="network-settings-panel"
    >
      <div className="panel-heading settings-panel-heading">
        <div>
          <h2 id={titleId}>{t.title}</h2>
          <p>{t.description}</p>
        </div>
        <SettingsSaveButton
          busy={controlsDisabled || !cacheRef.current.loaded || reloadRequired || !dirty}
          label={saveState === 'saving' ? t.saving : t.save}
          onClick={() => void save()}
          saveState={saveState}
        />
      </div>
      {loadError ? (
        <p className="settings-field-help settings-field-error" role="alert">
          {loadError}
        </p>
      ) : null}
      {loadError || reloadRequired ? (
        <button className="secondary-button" disabled={controlsDisabled} onClick={reload} type="button">
          {t.reload}
        </button>
      ) : null}
      <div className="settings-save-feedback" aria-live="polite">
        {loading ? t.loading : !cacheRef.current.loaded ? t.notLoaded : dirty ? t.saveHint : null}
      </div>

      <fieldset className="network-settings-mode">
        <legend className="settings-form-section-title">{t.modeLabel}</legend>
        <div className="network-settings-mode-options">
          {modeOptions.map((option) => (
            <label className="network-settings-mode-option" key={option.value}>
              <input
                checked={draft.mode === option.value}
                disabled={controlsDisabled}
                name="network-mode"
                onChange={() => updateDraft({ mode: option.value })}
                type="radio"
                value={option.value}
              />
              <span>
                <strong>{option.label}</strong>
                <small>{t.modeDescriptions[option.value]}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {draft.mode === 'manual' ? (
        <div className="network-settings-form">
          <div className="network-settings-grid">
            <div className="field settings-field">
              <span>{t.proxyProtocol}</span>
              <SelectMenu
                ariaLabel={t.proxyProtocol}
                disabled={controlsDisabled}
                onChange={(value) => updateDraft({ protocol: value as 'http' | 'https' })}
                options={[
                  { value: 'http', label: 'HTTP' },
                  { value: 'https', label: 'HTTPS' },
                ]}
                value={draft.protocol}
              />
            </div>
            <label className="field settings-field">
              <span>{t.host}</span>
              <input
                autoComplete="off"
                disabled={controlsDisabled}
                id={`${fieldId}-host`}
                onChange={(event) => updateDraft({ host: event.target.value })}
                value={draft.host}
              />
            </label>
            <label className="field settings-field">
              <span>{t.port}</span>
              <input
                autoComplete="off"
                disabled={controlsDisabled}
                id={`${fieldId}-port`}
                inputMode="numeric"
                min={1}
                max={65535}
                onChange={(event) => updateDraft({ port: event.target.value })}
                type="number"
                value={draft.port}
              />
            </label>
          </div>
          <label className="network-settings-auth-toggle">
            <input
              checked={draft.authEnabled}
              disabled={controlsDisabled}
              onChange={(event) =>
                updateDraft({
                  authEnabled: event.target.checked,
                  password: '',
                  passwordAction: event.target.checked ? (draft.hasSavedPassword ? 'keep' : 'replace') : 'clear',
                })
              }
              type="checkbox"
            />
            <span>{t.authentication}</span>
          </label>
          {draft.authEnabled ? (
            <div className="network-settings-auth-fields">
              <label className="field settings-field">
                <span>{t.username}</span>
                <input
                  autoComplete="username"
                  disabled={controlsDisabled}
                  onChange={(event) => updateDraft({ username: event.target.value })}
                  value={draft.username}
                />
              </label>
              <div className="field settings-field">
                <div className="settings-field-label">
                  <label htmlFor={`${fieldId}-password`}>{t.password}</label>
                  {draft.hasSavedPassword ? <small>{t.savedPassword}</small> : null}
                </div>
                <div className="settings-input-group">
                  <input
                    autoComplete="new-password"
                    disabled={controlsDisabled}
                    id={`${fieldId}-password`}
                    onChange={(event) =>
                      updateDraft({
                        password: event.target.value,
                        passwordAction: 'replace',
                      })
                    }
                    placeholder={draft.hasSavedPassword ? '••••••••' : undefined}
                    type={showPassword ? 'text' : 'password'}
                    value={draft.password}
                  />
                  <button
                    aria-label={showPassword ? t.hidePassword : t.showPassword}
                    className="icon-button"
                    disabled={controlsDisabled}
                    onClick={() => setShowPassword((current) => !current)}
                    title={showPassword ? t.hidePassword : t.showPassword}
                    type="button"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {draft.hasSavedPassword ? (
                  <div className="settings-secret-actions">
                    <button
                      disabled={controlsDisabled}
                      onClick={() => updateDraft({ password: '', passwordAction: 'replace' })}
                      type="button"
                    >
                      {t.replacePassword}
                    </button>
                    <button
                      disabled={controlsDisabled}
                      onClick={() =>
                        updateDraft({
                          password: '',
                          passwordAction: 'clear',
                          hasSavedPassword: false,
                          authEnabled: false,
                        })
                      }
                      type="button"
                    >
                      {t.clearPassword}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="network-settings-test">
        <div className="settings-form-section-heading">
          <div>
            <h3 className="settings-form-section-title">{t.testTitle}</h3>
            <p className="settings-field-help">{t.testDescription}</p>
          </div>
          <TestTube2 aria-hidden="true" size={16} />
        </div>
        <div className="network-settings-test-controls">
          <div className="field settings-field">
            <span>{t.testTarget}</span>
            <SelectMenu
              ariaLabel={t.testTarget}
              disabled={controlsDisabled || providerLoading || providers.length === 0}
              onChange={selectProvider}
              options={providers.map((provider) => ({
                value: provider.id,
                label: `${provider.label}${provider.enabled ? '' : ` · ${t.disabled}`}`,
              }))}
              value={selectedProviderId ?? ''}
            />
          </div>
          <div className="network-settings-test-actions">
            <button
              className="secondary-button"
              disabled={controlsDisabled || !cacheRef.current.loaded || testing || !selectedProvider}
              onClick={() => void test()}
              type="button"
            >
              <TestTube2 size={15} />
              <span>{testing ? t.testing : t.testConnection}</span>
            </button>
            {testing ? (
              <button className="secondary-button" onClick={() => void cancelTest()} type="button">
                <XCircle size={15} />
                <span>{t.cancelTest}</span>
              </button>
            ) : null}
          </div>
        </div>
        <label className="network-settings-auth-toggle">
          <input
            checked={useSavedProviderCredential}
            disabled={controlsDisabled || !selectedProvider}
            onChange={(event) => {
              invalidateTest()
              cacheRef.current.useSavedProviderCredential = event.target.checked
              setUseSavedProviderCredential(event.target.checked)
              setTestResult(undefined)
              setTestMessage(undefined)
            }}
            type="checkbox"
          />
          <span>{t.useSavedProviderCredential}</span>
        </label>
        {!providerLoading && providers.length === 0 ? (
          <p className="settings-field-help">{t.providerRequired}</p>
        ) : null}
        {testMessage ? (
          <output
            className={`network-settings-test-result ${testResult?.status === 'failed' ? 'is-error' : ''}`}
            aria-live="polite"
          >
            {testMessage}
          </output>
        ) : null}
        {testResult?.status === 'passed' ? (
          <dl className="network-settings-test-result">
            <div><dt>{language === 'zh' ? '连通状态' : 'Connectivity'}</dt><dd>{t.resultPassed}</dd></div>
            <div><dt>{language === 'zh' ? '供应商认证' : 'Provider authentication'}</dt><dd>{testAuthentication(testResult, t)}</dd></div>
            <div><dt>{language === 'zh' ? '模型目录' : 'Model directory'}</dt><dd>{testDirectory(testResult, t)}</dd></div>
            <div><dt>{t.testTarget}</dt><dd>{testResult.targetHost}</dd></div>
            <div><dt>{language === 'zh' ? '耗时' : 'Duration'}</dt><dd>{testResult.durationMs} ms</dd></div>
          </dl>
        ) : null}
      </div>

      {validationError ? (
        <p className="settings-field-help settings-field-error" role="alert">
          {validationError}
        </p>
      ) : null}
      <footer className="settings-form-actions">
        {onReturnToProviderSettings ? (
          <button className="secondary-button" onClick={onReturnToProviderSettings} type="button">
            {t.returnToProvider}
          </button>
        ) : null}
        <button
          className="secondary-button"
          disabled={controlsDisabled || (!dirty && draft.mode === 'system')}
          onClick={restoreDefault}
          type="button"
        >
          <RefreshCw size={15} />
          <span>{t.restoreDefault}</span>
        </button>
        {testing ? (
          <button className="secondary-button" onClick={() => void cancelTest()} type="button">
            <XCircle size={15} />
            <span>{t.cancelTest}</span>
          </button>
        ) : null}
      </footer>
      <p className="settings-field-help network-settings-security-note">
        <Globe2 aria-hidden="true" size={14} />
        <span>{t.securityNote}</span>
      </p>
    </section>
  )
}
