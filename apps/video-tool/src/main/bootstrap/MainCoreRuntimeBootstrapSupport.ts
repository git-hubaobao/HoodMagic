import {
  createMainCoreModelDiscoveryReadinessResolver,
  createMainCoreRuntimePaths,
  createMainCoreTaskPolling,
} from './MainCoreRuntimeSupport'
import { createMainCoreProviderConfigurationInFlightGuard } from './MainCoreProviderConfigurationInFlightGuard'

/**
 * Groups generic lifecycle and catalog-safety helpers consumed only by the
 * Main core composition root. Media runtime behavior remains in its existing
 * dedicated compositions.
 */
export const mainCoreRuntimeBootstrapSupport = Object.freeze({
  createMainCoreModelDiscoveryReadinessResolver,
  createMainCoreProviderConfigurationInFlightGuard,
  createMainCoreRuntimePaths,
  createMainCoreTaskPolling,
})
