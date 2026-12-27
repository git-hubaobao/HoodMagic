import { useCallback, useEffect, useRef, useState } from 'react'
import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import { networkSettingsErrorCode } from './networkSettingsErrors'
import type {
  ManagedModelPublicDto,
  ProviderDefinitionPublicDto,
  ProviderInstallationPublicDto,
  ProviderInstallationSettingsApi,
} from './ProviderInstallationSettingsContracts'
import { ProviderInstallationSettingsApiUnavailableError } from './ProviderInstallationSettingsContracts'
import { isNetworkSettingsError, providerSettingsErrorMessage } from './providerSettingsErrors'

type Input = Readonly<{
  api: ProviderInstallationSettingsApi
  copy: MediaCatalogCopy
  onError(message: string): void
  onToast?(message: string, eventId?: string, kind?: 'info' | 'success'): void
}>

type Snapshot = Readonly<{
  definitions: readonly ProviderDefinitionPublicDto[]
  installations: readonly ProviderInstallationPublicDto[]
  models: readonly ManagedModelPublicDto[]
}>

type LoadErrors = Readonly<{
  definitions?: string
  installations?: string
  models?: string
}>

const PROVIDER_SETTINGS_LOAD_TIMEOUT_MS = 10_000

export class ProviderInstallationSettingsLoadTimeoutError extends Error {
  constructor() {
    super('provider_installation_settings_load_timeout')
    this.name = 'ProviderInstallationSettingsLoadTimeoutError'
  }
}

export const withProviderInstallationSettingsLoadTimeout = <T>(
  operation: Promise<T>,
  timeoutMs = PROVIDER_SETTINGS_LOAD_TIMEOUT_MS,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => {
      reject(new ProviderInstallationSettingsLoadTimeoutError())
    }, timeoutMs)
    operation.then(
      (value) => {
        globalThis.clearTimeout(timeout)
        resolve(value)
      },
      (error: unknown) => {
        globalThis.clearTimeout(timeout)
        reject(error)
      },
    )
  })

const messageForLoadError = (error: unknown, loadFailed: string, bridgeUnavailable: string): string =>
  error instanceof ProviderInstallationSettingsApiUnavailableError ? bridgeUnavailable : loadFailed

