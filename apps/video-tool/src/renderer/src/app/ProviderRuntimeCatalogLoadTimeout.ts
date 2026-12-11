export const PROVIDER_RUNTIME_CATALOG_LOAD_TIMEOUT_MS = 10_000

export class ProviderRuntimeCatalogLoadTimeoutError extends Error {
  constructor() {
    super('provider_runtime_catalog_load_timeout')
    this.name = 'ProviderRuntimeCatalogLoadTimeoutError'
  }
}

export const withProviderRuntimeCatalogLoadTimeout = <T>(
  operation: Promise<T>,
  timeoutMs = PROVIDER_RUNTIME_CATALOG_LOAD_TIMEOUT_MS,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => {
      reject(new ProviderRuntimeCatalogLoadTimeoutError())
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
