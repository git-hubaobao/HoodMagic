import type { ImageIpcDependencies, ImageIpcRegistrar } from './registerImageIpcContracts'
import { registerImageDomainIpcHandlers } from './registerImageIpcImageHandlers'
import { registerImageMediaIpcHandlers } from './registerImageIpcMediaHandlers'

export type { ImageIpcDependencies, ImageIpcHandler, ImageIpcRegistrar } from './registerImageIpcContracts'
export { ImageIpcValidationError } from './registerImageIpcContracts'

export const registerImageIpc = (registrar: ImageIpcRegistrar, dependencies: ImageIpcDependencies): void => {
  registerImageMediaIpcHandlers(registrar, dependencies)
  registerImageDomainIpcHandlers(registrar, dependencies)
}