export const useProviderInstallationSettings = ({ api, copy, onError, onToast }: Input) => {
  const [snapshot, setSnapshot] = useState<Snapshot>({ definitions: [], installations: [], models: [] })
  const [loading, setLoading] = useState(true)
  const [initialized, setInitialized] = useState(false)
  const [busy, setBusy] = useState(false)
  const operationInFlight = useRef(false)
  const removalOperations = useRef(new Map<string, Promise<boolean>>())
  const modelRemovalOperations = useRef(new Map<string, Promise<boolean>>())
  const [removingModelIds, setRemovingModelIds] = useState<ReadonlySet<string>>(new Set())
  const [operationError, setOperationError] = useState<string>()
  const [operationErrorCode, setOperationErrorCode] = useState<string>()
  const [loadErrors, setLoadErrors] = useState<LoadErrors>({})

  const refresh = useCallback(async (): Promise<void> => {
    setOperationError(undefined)
    setOperationErrorCode(undefined)
    api.beginListRefresh()
    setLoading(true)
    const [definitions, installations, models] = await Promise.allSettled([
      withProviderInstallationSettingsLoadTimeout(api.listProviderDefinitions()),
      withProviderInstallationSettingsLoadTimeout(api.listProviderInstallations()),
      withProviderInstallationSettingsLoadTimeout(api.listManagedModels()),
    ])
    setSnapshot((current) => ({
      definitions: definitions.status === 'fulfilled' ? definitions.value : current.definitions,
      installations: installations.status === 'fulfilled' ? installations.value : current.installations,
      models: models.status === 'fulfilled' ? models.value : current.models,
    }))
    setLoadErrors({
      ...(definitions.status === 'rejected'
        ? { definitions: messageForLoadError(definitions.reason, copy.loadFailed, copy.bridgeUnavailable) }
        : {}),
      ...(installations.status === 'rejected'
        ? { installations: messageForLoadError(installations.reason, copy.loadFailed, copy.bridgeUnavailable) }
        : {}),
      ...(models.status === 'rejected'
        ? { models: messageForLoadError(models.reason, copy.loadFailed, copy.bridgeUnavailable) }
        : {}),
    })
    setInitialized(true)
    setLoading(false)
  }, [api, copy.bridgeUnavailable, copy.loadFailed])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const run = useCallback(
    async <T>(
      operation: () => Promise<T>,
      // Retain the call shape for existing dialog error-owner options.
      _successMessage?: string | ((result: T) => string),
      options?: Readonly<{ onError(message: string): void }>,
    ): Promise<T | undefined> => {
      if (operationInFlight.current) return undefined
      operationInFlight.current = true
      setBusy(true)
      setOperationError(undefined)
      setOperationErrorCode(undefined)
      try {
        // Mutations stay in flight until Main settles them. Timing out a
        // save or remote sync in the Renderer does not cancel Main work and
        // would permit a duplicate write while the original operation still
        // owns the configuration state.
        const result = await operation()
        await refresh()
        announceModelChange()
        return result
      } catch (error) {
        const message =
          error instanceof ProviderInstallationSettingsApiUnavailableError
            ? copy.bridgeUnavailable
            : error instanceof ProviderInstallationSettingsLoadTimeoutError
              ? copy.operationTimedOut
              : providerSettingsErrorMessage(error, copy)
        setOperationErrorCode(networkSettingsErrorCode(error))
        setOperationError(message)
        if (options) options.onError(message)
        else {
          onError(message)
        }
        return undefined
      } finally {
        operationInFlight.current = false
        setBusy(false)
      }
    },
    [copy, onError, refresh],
  )

  // A removal can outlive its confirmation screen. Keep its identity and
  // deduplication until Main replies without locking unrelated settings or
  // treating a Renderer deadline/close as cancellation of Main's transaction.
  const runRemoval = useCallback(
    (
      installationId: string,
      operation: () => Promise<boolean>,
      options: Readonly<{ onError(message: string): boolean }>,
    ): Promise<boolean> => {
      const previous = removalOperations.current.get(installationId)
      if (previous) return previous
      const pending = Promise.resolve().then(async () => {
        try {
          const result = await operation()
          await refresh()
          if (result) announceModelChange()
          return result
        } catch (error) {
          const message =
            error instanceof ProviderInstallationSettingsApiUnavailableError
              ? copy.bridgeUnavailable
              : providerSettingsErrorMessage(error, copy)
          if (!options.onError(message)) {
            setOperationError(message)
            onError(message)
          }
          return false
        } finally {
          removalOperations.current.delete(installationId)
        }
      })
      removalOperations.current.set(installationId, pending)
      return pending
    },
    [copy, onError, refresh],
  )

  const runModelRemoval = useCallback((modelIds: readonly string[], operation: () => Promise<void>): Promise<boolean> => {
    const key = JSON.stringify([...modelIds].sort())
    const previous = modelRemovalOperations.current.get(key)
    if (previous) return previous
    setRemovingModelIds(current => new Set([...current, ...modelIds]))
    setOperationError(undefined)
    setOperationErrorCode(undefined)
    const pending = Promise.resolve().then(async () => {
      try {
        await operation()
        await refresh()
        announceModelChange()
        onToast?.(copy.modelRemoved, undefined, 'success')
        return true
      } catch (error) {
        onError(providerSettingsErrorMessage(error, copy))
        return false
      } finally {
        modelRemovalOperations.current.delete(key)
        setRemovingModelIds(current => new Set([...current].filter(id => !modelIds.includes(id))))
      }
    })
    modelRemovalOperations.current.set(key, pending)
    return pending
  }, [copy, onError, onToast, refresh])

  return {
    busy: busy || loading,
    // Passive catalog reads disable stale controls but do not own a settings
    // write. Explicit operations stay pending through their receipt refresh.
    operationBusy: busy,
    initialized,
    definitions: snapshot.definitions,
    installations: snapshot.installations,
    loadErrors,
    loading,
    models: snapshot.models,
    operationError,
    operationErrorCode,
    clearOperationError: () => {
      setOperationError(undefined)
      setOperationErrorCode(undefined)
    },
    refresh,
    run,
    runRemoval,
    runModelRemoval,
    removingModelIds,
  }
}

function announceModelChange() {
  window.dispatchEvent(new Event('hoodmagic:provider-models-changed'))
  window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'))
}
