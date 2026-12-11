import { MediaConfigurationV5ServiceError } from '../media/mediaConfigurationV5Service'
import { providerConfigurationCapacityErrorCode } from '../media/providerConfigurationCapacityError'
import { type ImageIpcHandler, ImageIpcValidationError } from './registerImageIpcContracts'

export const safeHandler =
  (handler: ImageIpcHandler): ImageIpcHandler =>
  async (event, ...args) => {
    try {
      return await handler(event, ...args)
    } catch (error) {
      if (error instanceof ImageIpcValidationError) throw error
      if (error instanceof MediaConfigurationV5ServiceError) {
        throw Object.assign(new Error(error.message), {
          name: 'MediaConfigurationV5ServiceError',
          code: error.code,
        })
      }
      // Discovery publishes through the same storage parser, outside the
      // configuration service. Preserve only its finite reviewed capacity codes.
      const capacityCode = providerConfigurationCapacityErrorCode(error)
      if (capacityCode) throw Object.assign(new Error(capacityCode), {
        name: 'MediaConfigurationV5ServiceError', code: capacityCode,
      })
      throw new Error('Image operation failed.')
    }
  }
